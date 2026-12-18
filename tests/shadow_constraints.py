"""Compare every classified start with source routing, timestamp and actual tool."""
from collections import Counter
import csv
import json
from pathlib import Path
import shlex
import sqlite3


def check_constraints(source, output, report):
    root = Path(".runtime/shadow-sources") / source
    incoming = {}
    if source == "synthetic":
        routes = json.loads((root / "layout/manufacturing.json").read_text())["model"]["routes"]
        for route in routes:
            sku = route["product_id"]
            for s in route["steps"]:
                if s["cqt"]:
                    incoming[sku, s["cqt"]["target_step_id"], "wait"] = s["source_step_id"], s["cqt"]["threshold_us"]
                if s["dedication_target"]:
                    incoming[sku, s["dedication_target"], "machine"] = s["source_step_id"], None
        output = output / "simulation"
    else:
        folder = root / "datasets/SMT2020_HVLM"
        for part in csv.DictReader((folder / "part.txt").open(), delimiter="\t"):
            sku = part["PART"]
            for s in csv.DictReader((folder / part["ROUTEFILE"]).open(), delimiter="\t"):
                if s["STEP_CQT"]:
                    scale = {"hr": 3600, "min": 60, "sec": 1}[s["CQTUNITS"]]
                    incoming[sku, s["STEP_CQT"], "wait"] = s["STEP"], int(float(s["CQT"]) * scale * 1e6)
                if s["FORSTEP"]:
                    incoming[sku, s["FORSTEP"], "machine"] = s["STEP"], None
    assert Counter(k[2] for k in incoming) == {"wait": 66, "machine": 18}
    products, proof, expected, counts = {}, {}, [], Counter()
    for e in map(json.loads, (output / "events.jsonl").open()):
        p, kind, us = e["payload"], e["event_type"], e["simulation_time_us"]
        lot, target = p.get("lot_id"), p.get("source_step_id")
        if kind == "lot_admitted":
            products[lot] = p["product_id"]
        elif kind in ("lot_free", "processing_completed"):
            proof[lot, target] = us, p["tool_id"], e["event_id"]
        elif kind == "processing_started":
            for rule in ("wait", "machine"):
                key = products[lot], target, rule
                if key not in incoming:
                    continue
                step, duration = incoming[key]
                at, tool, ref = proof.get((lot, step), (-1, "", ""))
                due = at + duration if duration and ref else -1
                if not ref:
                    result = rule + "-unknown"
                elif rule == "wait":
                    result = "wait-met" if us <= due else "wait-exceeded"
                else:
                    result = "machine-match" if p["tool_id"] == tool else "machine-mismatch"
                counts[result] += 1
                expected.append([lot, step, target, result, ref, e["event_id"], str(at), str(us),
                                 str(due), tool if rule == "machine" else "", p["tool_id"]])
    path = Path(".runtime/shadow") / report["session"] / "journal.db"
    with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as db:
        actual = [shlex.split(x[0][1:-1])[1:] for x in db.execute(
            "SELECT payload FROM events WHERE kind='projection-check' ORDER BY seq")]
    assert expected == actual, (len(expected), len(actual), next(((a, b) for a, b in zip(expected, actual) if a != b), None))
    for key, value in counts.items():
        assert report["counts"].get(key) == value
    print(report["session"], "constraint proofs", dict(counts), flush=True)
