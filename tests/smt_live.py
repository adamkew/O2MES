"""P23. Local software peer for a real Swish production writer and a fresh SQLite DB."""
from contextlib import ExitStack, contextmanager
import json
from pathlib import Path
import select
import subprocess
import sys
import tempfile

from factory import cli, events
from network import client
from smt import MODEL, ROOT


@contextmanager
def writer(db):
    with subprocess.Popen(["./bin/mes", "factory-serve", MODEL, db, "0"],
                          stdout=subprocess.PIPE, start_new_session=True) as proc:
        try:
            assert select.select([proc.stdout], [], [], 15)[0], "Swish writer readiness timeout"
            line = proc.stdout.readline()
            assert line, f"Swish writer exited before readiness ({proc.wait(timeout=3)})"
            yield "127.0.0.1", json.loads(line)["port"]
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)


def exercise(folder):
    db = folder / "production.db"
    # Only the device readings are fixture data. Commands follow the actual
    # dispatches returned over TCP, using the deployed model's control fields.
    lab = {"PasteHeight": [110], "Defects": [0], "Rail": [3300], "Output": [4700, 5000]}
    seen = set()
    rejected = 0

    with ExitStack() as stack:
        def connect():
            stack.close()
            address = stack.enter_context(writer(db))
            return stack.enter_context(client(address)), stack.enter_context(client(address))

        send, query = connect()

        def command(key, *args, duplicate=False):
            ack = send(id=key, command=args)
            assert ack["ok"] and ack["duplicate"] == duplicate, (key, ack)
            if duplicate:
                assert not ack["dispatches"], "duplicate must never trigger a second machine action"
            return ack

        def reject(key, *args):
            nonlocal rejected
            before = query(query="status")
            assert not send(id=key, command=args)["ok"], key
            assert before == query(query="status"), key
            rejected += 1

        def job():
            return query(query="job-response", job="PILOT")["job"]

        deployed = query(query="result")
        assert deployed["mode"] == "live" and not deployed["seq"]
        controls = {(r["recipe"], r["op"]): r["control"] for r in deployed["ir"]}
        command("plan", "schedule-job", "ERP", "PILOT", "CTRL-1", "台", 1, 10, 0, 4102444800000, "BOX-A")
        assert job()["phase"] == "scheduled"
        command("stage", "move-stock", "WIRE-A", "RM", "WIP", "P07", 20)
        scan = ("scan", "receive", "WIRE-23", "CABLE", 1)
        receipt = command(*scan)
        assert command(*scan, duplicate=True)["last"] == receipt["last"]
        reject("scan", "receive", "WIRE-23", "CABLE", 2)
        reject("repeated-lot", "receive", "WIRE-23", "CABLE", 1)
        release = command("start", "release-job", "PILOT")
        assert job()["phase"] == "running"
        pending = list(release["dispatches"])
        restarted = False
        while pending:
            lot, token, step, machine, _, qty, worker, _, _, recipe = pending.pop(0)
            assert token not in seen and qty == 1 and machine and worker and lot
            seen.add(token)
            control = controls[recipe, step]
            if control["strategy"]["mode"] == "confirmed":
                if len(seen) == 1:
                    reject("premature", "finish-work", token)
                command(f"ack-{token}", "ack", token)
                command(f"begin-{token}", "begin-work", token)
            spec = control["standard"]
            if spec:
                reject(f"bypass-{token}", "report", token, qty, 0, 0)
            ack = command(f"finish-{token}", "finish-work", token)
            if spec:
                assert not ack["dispatches"] and machine == spec["gauge"] and worker == control["inspector"]
                value = lab[spec["id"]].pop(0)
                failed = int(not spec["lower"] <= value <= spec["upper"])
                args = ["reading", token, spec["id"], spec["revision"], value, spec["unit"],
                        machine, worker, failed, f"@lab-{token}", "-"]
                reject(f"wrong-version-{token}", *args[:3], spec["revision"] + 1, *args[4:])
                measured = command(f"read-{token}", *args)
                assert not measured["dispatches"]
                if failed:
                    reject("unsafe-pass", "quality", token, worker, "accept", "复测前禁止放行", f"@lab-{token}")
                    # Cut the writer between a failing reading and disposition.
                    # Reissue the exact command after reconnecting both clients.
                    before = query(query="result")
                    assert not before["serial"] and before["runs"][0]["state"] == "inspecting"
                    send, query = connect()
                    assert before == query(query="result")
                    assert command(f"read-{token}", *args, duplicate=True)["last"] == measured["last"]
                    assert command("start", "release-job", "PILOT", duplicate=True)["last"] == release["last"]
                    restarted = True
                action = "rework" if failed else "accept"
                ack = command(f"quality-{token}", "quality", token, worker, action, "场景量测结果", f"@lab-{token}")
            pending.extend(ack["dispatches"])

        assert restarted and not any(lab.values())
        assert job()["phase"] == "completed" and job()["good"] == 1
        result = query(query="result")
        unit, = result["execution"]["units"]
        assert "REEL-A" in unit["parts"][0]["sources"] and unit["parts"][2]["lot"] == "WIRE-23"
        reject("wrong-slot", "confirm-part", unit["id"], 3, "WIRE-A", 1, "SCAN-23")
        command("serial", "confirm-part", unit["id"], 3, "WIRE-23", 1, "SCAN-23")
        final = query(query="result")
        assert query(query="events", after=result["seq"])["events"] == final["events"][-1:]
        assert final["fulfilled"] and final["reworked"] == 1 and not final["runs"] and not final["wip"]
        assert len(seen) == len(events(final, "reported")) == 14
        assert job() == final["operations"]["jobs"][0]

    # Independent runs use different wall times and request identifiers. Compare
    # all domain event payloads in order, including tokens, genealogy and QA.
    simulation = cli("factory", MODEL, ROOT / "E13.scm", folder / "simulation.db")
    assert final == cli("factory-replay", MODEL, db, "live")
    assert simulation == cli("factory-replay", MODEL, folder / "simulation.db", "simulation")
    assert [e["event"] for e in final["events"]] == [e["event"] for e in simulation["events"]]
    for key in ("manifest", "ir", "stock", "materials", "trace", "serial", "reworked", "scrap", "fulfilled"):
        assert final[key] == simulation[key], key
    def units(run):
        # Allocation and physical confirmation are separate, run-local clocks.
        def part(p):
            assert p["allocated_ms"] in {e["time_ms"] for e in run["events"]
                                         if e["event"][0] == "consumed" and e["event"][2] == p["lot"]}
            if p["reference"]:
                assert p["installed_ms"] == next(e["time_ms"] for e in run["events"]
                                                 if e["event"][0] == "part-confirmed" and e["event"][-1] == p["reference"])
            else:
                assert p["installed_ms"] is False
            return {k: v for k, v in p.items() if k not in ("allocated_ms", "installed_ms")}
        return [dict(u, parts=list(map(part, u["parts"]))) for u in run["execution"]["units"]]
    assert units(final) == units(simulation)
    for name, data in (("production", final), ("simulation", simulation)):
        (folder / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"E13 live TCP · {len(seen)} dispatches · {rejected} rejections · restart · "
          f"{final['seq']} matching domain events · both SQLite replays identical")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        target = Path(sys.argv[1])
        target.mkdir(parents=True, exist_ok=False)
        exercise(target)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            exercise(Path(tmp))
