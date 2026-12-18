"""S20. SIGKILL only our isolated Swish test child while its line is active."""
from contextlib import contextmanager
import json
from pathlib import Path
import select
import subprocess
import tempfile

from factory import MODEL, cli
from network import client


@contextmanager
def server(db):
    with subprocess.Popen(["./bin/mes", "factory-serve", MODEL, db, "0"],
                          stdout=subprocess.PIPE, start_new_session=True) as proc:
        try:
            assert select.select([proc.stdout], [], [], 10)[0], "factory-serve readiness timeout"
            port = json.loads(proc.stdout.readline())["port"]
            yield "127.0.0.1", port
        finally:
            proc.kill()
            proc.wait(timeout=5)


def run(db):
    order = dict(id="order", command=["order", "LIVE", "TA-001", 100, 10, 4102444800000])
    with server(db) as addr, client(addr) as send:
        assert send(id="receipt", command=["receive", "CU-02", "TUBE", 21])["ok"]
        reply = send(**order)
        assert reply["ok"] and len(reply["dispatches"]) == 2
        assert send(id="fault", command=["fault", "SAW-1"])["ok"]
        before = send(query="result")
        assert before["offline"] == [["SAW-1", "fault"]] and len(before["runs"]) == 2
        stopped, = [r for r in before["runs"] if r["machine"] == "SAW-1"]
        token = stopped["token"]
        assert stopped["state"] == "unknown" and stopped["cause"] == "fault"
        assert len(before["wip"]) == 51 and before["serial"] == 0
        assert stopped["remaining"] > 0
    with server(db) as addr, client(addr) as send:
        assert before == send(query="result")
        dup = send(**order)
        assert dup["duplicate"] and not dup["dispatches"] and dup["last"] == reply["last"]
        assert not send(id="order", command=["restore", "SAW-1"])["ok"]
        assert not send(id="stale", command=["report", token, 10, 0, 0])["ok"]
        assert before == send(query="result")
        assert send(id="verify", command=["verify", token, "failed", "P09", "stopped"])["ok"]
        assert send(id="approve", command=["approve-recovery", token, "resume", "SAW-1", "P09", "same-machine"])["ok"]
        assert send(id="restore", command=["restore", "SAW-1"])["ok"]
        assert not send(id="old", command=["finish-work", token])["ok"]
        status = send(query="status")
        assert len(status["runs"]) == 2 and status["stock"] == before["stock"]
        run, = [r for r in status["runs"] if r["machine"] == "SAW-1"]
        assert run["token"] != token and run["state"] == "running"
        report = dict(id="good", command=["report", run["token"], run["qty"], 0, 0])
        assert send(**report)["ok"] and send(**report)["duplicate"]
        tail = send(query="events", after=before["seq"])["events"]
        assert len([e for e in tail if e["event"][0] == "reported"]) == 1
        after = send(query="result")
        assert after["seq"] == tail[-1]["seq"] and len(after["runs"]) >= 2
    assert cli("factory-replay", MODEL, db, "live") == after
    print("S20 SIGKILL and restart OK · 100 sets, 51 WIP lots, inventory, active tokens, fault, idempotence")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp) / "active.db")
