"""Run all reference scenarios with fresh SQLite files and actual CLI replay.

Pass a fresh directory as the only argument to preserve databases and JSON.
"""
from collections import Counter
from pathlib import Path
import json
import sqlite3
import subprocess
import sys
import tempfile

EXAMPLES = Path("examples/factory")
MODEL = EXAMPLES / "precision.scm"


def cli(*args, ok=True):
    run = subprocess.run(["./bin/mes", *args], capture_output=True, timeout=30)
    assert (run.returncode == 0) == ok, (args, run.stderr[:500])
    return json.loads(run.stdout) if ok else run.stderr


def events(result, kind):
    return [x["event"] for x in result["events"] if x["event"][0] == kind]


def common(r):
    assert r["ok"] and r["mode"] == "simulation"
    assert r["seq"] == len(r["events"])
    assert not r["runs"]
    assert all(b["qty"] >= 0 for b in r["stock"])
    # Independently check every exclusive allocation and callback.
    busy, tokens = set(), {}
    last = 0
    for i, row in enumerate(r["events"], 1):
        assert i == row["seq"] and row["time_ms"] >= last
        last = row["time_ms"]
        e = row["event"]
        if e[0] == "dispatched":
            assets = {e[4], *e[7:10]} - {""}
            assert e[2] == i and not busy.intersection(assets)
            busy.update(assets)
            tokens[i] = assets
        if e[0] in ("reported", "interrupted", "rejected"):
            busy.difference_update(tokens.pop(e[2] if e[0] == "rejected" else e[1]))
    assert not tokens and not busy
    serials = [e[1] for e in events(r, "serialized")]
    assert len(set(serials)) == len(serials) == r["serial"]
    assert sum(b["qty"] for b in r["stock"] if b["sku"] == "TA-001") == len(serials)
    assert sum(e[3] for e in events(r, "received") if e[4] == "FG-01") == len(serials)
    assert set(serials) == {sn for t in r["trace"] for sn in t["serials"]}
    assert all(o["good"] <= o["qty"] and bool(o["closed"]) == (o["good"] == o["qty"])
               for o in r["orders"])


