"""P24–P25. Real Swish Studio and gateway, simulated ERP and unreliable link."""
from contextlib import closing, contextmanager
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import select
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time
from urllib.parse import unquote

GATE = "./bin/gateway"
CELL = Path("tests/fixtures/operations")
SMT = Path("examples/smt")
ACCOUNTS = {
    "E1": dict(role="operator", resource="P", application_roles=["操作员"]),
    "E2": dict(role="inspector", application_roles=["质检员"]),
    "E3": dict(role="maintenance"),
    "QA": dict(role="inspector", resource="QA-1"),
    "assembly": dict(role="operator", resource="OP-1"),
    "lead": dict(role="planner", resource="LEAD-1"),
    "author": dict(role="staff", release=["qualify"]),
    "reviewer": dict(role="staff", release=["publish", "rollback"]),
    "E4": dict(role="warehouse"), "planner": dict(role="planner"),
    "shift-lead": dict(role="leader"), "workshop": dict(role="supervisor"), "plant": dict(role="manager"),
    "machining": dict(role="edge", resource="CNC-01"),
    "wash": dict(role="edge", resource="清洗机"),
    "review": dict(role="planner", resource="林工"),
    "M": dict(role="edge", resource="M"), "Q": dict(role="edge", resource="Q"),
    "P08": dict(role="inspector", resource="P08"),
    **{p: dict(role="operator", resource=p) for p in ("P01", "P02", "P03")},
    **{device: dict(role="edge", resource=device) for device in
       ("SAW-1", "SAW-2", "CNC-1", "CNC-2", "CMM-1", "MC-1", "MC-2")},
    "print": dict(role="edge", resource="PRINT-1"),
    **{device: dict(role="edge", resource=device) for device in
       ("SPI-1", "RW-1", "PNP-1", "PNP-2", "OVEN-1", "AOI-1", "ICT-1", "ASM-1", "FLASH-1", "FCT-1", "PACK-1")},
    "ERP": dict(role="erp"), "audit": dict(role="auditor")}
SECRETS = {name: secrets.token_hex(32) for name in ACCOUNTS}


def request(port, path, data=None, actor=None):
    conn = HTTPConnection("127.0.0.1", port, timeout=30)
    headers = {"Content-Type": "application/json"}
    if actor:
        headers["Authorization"] = "Bearer " + SECRETS[actor]
    try:
        body = None if data is None else json.dumps(data).encode()
        conn.request("GET" if data is None else "POST", path, body, headers)
        res = conn.getresponse()
        return res.status, json.loads(res.read())
    finally:
        conn.close()


@contextmanager
def child(*args):
    with subprocess.Popen(args, stdout=subprocess.PIPE) as process:
        try:
            assert select.select([process.stdout], [], [], 30)[0], "readiness timeout"
            line = process.stdout.readline()
            assert line, f"failed to start {args[0]}"
            yield json.loads(line)["port"]
        finally:
            process.terminate()
            process.wait(timeout=10)


def station_routes(folder):
    common = (GATE, "--port", "0", "--config", folder / "users.json", "--interval", "0")
    with child(*common, "--project", "other", "--db", folder / "other.db") as other, \
            child(*common, "--project", "local", "--db", folder / "local.db",
                  "--station", f"other={other}") as port:
        def visit(path, status, *, auth=False, location=None):
            with closing(HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
                headers = {"Authorization": "Bearer " + SECRETS["plant"]} if auth else {}
                conn.request("GET", path, headers=headers)
                res = conn.getresponse()
                assert res.status == status and res.getheader("Location") == location
                res.read()

        visit("/?project=local", 200)
        visit("/?project=other&extra=ignored", 302, location=f"http://127.0.0.1:{other}/?project=other")
        visit("/?project=other", 403, auth=True)
        visit("/?project=unknown", 403)
        visit("/?project=local&project=other", 400)
        assert request(port, "/session?project=other", actor="plant")[1]["project"] == "local"
        assert request(other, "/session", actor="plant")[1]["project"] == "other"


def create(studio, folder, model, scene, title=None):
    case = dict(id="main", title="入口", scenario=(folder / scene).read_text())
    code, body = request(studio, "/api/projects",
                         dict(source=(folder / model).read_text(), name=title or model, cases=[case], selected="main"))
    assert code == 200 and body["ok"], body
    return body["id"]


class Link(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        code, result = request(self.server.studio, self.path)
        self.send_response(code)
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())

    def do_POST(self):
        state = self.server
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/erp":
            assert "Authorization" not in self.headers
            assert unquote(self.headers["Idempotency-Key"]) == data["key"]
            state.attempts.append(data)
            state.accepted.setdefault(data["key"], data)
            # The first transmission was committed, but its ACK was lost.
            code, result = (503 if len(state.attempts) == 1 else 200), {"ok": True, "key": data["key"]}
            if data["kind"] == "adjustment" and not state.lost_adjustment:
                state.lost_adjustment = True
                state.entered.set()
                assert state.resume.wait(3)
                code = 503
        elif state.offline:
            code, result = 503, {"ok": False}
        else:
            code, result = request(state.studio, self.path, data)
            if data.get("id", "").startswith("gw/pending-") and not result.get("duplicate"):
                assert result["ok"]
                state.entered.set()
                assert state.resume.wait(3)
                code, result = 503, {"ok": False}
            if data.get("id") == "gw/machine" and not state.dropped:
                assert result["ok"] and not result["duplicate"]
                state.dropped = True
                code, result = 503, {"ok": False}
        self.send_response(code)
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())


