"""Studio tenant boundaries, persistent drafts and actual verified replay."""
import json
import sqlite3
import subprocess
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener


@contextmanager
def studio(path):
    with subprocess.Popen(["./bin/studio", "0", "0", path], stdout=subprocess.PIPE) as proc:
        try:
            port = json.loads(proc.stdout.readline())["port"]
            client = build_opener(ProxyHandler({}))

            def call(path, body=None, reject=False):
                req = Request(f"http://127.0.0.1:{port}/api/projects" + ("/" + path if path else ""),
                              data=None if body is None else json.dumps(body).encode(),
                              headers={"Content-Type": "application/json"})
                try:
                    # Factory copies inherit the complete acceptance suite.
                    # Both publish and rollback can execute it synchronously.
                    release = path.endswith(("/publish", "/rollback"))
                    with client.open(req, timeout=90 if release else 15) as response:
                        data = json.load(response)
                except HTTPError as ex:
                    data = json.load(ex)
                assert data["ok"] != reject, (path, data.get("error", "unexpected success"))
                return data
            yield call
        finally:
            proc.terminate()


# Two real releases on the same schema. Corruption of the first must
# invalidate only that historical release, even after restarting Studio.
with TemporaryDirectory() as directory:
    folder = Path(directory) / "project-factory"
    with studio(directory) as api:
        w = api("factory/workspace")
        receipt = dict(id="in", command=["receive", "CU-02", "TUBE", 21], revision=1)
        assert not api("factory/live", receipt)["duplicate"]
        history = api("factory/releases/1")
        assert history["events"][0]["event"] == ["supplied", "CU-02", "TUBE", 21]
        assert api("factory/active")["manifest"] == history["manifest"]
        next_model = dict(w["model"], version=w["model"]["version"] + 1)
        source = api("factory/compile", {"model": next_model})["source"]
        publish = dict(expected=1, note="更新工厂版本", source=source, scenario=w["scenario"])
        latest, prior = api("factory/publish", publish)["releases"]
        proof = latest["evidence"]["qualification"]
        assert [r["id"] for r in proof["results"]] == [c["id"] for c in w["project"]["cases"]]
        assert proof["pass"] and all(r["pass"] for r in proof["results"])
        assert prior["manifest"] == history["manifest"]
        assert latest["manifest"]["metamodel"] == history["schema"]["version"] == 21
        assert latest["carried_through_seq"] == 1
        assert api("factory/releases/2")["events"] == history["events"]
        assert api("factory/live", dict(receipt, revision=2))["duplicate"]
    with sqlite3.connect(folder / "releases.db") as db:
        db.execute("DROP TRIGGER immutable_update")
        db.execute("UPDATE releases SET semantics=replace(semantics,'2147483647','2147483646') "
                   "WHERE revision=1")
    with studio(directory) as api:
        assert api("factory/active")["manifest"] == latest["manifest"]
        # A damaged older release must stay unavailable without making a
        # newer, valid release inaccessible via the list or the publish reply.
        assert api("factory/releases")["releases"][0]["manifest"] == latest["manifest"]
        api("factory/releases/1", reject=True)
        api("factory/rollback", dict(expected=2, target=1, note="历史清单已损坏"), reject=True)