def check(number, r, base):
    def ev(kind):
        return events(r, kind)

    def work(step):
        return [e for e in ev("dispatched") if e[3] == step]

    def time(event):
        return next(x["time_ms"] for x in r["events"] if x["event"] == event)

    def used(sku):
        return sum(e[4] for e in ev("consumed") if e[3] == sku)

    assert r["fulfilled"] == (number not in (2, 3, 5, 18))
    if r["fulfilled"]:
        assert not r["wip"] and all(o["good"] == o["qty"] for o in r["orders"])
    if number == 1:
        assert r["serial"] == 100 and len(ev("fulfilled")) == 1
        inputs = dict(STEEL=100, TUBE=200, PLATE=100, BRG=200, BOLT=800,
                      SHAFT=100, SLEEVE=200, FLANGE=100)
        assert all(used(k) == v for k, v in inputs.items())
        assert all(sum(e[6] for e in work(step)) == 100
                   for step in ("清洗", "预装", "总装", "性能测试", "包装"))
        assert len(ev("job")) == 4 and not ev("shortage")
    elif number == 2:
        assert ev("shortage") == [["shortage", "NO-TUBE", "TUBE", 10]]
        assert not ev("dispatched") and not ev("consumed") and not ev("received")
    elif number == 3:
        pending, = [x for x in r["wip"] if x["sku"] == "TA-001"]
        assert pending["missing"] == [{"sku": "SLEEVE", "qty": 1}] and pending["qty"] == 1
        assert r["serial"] == 99 and not ev("fulfilled") and used("SLEEVE") == 198
        assert all(x[1] != pending["id"] for x in ev("issued") + ev("dispatched"))
    elif number == 4:
        before, after = work("铣端面")
        stop, = ev("interrupted")
        lost, = ev("uncertain")
        verified, = ev("reconciled")
        approved, = ev("recovery-approved")
        assert before[2] == lost[1] == verified[1] == approved[1] == stop[1]
        assert lost[2] == "fault" and verified[2] == "failed" and stop[2] == "resume"
        assert time(lost) < time(verified) < time(approved) == time(stop)
        assert before[4] == after[4] == approved[3] == "MC-1"
        assert after[5] == stop[3] == before[5] - (time(lost) - time(before))
        assert time(after) == time(ev("restored")[0]) and used("PLATE") == 10
        assert not any(x[1] == before[2] for x in ev("reported"))
    elif number == 5:
        assert {tuple(x) for x in r["offline"]} == {(p, "absent") for p in ("P07", "P11", "P12")} and not work("外圆磨削")
        assert r["wip"][0]["detail"] == "磨工" and r["wip"][0]["reason"] == "offline"
    elif number == 6:
        a, b = work("套车削")
        assert a[4] != b[4] and a[8] == b[8] == "JIG-1"
        assert ["waiting", b[1], "busy", "同心夹具"] in ev("waiting")
        assert time(b) >= time(a) + a[5]
    elif number == 7:
        rejected, fixed, passed = [ev(k)[0] for k in ("rejected", "corrected", "approved")]
        assert time(rejected) < time(fixed) < time(passed)
        assert len(work("首件确认")) == 2
        assert all(time(e) >= time(passed) for e in ev("dispatched") if e[1] != passed[1])
    elif number == 8:
        assert r["serial"] == 100 and [e[3] for e in ev("split")] == [4, 6]
        assert sum(x[6] for x in work("包装")) == 106  # dispatched 10, reported 4, re-dispatched 6
        assert Counter(e[3] for e in ev("received") if e[2] == "TA-001") == {4: 1, 6: 1, 10: 9}
    elif number == 9:
        assert [e[3] for e in ev("split")] == [4, 6] and used("PLATE") == 30
        assert not any(e[1] == "@B3" for e in ev("dispatched"))
        assert {e[2] for e in ev("split")} <= {e[1] for e in ev("received")}
    elif number == 10:
        heat, = work("调质")
        assert heat[6] == 30 and [x[3] for x in ev("loaded")] == [1, 10, 10, 9]
        assert {x[1] for x in ev("loaded")} == {heat[2]}
        assert {x[2] for x in ev("loaded")} == {x[1] for x in ev("received")}
    elif number == 11:
        rw, = ev("reworked")
        assert r["reworked"] == 2 and r["serial"] == 100 and used("BRG") == 200
        assert [e[3] for e in ev("dispatched") if e[1] == rw[1]] == ["总装", "性能测试", "包装"]
        assert sum(e[3] for e in ev("inspected") if e[2] == "性能测试") == 100
    elif number == 12:
        assert r["scrap"] == 3 and r["serial"] == 100 and used("BOLT") == 103 * 8
        assert ev("makeup") == [["makeup", "MO-100", "TA-001", 3]]
        assert used("STEEL") == 103 and used("TUBE") == 206 and used("PLATE") == 103
        assert ev("scrapped")[0][1] not in {e[1] for e in ev("received")}
    elif number == 13:
        normal, rush = r["orders"]
        assert rush["start"] > normal["start"] and rush["closed"] < normal["closed"]
        assert normal["closed"] > base["orders"][0]["closed"] and r["serial"] == 105
    elif number == 14:
        pause, = ev("interrupted")
        resumed, = ev("resumed")
        assert time(pause) == 28800000 and time(resumed) == 30600000
        assert [x[7] for x in work("外圆磨削")] == ["P07", "P11"]
        assert pause[2] == "shift" and pause[3] == resumed[2] == 45000 and used("STEEL") == 1
    elif number == 15:
        assert ev("maintenance") and ["waiting", "@B1", "offline", "加工中心"] in ev("waiting")
        assert time(work("铣端面")[0]) == time(ev("restored")[0]) == 500000
    elif number == 16:
        owner = {lot[1]: lot[2] for lot in ev("lot")}
        assert all(e[10] == {"OLD": "轴-A", "NEW": "轴-B"}[owner[e[1]]] for e in ev("dispatched"))
        assert work("轴车削") and work("轴精车") and time(work("轴车削")[0]) > time(ev("activated")[0])
    elif number == 17:
        trace, = [x for x in r["trace"] if "SN-000001" in x["serials"]]
        assert {"CU-01", "PL-01", "BR-01", "BT-01"} <= set(trace["sources"])
        assert any(x.startswith("ST-") for x in trace["sources"])
        assert any(x[0] == "inspected" and x[2] == "性能测试" for x in trace["steps"])
        assert any(x[0] == "dispatched" and x[4] == "HT-1" and x[7] == "P06" for x in trace["steps"])
    elif number == 18:
        affected = {"ST-02"}
        for x in r["events"]:
            e = x["event"]
            if e[0] == "consumed" and e[2] in affected:
                affected.add(e[1])
        assert affected == set(r["recalls"])
        held = [sn for t in r["trace"] if t["held"] for sn in t["serials"]]
        assert len(held) == 50 and all(t["held"] == ("ST-02" in t["sources"]) for t in r["trace"])
        assert sum(b["qty"] for b in r["stock"] if b["held"] and b["sku"] == "TA-001") == len(held)
    elif number == 19:
        queues = r["performance"]["queues"]
        assert queues[0]["pool"] == r["performance"]["queue_leader"] == "同心夹具"
        assert queues[0]["wait_ms"] > queues[1]["wait_ms"] > 0
        assert r["orders"][0]["late_ms"] == base["time_ms"] - 14400000 > 0
    elif number == 20:
        assert r == base  # both journal restores preserve even sequence IDs