@contextmanager
def gateway(folder, link, project, db, interval=0, direct=False):
    origin = f"http://127.0.0.1:{link.server_port}"
    studio = f"http://127.0.0.1:{link.studio}" if direct else origin
    with child(GATE, "--port", "0", "--project", project, "--config", folder / "users.json",
               "--db", db, "--interval", str(interval), "--studio", studio, "--erp", origin + "/erp") as port:
        def call(actor, path, data=None, expected=200):
            code, result = request(port, path, data, actor)
            assert code == expected, (actor, path, data, code, result)
            return result
        call.port = port
        yield call


def eventually(probe):
    for _ in range(100):
        if value := probe():
            return value
        time.sleep(0.05)
    raise AssertionError("timed out waiting for asynchronous delivery")


def actions(call, user):
    return [a["command"] for c in call(user, "/work")["cards"] for a in c["actions"]]


def workflow(folder, link):
    path = "/api/projects/smt/"
    _, workspace = request(link.studio, path + "workspace")
    _, package = request(link.studio, path + "compile", {"model": dict(workspace["model"], version=2)})
    proposal = dict(source=package["source"], scenario=workspace["scenario"],
                    expected=1, author="author", note="复验变更")
    db = folder / "governance.db"
    with gateway(folder, link, "smt", db, direct=True) as call:
        create = dict(operation="create", role="操作员", actor="E1", expected=1, entity="偏差复核单",
                      id="R1", data={"批次": "L1", "不合格数": 0, "来源": "巡检"})
        call("E1", "/application", dict(create, operation="design"), 403)
        call("E2", "/application", create, 403)
        call("E1", "/application", dict(create, role="质检员"), 403)
        assert call("E1", "/application", create)["records"][0]["state"] == "待复核"
        act = dict(operation="act", actor="E2", role="质检员", entity="偏差复核单",
                   id="R1", revision=1, action="确认合格", reason="巡检通过")
        call("E1", "/application", act, 403)
        call("E2", "/application", act)
        assert call("audit", "/application")["records"][0]["state"] == "已确认"
        call("author", "/qualify", dict(proposal, author="reviewer"), 403)
        call("E1", "/qualify", dict(proposal, author="E1"), 403)
        qualified = call("author", "/qualify", proposal)
        assert qualified["pass"] and len(qualified["results"]) == 13
    link.offline = False
    with gateway(folder, link, "smt", db) as call:
        def test_boundary(action, payload, revision):
            # Hold the HTTP response after Studio commits the schedule. Block
            # both in-flight and unacknowledged requests at the gateway.
            pending = dict(id="pending-" + action, revision=revision, schedule="ERP",
                           job="JOB-" + action, sku="CTRL-1", unit="台", quantity=1,
                           priority=10, release_ms=0, due_ms=4102444800000, recipe="BOX-A")
            link.entered, link.resume = threading.Event(), threading.Event()
            with ThreadPoolExecutor(1) as executor:
                task = executor.submit(call, "ERP", "/erp", pending, 202)
                try:
                    assert link.entered.wait(3)
                    assert "forwarding" in call("reviewer", "/" + action, payload, 409)["error"]
                finally:
                    link.resume.set()
                assert task.result()["state"] == "queued"
            assert "pending" in call("reviewer", "/" + action, payload, 409)["error"]
            state = call("planner", "/sync", {})
            assert state["outbox"]["watching"] == revision
            assert call("ERP", "/erp", pending)["duplicate"]
        signed = dict(proposal, gate=qualified["id"], reviewer="reviewer")
        call("author", "/publish", signed, 403)
        call("reviewer", "/publish", dict(signed, reviewer="author"), 403)
        call("reviewer", "/publish", dict(signed, gate="unknown"), 403)
        call("reviewer", "/publish", dict(signed, note="篡改变更"), 403)
        test_boundary("publish", signed, 1)
        published = call("reviewer", "/publish", signed)
        assert published["revision"] == 2
        proof = published["releases"][0]["evidence"]["qualification"]
        assert (proof["author"], proof["reviewer"]) == ("author", "reviewer")
        call("reviewer", "/publish", signed, 403)
        rollback = dict(target=1, expected=2, note="审批后回滚", author="author")
        call("reviewer", "/rollback", dict(rollback, reviewer="reviewer"), 403)
        approved = call("author", "/qualify", rollback)
        signed_back = dict(rollback, reviewer="reviewer", gate=approved["id"])
        test_boundary("rollback", signed_back, 2)
        assert call("reviewer", "/rollback", signed_back)["revision"] == 3
        link.offline = True
        print("SMT gateway: application roles, independent qualification, release and rollback passed")


