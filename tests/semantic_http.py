"""Exercise factory semantics through Studio, including disk replay after restart."""
import json
import subprocess
from contextlib import contextmanager
from copy import deepcopy
from itertools import zip_longest
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from factory import check, common, EXAMPLES


@contextmanager
def studio(directory, project="factory"):
    with subprocess.Popen(["./bin/studio", "0", "0", directory], stdout=subprocess.PIPE) as process:
        try:
            ready = process.stdout.readline()
            assert ready, "Studio exited before opening the HTTP port"
            port = json.loads(ready)["port"]
            origin = f"http://127.0.0.1:{port}/api/projects" + (f"/{project}/" if project else "")
            client = build_opener(ProxyHandler({}))

            def call(path, payload=None, reject=False):
                body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
                request = Request(origin + path, data=body, headers={"Content-Type": "application/json"})
                try:
                    # The reference factory runs its entire catalog in this
                    # request, including on a candidate later rejected for WIP.
                    catalog = (project == "factory" and path == "publish") or path == "factory/publish"
                    with client.open(request, timeout=90 if catalog else 30) as response:
                        data = json.load(response)
                except HTTPError as error:
                    with error:
                        data = json.load(error)
                    assert reject and error.code == 400, (path, error.code, data)
                else:
                    assert not reject, (path, "unexpected success")
                assert data["ok"] != reject, (path, data.get("error"))
                return data

            yield call
        finally:
            process.terminate()


def audit(result, compiled):
    assert result["manifest"] == compiled["manifest"] and result["ir"] == compiled["ir"]
    dispatches = [r for r in result["events"] if r["event"][0] == "dispatched"]
    expected = []
    definitions = {(item["recipe"], item["op"]): item["semantic"] for item in compiled["ir"]}
    assert len(definitions) == 25 and all(definitions.values())
    for row in dispatches:
        _, lot, token, op, machine, _, _, worker, _, _, recipe = row["event"]
        accepted = {c["asset"] for c in definitions[recipe, op]["candidates"] if c["accepted"]}
        assert machine in accepted and worker in accepted, row
        if (recipe, op) == ("法兰-A", "钻孔"):
            assert machine in {"MC-1", "MC-2"} and worker in {"P03", "P04", "P05"}
        expected.append(dict(seq=row["seq"], time_ms=row["time_ms"], token=token,
                             lot=lot, recipe=recipe, op=op, machine=machine, worker=worker))
    verification = result["verification"]
    assert verification["checked"] == len(dispatches)
    assert verification["bound"] == len(expected)
    assert verification["evidence"] == expected


def scenarios(api, workspace, compiled):
    cases = workspace["project"]["cases"]
    catalog = json.loads((EXAMPLES.parent / "catalog.json").read_text())
    expected = next(t["expectations"] for t in catalog["factories"] if t["id"] == "factory")
    assert [c["id"] for c in cases] == [e[0] for e in expected]
    # A controlled operation cannot silently fall back to pool eligibility.
    unbound = deepcopy(compiled["model"])
    drill, = [s for r in unbound["recipes"] for s in r["steps"] if s["id"] == "钻孔"]
    drill["bindings"] = []
    api("compile", {"model": unbound}, reject=True)
    # An equivalent classification may change the IR, but must keep every
    # event, interruption and frame, even across an independent restart.
    renamed = compiled["source"].replace("mfg:PrecisionDrilling", "mfg:FineDrilling")
    control_model = api("compile", {"source": renamed})
    assert control_model["ir"] != compiled["ir"]
    base = fault = None
    saved = set()
    for number, case in enumerate(cases, 1):
        run = api("simulate", dict(source=compiled["source"], scenario=case["scenario"], selected=case["id"]))
        assert run["scene"] == case["title"] and run["model"] == compiled["model"]
        result = dict(run["status"], events=run["events"], model=run["model"])
        audit(result, compiled)
        control = api("preview", dict(source=control_model["source"], scenario=case["scenario"]))
        assert control["status"]["verification"] == result["verification"]
        for key in ("events", "frames"):
            if control[key] != run[key]:
                mismatch = next((i, a, b) for i, (a, b) in enumerate(zip_longest(control[key], run[key])) if a != b)
                raise AssertionError((case["id"], key, mismatch))
        common(result)
        assert [case["id"], result["fulfilled"], result["serial"], result["reworked"], result["scrap"]] == expected[number - 1]
        if case["id"].startswith("S"):
            check(number, result, base)
        if number == 1:
            base = result
            for key in ("events", "frames", "status"):
                assert workspace[key] == run[key]
        if number == 4:
            fault = run
        assert run == api("runs/" + run["id"]), case["id"]
        saved.add(run["id"])
    assert len(saved) == len(expected) and saved == {r["id"] for r in api("runs")["runs"]}
    assert fault is not None
    return fault