with TemporaryDirectory() as directory:
    with studio(directory) as api:
        projects = api("")["projects"]
        assert [p["id"] for p in projects] == ["default", "review", "retest", "factory", "smt"]
        assert all(p["runs"] == 0 for p in projects)
        assert not api("default/runs")["runs"]
        assert not api("review/runs")["runs"]
        assert api("review/workspace")["status"]["time_ms"] == 29000
        assert api("retest/workspace")["status"]["time_ms"] == 19000
        scrap = dict(source='(plant "x" 1 (resource "M" 1) (route "R" (step "go" "M" 10)'
                            ' (flow "go" "complete" "@scrap")))',
                     scenario='(scenario (at 0 "release" (release "X" "R")))')
        report = api("default/validate", scrap)["candidate"]
        assert report["scrapped"] == 1 and not report["publishable"]
        api("default/publish", dict(scrap, expected=1, note="全部报废"), reject=True)
        api("missing/active", reject=True)
        w = api("factory/workspace")
        assert w["schema"] == api("factory/metamodel") and w["schema"]["name"] == "factory"
        assert w["frames"][-1]["serial"] == w["status"]["serial"] == 100
        assert any(0 < f["serial"] < 100 for f in w["frames"])
        assert api("factory/compile", {"model": w["model"]})["source"] == w["source"]
        new = api("", {"copy": "factory", "name": "验收工厂"})["id"]
        api("", {"copy": "factory", "name": "验收工厂"}, reject=True)
        api(new+"/rename", dict(expected=0, name="厂二"))
        short = w["project"]["cases"][2]
        draft = dict(expected=1, source=w["source"], scenario=short["scenario"], selected="S03")
        updated = api(new+"/draft", draft)
        assert updated["status"]["serial"] == 99
        api(new+"/draft", draft, reject=True)
        api(new+"/draft", dict(draft, expected=2, source="(plant bad)"), reject=True)
        assert api(new+"/workspace")["project"]["generation"] == 2
        api(new+"/compile", {"model": api("default/workspace")["model"]}, reject=True)
        run = api(new+"/simulate", draft)
        assert run["frames"] == updated["frames"] and run["scene"].startswith("S03")
        api("factory/runs/"+run["id"], reject=True)
        assert not api("factory/runs")["runs"]
        assert api(new+"/runs/"+run["id"])["events"] == run["events"]
        package = dict(format="o2mes-project/2", source=w["source"], asset=w["project"]["asset"],
                       name="导入测试", cases=[short], selected=short["id"])
        imported = api("", package)["id"]
        imported_view = api(imported+"/workspace")
        assert imported_view["model"] == w["model"]
        assert imported_view["project"]["cases"] == [short] and imported_view["status"]["serial"] == 99
        api("", dict(package, name="重复标题", cases=[short, dict(short, id="x")]), reject=True)
        api('', dict(name='旧入口', template='smt'), reject=True)
        for patch in (dict(application={}), dict(format="o2mes-project/1"), dict(copy="factory")):
            api("", dict(package, name="无效导入", **patch), reject=True)
        active = api(new+"/active")
        assert active["revision"] == 1
        assert active.get("manifest"), "factory releases must expose the bound manifest"
        initial = active["manifest"]
        assert initial["model"] == 3 and initial["metamodel"] == 21
        assert initial["ontology"] == "mfg" and initial["ontology_version"] == 2
        assert all(initial[k] for k in ("rules", "compiler", "runtime", "digest"))
        assert api("factory/active")["revision"] == 1
        supply = dict(id="incoming", command=["receive", "CU-02", "TUBE", 21], revision=1)
        assert not api(new+"/live", supply)["duplicate"]
        assert api("factory/live", {"query": "status"})["seq"] == 0
        assert api("default/live", {"query": "status"})["seq"] == 0
        model = dict(w["model"], version=initial["model"] + 1)
        source = api(new+"/compile", {"model": model})["source"]
        publish = dict(source=source, scenario=w["scenario"], expected=1, note="验证库存承接")
        revised_stock=source.replace('"STEEL" 60)', '"STEEL" 61)')
        assert source != revised_stock
        rejection = api(new+"/publish", dict(publish, source=revised_stock), reject=True)
        # Shifting the steel lot boundary changes the recall footprint.
        # This is now detected by the frozen suite before the ledger check.
        assert "S18" in rejection["error"], rejection
        revised_stock = source.replace('"BOLT" 880)', '"BOLT" 881)')
        assert source != revised_stock
        rejection = api(new+"/publish", dict(publish, source=revised_stock), reject=True)
        assert "期初库存" in rejection["error"], rejection
        assert api(new+"/active")["revision"] == 1
        assert api(new+"/live", supply)["duplicate"]
        api(new+"/publish", dict(publish, scenario=draft["scenario"]), reject=True)
        changed = api(new+"/publish", publish)
        assert changed["revision"] == 2
        current, first = changed["releases"]
        assert [r["id"] for r in current["evidence"]["qualification"]["results"]] == [
            c["id"] for c in w["project"]["cases"]]
        assert current["manifest"]["digest"] != initial["digest"]
        assert first["manifest"] == initial
        assert current["carried_through_seq"] == 1
        api(new+"/live", supply, reject=True)
        assert api(new+"/live", dict(supply, revision=2))["duplicate"]
        archived = api(new+"/releases/1")
        assert archived["events"][0]["event"][0] == "supplied"
        assert archived["manifest"] == initial
        assert api(new+"/rollback", dict(expected=2, target=1, note="恢复"))["revision"] == 3
        assert api(new+"/live", dict(supply, revision=3))["duplicate"]
        assert api(new+"/live", dict(id="o", revision=3, command=["order","A","FLANGE",1,5,4102444800000]))["dispatches"]
        api(new+"/publish", dict(publish,expected=3,source=api(new+"/compile", {"model": dict(model, version=model["version"] + 1)})["source"]), reject=True)
        assert api("factory/active")["revision"] == 1
        assert api("review/live", dict(id="o", revision=1, command=["release","A","轴件"]))["dispatches"]
        assert api("retest/live", {"query":"status"})["seq"] == 0
    with studio(directory) as api:
        assert api(new+"/workspace")["status"]["serial"] == 99
        assert api(new+"/live", {"query":"status"})["runs"][0]["qty"] == 1
        assert api(new+"/active")["manifest"] == initial
        assert api(new+"/releases/1")["manifest"] == initial
        assert api(new+"/runs/"+run["id"])["frames"] == run["frames"]
        assert api("review/live", {"query":"status"})["seq"] == 2
        assert api("factory/workspace")["status"]["serial"] == 100
    # Even if the command history still replays, the catalog must agree
    # with the original IR and interpreter contract stored in the journal.
    with sqlite3.connect(Path(directory) / ("project-" + new) / "releases.db") as db:
        db.execute("DROP TRIGGER immutable_update")
        assert db.execute("UPDATE releases SET semantics=replace(semantics,?,'unknown-runtime') "
                          "WHERE revision=3", (initial["runtime"],)).rowcount == 1
    with studio(directory) as api:
        api(new+"/active", reject=True)
print("Studio projects: clean startup, isolation, stale writes, versions, inventory, WIP and replay passed")
