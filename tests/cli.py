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
    plan = cli("plan", plant)
    assert plan["ok"] and plan["version"] == 1
    assert plan["resources"] == [{"id": "CNC", "capacity": 1}, {"id": "QA", "capacity": 1}]
    shaft, sleeve = plan["routes"]
    assert shaft == {"id": "shaft", "entry": "turn", "operations": [
        {"step": "turn", "resource": "CNC", "duration_ms": 10000, "next": "inspect"},
        {"step": "inspect", "resource": "QA", "duration_ms": 6000, "next": None}]}
    assert (sleeve["id"], sleeve["entry"]) == ("sleeve", "bore")
    assert sleeve["operations"][-1] == {
        "step": "inspect", "resource": "QA", "duration_ms": 3000, "next": None}
    invalid = Path(tmp) / "unknown-resource.scm"
    invalid.write_text('(plant "p" 1 (resource "M" 1) (route "r" (step "s" "Q" 1)))')
    cli("plan", invalid, ok=False)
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

review = "examples/review.scm"
retest = "examples/retest.scm"
shift = "examples/review-shift.scm"
comparison = cli("validate", review, shift, retest)
assert comparison["baseline"]["time_ms"] == 19000
assert comparison["candidate"]["time_ms"] == 29000
assert comparison["first_event"]["after"]["seq"] == 7
assert comparison["first_frame"]["before"]["decision"]["to"] == "尺寸检测"
assert comparison["first_frame"]["after"]["decision"]["to"] == "车削"
same = cli("validate", plant, scenario, plant)
assert same["first_event"] is None and same["first_frame"] is None
assert [(r["resource"], r["peak"], r["busy"]) for r in same["candidate"]["resources"]] == [("CNC", 1, 0), ("QA", 1, 0)]
assert {w["cause"] for w in same["candidate"]["waits"]} == {"capacity", "blocked"}
assert cli("plan", review)["trace"][-1]["edges"][0]["source"] == ["轴件","flow","质量复核","返修"]
print("experiments: decisions, first divergence, capacity and stops passed")
