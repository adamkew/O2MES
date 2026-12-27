"""P3/P4/P22. Execute what was actually transferred, on isolated Studio stores."""
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from semantic_http import studio


def verify_catalog(api, directory):
    catalog = json.loads(Path("examples/catalog.json").read_text())["factories"]
    projects = api("")["projects"]
    assert all(not p["runs"] for p in projects)
    assert [(p["id"], p["name"]) for p in projects if p["family"] == "factory"] == [
        (t["id"], t["name"]) for t in catalog]
    for t in catalog:
        key = "/" + t["id"]
        w = api(key+"/workspace")
        inputs = w["project"]
        active = api(key+"/active")
        compiled = api(key+"/compile", dict(source=(Path("examples") / t["model"]).read_text()))
        assert inputs["id"] == t["id"] and inputs["source"] == w["source"] == compiled["source"] == active["source"]
        assert w["schema"] == api(key+"/metamodel") == compiled["schema"] == active["schema"]
        assert w["schema"]["version"] == 28 and len(w["schema"]["entities"]) == 148
        assert all(w["model"][k] == [] for k in ("unitDefinitions", "unitInstances", "unitCalls"))
        assert any(e["id"] == "device-contract" for e in w["schema"]["entities"])
        assert w["status"]["manifest"] == active["manifest"] == compiled["manifest"]
        assert w["status"]["ir"] == active["ir"] == compiled["ir"]
        assert w["status"]["seq"] > 0
        assert inputs["asset"] == t["id"]
        assert [[c["id"], *c["expect"]] for c in inputs["cases"]] == t["expectations"]
        for c in inputs["cases"]:
            assert c["scenario"] == (Path("examples") / t["suite"] / (c["id"] + ".scm")).read_text()
            assert c["checks"] == t["checks"].get(c["id"], [])
        assert not api(key+"/runs")["runs"]
        assert not api(key+"/live", dict(query="result"))["events"]
        with sqlite3.connect(Path(directory) / ("project-"+t["id"]) / "live.db") as db:
            assert db.execute("SELECT last_seq FROM stream").fetchall() == [(0,)]
            assert db.execute("SELECT count(*) FROM requests").fetchone() == (0,)
    print(f"Empty SQLite • all {sum(len(t['expectations']) for t in catalog)} inputs match the catalog • compiler, drafts, active and preview aligned")


def verify_execution(api, key, workspace):
    # A new factory has no private simulator. Forecast the same batch and
    # drive production via ordinary receipts with the system clock.
    result = api(key+"/forecast", dict(expected=1, seq=0, scenario=workspace["scenario"]))
    assert result["baseline"]["elapsed_ms"] == workspace["status"]["time_ms"]
    assert result["baseline"]["events"] == workspace["status"]["seq"]
    assert result["gain_ms"] == 0 and not api(key+"/live", dict(query="status"))["seq"]

    def command(*args, reject=False):
        return api(key+"/live", dict(id="-".join(map(str, args)), revision=1, command=args), reject)
    command("receive", "RAW-1", "BAR", 4)
    command("order", "WO-1", "AXLE", 2, 10, 4102444800000)
    for _ in range(12):
        state = api(key+"/live", dict(query="status"))
        if state["fulfilled"]:
            break
        current = state["runs"][0]
        token = current["token"]
        if current["state"] == "inspecting":
            command("report", token, 1, 0, 0, reject=True)
            assert state == api(key+"/live", dict(query="status"))
            command("reading", token, "Defects", 1, 0, "件", current["machine"], current["worker"], 0, "Q"+str(token), "-")
            command("quality", token, current["worker"], "accept", "合格", "Q"+str(token))
        else:
            command("finish-work", token)
    assert state["fulfilled"] and state["serial"] == 2
    job = api(key+"/live", dict(query="job-response", job="WO-1"))["job"]
    assert job["good"] == len(job["decisions"]) == len(job["measurements"]) == 2
    assert len(job["resource_actuals"]) == 6
    assert all(a["certificate"] and a["physical"] for a in job["resource_actuals"])
    return api(key+"/live", dict(query="result"))


def verify_contract(api, key, w):
    provenance = w["project"]["derivation"]
    assert "shaft" in provenance["routeSource"] and "sleeve" not in provenance["routeSource"]
    assert w["source"].count('"station"') == 3
    src = api(key+"/compile", dict(model=dict(w["model"], version=2)))["source"]
    request = dict(source=src, scenario=w["scenario"], expected=1, author="工程", note="升版")
    cut = dict(request, source=src.replace('(need "BAR" 2)', '(need "BAR" 1)'))
    assert cut != request

    def check(path):
        api(path+"/publish", request, reject=True)
        bad = api(path+"/qualify", cut)
        assert not bad["pass"]
        for main in (bad["results"][0], bad["results"][2]):
            assert main["actual"] == main["expected"] and not main["pass"]
            assert main["checks"][0] == dict(metric="consumed", key="BAR", expected=4, actual=2, **{"pass":False})
        api(path+"/publish", dict(cut, gate=bad["id"], reviewer="验收"), reject=True)
        report = api(path+"/qualify", request)
        assert report["pass"] and [x["id"] for x in report["results"]] == ["main", "hold", "rework"]
        assert [[x["actual"] for x in c["checks"]] for c in report["results"]] == [[4, 2, 2], [0, 1], [4, 3, 3]]
    check(key)
    # Draft scenes and their assertions are editable. Restore the frozen
    # contract from the route and parameters, even when scenes are missing.
    pkg = dict(name="独立导入", source=w["source"], selected="main", derivation=provenance,
               cases=[dict(w["project"]["cases"][0], checks=[], expect=None)])
    api("", dict(pkg, asset="smt"), reject=True)
    api("", dict(pkg, derivation=dict(provenance, usage=1)), reject=True)
    imported = "/" + api("", pkg)["id"]
    assert api(imported+"/workspace")["project"]["derivation"] == provenance
    check(imported)


