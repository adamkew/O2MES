"""Acceptance checks for the executable and its on-disk streams."""
import json
import sqlite3
import subprocess
import tempfile
from pathlib import Path


def cli(*args, ok=True):
    p = subprocess.run(["./bin/mes", *args], capture_output=True, text=True, timeout=15)
    assert (p.returncode == 0) == ok, (args, p.stdout, p.stderr)
    if ok:
        return json.loads(p.stdout)


plant = "examples/plant.scm"
scenario = "examples/shift.scm"
with tempfile.TemporaryDirectory() as tmp:
    db = Path(tmp) / "s.db"
    subprocess.run([Path("bin/mes").resolve(), "check", Path(plant).resolve()],
                   cwd=tmp, capture_output=True, check=True)
    blank = Path(tmp) / "empty.db"
    blank.touch()
    cli("replay", plant, blank, "live", ok=False)
    assert blank.stat().st_size == 0
    assert cli("check", plant)["name"] == "精密加工单元"
    run = cli("simulate", plant, scenario, db)
    assert run == cli("simulate", plant, scenario)
    assert run == cli("replay", plant, db, "simulation")
    assert run["settled"] and run["mode"] == "simulation"
    assert {o["id"]: o["ended_ms"] for o in run["orders"]} == {
        "WO-1": 21000, "WO-2": 24000, "WO-3": 30000}
    assert run["time_ms"] == 30000
    assert cli("simulate", plant, "examples/rework.scm")["time_ms"] == 23000
    cli("simulate", plant, scenario, db, ok=False)
    cli("replay", plant, db, "live", ok=False)
    cli("replay", plant, Path(tmp) / "missing.db", "live", ok=False)
    altered = Path(tmp) / "changed.scm"
    altered.write_text(Path(plant).read_text().replace("10000", "11000"))
    cli("replay", altered, db, "simulation", ok=False)
    waiting = Path(tmp) / "blocked.scm"
    waiting.write_text('(scenario (at 0 "b" (block "CNC")) (at 1 "r" (release "1" "shaft")))')
    assert not cli("simulate", plant, waiting)["settled"]
    with sqlite3.connect(db) as con:
        assert con.execute("pragma integrity_check").fetchone() == ("ok",)
        assert con.execute("select count(*) from events").fetchone() == (17,)
        con.execute("update events set payload='(released \"fake\" \"shaft\")' where seq=1")
    cli("replay", plant, db, "simulation", ok=False)
print("cli: model, deterministic simulation and audited replay passed")
