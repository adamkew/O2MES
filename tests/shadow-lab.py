"""Compare committed Docker captures with the Shadow projection and independent replays."""
import json
import shlex
import sqlite3
from pathlib import Path
import subprocess
import sys

from shadow_activity import check_activity
from shadow_constraints import check_constraints

args = [x for x in sys.argv[1:] if x != "--fabs"]
run = args[0] if args else "lab"


def cli(*args):
    return json.loads(subprocess.check_output(args, timeout=480))


def check_projection(source, output, report):
    # Independent evidence from the simulator, including batches that were
    # still open when the simulation stopped. No forecast counts as a finish.
    path = output / "simulation" if source == "synthetic" else output
    admitted, groups, visits, finished = {}, {}, {}, set()
    skipped = opening = middle = returns = exits = 0
    with (path / "events.jsonl").open() as stream:
        for line in stream:
            event = json.loads(line)
            p, kind = event["payload"], event["event_type"]
            if kind == "lot_admitted":
                admitted[p["lot_id"]] = p
                opening += p.get("initial_wip", False)
                middle += p.get("initial_step", 1) > 1
            elif kind == "batch_committed":
                members = [x["lot_id"] for x in p["members"]]
                assert len(set(members)) == len(members)
                groups[p["id"]] = (p["tool_id"], sum(admitted[x]["wafer_count"] for x in members), members)
            elif kind == "processing_started":
                assert p["id"] not in visits
                visits[p["id"]] = (p["execution_id"], p["lot_id"], p["tool_id"], p["source_step_id"])
            elif kind in ("lot_free", "processing_completed"):
                assert visits[p["id"]] == (p["execution_id"], p["lot_id"], p["tool_id"], p["source_step_id"])
                assert p["id"] not in finished
                finished.add(p["id"])
                skipped += len(p.get("skipped_steps", [])) + bool(p.get("skipped_return_from"))
                if p.get("next_step_id"):
                    returns += int(p["next_step_id"]) < int(p["source_step_id"])
            elif kind == "visit_skipped":
                skipped += 1
            elif kind == "lot_exited":
                exits += 1
    journal = Path(".runtime/shadow") / report["session"] / "journal.db"
    actual, closed = {}, set()
    with sqlite3.connect(journal.resolve().as_uri() + "?mode=ro", uri=True) as db:
        for (payload,) in db.execute("SELECT payload FROM events WHERE kind IN ('projection-batch','projection-batch-closed')"):
            kind, group, *fields = shlex.split(payload[1:-1])
            if kind == "projection-batch":
                assert group not in actual
                actual[group] = (fields[1], int(fields[2]), fields[3:])
            else:
                assert group not in closed and int(fields[0]) == len(actual[group][2])
                closed.add(group)
    assert groups == actual
    expected = {group for group, (_, _, members) in groups.items() if
                {visits[k][1] for k in finished if visits[k][0] == group} == set(members)}
    mixed = sum(len({admitted[id]["product_id"] for id in ids}) > 1 for _, _, ids in groups.values())
    assert closed == expected and report["open_groups"] == len(groups) - len(closed)
    counts = report["counts"]
    for key, n in {"native-admit": len(admitted), "native": len(finished), "adopted-wip": opening,
                   "mid-route": middle, "native-batch": len(groups), "mixed-batch": mixed,
                   "batch-closed": len(closed), "native-exit": exits, "native-rework": returns,
                   "optional-skipped": skipped}.items():
        assert counts.get(key, 0) == n, (key, n, counts)
    assert report["wip"] == len(admitted) - exits
    assert not report["issues"], report["samples"]


def check(source, run):
    name = source + "-" + run
    original = cli("bin/shadow", "audit", name)
    repeated = cli("bin/plants", "replay", source, run)
    assert repeated.pop("duplicates") == original["observations"] > 0
    assert original == repeated
    output = Path(".runtime/plants") / run / source
    if source == "synthetic":
        manifest = json.loads((output / "simulation/manifest.json").read_text())
        assert original["observations"] == manifest["last_committed_sequence"]
        assert original["wip"] == manifest["wip_count"]
        assert original["counts"].get("exit", 0) == manifest["exited_count"]
    else:
        with (output / "events.jsonl").open() as stream:
            assert original["observations"] == sum(1 for _ in stream)
    counts = original["counts"]
    if original.get("projection") in (3, 4, 5):
        check_activity(original['source'], output, original)
    if source in ("synthetic", "pyscfab"):
        assert [r[1] for r in original["routes"]] == [583, 343]
        assert counts.get("route-match", 0) == counts.get("start", 0)
        assert counts.get("paired", 0) == counts.get("finish", 0)
        assert counts.get("native", 0) <= counts.get("paired", 0)
        if original.get("projection") in (2, 3, 4, 5):
            check_projection(source, output, original)
            if original["projection"] >= 4:
                check_constraints(source, output, original)
        elif "--fabs" in sys.argv:
            raise AssertionError("expected current factory projection")
    print(name, original["observations"], "verified", original["issues"], flush=True)
    return original["observations"]


sources = ["synthetic", "pyscfab"]
if "--fabs" not in sys.argv:
    sources.append("machining")
n = sum(check(source, run) for source in sources)
if len(args) > 1:
    n += check("pyscfab", args[1])
print(n, "observations across Docker captures, journal audit and idempotent replay")
