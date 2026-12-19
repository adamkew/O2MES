"""E13 at isolated loopback stations, including the ERP's lost first ACK."""
from hashlib import sha256
import json
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import threading
from unittest.mock import patch

import gateway as gw
from pilot_reconciliation import SMT, pilot, rows, save


STEPS = ("锡膏印刷", "SPI", "贴片", "回流焊", "AOI", "焊点复核与补焊", "ICT",
         "整机装配", "固件烧录", "FCT", "整机装配", "固件烧录", "FCT", "包装贴标")
PRINT_KIT = {"PCB-A": 1, "PASTE-A": 1}
MOUNT_KIT = {"REEL-A": 1, "CAP-A": 4}


def print_board(call, token):
    def issues():
        return call("audit", "/job?job=PILOT")["job"]["material_actuals"]

    assert token in call("print", "/dispatches")["valid_tokens"]
    assert not issues()
    gw.command(call, "print", "ack", token)
    assert not issues()
    gw.command(call, "print", "begin-work", token)
    used = issues()
    assert len(used) == 2 and all(a["action"] == "consumed" and a["token"] == token for a in used)
    assert {a["lot"]: a["qty"] for a in used} == PRINT_KIT
    gw.command(call, "print", "finish-work", token)


def inspect(call, run, spec, revision, value, unit):
    token = run["token"]
    failed = value == 4700
    ref = f"@lab-{token}"
    barcode = f'READING|{token}|{spec}|{revision}|{value}|{unit}|{run["machine"]}|{int(failed)}|{ref}|-'
    call("QA", "/scan", dict(id=f"read-{token}", revision=1, barcode=barcode))
    if failed:
        before = call("audit", "/status")
        assert before["serial"] == 0
        gw.command(call, "QA", "quality", token, "QA-1", "accept", "禁止放行", ref, expected=409)
        assert call("audit", "/status")["seq"] == before["seq"]
    action = "rework" if failed else "accept"
    decision, = [a for a in gw.actions(call, "QA") if a[0] == "signal" and a[3] == action]
    assert decision[2] == token and decision[4] == "QA-1" and decision[6] == ref
    decision[5] = "场景量测结果"
    gw.command(call, "QA", *decision)


def compare_job(call, snapshot, actual):
    """Use E13's fixed business expectations, only binding times to the event log."""
    history = []
    while len(history) < snapshot["seq"]:
        page = call("audit", "/events?after=" + str(len(history)))["events"]
        assert page and page[0]["seq"] == len(history) + 1
        history.extend(page)
    assert [x["seq"] for x in history] == list(range(1, 121))
    times = {e["seq"]: e["time_ms"] for e in history}
    by_token = {}
    for event in history:
        verb, *rest = event["event"]
        if verb in ("accepted", "started", "reported", "reading", "quality-decision"):
            token = rest[1] if verb in ("reading", "quality-decision") else rest[0]
            by_token[verb, token] = event["time_ms"]
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        for table in pilot.TABLES:
            records = rows(SMT, table)
            for row in records:
                token = int(row.get("token", 0))
                if table == "order":
                    row.update(release=1, release_ms=times[4], end_ms=times[119])
                elif table == "materials":
                    row["time_ms"] = times[int(row["seq"])]
                elif table == "work":
                    row.update(dispatch_ms=times[token], end_ms=by_token["reported", token],
                               start_ms=by_token.get(("started", token), times[token]))
                    if row["accepted_ms"]:
                        row["accepted_ms"] = by_token["accepted", token]
                elif table in ("readings", "decisions"):
                    row["time_ms"] = by_token["reading" if table == "readings" else "quality-decision", token]
                elif table == "erp":
                    assert row["key"] == actual["key"] and int(row["seq"]) == actual["seq"]
                    for name in pilot.TABLES["erp"][1].split()[1:]:
                        assert int(row[name]) == actual["job"][name]
            save(folder, table, records)
        result = pilot.compare(snapshot, folder)
        assert result["matched"] and sum(result["counts"].values()) == 68, result["differences"]
        assert call("audit", "/job?job=PILOT") == snapshot