def exercise(directory):
    with studio(directory, None) as api:
        verify_catalog(api, directory)
        p = api("/default/routes")
        assert [r["id"] for r in p["routes"]] == ["shaft", "sleeve"]
        assert p["routes"][0]["steps"][1] == dict(id="inspect", resource="QA", duration=6000, capacity=1)
        assert p["routes"][1]["steps"][1]["duration"] == 3000
        api("/smt/routes", reject=True)
        spec = dict(project="default", expected=p["generation"], route="shaft", material="BAR",
                    product="AXLE", usage=2, quantity=2, inspection="last", rework="turn", limit=1)
        body = dict(name="轴件工厂", derive=spec)
        count = len(api("")["projects"])
        for patch in [dict(expected=3), dict(material="AXLE"), dict(route="no"), dict(usage=0),
                      dict(rework="inspect"), dict(quantity=-1), dict(inspection="unknown")]:
            api("", dict(body, derive={**spec, **patch}), reject=True)
        api("", dict(body, copy="smt"), reject=True)
        assert len(api("")["projects"]) == count
        trial = api("/default/derive", body)
        assert trial["status"]["serial"] == 2 and trial["status"]["fulfilled"]
        assert len(api("")["projects"]) == count and not api("/default/runs")["runs"]
        key = "/" + api("", body)["id"]
        w = api(key+"/workspace")
        assert w["status"] == trial["status"] and w["events"] == trial["events"]
        assert w["schema"] == api("/smt/metamodel") == api("/factory/metamodel")
        assert w["project"]["derivation"]["project"] == "default"
        assert w["project"]["derivation"]["route"] == "shaft"
        assert [(op["op"], op["cycle"]) for op in w["status"]["ir"]] == [
            ("turn", 10000), ("inspect", 6000), ("包装", 1000)]
        assert all(op["control"] and op["semantic"] for op in w["status"]["ir"])
        assert w["status"]["operations"]["jobs"][0]["phase"] == "completed"
        assert sum(e["event"][4] for e in w["events"] if e["event"][0] == "consumed") == 4
        assert api(key+"/compile", dict(model=w["model"]))["source"] == w["source"]
        assert api(key+"/live", dict(query="status"))["seq"] == 0
        assert not api(key+"/runs")["runs"]
        assert api(key+"/active")["source"] == w["source"]
        cases = w["project"]["cases"]
        for c in cases:
            run = api(key+"/simulate", dict(source=w["source"], scenario=c["scenario"], selected=c["id"]))
            if c["id"] == "hold":
                assert not run["status"]["fulfilled"] and run["status"]["runs"][0]["state"] == "inspecting"
            if c["id"] == "rework":
                assert run["status"]["reworked"] == 1 and run["status"]["serial"] == 2
                assert sum(e["event"][4] for e in run["events"] if e["event"][0] == "consumed") == 4
        assert [c["id"] for c in cases] == ["main", "hold", "rework"]
        verify_contract(api, key, w)
        assert api("/default/routes") == p
        copy = "/" + api("", dict(copy=key[1:], name="车间生产验证"))["id"]
        live = verify_execution(api, copy, w)
        # A manual signal or exceptional path must not silently disappear.
        review = dict(spec, project="review", route="轴件", rework="车削")
        api("", dict(name="复核", derive=review), reject=True)
        trial = api("/review/derive", dict(name="复核", derive=dict(review, normalOnly=True)))
        assert trial["status"]["fulfilled"] and trial["status"]["ir"][1]["rework"] == "车削"
        api("/retest/derive", dict(name="复核", derive=dict(review, normalOnly=True)), reject=True)
        # A saved custom route with non-unit capacity and a quoted name.
        script = '(scenario (at 0 "x" (release "O" "R")))'
        original = api("", dict(name="车间", source='(plant "P" 7 (resource "C" 2) (route "R" (step "包装" "C" 21)))',
                                selected="x", cases=[dict(id="x", title="X", scenario=script)]))["id"]
        single = dict(spec, project=original, route="R", rework="", limit=0, inspection="append")
        new = api("", dict(name='工厂 "B"', derive=single))["id"]
        result = api(f"/{new}/workspace")
        assert [op["op"] for op in result["status"]["ir"]] == ["包装", "终检", "包装-2"]
        first = [e["event"] for e in result["events"] if e["event"][0] == "dispatched" and e["time_ms"] == 0]
        assert len(first) == len({e[4] for e in first}) == 2
        assert api(f"/{original}/rename", dict(expected=0, name="已改名"))["ok"]
        api("", dict(name="过期", derive=single), reject=True)
    with studio(directory, None) as api:
        assert api(key+"/workspace")["project"]["derivation"] == w["project"]["derivation"]
        assert api(key+"/runs/"+run["id"])["events"] == run["events"]
        assert not api("/default/runs")["runs"]
        assert api(copy+"/live", dict(query="result")) == live
        assert api(copy+"/releases/1")["events"] == live["events"]
        assert api(key+"/live", dict(query="status"))["seq"] == 0
    print("P3/P4/P22 route to factory, provenance, generation, scope, capacity, QA, simulation and replay passed")


if __name__ == "__main__":
    os.environ.update(STUDIO_MODEL="examples/plant.scm", STUDIO_SCENARIO="examples/shift.scm")
    with TemporaryDirectory() as root:
        exercise(root)