def run(folder, link):
    project = create(link.studio, CELL, "cell.scm", "shift.scm")
    db = folder / "gateway.db"
    job = dict(id="plan", revision=1, schedule="SCH-1", job="ERP-1", sku="RING", unit="件",
               quantity=2, priority=10, release_ms=0, due_ms=4102444800000, recipe="A")
    with gateway(folder, link, project, db) as call:
        assert call(None, "/health")["ok"]
        call(None, "/status", expected=401)
        call(None, "/work", expected=401)
        call("author", "/work", expected=403)
        call("E1", "/erp", job, 403)
        call("E2", "/audit", expected=403)
        assert call("ERP", "/erp", job, 202)["state"] == "queued"
        assert call("ERP", "/erp", job, 202)["duplicate"]
        call("ERP", "/erp", dict(job, quantity=3), 409)
        assert call("audit", "/metrics")["inbox"] == {"queued": 1}
        subprocess.run([GATE, "backup", db, folder / "save.db"], check=True)
    restored = folder / "recovered.db"
    subprocess.run([GATE, "restore", folder / "save.db", restored], check=True)
    link.offline = False
    with gateway(folder, link, project, restored) as call:
        assert call("planner", "/sync", {})["inbox"] == {"applied": 1}
        assert call("ERP", "/job?job=ERP-1")["job"]["phase"] == "scheduled"
        for actor in ("E1", "E2", "E3", "E4", "planner", "ERP", "audit", "M"):
            assert call(actor, "/session")["actor"] == actor
            assert all(a[0] in call(actor, "/session")["commands"] for a in actions(call, actor))
        assert ["release-job", "ERP-1"] in actions(call, "E1")
        revision = call("audit", "/status")["seq"]
        digest = call("E1", "/work")["manifest"]["digest"]
        indicators = call("audit", "/status")["operations"]["indicators"]
        for actor in ("E1", "E2", "E3", "E4", "planner", "shift-lead", "workshop", "plant"):
            session = call(actor, "/session")
            assert session["workspace"]["name"] and session["workspace"]["title"]
            areas = {a["id"] for a in session["workspace"]["areas"]}
            work = call(actor, "/work")
            assert work["revision"] == 1 and work["manifest"]["digest"] == digest
            assert {c["area"] for c in work["cards"]} <= areas
            assert all(a["command"][0] in session["commands"] for c in work["cards"] for a in c["actions"])
            if actor in ("workshop", "plant"):
                assert not session["commands"] and not actions(call, actor)
                assert {c["area"] for c in work["cards"]} == {"production", "quality", "inventory", "maintenance"}
                command(call, actor, "release-job", "ERP-1", expected=403)
                call(actor, "/events", expected=403)
                call(actor, "/status", expected=403)
                if actor == "plant":
                    assert "ERP-1" not in json.dumps(work["cards"])
                    assert len(work["cards"]) == 4
                    assert {c["area"]: c["indicators"] for c in work["cards"]} == indicators
                    call(actor, "/scan", dict(id="fake-start", revision=1, barcode="START|ERP-1"), 403)
        assert ["release-job", "ERP-1"] in actions(call, "shift-lead")
        command(call, "shift-lead", "receive", "NO", "RAW", 3, expected=403)
        assert call("audit", "/status")["seq"] == revision

        command(call, "E3", "open-repair", "R", "PM", 4102444800000, "岗前点检")
        assert ["start-repair", "R", "E3"] in actions(call, "E3")
        command(call, "E3", "start-repair", "R", "E3")
        command(call, "E3", "finish-repair", "R", "E3", "点检完成")
        assert not any(a[0] == "verify-repair" for a in actions(call, "planner"))
        assert any(a[0] == "verify-repair" for a in actions(call, "E2"))
        command(call, "E2", "verify-repair", "R", "E2", "pass", "复核通过")
        if "--browser" in sys.argv:
            subprocess.run(["node", "tests/station.mjs", str(call.port)], check=True, text=True,
                           input=json.dumps({a: SECRETS[a] for a in ("E1", "E2", "E3", "E4", "audit", "planner", "shift-lead", "plant", "workshop")}))
            assert sum(e["event"][0] == "supplied" for e in call("audit", "/events")["events"]) == 4
        assert call("ERP", "/erp", job)["duplicate"]
        call("E1", "/scan", dict(id="wrong", revision=2, barcode="START|ERP-1"), 409)
        launch = call("E1", "/scan", dict(id="start", revision=1, barcode="START|ERP-1"))
        first = launch["dispatches"][0][1]
        assert call("M", "/dispatches")["valid_tokens"] == [first]
        assert call("Q", "/dispatches")["valid_tokens"] == []
        assert call("E1", "/receipt?id=start")["state"] == "applied"
        call("M", "/receipt?id=start", expected=404)
        event, = call("M", "/events?after=0")["events"]
        assert event["event"][2] == first and not call("Q", "/events")["events"]
        report = dict(id="machine", revision=1, command=["report", first, 2, 0, 0])
        call("Q", "/commands", dict(report, id="other"), 403)
        assert call("M", "/commands", report, 202)["state"] == "queued" and link.dropped
        assert call("M", "/receipt?id=machine")["state"] == "queued"
        assert not call("M", "/dispatches")["valid_tokens"]
        call("planner", "/sync", {})
        assert call("M", "/commands", report)["dispatches"] == []
        token = call("Q", "/events")["events"][0]["event"][2]
        call("E2", "/commands", dict(id="spoof", revision=1,
                                        command=["measure", token, "径值", "E1", 10000, "um"]), 403)
        call("E2", "/scan", dict(id="meas", revision=1, barcode=f"MEASURE|{token}|径值|10000|um"))
        task, = call("audit", "/status")["tasks"]
        assert task["ticket"] == token and task["actions"] == ["accept"]
        signal = ["signal", task["target"], token, "accept", "E2", "合格"]
        call("E2", "/commands", dict(id="spoof-task", revision=1, command=[*signal[:4], "E1", "合格"]), 403)
        call("E2", "/commands", dict(id="accept", revision=1, command=signal))
        eventually(lambda: call("audit", "/metrics")["outbox_error"])
        assert len(link.attempts) == 1
        events = call("audit", "/events")["events"]
        assert [e["event"][0] for e in events].count("reported") == 2
        assert [e["event"][0] for e in events].count("job-scheduled") == 1
        records = call("audit", "/audit")["records"]
        assert {e["outcome"] for e in records} >= {"queued", "duplicate", "denied", "applied", "rejected"}
        assert all(secret not in json.dumps(records) for secret in SECRETS.values())
    with gateway(folder, link, project, restored, interval=0.2) as call:
        for _ in range(50):
            state = call("audit", "/metrics")
            if state["outbox"].get("sent"):
                break
            time.sleep(0.1)
        assert state["inbox_retries"] >= 2 and state["outbox_retries"] == 1
        assert len(link.accepted) == 1 and len(link.attempts) == 2
        assert link.attempts[0] == link.attempts[1]
        facts = link.attempts[0]["job"]
        assert facts["phase"] == "completed" and facts["good"] == 2
        assert facts["release"] == facts["version"] == 1
        assert facts["measurements"][0]["value"] == 10000 and facts["decisions"][0]["token"] == token
        snapshot = call("ERP", "/job?job=ERP-1")
        assert snapshot["job"] == facts and snapshot["project"] == project
    with sqlite3.connect(restored) as sql:
        for statement in ("DELETE FROM audit", "UPDATE audit SET actor='edited'",
                          "INSERT OR REPLACE INTO audit SELECT * FROM audit LIMIT 1"):
            try:
                sql.execute(statement)
            except sqlite3.IntegrityError:
                pass
            else:
                raise AssertionError("audit was mutable")
    print("P24–P25 Studio + gateway: roles, scanner, token binding, offline queue, restore, lost replies and ERP actuals passed")

    smt = create(link.studio, SMT, "electronics.scm", "E01.scm")
    with gateway(folder, link, smt, folder / "smt.db") as call:
        call("ERP", "/erp", dict(job, schedule="ERP", job="SMT-1", sku="CTRL-1", unit="台", quantity=12, recipe="BOX-A"))
        call("E4", "/scan", dict(id="in", revision=1, barcode="RECEIVE|REEL-C|MCU|4"))
        call("planner", "/scan", dict(id="release", revision=1, barcode="START|SMT-1"))
        event = call("print", "/events")["events"][0]["event"]
        assert event[3:5] == ["锡膏印刷", "PRINT-1"]
        for op in ("ack", "begin-work", "finish-work"):
            call("print", "/commands", dict(id=op, revision=1, command=[op, event[2]]))
        assert any(r["step"] == "SPI" for r in call("audit", "/status")["runs"])
        print("SMT on the same gateway: ERP order, reel scan, dispatch, ack, begin-work, finish-work and SPI passed")


