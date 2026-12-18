"""Fail when a partial, duplicated or skipped MAT run looks green."""
from pathlib import Path
import json


def require(ok, detail):
    if not ok:
        raise SystemExit(f"MAT evidence: {detail}")


def main():
    out = Path("test-results")
    results = json.loads((out / "mat.json").read_text())
    suites = {str(path) for path in Path("tests").glob("*.ms")}
    pending = set(suites)
    tests, evidence = set(), {}
    for suite in results:
        meta = suite["meta-data"]
        source = meta["test-file"]
        require(source in pending and meta["completed"] and suite["results"], source)
        pending.remove(source)
        for case in suite["results"]:
            key = (source, case["test"])
            require(case["test-file"] == source and key not in tests and case["type"] == "pass", key)
            tests.add(key)
            if "parity" in case["tags"]:
                for a in case["meta-data"]["annotations"]:
                    row = a["value"]
                    if isinstance(row, dict) and "scenario" in row:
                        path = row["scenario"]
                        require(path not in evidence and case["test"] == Path(path).stem, path)
                        evidence[path] = row
    require(not pending, f"missing suites {pending}")
    catalog = json.loads(Path("examples/catalog.json").read_text())["templates"]
    versions = set()
    expected = set()
    for t in catalog:
        require(set(t["checks"]) == {x[0] for x in t["expectations"]}, t["id"])
        for scene, fulfilled, serial, reworked, scrap in t["expectations"]:
            path = f'examples/{t["suite"]}/{scene}.scm'
            require(path not in expected and path in evidence, path)
            expected.add(path)
            row = evidence[path]
            require(row["fulfilled"] == fulfilled and row["serial"] == serial, path)
            require(row["reworked"] == reworked and row["scrap"] == scrap, path)
            require(row["checks"] and row["checks"] == t["checks"][scene], path)
            require(0 < row["batches"] <= row["events"] and row["dispatches"] >= 0, path)
            versions.add(tuple(row["manifest"][k] for k in ("metamodel", "compiler", "rules", "runtime")))
    require(versions == {(21, "factory-compiler/21", "factory-rules/22", "factory-runtime/24")}, versions)
    require(evidence.keys() == expected, "scenario list differs from catalog")
    report = dict(suites=len(suites), passed=len(tests), skipped=0,
                  shared=dict(zip(("metamodel", "compiler", "rules", "runtime"), next(iter(versions)))),
                  scenarios=list(evidence.values()))
    (out / "conformance.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(f'{len(tests)} distinct MAT passes in {len(suites)} suites, {len(evidence)} live/simulation comparisons')


if __name__ == "__main__":
    main()
