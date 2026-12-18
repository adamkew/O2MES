"""End-to-end checks for bound operations, eligibility, comparison and replay."""
from pathlib import Path
from tempfile import TemporaryDirectory

from factory import MODEL, EXAMPLES, cli, events


def verify(directory):
    source = MODEL.read_text()
    drill = '(op "钻孔" "run" 10000 20000 10 "-" 0 (require "加工中心")'
    case = EXAMPLES / "S04.scm"

    def variant(name, old, new):
        assert source.count(old) == 1, (name, old)
        path = directory / (name + ".scm")
        path.write_text(source.replace(old, new))
        return path

    # This formerly produced ten apparently good flanges using PACK-1.
    wrong = variant("pack", drill, drill.replace("加工中心", "包装"))
    error = cli("factory", wrong, case, ok=False).decode()
    assert "法兰-A" in error and "钻孔" in error and "包装" in error, error
    binding = '(bind "mfg:PrecisionDrilling" "CarbonSteel" 10000 20 "um")'
    for reason, change in [
        ("material", binding.replace("CarbonSteel", "Plastic")),
        ("diameter", binding.replace("10000", "21000")),
        ("accuracy", binding.replace(" 20 ", " 9 ")),
    ]:
        failure = cli("factory", variant(reason, binding, change), case, ok=False)
        assert reason.encode() in failure, failure

    f = cli("factory-compile", MODEL)
    assert len(f["ir"]) == 25 and f["manifest"]["ontology_version"] == 2
    assert all(x["semantic"] and x["control"] for x in f["ir"])
    step, = [x for x in f["ir"] if x["op"] == "钻孔" and x["recipe"] == "法兰-A"]
    spec = step["semantic"]
    assert spec["path"][:2] == ["mfg:PrecisionDrilling", "mfg:Drilling"]
    assert spec["rule"] == "mfg:Drilling"
    assert [spec["diameter_um"], spec["tolerance_um"]] == [10000, 20]
    assert {c["asset"] for c in spec["candidates"] if c["accepted"]} == {"MC-1", "MC-2", "P03", "P04", "P05"}
    assert any(c["asset"] == "PACK-1" and not c["accepted"] for c in spec["candidates"])
    db = directory / "s04.db"
    result = cli("factory", MODEL, case, db)
    assert result == cli("factory-replay", MODEL, db, "simulation")
    assert result["manifest"] == f["manifest"] and result["ir"] == f["ir"]
    record, = [x for x in result["verification"]["evidence"] if x["op"] == "钻孔"]
    assert (record["seq"], record["time_ms"], record["machine"], record["worker"]) == (28, 1290000, "MC-2", "P05")
    # Same model identifiers and same event count, but the source has changed.
    changed = variant("cycle", drill, drill.replace("20000", "25000"))
    diff = cli("factory-validate", changed, case, MODEL)
    assert diff["candidate"]["manifest"]["digest"] != diff["baseline"]["manifest"]["digest"]
    assert diff["first_ir"]["before"]["op"] == "钻孔"
    assert diff["first_ir"]["after"]["cycle"] == 25000
    assert diff["first_event"]["after"]["seq"] == record["seq"]
    assert diff["first_frame"]["after"]["time_ms"] == 1550000
    assert cli("factory-replay", changed, db, "simulation", ok=False)
    tighter = variant("tighter", binding, binding.replace(" 20 ", " 15 "))
    diff = cli("factory-validate", tighter, case, MODEL)
    assert diff["first_ir"]["after"]["semantic"]["tolerance_um"] == 15
    assert diff["first_event"] is diff["first_frame"] is None

    # Tightening to 10 um excludes the second machine and changes the
    # actual choice. Removing its provision leaves the same resource pool.
    exact = variant("exact", binding, binding.replace(" 20 ", " 10 "))
    rerouted = cli("factory-validate", exact, case, MODEL)
    assert rerouted["first_event"]["before"]["event"][4] == "MC-2"
    assert rerouted["first_event"]["after"]["event"][4] == "MC-1"
    missing = variant("backup", '(provides "mfg:Drill" "CarbonSteel" 3000 16000 15 "um")', '')
    waiting = cli("factory", missing, case)
    assert ["waiting", "@B1", "offline", "加工中心"] in events(waiting, "waiting")
    resumed, = [x for x in waiting["verification"]["evidence"] if x["op"] == "铣端面" and x["time_ms"] > 200000]
    assert resumed["machine"] == "MC-1" and resumed["time_ms"] == 800000
    assert any(c["asset"] == "MC-2" and c["reason"] == "missing"
               for op in waiting["ir"] if op["op"] == "钻孔" for c in op["semantic"]["candidates"])
    print("P15–P18 · closed-world eligibility, dimensional checks, live IR, audit, comparison and replay passed")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        verify(Path(tmp))