def command(call, user, *args, expected=200):
    return call(user, "/commands", dict(id=secrets.token_hex(12), revision=1, command=args), expected)


def cross_step(folder, link):
    model = Path("examples/factory/return-cell.scm").read_text()
    # Force expiry between operations, with no long wall-clock sleep.
    (folder / "limit.scm").write_text(model.replace('15000 "hold"', '1 "hold"').replace(
        '(occupancy "signal")', '(occupancy "independent")'))
    (folder / "main.scm").write_text(Path("examples/factory/return-normal.scm").read_text())
    project = create(link.studio, folder, "limit.scm", "main.scm", "跨工序复核试验")
    code, response = request(link.studio, "/api/projects/" + project + "/live",
                             dict(id="new", revision=1, command=["order", "L", "A", 1, 1, 4102444800000]))
    assert code == 200 and response["ok"], response
    with gateway(folder, link, project, folder / "limit.db", direct=True) as call:
        token, = call("machining", "/dispatches")["valid_tokens"]
        command(call, "machining", "ack", token)
        command(call, "machining", "begin-work", token)
        unit = next(a for a in actions(call, "machining") if a[0] == "record-unit")
        assert ["finish-work", token] not in actions(call, "machining")
        command(call, "wash", *unit[:3], "A1", "begin", "wrong", expected=403)
        for stage in ("begin", "end"):
            command(call, "machining", *unit[:3], "A1", stage, stage)
        command(call, "machining", "finish-work", token)
        release = next(a for a in actions(call, "machining") if a[0] == "release-resource")
        command(call, "wash", *release[:-1], "wrong", expected=403)
        command(call, "machining", *release[:-1], "clear")
        clean, = call("wash", "/dispatches")["valid_tokens"]
        command(call, "wash", "finish-work", clean)
        assert not call("machining", "/dispatches")["valid_tokens"]
        proof = next(a for a in actions(call, "review") if a[0] == "clear-wait")
        assert proof[4:6] == [token, "林工"]
        command(call, "lead", *proof[:6], "复测合格", "bad", expected=403)
        command(call, "review", *proof[:6], "复测合格", "ok")
        new, = call("machining", "/dispatches")["valid_tokens"]
        assert new != token
    print("Gateway: unit receipts, independent release, planner identity and same-machine restart passed")


