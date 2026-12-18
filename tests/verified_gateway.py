"""Use the released BOX-C recipe through authenticated loopback stations."""
from pathlib import Path
import json
import gateway as gw
from pilot_smt_gateway import inspect, run


def exercise(call, link):
    def scan(actor, key, text, expected=200):
        return call(actor, "/scan", dict(id=key, revision=1, barcode=text), expected)

    def send(actor, *cmd, expected=200):
        return gw.command(call, actor, *cmd, expected=expected)

    def state():
        return call("audit", "/status")

    def job():
        return call("audit", "/job?job=VERIFIED")

    call("ERP", "/erp", dict(id="plan", revision=1, schedule="ERP", job="VERIFIED", sku="CTRL-1",
         unit="台", quantity=1, priority=10, release_ms=0, due_ms=4102444800000, recipe="BOX-C"))
    send("lead", "release-job", "VERIFIED")
    lab = {"SPI": ("PasteHeight", 1, 110, "um"), "AOI": ("Defects", 1, 0, "count"),
           "ICT": ("Rail", 2, 3300, "mV"), "FCT": ("Output", 3, 5000, "mV")}
    diverted = False
    for _ in range(13):
        runs = state()["runs"]
        if not runs:
            break
        r, = runs
        step, t, worker, machine = (r[k] for k in ("step", "token", "worker", "machine"))
        if step in ("锡膏印刷", "贴片", "整机装配"):
            user = worker if worker != "OP-1" else "assembly"
            send(user, "ack", t)
            send(user, "begin-work", t, expected=409)
            if step == "锡膏印刷":
                scan("assembly", "invalid-worker", f"UNIT|{t}|B01|BIND", 403)
                assert "bind-unit" in [a[0] for a in gw.actions(call, user)]
                scan(user, "board", f"UNIT|{t}|B01|BIND")
            elif step == "贴片":
                assert {a["part"] for a in job()["job"]["material_actuals"]} == {"PCB", "PASTE"}
                if not diverted:
                    send(user, "divert", t, worker, "复核卷料", "DIVERT")
                    assert not state()["runs"]
                    send(user, "begin-work", t, expected=409)
                    for actor, name in [("WH-1", "WH-1"), ("lead", "LEAD-1")]:
                        cmd, = [a for a in gw.actions(call, actor) if a[0] == "workflow-step"]
                        assert cmd[3] == name
                        send(actor, *cmd[:4], "通过", "REVIEW-"+name)
                    diverted = True
                    continue
                scan(user, "wrong", f"FIT|{t}|3|F01|REEL-B|U1|MCU", 409)
                scan(user, "mcu", f"FIT|{t}|3|F01|REEL-A|U1|MCU")
                assert scan(user, "mcu", f"FIT|{t}|3|F01|REEL-A|U1|MCU")["duplicate"]
                cmd = ["prove-program", t, machine, "MOUNT", 2, "PG", "speed", 95, "pct", "force", 8, "N"]
                other = "PNP-2" if machine == "PNP-1" else "PNP-1"
                send(other, *cmd, expected=403)
                send(machine, *cmd[:-1], "kg", expected=409)
                send(machine, *cmd)
            else:
                board, = [a for a in job()["job"]["material_actuals"]
                           if a["action"] == "received" and a["part"] == "PCBA"]
                scan(user, "body", f"UNIT|{t}|X1|BX")
                scan(user, "wrong-board", f'FIT|{t}|1|BOARD|{board["lot"]}|B02|PCBA', 409)
                scan(user, "pcba", f'FIT|{t}|1|BOARD|{board["lot"]}|B01|PCBA')
                scan(user, "duplicate", f"FIT|{t}|3|J3|WIRE-A|U1|W1", 409)
                scan(user, "wire", f"FIT|{t}|3|J3|WIRE-A|W01|W1")
            send(user, "begin-work", t)
            send(user, "finish-work", t)
        else:
            gw.complete(call, r)
            if step in lab:
                inspect(call, r, *lab[step])
    snap = job()
    j = snap["job"]
    assert j["phase"] == "completed" and state()["fulfilled"]
    assert [x["state"] for x in j["workflows"]] == ["closed"]
    assert [(a["step"], a["part"], a["qty"], a["uid"]) for a in j["material_actuals"]
            if a["action"] == "consumed"] == [
        ("锡膏印刷", "PCB", 1, "B01"), ("锡膏印刷", "PASTE", 1, "B01"),
        ("贴片", "MCU", 1, "B01"), ("贴片", "CAP", 4, "B01"),
        ("整机装配", "PCBA", 1, "X1"), ("整机装配", "CASE", 1, "X1"), ("整机装配", "CABLE", 1, "X1")]
    mcu = j["material_actuals"][2]
    program, = [p for p in j["proofs"] if p["kind"] == "prove-program"]
    assert mcu["token"] == program["token"] and program["time_ms"] <= mcu["time_ms"]
    unit, = snap["units"]
    assert unit["uid"] == "X1" and unit["parts"][0]["confirmed"] == [board["lot"], "REEL-A"]
    assert unit["parts"][2]["uid"] == "W01"
    assert "uid" not in unit["parts"][1]
    send("assembly", "replace-part", unit["id"], 3, "WIRE-A", "OP-1", "CHANGE", expected=409)
    send("assembly", "replace-part", unit["id"], 3, "WIRE-A", "OP-1", "CHANGE", "J3", "W01", expected=409)
    send("assembly", "replace-part", unit["id"], 3, "WIRE-A", "OP-1", "CHANGE", "J3", "W02")
    after, = job()["units"]
    assert after["held"] and after["needs_check"] and after["parts"][2]["uid"] == "W02"
    assert after["history"][0]["old_uid"] == "W01"
    return snap


if __name__ == "__main__":
    more = {name: dict(role="operator", resource=name) for name in ("SMT-1", "SMT-2")}
    more["WH-1"] = dict(role="warehouse", resource="WH-1")
    result = run(exercise, more)
    out = Path("test-results/pilot/verified-job.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n")
    print("BOX-C station controls, diversion, component identity, equipment readback and replacement verified", out)
