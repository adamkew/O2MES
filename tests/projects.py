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
                    with client.open(req, timeout=15) as response:
                        data = json.load(response)
                except HTTPError as ex:
                    data = json.load(ex)
                assert data["ok"] != reject, (path, data.get("error", "unexpected success"))
                return data
            yield call
        finally:
            proc.terminate()


with TemporaryDirectory() as directory:
    with sqlite3.connect(Path(directory) / "studio-index.db") as db:
        db.execute("CREATE TABLE runs(id TEXT PRIMARY KEY, name TEXT, created_ms INTEGER, time_ms INTEGER,"
                   "seq INTEGER,source TEXT,scenario TEXT)")
        db.execute("INSERT INTO runs VALUES ('old','original',1,2,3,'source','script')")
    with studio(directory) as api:
        assert [p["id"] for p in api("")["projects"]] == ["default", "review", "retest", "factory"]
        assert api("default/runs")["runs"][0]["id"] == "old"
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
        imported = api("", {**w["project"], "name": "导入测试"})["id"]
        assert api(imported+"/workspace")["model"] == w["model"]
        api("", {**w["project"], "name": "重复标题", "cases": [short,dict(short,id="x")],
                 "selected":short["id"]}, reject=True)
        assert api(new+"/active")["revision"] == 1
        assert api("factory/active")["revision"] == 1
        supply = dict(id="incoming", command=["receive", "CU-02", "TUBE", 21], revision=1)
        assert not api(new+"/live", supply)["duplicate"]
        assert api("factory/live", {"query": "status"})["seq"] == 0
        assert api("default/live", {"query": "status"})["seq"] == 0
        model = dict(w["model"], version=3)
        source = api(new+"/compile", {"model": model})["source"]
        publish = dict(source=source, scenario=w["scenario"], expected=1, note="兼容验证")
        revised_stock=source.replace('"STEEL" 60)', '"STEEL" 61)')
        assert source != revised_stock
        rejection = api(new+"/publish", dict(publish, source=revised_stock), reject=True)
        assert "期初库存" in rejection["error"], rejection
        assert api(new+"/active")["revision"] == 1
        assert api(new+"/live", supply)["duplicate"]
        api(new+"/publish", dict(publish, scenario=draft["scenario"]), reject=True)
        assert api(new+"/publish", publish)["revision"] == 2
        api(new+"/live", supply, reject=True)
        assert api(new+"/live", dict(supply, revision=2))["duplicate"]
        assert api(new+"/releases/1")["events"][0]["event"][0] == "supplied"
        assert api(new+"/rollback", dict(expected=2, target=1, note="恢复"))["revision"] == 3
        assert api(new+"/live", dict(supply, revision=3))["duplicate"]
        assert api(new+"/live", dict(id="o", revision=3, command=["order","A","FLANGE",1,5,4102444800000]))["dispatches"]
        api(new+"/publish", dict(publish,expected=3,source=source.replace('工厂" 3','工厂" 4')), reject=True)
        assert api("factory/active")["revision"] == 1
        assert api("review/live", dict(id="o", command=["release","A","轴件"]))["dispatches"]
        assert api("retest/live", {"query":"status"})["seq"] == 0
    with studio(directory) as api:
        assert api(new+"/workspace")["status"]["serial"] == 99
        assert api(new+"/live", {"query":"status"})["runs"][0]["qty"] == 1
        assert api(new+"/runs/"+run["id"])["frames"] == run["frames"]
        assert api("review/live", {"query":"status"})["seq"] == 2
        assert api("factory/workspace")["status"]["serial"] == 100
print("Studio projects: migration, isolation, stale writes, versions, inventory, WIP and replay passed")