def settlement(folder, link):
    project = create(link.studio, SMT, "electronics.scm", "E01.scm", "首工序余料核销")
    with gateway(folder, link, project, folder / "settlement.db", direct=True) as call:
        job = dict(id="kit", revision=1, schedule="ERP", job="KIT", sku="PCBA", unit="块",
                   quantity=1, priority=10, release_ms=0, due_ms=4102444800000, recipe="SMT-A")
        call("ERP", "/erp", job)
        command(call, "lead", "release-job", "KIT")
        token, = call("print", "/dispatches")["valid_tokens"]
        for op in ("ack", "begin-work", "lost"):
            command(call, "print", op, token)
        assert not any(a[0] == "settle-kit" for a in actions(call, "lead"))
        command(call, "lead", "verify", token, "failed", "LEAD-1", "STOP-1")
        for actor in ("planner", "E4", "print", "audit"):
            assert not any(a[0] == "settle-kit" for a in actions(call, actor))
        card, = [c for c in call("lead", "/work")["cards"]
                 if any(a["command"][0] == "settle-kit" for a in c["actions"])]
        assert "损耗" in card["detail"] and "挂起" in card["detail"]
        cmd = card["actions"][0]["command"]
        assert cmd[:3] == ["settle-kit", token, "LEAD-1"]
        assert len(cmd) == 5 and (cmd[3]["min"], cmd[3]["max"]) == (0, 1) and "凭据" in cmd[4]["label"]
        cmd[3:] = [1, "COUNT-1"]
        command(call, "E4", *cmd, expected=403)
        command(call, "planner", *cmd, expected=403)
        command(call, "lead", *cmd[:3], -1, "COUNT-1", expected=400)
        command(call, "lead", *cmd[:3], "1", "COUNT-1", expected=400)
        command(call, "lead", *cmd[:3], 2, "COUNT-1", expected=409)
        submit = dict(id="settle", revision=1, command=cmd)
        assert call("lead", "/commands", submit)["state"] == "applied"
        assert call("lead", "/commands", submit)["duplicate"]
        call("lead", "/commands", dict(submit, command=[*cmd[:3], 0, cmd[4]]), 409)
        settled, = [r["event"] for r in call("audit", "/events")["events"] if r["event"][0] == "kit-settled"]
        assert settled[2:] == [token, "LEAD-1", 1, 0, "COUNT-1"]
        assert call("ERP", "/job?job=KIT")["job"]["phase"] == "held"
        assert not any(a[0] == "settle-kit" for a in actions(call, "lead"))
        rows = call("audit", "/audit")["records"]
        assert any(r["actor"] == "lead" and r["request_id"] == "settle" and r["outcome"] == "queued"
                   and json.loads(r["detail"]) == cmd for r in rows)
    print("Gateway kit settlement: verified stop, planner binding, counts, audit and idempotent retry passed")


def complete(call, run):
    device, token = run["machine"], run["token"]
    user = "print" if device == "PRINT-1" else device
    assert token in call(user, "/dispatches")["valid_tokens"]
    if run["state"] == "dispatched":
        command(call, user, "ack", token)
        command(call, user, "begin-work", token)
    return command(call, user, "finish-work", token)