def verify(directory):
    base = None
    for number in range(1, 21):
        name = f"S{number:02}"
        file = EXAMPLES / (name + ".scm")
        db = directory / (name + ".db")
        r = cli("factory", MODEL, file, db)
        common(r)
        check(number, r, base)
        assert r == cli("factory-replay", MODEL, db, "simulation")
        if number == 1:
            base = r
        (directory / (name + ".json")).write_text(json.dumps(r, ensure_ascii=False))
        print(f"{name} OK   {r['seq']:4} events   {r['serial']:3} serials   {r['time_ms']:9} ms", flush=True)

    study = cli("factory-study", MODEL, EXAMPLES / "S19.scm")
    assert study["baseline_ms"] == base["time_ms"]
    gains = {x["pool"]: x["gain_ms"] for x in study["trials"]}
    assert gains["加工中心"] == 0 and gains["同心夹具"] == 7550000
    (directory / "study.json").write_text(json.dumps(study, ensure_ascii=False, indent=2))

    # A new SKU definition changes execution, without changing the kernel.
    variant = directory / "variant.scm"
    variant.write_text(MODEL.read_text().replace('(need "BOLT" 8)', '(need "BOLT" 9)'))
    r = cli("factory", variant, EXAMPLES / "S01.scm")
    assert not r["fulfilled"] and events(r, "shortage") == [["shortage", "MO-100", "BOLT", 20]]
    cli("factory-replay", variant, directory / "S01.db", "simulation", ok=False)
    cli("factory-replay", MODEL, directory / "S01.db", "live", ok=False)
    cli("factory", MODEL, EXAMPLES / "S01.scm", directory / "S01.db", ok=False)
    # Corrupt a copy, leaving the evidence intact.
    bad = directory / "bad.db"
    with sqlite3.connect(directory / "S04.db") as src, sqlite3.connect(bad) as dest:
        src.backup(dest)
        dest.execute("UPDATE events SET payload='(reported 999 1 0 0)' WHERE kind='reported'")
    assert b"diverged" in cli("factory-replay", MODEL, bad, "simulation", ok=False)
    print("20/20 factory scenarios, replay, variant and tamper checks passed")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        folder = Path(sys.argv[1])
        folder.mkdir(parents=True, exist_ok=False)
        verify(folder)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            verify(Path(tmp))
