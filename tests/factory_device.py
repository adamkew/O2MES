"""Drive a fresh isolated live writer using fast, software-only device replies.

The live shift calendar applies, including the 08:00–08:30 UTC grinding gap.
For reproducible fixed-clock tests use tests/factory-engine.ms.
"""
from pathlib import Path
import json
import sys
from factory import MODEL, cli, events
from factory_network import server
from network import client


def exercise(folder):
    folder.mkdir(parents=True, exist_ok=False)
    db = folder / "live.db"
    compiled = cli("factory-compile", MODEL)
    controls = {(r["recipe"], r["op"]): r["control"] for r in compiled["ir"]}
    samples = dict(FirstOD=30001, ShaftOD=30002, BoreID=30000, HoleDiameter=10003, Torque=101)
    with server(db) as addr, client(addr) as send:
        assert send(id="incoming", command=["receive", "CU-02", "TUBE", 21])["ok"]
        ack = send(id="order", command=["order", "MO-100", "TA-001", 100, 10, 4102444800000])
        assert ack["ok"]
        pending = list(ack["dispatches"])
        seen = set()
        # Only answer work that was actually committed and returned over TCP.
        while pending:
            lot, token, step, machine, duration, qty, worker, jig, tool, revision = pending.pop(0)
            assert token not in seen and machine and worker and qty > 0
            seen.add(token)
            control = controls[revision, step]
            commands = []
            if control["strategy"]["mode"] == "confirmed":
                commands.extend([["ack", token], ["begin-work", token]])
            commands.append(["finish-work", token])
            spec = control["standard"]
            if spec:
                commands.extend([["reading", token, spec["id"], spec["revision"], samples[spec["id"]],
                                  spec["unit"], machine, worker, 0, f"CMM-{token}", "-"],
                                 ["quality", token, worker, "accept", "软件设备样本", f"CMM-{token}"]])
            for cmd in commands:
                ack = send(id=f"{cmd[0]}-{token}", command=cmd)
                assert ack["ok"] and not ack["duplicate"], (lot, token, step, ack)
                pending.extend(ack["dispatches"])
        result = send(query="result")
        assert result["ok"] and result["mode"] == "live"
        (folder / "live.json").write_text(json.dumps(result, ensure_ascii=False))
        assert not result["wip"], "Check the live shift calendar and active WIP in live.json"
        assert result["fulfilled"] and result["serial"] == result["orders"][0]["good"] == 100
        assert sum(b["qty"] for b in result["stock"] if b["sku"] == "TA-001" and not b["held"]) == 100
        assert len(seen) == len(events(result, "reported")) == len(events(result, "dispatched"))
        audit = result["verification"]
        assert audit["checked"] == len(seen)
        assert audit["bound"] == len(audit["evidence"]) == len(seen)
        assert {e["token"] for e in audit["evidence"]} == seen
        drills = [r for r in audit["evidence"] if (r["recipe"], r["op"]) == ("法兰-A", "钻孔")]
        assert len(drills) == 10
        for row in drills:
            assert row["machine"] in {"MC-1", "MC-2"} and row["worker"] in {"P03", "P04", "P05"}
    assert cli("factory-replay", MODEL, db, "live") == result
    print(f"Live TCP software device OK · {len(seen)} reports · {result['seq']} events · 100 FG · replay identical")


if __name__ == "__main__":
    exercise(Path(sys.argv[1]))
