"""Run the electronics fixtures against fresh SQLite streams via the common CLI."""
from collections import Counter
from pathlib import Path
import json
import sqlite3
import sys
import tempfile

from factory import cli, events

ROOT = Path("examples/smt")
MODEL = ROOT / "electronics.scm"
SERIALS = (12, 10, 1, 1, 1, 1, 2, 1, 1, 1, 3, 0, 1)
STEPS = ["锡膏印刷", "SPI", "贴片", "回流焊", "AOI", "焊点复核与补焊", "ICT",
         "整机装配", "固件烧录", "FCT", "包装贴标"]


def check(i, r):
    def ev(kind):
        return events(r, kind)

    def work(step):
        return [e for e in ev("dispatched") if e[3] == step]

    def readings(name):
        return [m["value"] for m in x["measurements"] if m["characteristic"] == name]

    x = r["execution"]
    assert r["ok"] and r["mode"] == "simulation" and r["manifest"]["ontology"] == "ems"
    assert r["seq"] == len(r["events"]) and r["fulfilled"] == (i not in (11, 12))
    assert r["serial"] == len(x["units"]) == SERIALS[i - 1]
    assert len({u["id"] for u in x["units"]}) == sum(b["qty"] for b in r["stock"] if b["bin"] == "FG") == r["serial"]
    assert r["verification"]["checked"] == r["verification"]["bound"] == len(ev("dispatched"))
    assert r["reworked"] == (1 if i in (3, 5, 6, 13) else 0)
    assert r["scrap"] == (1 if i == 4 else 0)
    assert bool(r["runs"]) == bool(r["wip"]) == (i == 12)
    latest = {m["token"]: m for m in x["measurements"]}
    assert len(latest) == len(x["decisions"])
    for d in x["decisions"]:
        m = latest[d["token"]]
        assert (m["reference"], m["pass"]) == (d["reference"], d["action"] == "accept")

    if i == 1:
        assert [e["event"][0] for e in r["events"][:3]] == ["job-scheduled", "supplied", "job-released"]
        assert not ev("shortage") and r["operations"]["jobs"][0]["phase"] == "completed"
        assert len(x["decisions"]) == 48 and all(m["pass"] for m in latest.values())
        assert len(r["trace"]) == 12 and len(ev("dispatched")) == 132
        for trace in r["trace"]:
            assert [e[3] for e in trace["steps"] if e[0] == "dispatched"] == STEPS
        used = Counter()
        for _, _, _, sku, qty in ev("consumed"):
            used[sku] += qty
        assert used == dict(PCB=12, PASTE=12, MCU=12, CAP=48, PCBA=12, CASE=12, CABLE=12)
        boards = [u["parts"][0] for u in x["units"]]
        assert len({p["lot"] for p in boards}) == 12
        reels = Counter(s for p in boards for s in p["sources"] if s.startswith("REEL-"))
        assert reels == {"REEL-A": 2, "REEL-B": 6, "REEL-C": 4}
    elif i == 2:
        assert ev("shortage") == [["shortage", "SHORT", "MCU", 2]]
        assert ev("supplied") == [["supplied", "REEL-C", "MCU", 2]]
        # A missing MCU blocks placement, not printing or SPI. Only the
        # two boards already waiting for placement consume the late reel.
        before = Counter(row['event'][3] for row in r['events']
                         if row['event'][0] == 'dispatched' and row['time_ms'] < 1000000)
        assert [before[step] for step in ('锡膏印刷', 'SPI', '贴片')] == [10, 10, 8]
        supplied = [row for row in r['events'] if row['event'][0] == 'consumed' and row['event'][2] == 'REEL-C']
        assert len(supplied) == 2 and all(row['time_ms'] == 1000000 for row in supplied)
        assert {row['event'][1] for row in supplied} == {row['event'][1] for row in r['events']
            if row['time_ms'] == 1000000 and row['event'][0] == 'dispatched' and row['event'][3] == '贴片'}
        assert sum(row["event"][0] == "serialized" and row["time_ms"] < 1000000 for row in r["events"]) == 8
    elif i == 3:
        assert readings("PasteHeight") == [72, 110] and len(work("锡膏印刷")) == 2
        assert len(work("贴片")) == sum(e[3] == "MCU" for e in ev("consumed")) == 1
    elif i == 4:
        assert readings("Defects") == [2, 0] and ev("makeup") == [["makeup", "SCRAP", "PCBA", 1]]
        assert ev("scrapped")[0][1] != x["units"][0]["parts"][0]["lot"]
        assert len(work("贴片")) == 2 and len(work("ICT")) == 1
    elif i == 5:
        assert readings("Rail") == [3010, 3310, 3305] and len(work("焊点复核与补焊")) == 2
        assert latest[work("ICT")[-1][2]]["supersedes"] == "ICT-RAW"
        assert [d["reference"] for d in x["decisions"] if d["reference"].startswith("ICT-")] == ["ICT-LOW", "ICT-CORR"]
    elif i in (6, 13):
        assert readings("Output") == [4700, 5000]
        assert len(work("整机装配")) == len(work("固件烧录")) == 2
        assert len(work("包装贴标")) == sum(e[3] == "PCBA" for e in ev("consumed")) == 1
        if i == 13:
            wire = x["units"][0]["parts"][2]
            assert (wire["lot"], wire["reference"]) == ("WIRE-23", "SCAN-23")
    elif i == 7:
        assert [(e[1], e[4]) for e in ev("job") if e[2] == "PCBA"] == [("OLD", "SMT-A"), ("NEW", "SMT-B")]
        assert [(e[10], e[4], e[5]) for e in work("贴片")] == [("SMT-A", "PNP-1", 15000), ("SMT-B", "PNP-2", 18000)]
        step, = [s for s in r["ir"] if s["recipe"] == "SMT-B" and s["op"] == "贴片"]
        assert [c["asset"] for c in step["semantic"]["candidates"] if c["accepted"] and c["role"] == "machine"] == ["PNP-2"]
    elif i == 8:
        incident, = x["incidents"]
        assert (incident["cause"], incident["chosen"], incident["target"]) == ("fault", "transfer", "PNP-2")
        assert incident["selected"]["feasible"] and len(incident["options"]) == 3
        assert [(e[4], e[5]) for e in work("贴片")] == [("PNP-1", 15000), ("PNP-2", 11000)]
        assert ev("repair-reviewed")[0][3] == "pass" and not r["offline"]
    elif i == 9:
        run, = work("贴片")
        assert [(e[1], e[2]) for e in ev("uncertain")] == [(run[2], "timeout"), (run[2], "lost")]
        assert [e[4] for e in ev("reconciled")] == ["PNP-ACK", "PNP-FOUND"]
        assert sum(e[1] == run[2] for e in ev("reported")) == 1
    elif i == 10:
        unit, = x["units"]
        swap, = unit["history"]
        recheck, = unit["rechecks"]
        assert (swap["old_ref"], swap["old_lot"], swap["new_lot"]) == ("SCAN-A", "WIRE-A", "WIRE-B")
        assert unit["parts"][2]["lot"] == "WIRE-B" and unit["revision"] == recheck["revision"] == 2
        assert recheck["pass"] and not unit["needs_check"] and not unit["held"] and x["cases"][0]["closed"]
    elif i == 11:
        case, = x["cases"]
        affected = {u["id"] for u in x["units"] if "REEL-A" in u["parts"][0]["sources"]}
        assert len(affected) == 2 and affected == set(case["serials"]) == {u["id"] for u in x["units"] if u["held"]}
        assert {e["current"] for e in case["impact"]} == {"possible"} and not case["closed"]
    elif i == 12:
        run, = r["runs"]
        assert (run["step"], run["state"]) == ("FCT", "inspecting")
        assert not readings("Output") and not work("包装贴标")


