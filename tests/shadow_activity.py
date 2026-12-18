"""Reconstruct physical intervals from Docker exports independently of Scheme."""
from collections import Counter
import json
from pathlib import Path
import shlex
import sqlite3


def check_activity(source, output, report):
    file = output / ("simulation" if source == "synthetic" else "")
    rows = [json.loads(line) for path in file.glob("*.jsonl") for line in path.open()]
    rows.sort(key=lambda e: e["event_sequence"])
    assert [e["event_sequence"] for e in rows] == list(range(1, len(rows) + 1))
    expected, visits, busy, moving, occurrences = [], {}, {}, {}, Counter()
    totals = Counter()
    groups, receipts, unloaded, arrivals, units = {}, set(), set(), set(), {}
    pickups, admissions, started = {}, {}, set()

    def event(kind, *args):
        expected.append((kind, *map(str, args)))

    def claim(tool, owner):
        assert tool not in busy
        busy[tool] = owner, us
        event("resource-claimed", tool, owner, us)

    def release(tool, owner):
        actual, since = busy.pop(tool)
        assert actual == owner
        totals["busy_us"] += us - since
        totals["releases"] += 1
        event("resource-released", tool, owner, us)

    def start(key, lot, recipe, step, tool, owner):
        assert key not in started and lot not in visits
        started.add(key)
        assert busy[tool][0] == owner
        occurrences[lot, recipe, step] += 1
        ordinal = occurrences[lot, recipe, step]
        visits[lot] = key, step, tool, owner, us, ordinal
        totals["opened"] += 1
        event("visit-opened", key, lot, recipe, step, tool, owner, us, ordinal)

    def finish(lot, tool):
        key, step, actual, owner, since, ordinal = visits.pop(lot)
        assert tool == actual
        totals["visit_us"] += us - since
        totals["closed"] += 1
        event("visit-closed", key, lot, step, tool, owner, "done", us, ordinal, us - since)
        return owner

    def load(key, vehicle, carrier, src, dst, members):
        assert vehicle not in busy and vehicle not in moving
        assert len(members) == len(set(members)) and not set(members).intersection(visits)
        moving[vehicle] = key, carrier, dst, members, us
        totals["loads"] += 1
        event("transfer-loaded", key, vehicle, carrier, src, dst, *members, us)

    def unload(key, vehicle, carrier, dst, members):
        *manifest, since = moving.pop(vehicle)
        assert manifest == [key, carrier, dst, members]
        totals["transport_us"] += us - since
        totals["delivered_members"] += len(members)
        totals["deliveries"] += 1
        totals["releases"] += 1
        event("transfer-unloaded", key, vehicle, carrier, dst, *members, us, us - since)

    for e in rows:
        us, t, p, eid = e["simulation_time_us"], e["event_type"], e["payload"], e["event_id"]
        if source in ("synthetic", "pyscfab"):
            tool, owner, lot = p.get("tool_id"), p.get("execution_id"), p.get("lot_id")
            if t == "lot_admitted":
                admissions[lot] = p["product_id"]
            elif t == "batch_committed":
                groups[p["id"]] = {m["lot_id"] for m in p["members"]}
            elif t == "processing_started":
                if tool not in busy:
                    claim(tool, owner)
                else:
                    assert lot in groups[owner]
                start(p["id"], lot, admissions[lot], p["source_step_id"], tool, owner)
            elif t == "machine_released":
                release(tool, owner)
            elif t in ("processing_completed", "lot_free"):
                assert finish(lot, tool) == owner
                if owner in groups:
                    groups[owner].remove(lot)
                if source == "synthetic" and not groups.get(owner):
                    release(tool, owner)
            elif t == "transfer_picked_up":
                pickups[p["id"]] = p
            elif t == "oht_load_completed":
                q = pickups[p["transfer_id"]]
                assert p["port_id"] == q["origin_id"]
                load(q["id"], p["vehicle_id"], p["carrier_id"], p["port_id"], q["destination_id"], [lot])
            elif t == "oht_unload_completed":
                unload(p["transfer_id"], p["vehicle_id"], p["carrier_id"], p["port_id"], [lot])
            elif t.startswith("cascade_"):
                stage = {"cascade_unit_started": "begin", "cascade_slot2_started": "next",
                         "cascade_unit_completed": "end"}[t]
                assert visits[lot][3] == owner
                assert units.get(p["id"]) == {"begin": None, "next": "begin", "end": "next"}[stage]
                units[p["id"]] = stage
                totals["units"] += stage == "end"
                event("visit-unit", visits[lot][0], p["id"], stage, us)
        elif source == "machining":
            d, sn, station = p["data"], p["sn"], p["station"]
            if t == "transport_loaded":
                load(d["move"], d["vehicle"], d["move"], d["origin"], d["destination"], d["members"])
            elif t in ("delivered", "to_raw_store"):
                receipts.add((sn, d.get("to", "store")))
            elif t == "transport_unloaded":
                members, dest = d["members"], d["destination"]
                if dest == "asrs":
                    assert members == d["received"]
                else:
                    for part in members:
                        receipts.remove((part, dest))
                unload(d["move"], d["vehicle"], d["move"], dest, members)
                if dest == "cnc_in":
                    arrivals.update(members)
                unloaded.update(members)
            elif t == "machining_start":
                arrivals.remove(sn)
                claim(station, eid)
                start(eid, sn, "machining", "machine", station, eid)
            elif t == "machined":
                release(station, finish(sn, station))
            elif t == "stored":
                assert sn in unloaded
        totals["peak"] = max(totals["peak"], len(busy) + len(moving))

    totals["claims"] = totals["releases"] + len(busy) + len(moving)
    totals.update(occupied=len(busy) + len(moving), visiting=len(visits), moving=len(moving),
                  in_transit=sum(len(m[3]) for m in moving.values()))
    assert not report["issues"], report["samples"]
    assert Counter(report["activity"]) == totals, (totals, report["activity"])
    assert totals["closed"] == report["counts"].get("native", 0)
    path = Path(".runtime/shadow") / report["session"] / "journal.db"
    actual = []
    with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as db:
        for kind, raw in db.execute("""SELECT kind,payload FROM events WHERE kind IN
            ('resource-claimed','resource-released','visit-opened','visit-closed',
             'visit-unit','transfer-loaded','transfer-unloaded','transfer-handoff','dispatched') ORDER BY seq"""):
            fields = shlex.split(raw[1:-1])
            if kind == "visit-opened":
                del fields[7]  # Local validation granularity isn't an upstream signal.
            actual.append(tuple(fields))
    assert len(actual) == len(expected), (len(actual), len(expected))
    for i, (left, right) in enumerate(zip(actual, expected)):
        assert left == right, (i, left, right)
    print(report["session"], len(actual), "physical events matched", flush=True)
