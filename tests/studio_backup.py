"""P25. Recover the Studio directory into a new instance and verify HTTP state."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile

from semantic_http import studio


def backup(action, source, dest, ok=True):
    result = subprocess.run([sys.executable, "scripts/studio_backup.py", action, source, dest],
                            timeout=30, capture_output=True)
    assert (result.returncode == 0) == ok, result.stderr
    return json.loads(result.stdout) if ok else result.stderr


def test(folder):
    src, archive, dest = folder / "old", folder / "archive.zip", folder / "new"
    with studio(src, None) as api:
        assert b"stop Studio" in backup("archive", src, archive, False)
        assert not archive.exists()
        active = api("/review/workspace")
        spec = dict(project="review", expected=0, route="轴件", material="BAR", product="AXLE",
                    usage=2, quantity=2, inspection="last", normalOnly=True)
        key = "/" + api("", dict(name="备份试制", derive=spec))["id"]
        route = api(key+"/workspace")["project"]["derivation"]
        version = dict(active["model"], version=active["model"]["version"] + 1)
        new = api("/review/compile", dict(model=version))["source"]
        release = api("/review/publish", dict(source=new, expected=1, scenario=active["scenario"], note="迁移复验"))
        assert release["revision"] == 2
        workspace = api("/smt/workspace")
        run = api("/smt/simulate", dict(source=workspace["source"], scenario=workspace["scenario"]))
        assert run["status"]["serial"] == 12
        api("/smt/live", dict(id="release", revision=1, command=["order", "LINE", "CTRL-1", 1, 10, 4102444800000]))
        status = api("/smt/live", dict(query="result"))
        app = api("/smt/application")["model"]
        app["entities"][0]["fields"][0]["required"] = True
        api("/smt/application", dict(operation="design", model=app, expected=1))
        record = api("/smt/application", dict(operation="create", expected=2, actor="E1", role="操作员",
                     entity="偏差复核单", id="R1", data={"工单": "LINE", "批次": "L1", "不合格数": 0, "来源": "巡检"}))
        assert len(record["history"]) == 1
        api("/factory/live", dict(id="release", revision=1, command=["receive", "C", "TUBE", 1]))
        other = api("/factory/live", dict(query="result"))
    meta = backup("archive", src, archive)
    assert meta["runs"] == 1 and meta["files"] >= 11
    assert meta == backup("restore", archive, dest)
    backup("restore", archive, dest, False)
    backup("archive", src, archive, False)
    with studio(dest, None) as api:
        assert api(key+"/workspace")["project"]["derivation"] == route
        assert api("/review/releases")["releases"] == release["releases"]
        assert api("/review/releases/1")["revision"] == 1
        assert api("/smt/workspace")["source"] == workspace["source"]
        assert api("/smt/runs/" + run["id"])["events"] == run["events"]
        assert api("/smt/application") == record
        assert api("/smt/live", dict(query="result")) == status
        assert api("/factory/live", dict(query="result")) == other
        assert not api("/factory/application")["records"]
        api("/factory/runs/" + run["id"], reject=True)
    for name in ("path", "tamper"):
        bad = folder / (name + ".zip")
        with zipfile.ZipFile(archive) as source, zipfile.ZipFile(bad, "w") as target:
            for key in source.namelist():
                data = source.read(key)
                target.writestr(key, data + b"!" if name == "tamper" and key == "studio-index.db" else data)
            if name == "path":
                target.writestr("../escape", b"")
        backup("restore", bad, folder / "bad", False)
        assert not (folder / "bad").exists() and not (folder / "escape").exists()
    print("P25 Studio restore: catalog, releases, simulation, WIP, application design and audit, isolation, tamper passed", meta)


if __name__ == "__main__":
    with TemporaryDirectory() as root:
        test(Path(root))
