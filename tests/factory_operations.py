"""Check operational evidence across CLI, disk replay, Studio HTTP and releases."""
from pathlib import Path
from tempfile import TemporaryDirectory
import sys

from factory import MODEL, EXAMPLES, cli, events
from semantic_http import studio


ROOT = Path("tests/fixtures/operations")
CELL = ROOT / "cell.scm"
CASES = ("shift", "rework", "shortage", "awaiting-inspection")


def check_reference(directory):
    db = directory / "O01.db"
    result = cli("factory", MODEL, EXAMPLES / "O01.scm", db)
    assert result == cli("factory-replay", MODEL, db, "simulation")
    assert result["fulfilled"] and result["verification"]["bound"] == 4
    assert len(result["model"]["operations"]) == len(result["model"]["executions"]) == 1
    ops = result["operations"]
    count, = ops["counts"]
    assert (count["lot"], count["book"], count["observed"], count["phase"]) == ("ST-01", 60, 59, "adjusted")
    repair, = ops["repairs"]
    assert (repair["physical"], repair["technician"], repair["verifier"], repair["phase"]) == (
        "EQ-MC-2", "E-T-MRO", "E-P08", "closed")
    job, = ops["jobs"]
    assert (job["schedule"], job["id"], job["good"], job["phase"]) == ("ERP", "MO-OP", 10, "completed")
    assert [x["token"] for x in job["resource_actuals"]] == [e[2] for e in events(result, "dispatched")]
    assert all(x["physical"] and x["employee"] and x["certificate"] for x in job["resource_actuals"])
    reading, = job["measurements"]
    decision, = job["decisions"]
    assert reading["employee"] == "E-P08" and reading["reference"] == decision["reference"]
    assert reading["token"] == decision["token"] == job["resource_actuals"][-1]["token"]
    assert (reading["spec"], reading["gauge"], reading["value"], reading["unit"], decision["action"]) == (
        "HoleDiameter", "CMM-1", 10000, "um", "accept")


