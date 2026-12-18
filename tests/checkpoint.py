"""Online archive, full replay, isolated restore and restart with WIP."""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

from factory import MODEL, cli
from factory_network import server
from network import client


def backup(op, src, dst, *, ok=True, model=MODEL):
    result = subprocess.run([sys.executable, "scripts/backup.py", op, model, src, dst],
                            capture_output=True, timeout=45)
    assert (result.returncode == 0) == ok, result.stderr
    return json.loads(result.stdout) if ok else None


def run(folder):
    live, bundle, restored = folder / "live.db", folder / "copy.zip", folder / "restored.db"
    order = dict(id="order", command=["order", "WIP", "FLANGE", 10, 10, 4102444800000])
    with server(live) as addr, client(addr) as send:
        for n in range(255):
            assert send(id=f"tick-{n}", command=["tick"])["ok"]
        reply = send(**order)
        assert reply["ok"] and reply["dispatches"] and reply["last"] > 256
        assert send(id="tail", command=["tick"])["ok"]
        state = send(query="result")
        assert Path(f"{live}-wal").exists()
        meta = backup("archive", live, bundle)
        assert meta["mode"] == "live" and meta["last_seq"] == state["seq"]
        assert send(id="later", command=["tick"])["last"] > state["seq"]
    assert meta == backup("restore", bundle, restored)
    with sqlite3.connect(restored) as db:
        assert db.execute("SELECT seq FROM checkpoint").fetchone() == (reply["last"],)
    assert cli("factory-replay", MODEL, restored, "live") == state
    with server(restored) as addr, client(addr) as send:
        assert send(query="result") == state
        dup = send(**order)
        assert dup["duplicate"] and not dup["dispatches"] and dup["last"] == reply["last"]
        assert send(id="tail", command=["tick"])["duplicate"]
    backup("restore", bundle, restored, ok=False)
    bad = folder / "bad.zip"
    with zipfile.ZipFile(bundle) as source, zipfile.ZipFile(bad, "w") as target:
        for name in source.namelist():
            data = source.read(name)
            target.writestr(name, data + b"!" if name == "journal.db" else data)
    failed = folder / "failed.db"
    backup("restore", bad, failed, ok=False)
    backup("restore", bundle, failed, ok=False, model=Path("examples/plant.scm"))
    assert not failed.exists()
    print(f"P15 WAL archive, replay, recovery, deduplication and integrity passed · {state['seq']} events")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        run(Path(directory))
