"""Real Studio, real gateway and local SQLite, without a PLC or ERP."""
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from gateway import ACCOUNTS, GATE, SECRETS, SMT, child, request


def call(port, actor, path, body=None, code=200):
    status, data = request(port, path, body, actor)
    assert status == code, (path, status, data.get("error"))
    return data


def backup(*args, ok=True):
    p = subprocess.run([sys.executable, "-B", "scripts/studio_backup.py", *args],
                       capture_output=True, timeout=30)
    assert (p.returncode == 0) == ok, p.stderr
    return json.loads(p.stdout) if ok else p.stderr


def refuses_start(*args, env=None):
    with subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
        try:
            output, errors = process.communicate(timeout=20)
            assert process.returncode and not output and errors, (output, errors)
        finally:
            if process.poll() is None:
                process.terminate()


def derived_site(port, start_gateway):
    def studio(path, data=None, code=200):
        return call(port, "service", "/api/projects" + path, data, code)

    route = studio("/review/workspace")
    proposal = dict(expected=0, author="author", source=route["source"], scenario=route["scenario"], note="路线直接投产")
    assert "工厂模型" in studio("/review/qualify", proposal, 400)["error"]
    spec = dict(project="review", expected=0, route="轴件", material="BAR", product="AXLE",
                usage=1, quantity=2, inspection="last", normalOnly=True)
    key = studio("", dict(name="路线首发验证", derive=spec))["id"]
    path = "/" + key
    w = studio(path + "/workspace")
    trace = w["project"]["derivation"]
    assert [(m["source"], m["operation"], m["kind"]) for m in trace["mapping"]] == [
        ("车削", "车削", "run"), ("尺寸检测", "尺寸检测", "test")]
    assert [x.get("event") for x in trace["losses"]] == [None, "fail", "返修", "特采放行", "报废"]
    proposal.update(source=w["source"], scenario=w["scenario"], note="核验现场映射")
    assert "试制企业" in studio(path + "/qualify", dict(proposal, siteConfirmation="CHECK-1"), 400)["error"]
    model = w["model"]
    site, = model["operations"]
    site["enterprise"] = "验收一厂"
    for place in model["places"]:
        place["id"] = place["id"].replace("工位-M", "ST-M")
    for asset in model["assets"]:
        asset["place"] = asset["place"].replace("工位-M", "ST-M")
    for machine in site["physicalAssets"]:
        machine["serial"] = "SER-" + machine["equipment"]
    for employee in site["people"]:
        employee["id"] = "EMP-" + employee["id"]
    for cert in site["certificates"]:
        cert["id"] = "AUTH-" + cert["id"]
        cert["person"] = "EMP-" + cert["person"]
    proposal["source"] = studio(path + "/compile", dict(model=model))["source"]
    assert "siteConfirmation" in studio(path + "/qualify", proposal, 400)["error"]
    with start_gateway(key) as gate:
        proposal["siteConfirmation"] = "CHECK-1"
        verified = call(gate, "author", "/qualify", proposal)
        proof = verified["siteReview"]
        assert verified["pass"] and proof["losses"] == trace["losses"] and len(proof["stations"]) == 3
        approved = dict(proposal, reviewer="reviewer", gate=verified["id"])
        call(gate, "reviewer", "/publish", dict(approved, siteConfirmation="OTHER"), 403)
        assert call(gate, "reviewer", "/publish", approved)["revision"] == 1