def article(folder, link):
    with gateway(folder, link, "factory", folder / "article.db", direct=True) as call:
        job = dict(id="article", revision=1, schedule="ERP", job="ARTICLE", sku="SHAFT", unit="件",
                   quantity=1, priority=10, release_ms=0, due_ms=4102444800000, recipe="轴-A")
        call("ERP", "/erp", job)
        command(call, "planner", "release-job", "ARTICLE")
        for stage in ("钢棒下料", "轴车削", "首件确认"):
            run, = call("audit", "/status")["runs"]
            assert run["step"] == stage
            complete(call, run)
        for reject in (True, False):
            run, = call("audit", "/status")["runs"]
            if not reject:
                complete(call, run)
            token = run["token"]
            read = f'READING|{token}|FirstOD|1|{30100 if reject else 30000}|um|CMM-1|{int(reject)}|A-{token}|-'
            call("P08", "/scan", dict(id=f"inspect-{token}", revision=1, barcode=read))
            a, = [cmd for cmd in actions(call, "P08") if cmd[0] == "signal"]
            assert a[3] == ("reject" if reject else "accept") and a[6] == f"A-{token}"
            a[5] = "首件判定"
            command(call, "P08", *a)
            if reject:
                correction, = [cmd for cmd in actions(call, "P03") if cmd[0] == "correct"]
                command(call, "E4", *correction, expected=403)
                command(call, "P03", *correction)
        assert call("audit", "/status")["runs"][0]["step"] == "调质"
        print("Gateway first article rejection, correction and inspection passed")


def adjustments(folder, link):
    project = create(link.studio, SMT, "electronics.scm", "E01.scm", "现场调整")
    db = folder / "adjustment.db"
    with gateway(folder, link, project, db, direct=True) as call:
        job = dict(id="plan", revision=1, schedule="ERP", job="SN-JOB", sku="CTRL-1", unit="台",
                   quantity=1, priority=10, release_ms=0, due_ms=4102444800000, recipe="BOX-A")
        call("ERP", "/erp", job)
        command(call, "planner", "release-job", "SN-JOB")
        lab = {"SPI": ("PasteHeight", 1, 110, "um"), "AOI": ("Defects", 1, 0, "count"),
               "ICT": ("Rail", 2, 3300, "mV"), "FCT": ("Output", 3, 5000, "mV")}
        for _ in range(20):
            state = call("audit", "/status")
            if not state["runs"]:
                break
            run, = state["runs"]
            token = run["token"]
            complete(call, run)
            if run["step"] in lab:
                spec, rev, value, unit = lab.pop(run["step"])
                ref = f"M-{token}"
                scan = f'READING|{token}|{spec}|{rev}|{value}|{unit}|{run["machine"]}|0|{ref}|-'
                call("QA", "/scan", dict(id=f"read-{token}", revision=1, barcode=scan))
                signal, = [c for c in actions(call, "QA") if c[0] == "signal"]
                assert signal[4] == "QA-1" and signal[6] == ref
                signal[5] = "合格"
                if spec == "PasteHeight":
                    command(call, "E2", *signal, expected=403)
                    call("QA", "/scan", dict(id="edit", revision=1, barcode=scan.rsplit("|", 2)[0]+"|CORR|"+ref))
                    command(call, "QA", *signal, expected=409)
                    signal[6] = "CORR"
                command(call, "QA", *signal)
        assert not lab and state["fulfilled"]
        original = project + "/SN-JOB"
        eventually(lambda: original in link.accepted)
        assert link.accepted[original]["job"]["deliverable_qty"] == 1
        unit, = state["execution"]["units"]
        sn = unit["id"]
        part = unit["parts"][2]
        barcode = f'PART|{sn}|3|{part["lot"]}|{part["ordinal"]}|SCAN'
        call("assembly", "/scan", dict(id="serial", revision=1, barcode=barcode))
        command(call, "E4", "receive", "WIRE-B", "CABLE", 1)
        command(call, "E4", "isolate", "C1", sn, "产品召回", expected=403)
        link.entered, link.resume = threading.Event(), threading.Event()
        command(call, "QA", "isolate", "C1", sn, "产品召回")
        assert link.entered.wait(3)
        try:
            # ERP is blocked. A station can still commit another command.
            with ThreadPoolExecutor(1) as pool:
                future = pool.submit(command, call, "QA", "investigate", "C1", "QA-1", "QC")
                assert future.result(timeout=2)["state"] == "applied"
        finally:
            link.resume.set()
        eventually(lambda: call("audit", "/metrics")["outbox_error"])
        command(call, "assembly", "replace-part", sn, 3, "WIRE-B", "OP-1", "SWAP")
        assert not any(a[0] == "close-case" for a in actions(call, "QA"))
        recheck, = [a for a in actions(call, "QA") if a[0] == "recheck" and a[2]["options"][0] == "C1"]
        recheck[2], recheck[5], recheck[-1] = "C1", 5000, "LAB"
        command(call, "QA", *recheck)
        assert any(a[0] == "close-case" for a in actions(call, "QA"))
        command(call, "QA", "close-case", "C1", "QA-1", "REL")
        command(call, "QA", "isolate", "C2", sn, "报废复核")
        command(call, "QA", "investigate", "C2", "QA-1", "QC2")
        command(call, "QA", "scrap-unit", sn, "QA-1", "SCRAP")
        command(call, "QA", "close-case", "C2", "QA-1", "REL2")
        actual = call("ERP", "/job?job=SN-JOB")["job"]
        assert [actual[k] for k in ("good", "deliverable_qty", "scrapped_qty", "shortage_qty")] == [1, 0, 1, 1]
    with gateway(folder, link, project, db, direct=True) as call:
        sync = call("planner", "/sync", {})
        assert sync["outbox"] == {"sent": 5}, sync
        changes = [data for data in link.attempts if data.get("original_key") == original]
        assert len(changes) == 5 and changes[0] == changes[1]
        assert [d["delta"]["deliverable_qty"] for d in changes[1:]] == [-1, 1, -1, 0]
        assert changes[-1]["delta"]["scrapped_qty"] == 1
        assert [data["seq"] for data in changes[1:]] == [c["seq"] for c in actual["corrections"][1:]]
        assert all(data == link.accepted[data["key"]] for data in changes)
    print("Gateway controlled inspection, stale reference, recall, replacement, recheck, scrap and ERP adjustment retries passed")