def compare(api, baseline):
    # Check the reported first differences against actual previews, including
    # a tighter tolerance that changes the IR while leaving all events intact.
    for field in ("same", "tolerance", "cycle"):
        model = deepcopy(baseline["model"])
        step, = [s for r in model["recipes"] for s in r["steps"] if s["id"] == "钻孔"]
        if field == "cycle":
            step["cycle"] += 1000
        if field == "tolerance":
            step["bindings"][0]["tolerance"] = 15
        candidate = api("compile", {"model": model})
        payload = dict(source=candidate["source"], scenario=baseline["scenario"])
        diff = api("validate", dict(payload, baseline=baseline["source"]))
        preview = api("preview", payload)
        for key, left, right in [
            ("first_ir", baseline["status"]["ir"], candidate["ir"]),
            ("first_event", baseline["events"], preview["events"]),
            ("first_frame", baseline["frames"], preview["frames"]),
        ]:
            first = next((dict(before=a, after=b) for a, b in zip_longest(left, right) if a != b), None)
            assert (first is not None) == (field == "cycle" or (field == "tolerance" and key == "first_ir"))
            assert diff[key] == first, (field, key)


def publish(api, baseline):
    active = api("active")
    model = dict(baseline["model"], version=baseline["model"]["version"] + 1)
    valid = api("compile", {"model": model})
    drill = next(line for line in valid["source"].splitlines() if '(op "钻孔"' in line)
    assert '(require "加工中心")' in drill
    wrong = valid["source"].replace(drill, drill.replace('"加工中心"', '"包装"'))
    body = dict(expected=active["revision"], scenario=baseline["scenario"], note="钻孔能力复核")
    error = api("publish", dict(body, source=wrong), reject=True)["error"]
    assert all(term in error for term in ("法兰-A", "钻孔", "包装")), error
    assert active == api("active")
    assert api("publish", dict(body, source=valid["source"]))["revision"] == 2
    assert api("active")["manifest"] == valid["manifest"]
    return valid


def execute(api, compiled):
    request = dict(id="order", revision=2, command=["order", "LIVE", "FLANGE", 1, 10, 4102444800000])
    receipt = api("live", request)
    for operation in ("钢板下料", "铣端面", "钻孔", "法兰终检"):
        dispatch, = receipt["dispatches"]
        assert dispatch[2] == operation and dispatch[5] == 1
        token = dispatch[1]
        commands = []
        if operation in ("铣端面", "钻孔"):
            commands.extend([["ack", token], ["begin-work", token]])
        commands.append(["finish-work", token])
        if operation == "法兰终检":
            commands.extend([["reading", token, "HoleDiameter", 1, 10000, "um", "CMM-1", "P08", 0, "QC-1", "-"],
                             ["quality", token, "P08", "accept", "检验合格", "QC-1"]])
        for command in commands:
            request = dict(id=f"{command[0]}-{token}", revision=2, command=command)
            receipt = api("live", request)
    assert not receipt["dispatches"]
    result = api("live", {"query": "result"})
    assert result["mode"] == "live" and result["fulfilled"] and result["verification"]["bound"] == 4
    audit(result, compiled)
    archive = api("releases/2")
    assert archive["events"] == result["events"] and archive["model"] == result["model"]
    audit(dict(archive["status"], events=archive["events"]), compiled)
    assert archive["status"] == {k: result[k] for k in archive["status"]}
    return request, result, archive


def verify(directory):
    with studio(directory) as api:
        workspace = api("workspace")
        compiled = api("compile", {"source": workspace["source"]})
        assert compiled["model"] == workspace["model"]
        assert compiled == api("compile", {"model": compiled["model"]})
        fault = scenarios(api, workspace, compiled)
        compare(api, fault)
        released = publish(api, fault)
        request, result, archive = execute(api, released)
        # Even if the sample still passes, changing an already used
        # standard must not silently reinterpret its original measurement.
        revised = deepcopy(released["model"])
        revised["version"] += 1
        hole, = [s for s in revised["executions"][0]["standards"] if s["id"] == "HoleDiameter"]
        hole["lower"] -= 10
        changed = api("compile", {"model": revised})
        reject = api("publish", dict(expected=2, scenario=fault["scenario"], source=changed["source"],
                                     note="试改已使用的孔径规范"), reject=True)
        assert "检验规范" in reject["error"] and api("active")["revision"] == 2
        assert api("live", {"query": "result"}) == result
    with studio(directory) as api:
        assert api("live", request)["duplicate"]
        assert api("live", {"query": "result"}) == result
        assert api("releases/2") == archive
        assert api("runs/" + fault["id"]) == fault
        assert api("workspace")["status"] == workspace["status"]


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        verify(tmp)
    print("Studio HTTP: factory catalog, binding guards and event/frame parity, replay, semantic comparison, release guards and live restart passed")