def verify(folder):
    for i in range(1, len(SERIALS) + 1):
        name = f"E{i:02}"
        db = folder / (name + ".db")
        result = cli("factory", MODEL, ROOT / (name + ".scm"), db)
        check(i, result)
        assert result == cli("factory-replay", MODEL, db, "simulation")
        (folder / (name + ".json")).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        print(f"{name} OK  {result['seq']:4} events  {result['serial']:2} serials  replay identical", flush=True)

    # Validate the exact journal first, then corrupt a disposable copy only.
    with tempfile.TemporaryDirectory() as scratch:
        db = Path(scratch) / "proof.db"
        result = cli("factory", MODEL, ROOT / "verified.scm", db)
        assert result["fulfilled"] and result["serial"] == 1
        assert result == cli("factory-replay", MODEL, db, "simulation")
        with sqlite3.connect(db) as stream:
            changed = stream.execute("UPDATE events SET payload=replace(payload,'READBACK-1','ALTERED-2') "
                                     "WHERE kind='prove-program' AND instr(payload,'READBACK-1')>0")
            assert changed.rowcount == 1
        stream.close()
        cli("factory-replay", MODEL, db, "simulation", ok=False)
    print("Verified assembly replay identical. Altered program evidence refused.")

    # Tighten FCT via model data alone. Even a previously passing 5000 mV
    # must now wait for disposition and the original stream stays version-bound.
    variant = folder / "tighter.scm"
    variant.write_text(MODEL.read_text(encoding="utf-8").replace('3 "mV" 4900 5100', '4 "mV" 5010 5100'), encoding="utf-8")
    r = cli("factory", variant, ROOT / "E03.scm")
    assert not r["fulfilled"] and not r["serial"] and r["runs"][0]["step"] == "FCT"
    assert not r["execution"]["measurements"][-1]["pass"]
    cli("factory-replay", variant, folder / "E03.db", "simulation", ok=False)
    print("FCT model variant changed disposition and refused incompatible replay")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        target = Path(sys.argv[1])
        target.mkdir(parents=True, exist_ok=False)
        verify(target)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            verify(Path(tmp))