def check_cli(directory):
    check_reference(directory)
    package = cli("factory-compile", CELL)
    assert package["manifest"]["metamodel"] == 21
    assert package["ir"][1]["specifications"] == package["model"]["operations"][0]["specifications"]
    results = {}
    for name in CASES:
        db = directory / (name + ".db")
        r = cli("factory", CELL, ROOT / (name + ".scm"), db)
        assert r == cli("factory-replay", CELL, db, "simulation")
        assert r["manifest"] == package["manifest"] and r["ir"] == package["ir"]
        assert r["operations"]["settled"] == r["fulfilled"] == (name in ("shift", "rework"))
        assert len(events(r, "dispatched")) == r["verification"]["checked"]
        results[name] = r
    a = results["shift"]
    ops = a["operations"]
    job, cancelled = ops["jobs"]
    assert [job["phase"], cancelled["phase"]] == ["completed", "cancelled"]
    assert (job["start_ms"], job["end_ms"], job["good"], job["remaining"]) == (10, 45, 2, 0)
    assert [(v["physical"], v["employee"], v["certificate"], v["outcome"])
            for v in job["resource_actuals"]] == [
        ("EQ-1", "E1", "C1", "interrupted"), ("EQ-1", "E1", "C1", "reported"), ("EQ-2", "E2", "C2", "reported")]
    assert [v["token"] for v in job["resource_actuals"]] == [x[2] for x in events(a, "dispatched")]
    assert [(v["action"], v["lot"], v["qty"]) for v in job["material_actuals"]] == [
        ("consumed", "L", 2), ("received", "@B1", 2)]
    assert ops["repairs"][0]["elapsed_ms"] == 10 and ops["repairs"][0]["phase"] == "closed"
    labor = next(item["busy_ms"] for item in a["performance"]["resources"] if item["id"] == "T")
    assert ops["repairs"][0]["labor_ms"] == labor == 8
    assert len(events(a, "moved")) == 2 and ops["counts"][0]["delta"] == -1
    assert [(s["bin"], s["qty"]) for s in a["stock"]] == [("原料", 9), ("周转", 2)]
    delivery, = a["trace"]
    assert delivery["qty"] == 2 and delivery["sources"] == ["L"] and not delivery["serials"]
    assert [x for x in delivery["steps"] if x[0] == "measured"] == events(a, "measured")
    assert {c["area"] for c in ops["capabilities"]} == {"生产区", "仓储区"}
    b = results["rework"]
    assert len(events(b, "consumed")) == 1 and b["reworked"] == 2
    assert [m["pass"] for m in b["operations"]["measurements"]] == [False, True]
    assert [m["action"] for m in b["operations"]["decisions"]] == ["rework", "accept"]
    c = results["shortage"]
    assert c["stock"][0]["held"] and c["stock"][0]["qty"] == 12 and not events(c, "consumed")
    d = results["awaiting-inspection"]
    assert d["runs"][0]["step"] == "终检" and not events(d, "received") and d["time_ms"] == 30
    change = directory / "changed.scm"
    change.write_text(CELL.read_text().replace("9980", "9970"))
    diff = cli("factory-validate", change, ROOT / "shift.scm", CELL)
    assert diff["first_ir"]["after"]["specifications"][0]["lower"] == 9970
    assert diff["first_event"] is None and diff["first_frame"] is None
    assert diff["candidate"]["publishable"] and diff["baseline"]["publishable"]
    assert diff["candidate"]["manifest"]["digest"] != diff["baseline"]["manifest"]["digest"]
    # Pick a value in the symmetric difference. Stop at the measurement:
    # the next command (accept) is only valid under the new specification.
    probe = directory / "probe.scm"
    script = (ROOT / "shift.scm").read_text().replace("10005", "9975")
    probe.write_text(script.split('(at 45 "pass"')[0] + ")")
    comparison = cli("factory-validate", change, probe, CELL)
    mismatch = comparison["first_event"]
    assert mismatch["before"]["seq"] == mismatch["after"]["seq"] == 27
    assert mismatch["before"]["event"] == ["measured", "@B1", 26, "径值", "E2", 9975, "um", "fail"]
    assert mismatch["after"]["event"] == mismatch["before"]["event"][:-1] + ["pass"]
    assert comparison["first_frame"] is None
    probe.write_text(script)
    assert b"incompatible disposition" in cli("factory", CELL, probe, ok=False)
    assert cli("factory", change, probe)["fulfilled"]
    cli("factory-replay", change, directory / "shift.db", "simulation", ok=False)
    study = cli("factory-study", CELL, ROOT / "shift.scm")
    assert study["baseline_ms"] == 45 and study["trials"][0]["finish_ms"] == 45