def flange(folder, link):
    source = Path("examples/factory/precision.scm").read_text()
    source = source.replace('(stock "PL-01" "PLATE" 110)',
                            '(part "PLATE-B" "钢板替代件" "块" "buy" "RM-01" 1) (substitute "PLATE" "PLATE-B" "P08")')
    source = source.replace('(perform "mfg:PlateCut" "CarbonSteel") (control "auto"',
                            '(consume-at "scan") (perform "mfg:PlateCut" "CarbonSteel") (control "ack"')
    source = source.replace('(applies "HoleDiameter"', '(standard "Depth" "mfg:DimensionRecord" 1 "um" 490 510 "CMM-1") '
                            '(applies "Depth" "FLANGE" "法兰终检") (applies "HoleDiameter"')
    source = source.replace('(feature "钻孔" "independent")',
                            '(inspection-plan "all" 1 "pool" (check "Depth")) (feature "钻孔" "independent")')
    case = dict(id="initial", title="供应订单", scenario='(scenario (at 1 "raw" (receive "PL-01" "PLATE" 2)))')
    code, body = request(link.studio, "/api/projects", dict(source=source, name="法兰逐件检验",
                         cases=[case], selected="initial"))
    assert code == 200 and body["ok"], body
    with gateway(folder, link, body["id"], folder / "flange.db", direct=True) as call:
        for job in ("SHORT", "PILOT"):
            call("ERP", "/erp", dict(id=job, revision=1, job=job, schedule="ERP", sku="FLANGE", unit="件",
                 quantity=3, priority=10, release_ms=0, due_ms=4102444800000, recipe="法兰-A"))
            command(call, "planner", "resize-job", job, 2, "客户调整")
            command(call, "planner", "reprioritize-job", job, 8, "加急")
            command(call, "planner", "release-job", job)
            if job == "SHORT":
                command(call, "planner", "short-close-job", job, "停产")
                closed = call("ERP", "/job?job=SHORT")["job"]
                assert closed["phase"] == "short_closed" and closed["short_reason"] == "停产"
                assert closed["uncovered_qty"] == closed["qty"] == 2 and closed["good"] == 0
        assert not any(a[0] == "approve-substitute" for a in actions(call, "P08"))
        call("E4", "/scan", dict(id="late", revision=1, barcode="RECEIVE|BAD|PLATE-B|2|1"), 409)
        call("E4", "/scan", dict(id="kit", revision=1, barcode="RECEIVE|BLANK|PLATE-B|2|4102444800000"))
        approval, = [a for a in actions(call, "P08") if a[0] == "approve-substitute"]
        assert "BLANK" in approval[3]["options"]
        approval[3], approval[5] = "BLANK", "图纸已复核"
        command(call, "E2", *approval, expected=403)
        command(call, "P08", *approval)
        run, = call("audit", "/status")["runs"]
        token, user, lot = run["token"], run["worker"], run["members"][0]
        command(call, user, "ack", token)
        assert not any(a[0] == "begin-work" for a in actions(call, user))
        assert any(a[0] == "scan-material" for a in actions(call, user))
        scan = f'MATERIAL|{token}|{lot}|BLANK|2|K'
        call("P03", "/scan", dict(id="not-assigned", revision=1, barcode=scan), 403)
        call(user, "/scan", dict(id="scan", revision=1, barcode=scan))
        assert ["begin-work", token] in actions(call, user)
        command(call, user, "begin-work", token)
        command(call, user, "finish-work", token)
        for step in ("铣端面", "钻孔", "法兰终检"):
            run, = call("audit", "/status")["runs"]
            assert run["step"] == step
            complete(call, run)
        token = run["token"]
        assert {a[2] for a in actions(call, "P08") if a[0] == "reading"} == {"Depth", "HoleDiameter"}
        if "--browser" in sys.argv:
            subprocess.run(["node", "tests/station.mjs", str(call.port)], check=True,
                           text=True, input=json.dumps({"P08": SECRETS["P08"]}))
        for feature in ("HoleDiameter", "Depth"):
            for piece in (1, 2):
                if "--browser" in sys.argv and feature == "HoleDiameter" and piece == 1:
                    continue
                assert not any(a[0] == "signal" for a in actions(call, "P08"))
                value = 500 if feature == "Depth" else (10021 if piece == 2 else 10000)
                barcode = f'READING|{token}|{feature}|1|{value}|um|CMM-1|{int(value == 10021)}|{feature}-{piece}|-|{piece}'
                call("P08", "/scan", dict(id=feature+str(piece), revision=1, barcode=barcode))
        signal, = [a for a in actions(call, "P08") if a[0] == "signal" and a[3] == "rework"]
        assert signal[-1] == "Depth-2"
        signal[5] = "第 2 件超差"
        command(call, "P08", *signal)
        assert call("audit", "/status")["reworked"] == 1
    print("Gateway flange: change priority/qty, short close, expiry, substitute, assigned material scan and serial inspection passed")


