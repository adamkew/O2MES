"""Exercise the live Swish server across concurrent TCP clients and a restart."""

import json
import os
import select
import signal
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def server(model, db):
    with subprocess.Popen(["./bin/mes", "serve", model, db, "0"],
                          stdout=subprocess.PIPE, start_new_session=True) as proc:
        try:
            if not select.select([proc.stdout], [], [], 10)[0]:
                raise TimeoutError("No ready message from mes serve")
            line = proc.stdout.readline()
            assert line, f"mes serve exited before ready ({proc.wait(timeout=2)})"
            yield ("127.0.0.1", json.loads(line)["port"])
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid, signal.SIGKILL)


@contextmanager
def client(address):
    with socket.create_connection(address, timeout=5) as sock, sock.makefile("rb") as stream:
        def ask(**request):
            sock.sendall((json.dumps(request, ensure_ascii=False) + "\n").encode())
            return json.loads(stream.readline())
        yield ask


def status(ask, seq, phase):
    state = ask(query="status")
    assert state["ok"] and state["mode"] == "live" and state["seq"] == seq, state
    assert state["time_ms"] > 0 and state["blocked"] == [], state
    order, = state["orders"]
    assert order["id"] == "A" and order["phase"] == phase, order
    if phase == "running":
        assert order["token"] == 2, order


def run(directory):
    model, db = directory / "plant.scm", directory / "live.db"
    model.write_text('(plant "p" 1 (resource "M" 1) (route "R" (step "s" "M" 10)))',
                     encoding="utf-8")
    release = dict(id="req1", command=["release", "A", "R"])
    with server(model, db) as address:
        with socket.create_connection(address, timeout=5) as sock, sock.makefile("rb") as stream:
            sock.sendall(b'\ninvalid\n{"query":"status"}\n')
            for _ in range(2):
                assert json.loads(stream.readline())["ok"] is False
            assert json.loads(stream.readline())["seq"] == 0

        barrier = threading.Barrier(4, timeout=5)

        def submit(_):
            with client(address) as ask:
                barrier.wait()
                return ask(**release)

        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(submit, range(4)))
        assert all(r["ok"] for r in replies), replies
        fresh, = [r for r in replies if not r["duplicate"]]
        assert (fresh["first_seq"], fresh["last_seq"]) == (1, 2), fresh
        assert fresh["dispatches"] == [
            dict(order="A", token=2, step="s", resource="M", duration_ms=10)
        ], fresh
        assert all(r["dispatches"] == [] for r in replies if r["duplicate"]), replies

        with client(address) as ask:
            for request in (dict(id="req1", command=["release", "B", "R"]),
                            dict(id="过期回执", command=["complete", "A", 1])):
                error = ask(**request)
                assert error["ok"] is False and error["error"], error
            time.sleep(0.1)  # Ten nominal operation durations must not complete live work.
            status(ask, 2, "running")

    with server(model, db) as address, client(address) as ask:
        status(ask, 2, "running")
        duplicate = ask(**release)
        assert duplicate["ok"] and duplicate["duplicate"] and not duplicate["dispatches"], duplicate
        result = ask(id="x", command=["complete", "A", 2])
        assert result["ok"] and not result["duplicate"] and result["dispatches"] == [], result
        status(ask, 3, "done")
        history = ask(query="events", after=0)
        assert history["ok"] and [(e["seq"], e["event"]) for e in history["events"]] == [
            (1, ["released", "A", "R"]),
            (2, ["dispatched", "A", 2, "s", "M", 10]),
            (3, ["completed", "A", 2, "s"]),
        ], history
        assert ask(query="events", after=2)["events"] == history["events"][2:]


def parity(directory):
    """Replay the same machine feedback order on a wall clock and a virtual clock."""
    model = "examples/plant.scm"
    live, sim = directory / "actual.db", directory / "virtual.db"
    subprocess.run(["./bin/mes", "simulate", model, "examples/shift.scm", sim],
                   stdout=subprocess.PIPE, check=True)
    commands = [
        ["release", "WO-1", "shaft"], ["release", "WO-2", "sleeve"],
        ["release", "WO-3", "shaft"], ["block", "QA"],
        ["complete", "WO-1", 2], ["complete", "WO-2", 7], ["unblock", "QA"],
        ["complete", "WO-1", 11], ["complete", "WO-3", 9],
        ["complete", "WO-2", 13], ["complete", "WO-3", 16],
    ]
    with server(model, live) as address, client(address) as ask:
        for i, command in enumerate(commands):
            response = ask(id=f"client-{i}", command=command)
            assert response["ok"], response
        status = json.loads(subprocess.check_output(
            ["./bin/mes", "send", str(address[1]), '{"query":"status"}'], timeout=5))
        assert status["settled"] and status["seq"] == 17, status
        assert [o["phase"] for o in status["orders"]] == ["done"] * 3
    with sqlite3.connect(sim) as virtual, sqlite3.connect(live) as actual:
        query = "SELECT seq, kind, payload FROM events ORDER BY seq"
        assert list(virtual.execute(query)) == list(actual.execute(query))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp))
        parity(Path(tmp))
    print("network: concurrent dispatch, recovery and 17-event parity passed")
