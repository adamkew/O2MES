"""Exercise both file and stdin adapters with tiny source-shaped fixtures."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

def cli(*args, ok=True, data=""):
    p = subprocess.run(["bin/shadow", *args], input=data, text=True, capture_output=True, timeout=30)
    assert (p.returncode == 0) is ok, (args, p.stderr)
    return json.loads(p.stdout) if ok else p.stderr


def event(n, kind, **fields):
    return json.dumps(dict(schema_version="fab-events-v3", run_id="trial",
                           event_id=f"trial:{n}", event_sequence=n, simulation_time_us=999,
                           event_type=kind, payload=fields)) + "\n"


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    os.environ["O2MES_SHADOW_DIR"] = str(root / "sessions")
    # An old session may not silently disable station and handoff checks.
    older = root / "sessions" / "older"
    older.mkdir(parents=True)
    observation = Path("examples/shadow/machining.observation.scm").read_text()
    mapping = Path("examples/shadow/machining.mapping.scm").read_text()
    (older / "model.scm").write_text(f"(shadow 1 {observation} {mapping} () #f)")
    assert "shadow model changed" in cli("machining", "older", "-", ok=False)
    assert not (older / "journal.db").exists()
    layout = root / "manufacturing.json"
    step = dict(source_step_id="1", tool_group_id="A", kind="processing", processing_unit="lot",
                processing={"mean_seconds": "2"}, sampling_probability="1", batch_min=25, batch_max=50)
    layout.write_text(json.dumps(dict(model=dict(releases=[dict(product_id="P", wafer_count=25)], routes=[dict(product_id="P", steps=[step])]))))
    m = dict(lot_id="L", carrier_id="C", visit_id="V")
    move = dict(lot_id="L", carrier_id="C", vehicle_id="H")
    visit = dict(lot_id="L", id="V", execution_id="B", source_step_id="1", tool_id="A:tool:1")
    lines = [event(1, "lot_admitted", lot_id="L", product_id="P", wafer_count=25),
             event(2, "batch_committed", id="B", members=[m], tool_id="A:tool:1"),
             event(3, "transfer_picked_up", id="T", origin_id="entry", destination_id="port", visit_id="V", **move),
             event(4, "oht_load_completed", transfer_id="T", port_id="entry", **move),
             event(5, "transfer_delivered", origin_id="entry", id="T", destination_id="port", visit_id="V", **move),
             event(6, "oht_unload_completed", transfer_id="T", port_id="port", **move),
             event(7, "batch_member_arrived", assembly_id="B", **m),
             event(8, "processing_started", **visit),
             event(9, "batch_processing_started", id="B"),
             event(10, "processing_completed", **visit),
             event(11, "lot_exited", lot_id="L")]
    (root / "events.jsonl").write_text("".join(l for i, l in enumerate(lines) if i not in (3, 5)))
    (root / "oht.jsonl").write_text(lines[3] + lines[5])
    (root / "manifest.json").write_text(json.dumps(dict(run_id="trial", last_committed_sequence=len(lines))))
    args = ["synthetic", "fixture", layout, root]
    result = cli(*args)
    assert result.pop("duplicates") == 0
    assert result["observations"] == len(lines) and result["wip"] == 0 and not result["issues"]
    assert all(result["counts"][k] == 1 for k in ("native", "verified-move", "verified-batch", "exit"))
    assert cli(*args)["duplicates"] == len(lines)
    assert cli("audit", "fixture") == result
    assert cli("list")["sessions"] == [result]
    cli("audit", "../fixture", ok=False)
    cli("industrial", "fixture", "-", ok=False, data=lines[0])
    cli("synthetic", "broken", layout, "-", ok=False, data=lines[0] + lines[2])
    assert cli("audit", "broken")["observations"] == 1
    cli("synthetic", "broken", layout, "-", ok=False, data=lines[1].replace("trial", "other"))
    assert cli("synthetic", "broken", layout, "-", data="".join(lines))["duplicates"] == 1
    (root / "oht.jsonl").write_text(lines[2])
    cli(*args, ok=False)  # A complete journal cannot mask a truncated input.
    cli("synthetic", "missing", layout, root, ok=False)
    assert "missing" not in [r["session"] for r in cli("list")["sessions"]]
    # Transport alone is insufficient. The actual load and exact visit
    # identity must agree with the declaration before a report can advance.
    original = layout.read_text()
    for name, changed, issue in [
            ("under", original.replace('"batch_min": 25', '"batch_min": 50'), "invalid-batch"),
            ("wrong", original, "batch-member")]:
        layout.write_text(changed)
        raw = "".join(lines)
        if name == "wrong":
            raw = raw.replace('"tool_id": "A:tool:1"', '"tool_id": "A:tool:2"', 1)
        result = cli("synthetic", name, layout, "-", data=raw)
        assert result["issues"][issue] and result["counts"]["paired"] == 1
        assert not result["counts"].get("native", 0)

    # With no skip evidence a later start stays an observed gap. A trusted
    # skip only moves the current optional step, never a mandatory one.
    steps = [dict(step, source_step_id=str(i), sampling_probability="0.5" if i == 2 else "1")
             for i in range(1, 4)]
    for item in steps:
        item.pop("batch_min")
        item.pop("batch_max")
    layout.write_text(json.dumps(dict(model=dict(releases=[dict(product_id="P", wafer_count=25)],
                                                 routes=[dict(product_id="P", steps=steps)]))))
    base = [lines[0], event(2, "processing_started", **visit), event(3, "processing_completed", **visit)]
    last = dict(visit, source_step_id="3", id="V3", execution_id="B3")
    for name, proof in [("gap", []), ("proof", [event(4, "visit_skipped", lot_id="L", source_step_id="2")]),
                        ("mandatory", [event(4, "visit_skipped", lot_id="L", source_step_id="3")])]:
        seq = 4 + len(proof)
        raw = "".join(base + proof + [event(seq, "processing_started", **last),
                                       event(seq + 1, "processing_completed", **last)])
        result = cli("synthetic", name, layout, "-", data=raw)
        assert result["counts"]["paired"] == 2
        assert result["counts"]["native"] == (2 if name == "proof" else 1)
        if name == "proof":
            assert result["counts"]["optional-skipped"] == 1 and not result["issues"]
        else:
            assert result["issues"] == {("route-gap" if name == "gap" else "invalid-skip"): 1}
    # A physical deviation is still a fact. The inclusive boundary must
    # survive the millisecond model / microsecond observer conversion.
    with_edges = [dict(steps[0], dedication_target="3",
                       cqt={"target_step_id": "3", "threshold_us": 1000}), *steps[1:]]
    layout.write_text(json.dumps(dict(model=dict(releases=[dict(product_id="P", wafer_count=25)],
                                                 routes=[dict(product_id="P", steps=with_edges)]))))
    for name, end, tool, issues in [
        ("ontime", 1999, "A:tool:1", {}),
        ("late", 2000, "A:tool:2", {"wait-exceeded": 1, "machine-mismatch": 1}),
    ]:
        target = dict(last, tool_id=tool)
        changed = [dict(json.loads(event(i, kind, **target)), simulation_time_us=end)
                   for i, kind in [(5, "processing_started"), (6, "processing_completed")]]
        raw = "".join(base + [event(4, "visit_skipped", lot_id="L", source_step_id="2")] +
                      [json.dumps(x) + "\n" for x in changed])
        observed = cli("synthetic", name, layout, "-", data=raw)
        assert observed["counts"]["native"] == 2 and observed["issues"] == issues, observed
        if not issues:
            assert observed["counts"]["machine-match"] == observed["counts"]["wait-met"] == 1

    # A second physical owner must not be hidden by separate order projections.
    layout.write_text(original.replace(', "batch_min": 25, "batch_max": 50', ''))
    second = dict(visit, lot_id="Other", id="Y", execution_id="second")
    conflict = "".join([lines[0], event(2, "lot_admitted", lot_id="Other", product_id="P", wafer_count=25),
                        event(3, "processing_started", **visit), event(4, "processing_started", **second),
                        event(5, "processing_completed", **second), event(6, "processing_completed", **visit)])
    check = cli("synthetic", "conflict", layout, "-", data=conflict)
    assert check["issues"]["activity-rejected"] == 2
    assert check["activity"]["closed"] == check["counts"]["native"] == 1
    assert check["activity"]["occupied"] == 0

    # Reject substituted unload ports even when the delivery had a valid identity.
    layout.write_text(original)
    raw = "".join(lines).replace('"port_id": "port"', '"port_id": "unknown"')
    check = cli("synthetic", "port", layout, "-", data=raw)
    assert check["issues"]["activity-rejected"] and check["activity"]["moving"] == 1
    assert not check["counts"].get("native", 0)
    assert not check["counts"].get("verified-move", 0)

    # A missing member cannot be supplied by a repeated end signal.
    model = json.loads(original)
    op = model["model"]["routes"][0]["steps"][0]
    op.pop("batch_min")
    op.pop("batch_max")
    op["cascade_interval_us"] = 1
    model["model"]["releases"][0]["wafer_count"] = 2
    layout.write_text(json.dumps(model))
    unit = dict(id="u0", lot_id="L", execution_id="B", index=0)
    raw = "".join([event(1, "lot_admitted", lot_id="L", product_id="P", wafer_count=2),
                   event(2, "processing_started", **visit), event(3, "cascade_unit_started", **unit),
                   event(4, "cascade_slot2_started", **unit), event(5, "cascade_unit_completed", **unit),
                   event(6, "cascade_unit_completed", **unit), event(7, "processing_completed", **visit)])
    check = cli("synthetic", "missing-unit", layout, "-", data=raw)
    assert check["issues"]["activity-rejected"] == 2 and check["activity"]["units"] == 1
    assert not check["counts"].get("native", 0) and check["activity"]["visiting"] == 1
    print("Shadow CLI merge, factory completion, evidence, rejection, idempotency, audit and stream resume passed")