def check_http(directory):
    def request(key, *cmd):
        return dict(id=key, command=list(cmd), revision=1)

    def response():
        return api("live", dict(query="job-response", job="ERP-1"))["job"]

    with studio(directory, None) as create:
        cases = [dict(id=name, title=name, scenario=(ROOT / (name + ".scm")).read_text()) for name in CASES]
        project = create("", dict(name="轴套试验", cases=cases, selected="shift", source=CELL.read_text()))["id"]
    with studio(directory, project) as api:
        w = api("workspace")
        package = api("compile", dict(model=w["model"]))
        assert package == api("compile", dict(source=w["source"]))
        assert package["schema"] == api("metamodel") and package["schema"]["version"] == 21
        assert len(w["project"]["cases"]) == 4
        for case in w["project"]["cases"]:
            run = api("simulate", dict(source=w["source"], scenario=case["scenario"], selected=case["id"]))
            assert run == api("runs/" + run["id"])
            assert run["status"]["operations"]["settled"] == (case["id"] in ("shift", "rework"))
        api("live", dict(query="job-response", job="ERP-1"), reject=True)
        api("live", request("intake", "schedule-job", "SCH-1", "ERP-1", "RING", "件", 2, 10, 0, 4102444800000, "A"))
        assert response()["phase"] == "scheduled" and api("active")["source"] == w["source"]
        first, = api("live", request("start", "release-job", "ERP-1"))["dispatches"]
        check, = api("live", request("turn", "report", first[1], 2, 0, 0))["dispatches"]
        token = check[1]
        before = api("live", dict(query="result"))
        for bad in [("report", token, 2, 0, 0), ("disposition", token, "E2", "accept", "无测量"),
                    ("measure", token, "径值", "E2", 10000, "mm")]:
            api("live", request("blocked", *bad), reject=True)
        assert before == api("live", dict(query="result"))
        reading = request("read", "measure", token, "径值", "E2", 10000, "um")
        api("live", reading)
    with studio(directory, project) as api:
        assert api("live", reading)["duplicate"]
        assert len(response()["measurements"]) == 1
        decision = request("accept", "disposition", token, "E2", "accept", "检验合格")
        api("live", decision)
        job = response()
        assert job["phase"] == "completed" and job["decisions"][0]["token"] == token
        assert job["resource_actuals"][1]["employee"] == "E2" and job["material_actuals"][0]["qty"] == 2
        assert job["resource_actuals"][0]["path"] == ["车间", "产线"]
        assert job["material_actuals"][0]["path"] == ["仓库", "原料"]
        assert job["material_actuals"][-1]["path"] == ["仓库", "周转"]
        api("live", request("count", "count-stock", "L", "原料", 9, "件", "E4"))
        source = api("compile", {"model": dict(w["model"], version=2)})["source"]
        body = dict(source=source, expected=1, note="复核作业实绩", scenario=w["scenario"])
        assert "盘点" in api("publish", body, reject=True)["error"]
        api("live", request("audit", "reconcile", "L", "E4", "复点"))
        for old, new, reason in [("SN-001", "SN-003", "身份"), ("9980", "9970", "检验规范")]:
            bad = dict(body, source=source.replace(old, new))
            assert reason in api("publish", bad, reject=True)["error"]
        # Reparenting an occupied bin would silently move inventory.
        shifted = source.replace('"原料" "bin" "仓库"', '"原料" "bin" "车间"')
        assert shifted != source and "库位" in api("publish", dict(body, source=shifted), reject=True)["error"]
        assert api("active")["revision"] == 1
        assert api("publish", body)["revision"] == 2
        assert response() == job
    with studio(directory, project) as api:
        api("live", decision, reject=True)
        assert api("live", dict(decision, revision=2))["duplicate"]
        assert response() == job
        assert api("releases/1")["events"] == api("live", dict(query="result"))["events"]
        # New jobs may reference a new recipe and standard. Preserve the
        # old pair so earlier readings keep their original interpretation.
        next_model = api("active")["model"]
        next_model["version"] += 1
        # The machine moves. Its old actuals must keep the original location.
        next_model["places"].append(dict(id="新工位", kind="station", parent="车间"))
        next(a for a in next_model["assets"] if a["id"] == "M")["place"] = "新工位"
        next_model["recipes"].append(dict(next_model["recipes"][0], id="B"))
        specs = next_model["operations"][0]["specifications"]
        specs.append(dict(specs[0], id="径值-B", recipe="B", lower=9970))
        revised = api("compile", dict(model=next_model))
        assert api("publish", dict(body, expected=2, source=revised["source"]))["revision"] == 3

        def send(key, *command):
            return api("live", dict(request(key, *command), revision=3))["dispatches"]

        send("new", "schedule-job", "SCH-1", "ERP-2", "RING", "件", 2, 10, 0, 4102444800000, "B")
        turn, = send("launch", "release-job", "ERP-2")
        inspection, = send("machined", "report", turn[1], 2, 0, 0)
        send("reading-B", "measure", inspection[1], "径值-B", "E2", 9975, "um")
        send("accept-B", "disposition", inspection[1], "E2", "accept", "新规范合格")
        new_job = api("live", dict(query="job-response", job="ERP-2"))["job"]
        assert new_job["good"] == 2 and new_job["measurements"][0]["lower"] == 9970
        assert new_job["resource_actuals"][0]["path"] == ["车间", "新工位"]
        assert new_job["resource_actuals"][0]["release"] == 3
        assert job["resource_actuals"][0]["release"] == 1
        assert response() == job and job["measurements"][0]["lower"] == 9980


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        if sys.argv[1:] == ["--network"]:
            check_http(tmp)
            print("Operations HTTP: 4 cases, job intake/response, inspection restart, release guards and carry passed")
        else:
            check_cli(Path(tmp))
            print("Operations CLI: O01 and 4 isolated cases, disk replay, activity evidence, IR differences and capacity trial passed")