def lot_and_repair(folder, link):
    # Same identities as the SMT model, isolated from the flange inspector P08.
    accounts = dict(P07=dict(role="warehouse"), P08=dict(role="maintenance", resource="MRO-1"),
                    P06=dict(role="planner", resource="LEAD-1"), ERP=dict(role="erp"), audit=dict(role="auditor"))
    for name, person in accounts.items():
        person["token_sha256"] = sha256(SECRETS.setdefault(name, secrets.token_hex(32)).encode()).hexdigest()
    site = folder / "mom"
    site.mkdir()
    (site / "users.json").write_text(json.dumps(accounts))
    (site / "line.scm").write_text((SMT / "electronics.scm").read_text().replace(
        '(stock "PCB-A" "PCB" 20)', '(stock "PRE-1" "PCBA" 5) (stock "PCB-A" "PCB" 20)'))
    (site / "scenario.scm").write_text((SMT / "E01.scm").read_text())
    project = create(link.studio, site, "line.scm", "scenario.scm", "库存与维修复验")
    with gateway(site, link, project, site / "queue.db", direct=True) as call:
        command(call, "P08", "fault", "ASM-1")
        assert ["restore", "ASM-1"] in actions(call, "P08")
        call("ERP", "/erp", dict(id="create", job="SMT-1", schedule="ERP", revision=1, sku="CTRL-1", unit="台",
                                  quantity=3, priority=10, release_ms=0, due_ms=4102444800000, recipe="BOX-A"))
        command(call, "P06", "release-job", "SMT-1")
        card, = [x for x in call("P07", "/work")["cards"] if x["title"] == "PRE-1"]
        assert all(t in card["detail"] for t in ("整批 5 块", "未占用 2", "SMT-1 占用 3"))
        move, = [a["command"] for a in card["actions"]]
        assert move[:3] == ["move-stock", "PRE-1", "WIP"] and move[4:] == ["P07", 5]
        assert "WIP" not in move[3]["options"] and "RM" in move[3]["options"]
        command(call, "P07", *move[:3], "RM", "P07", 2, expected=409)
        command(call, "P07", *move[:3], "RM", *move[4:])
        moved, = [x["event"] for x in call("audit", "/events")["events"] if x["event"][0] == "moved"]
        assert moved == ["moved", "PRE-1", "WIP", "RM", 5, "P07"]

        command(call, "P08", "open-repair", "PM-1", "PM-PNP", 4102444800000, "待修")
        assert ["restore", "PNP-1"] not in actions(call, "P08")
        command(call, "P08", "restore", "PNP-1", expected=409)
        command(call, "P08", "start-repair", "PM-1", "P08")
        command(call, "P08", "finish-repair", "PM-1", "P08", "更换吸嘴")
        assert ["restore", "PNP-1"] not in actions(call, "P06")
        assert any(a[:3] == ["verify-repair", "PM-1", "P06"] for a in actions(call, "P06"))
        command(call, "P06", "restore", "PNP-1", expected=409)
        command(call, "P06", "verify-repair", "PM-1", "P06", "pass", "试机合格")
        assert not any(x[0] == "PNP-1" for x in call("audit", "/status")["offline"])
    print("SMT gateway: physical lot 2+3, stale confirmation, planned repair, independent release passed")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, child("./bin/studio", "0", "0", tmp) as studio:
        folder = Path(tmp)
        people = {name: dict(info, token_sha256=sha256(SECRETS[name].encode()).hexdigest())
                  for name, info in ACCOUNTS.items()}
        (folder / "users.json").write_text(json.dumps(people))
        with ThreadingHTTPServer(("127.0.0.1", 0), Link) as link:
            link.studio, link.offline, link.dropped = studio, True, False
            link.attempts, link.accepted, link.lost_adjustment = [], {}, False
            threading.Thread(target=link.serve_forever, daemon=True).start()
            try:
                if "--settlement" not in sys.argv:
                    station_routes(folder)
                    workflow(folder, link)
                    run(folder, link)
                    article(folder, link)
                    adjustments(folder, link)
                    flange(folder, link)
                    lot_and_repair(folder, link)
                    cross_step(folder, link)
                settlement(folder, link)
            finally:
                link.shutdown()