def exercise(call, link):
    order = dict(id="plan", revision=1, schedule="ERP", job="PILOT", sku="CTRL-1", unit="台",
                 quantity=1, priority=10, release_ms=0, due_ms=4102444800000, recipe="BOX-A")
    call("ERP", "/erp", order)
    gw.command(call, "P07", "move-stock", "WIRE-A", "RM", "WIP", "P07", 20)
    delivery = dict(id="wire", revision=1, barcode="RECEIVE|WIRE-23|CABLE|1")
    receipt = call("P07", "/scan", delivery)
    retry = call("P07", "/scan", delivery)
    assert retry["duplicate"] and retry["last"] == receipt["last"]
    call("lead", "/scan", dict(id="start", revision=1, barcode="START|PILOT"))
    lab = {"SPI": [("PasteHeight", 1, 110, "um")], "AOI": [("Defects", 1, 0, "count")],
           "ICT": [("Rail", 2, 3300, "mV")], "FCT": [("Output", 3, n, "mV") for n in (4700, 5000)]}
    for step in STEPS:
        run, = call("audit", "/status")["runs"]
        assert run["step"] == step and run["qty"] == 1
        if step == "锡膏印刷":
            print_board(call, run["token"])
        else:
            gw.complete(call, run)
        if step in lab:
            inspect(call, run, *lab[step].pop(0))

    call("assembly", "/scan", dict(id="serial", revision=1, barcode="PART|SN-000001|3|WIRE-23|1|SCAN-23"))
    state = call("audit", "/status")
    assert state["fulfilled"] and not state["runs"] and not state["wip"] and state["reworked"] == 1
    gw.eventually(lambda: call("audit", "/sync", {})["outbox"].get("sent") == 1)
    assert len(link.attempts) == 2 and link.attempts[0] == link.attempts[1]
    assert set(link.accepted) == {"smt/PILOT"}
    actual = link.accepted["smt/PILOT"]
    assert actual["kind"] == "actual" and actual["revision"] == 1
    snapshot = call("audit", "/job?job=PILOT")
    job = snapshot["job"]
    assert snapshot["project"] == "smt" and snapshot["serialized"] and snapshot["seq"] == state["seq"]
    assert job == actual["job"] and actual["seq"] == job["corrections"][0]["seq"]
    assert job["phase"] == "completed" and job["good"] == job["deliverable_qty"] == 1
    assert [r["step"] for r in job["resource_actuals"]] == list(STEPS)
    assert [r["value"] for r in job["measurements"]] == [110, 0, 3300, 4700, 5000]
    assert [d["action"] for d in job["decisions"]] == ["accept"] * 3 + ["rework", "accept"]
    assert [m["reference"] for m in job["measurements"]] == [d["reference"] for d in job["decisions"]]
    unit, = snapshot["units"]
    assert unit["order"] == "PILOT" and unit["id"] == "SN-000001" and not unit["held"]
    harness, = [p for p in unit["parts"] if p["slot"] == 3]
    assert (harness["lot"], harness["reference"]) == ("WIRE-23", "SCAN-23")
    issues = [a for a in job["material_actuals"] if a["action"] == "consumed"]
    assert len(issues) == 7
    assert {m["lot"]: m["qty"] for m in issues} == {
        **PRINT_KIT, **MOUNT_KIT, unit["parts"][0]["lot"]: 1, "CASE-A": 1, "WIRE-23": 1}
    received, = [a for a in job["material_actuals"] if a["action"] == "received" and a["part"] == "CTRL-1"]
    assert (received["lot"], received["bin"], received["qty"]) == (unit["lot"], "FG", 1)
    compare_job(call, snapshot, actual)
    return snapshot


def run(session=exercise, extra=None):
    if not __debug__:
        raise SystemExit("enable assertions")
    # P07 is the SMT warehouse employee who signs the stock transfer.
    people = dict(P07=dict(role="warehouse"), **(extra or {}))
    with patch.dict(gw.SECRETS, {key: secrets.token_hex(32) for key in people}), TemporaryDirectory() as tmp:
        folder = Path(tmp)
        accounts = dict(gw.ACCOUNTS, **people)
        users = {key: dict(person, token_sha256=sha256(gw.SECRETS[key].encode()).hexdigest())
                 for key, person in accounts.items()}
        (folder / "users.json").write_text(json.dumps(users), encoding="utf-8")
        with gw.child("./bin/studio", "0", "0", tmp) as studio, gw.ThreadingHTTPServer(
                ("127.0.0.1", 0), gw.Link) as link:
            link.studio, link.attempts, link.accepted = studio, [], {}
            thread = threading.Thread(target=link.serve_forever, daemon=True)
            thread.start()
            try:
                with gw.gateway(folder, link, "smt", folder / "queue.db", direct=True) as call:
                    return session(call, link)
            finally:
                link.shutdown()
                thread.join()


if __name__ == "__main__":
    snapshot = run()
    target = Path("test-results/pilot/smt-gateway.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Local E13 gateway passed · 68 checked records · 14 dispatches · 5 readings · FCT rework · WIRE-23 · ERP retry", target)