def run(base):
    src, gateway, users = base / "studio", base / "gateway.db", base / "users.json"
    people = {actor: dict(spec, token_sha256=sha256(SECRETS[actor].encode()).hexdigest())
              for actor, spec in ACCOUNTS.items()}
    users.write_text(json.dumps(people))
    SECRETS["service"] = secrets.token_hex(32)
    os.environ.update(O2MES_PRODUCTION="1", O2MES_GATEWAY_SECRET=SECRETS["service"])
    for user in ("service", "author", "reviewer"):
        (base / f"{user}.token").write_text(SECRETS[user])
    studio = ["./bin/studio", "0", "0", src]
    scene = (SMT / "E01.scm").read_text()
    model = (SMT / "electronics.scm").read_text().replace('"confirmed" 5000)', '"confirmed" 500)')
    package = base / "project.json"
    package.write_text(json.dumps(dict(format="o2mes-project/1", source=model, name="现场首发",
                                       selected="first", cases=[dict(id="first", title="首发", scenario=scene)])))

    def commission(action, user, port, *args):
        return json.loads(subprocess.check_output([
            sys.executable, "-B", "scripts/commission.py", action, package, "--port", str(port),
            "--token-file", base / f"{user}.token", *args], timeout=130))

    def gateway_args(port, directory=src, ledger=gateway, key=None):
        return [GATE, "--port", "0", "--config", users, "--project", key or project, "--db", ledger,
                "--interval", "0", "--studio-dir", directory, "--studio", f"http://127.0.0.1:{port}"]

    # An occupied TCP port must not interfere with production startup.
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        reserved.listen()
        with child("./bin/studio", "0", str(reserved.getsockname()[1]), src) as port:
            call(port, None, "/api/projects", code=403)
            call(port, "planner", "/api/projects", code=403)
            derived_site(port, lambda key: child(*gateway_args(port, ledger=base / "derived.db", key=key)))
            project = commission("import", "service", port)["id"]
            path = f"/api/projects/{project}/"
            initial = call(port, "service", path + "releases")
            assert initial["revision"] == 0 and initial["releases"] == [] and initial["production"]
            # Even an authenticated service must not reach local lab sessions.
            call(port, "service", "/api/shadow", code=400)
            for tool in ("shadow", "validation"):
                assert call(port, "service", path + tool, {}, 400)["error"] == "unknown API"
            call(port, "service", path + "active", code=400)
            call(port, "service", path + "live", dict(query="status"), 400)
            change = dict(expected=0, author="author", source=model, scenario=scene, note="批准投产")
            call(port, "service", path + "publish", change, 400)
            with child(*gateway_args(port)) as gate:
                params = ["--project", project, "--expected", "0", "--note", change["note"]]
                qa = commission("qualify", "author", gate, *params)
                assert qa["pass"] and qa["approval"] and len(qa["results"]) == 1
                signed = dict(change, gate=qa["id"], reviewer="reviewer")
                call(gate, "author", "/publish", signed, 403)
                assert commission("publish", "reviewer", gate, *params, "--gate", qa["id"])["revision"] == 1
                call(port, "service", path + "live", dict(id="bypass", revision=1, command=["tick"]), 400)
                job = dict(id="new", revision=1, schedule="ERP", job="FIELD", sku="CTRL-1",
                           unit="台", quantity=12, priority=10, release_ms=0, due_ms=4102444800000,
                           recipe="BOX-A")
                call(gate, "ERP", "/erp", job)
                call(gate, "E4", "/scan", dict(id="receive", revision=1, barcode="RECEIVE|REEL-C|MCU|4"))
                call(gate, "planner", "/scan", dict(id="start", revision=1, barcode="START|FIELD"))
                folder = src / ("project-" + project)
                with closing(sqlite3.connect(src / "studio-index.db")) as db:
                    journal, = db.execute("SELECT journal FROM commissions WHERE project=?", (project,)).fetchone()
                # Check SQLite directly, without HTTP status polling or any
                # other Studio command that could advance the domain clock.
                with closing(sqlite3.connect(folder / journal)) as db:
                    end = time.monotonic() + 5
                    while not db.execute("SELECT 1 FROM events WHERE kind='uncertain'").fetchone():
                        assert time.monotonic() < end, "deadline did not trigger autonomously"
                        time.sleep(0.1)
                    assert db.execute("SELECT COUNT(*) FROM requests WHERE request_id LIKE '@deadline/%'").fetchone() == (1,)
                row, = call(gate, "audit", "/status")["runs"]
                assert row["state"] == "unknown" and row["cause"] == "timeout"
    manifest = backup("reconcile", src, gateway, "--project", project)
    assert manifest["revision"] == 1 and manifest["journal"] == journal and not manifest["queued"]
    archive, recovered = base / "verified.zip", base / "recovered"
    backup("archive", src, archive)
    backup("restore", archive, recovered)
    assert backup("reconcile", recovered, gateway, "--project", project) == manifest
    with child("./bin/studio", "0", "0", recovered) as port:
        refuses_start(*gateway_args(port, recovered),
                      env=dict(os.environ, O2MES_GATEWAY_SECRET=secrets.token_hex(32)))
        with child("./bin/studio", "0", "0", base / "wrong-site") as wrong:
            refuses_start(*gateway_args(wrong, recovered))
        with child(*gateway_args(port, recovered)) as gate:
            assert call(gate, "audit", "/status")["runs"][0]["state"] == "unknown"
            assert call(gate, "ERP", "/erp", job)["duplicate"]
        stale = base / "stale.db"
        subprocess.run([GATE, "backup", gateway, stale], check=True, capture_output=True)
        with closing(sqlite3.connect(stale)) as db, db:
            db.execute("DELETE FROM inbox WHERE id='new'")
        assert b"missing committed" in backup("reconcile", recovered, stale, "--project", project, ok=False)
        refuses_start(*gateway_args(port, recovered, stale))
    refuses_start(*studio, env=dict(os.environ, O2MES_PRODUCTION="0"))
    shutil.move(folder, base / "unmounted")
    assert b"missing commissioned" in backup("archive", src, base / "bad.zip", ok=False)
    refuses_start(*studio)
    assert not folder.exists()
    print("Production first release, local isolation, autonomous deadline, recovery and missing-data guards passed")


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        run(Path(directory))
