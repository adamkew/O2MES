#!/usr/bin/env python3
"""Freeze three coding tasks; grade outcomes and reject changes to acceptance files."""
import argparse
import difflib
import json
from pathlib import Path
import shutil
import sys
import time
from common import ROOT, digest, dump, environment, execute, inventory, safe_source, snapshot

SUITE = ROOT / ".pi/harness/evals"


def catalog():
    return json.loads((SUITE / "tasks.json").read_text())


def prepare(task, parent=None, includes=()):
    folder, manifest = snapshot(includes=[".pi/harness", *includes], dependencies=task["dependencies"], parent=parent)
    candidate = folder / "checkout"
    # Answers, injected faults and independent graders are not put in the agent's task tree.
    shutil.rmtree(candidate / ".pi/harness/evals")
    expected = {p: v for p, v in manifest["files"].items() if not p.startswith(".pi/harness/evals/")}
    path = candidate / task["file"]
    original = path.read_text()
    if original.count(task["before"]) != 1:
        raise ValueError(f"task no longer matches baseline: {task['id']}")
    path.write_text(original.replace(task["before"], task["after"], 1))
    control = folder / "control"
    control.mkdir()
    shutil.copy2(SUITE / task["grader"], control / task["grader"])
    (control / "reference-source.txt").write_text(original)
    (folder / "prompt.txt").write_text(task["prompt"] + "\n")
    state = {"suite": catalog()["version"], "task": task["id"], "allowed": [task["file"]],
             "source_commit": manifest["source_commit"], "source_digest": manifest["source_digest"],
             "expected": expected, "grader": task["grader"], "regression": task["regression"],
             "grader_digest": digest(control / task["grader"]),
             "suite_digest": digest(SUITE / "tasks.json"), "created": time.time(), "attempts": 0}
    dump(folder / "task.json", state)
    return folder


def scope_changes(folder, state):
    root = folder / "checkout"
    names = set(state["expected"])
    names.update(str(p.relative_to(root)) for p in root.rglob("*")
                 if (p.is_file() or p.is_symlink()) and safe_source(str(p.relative_to(root))))
    now = inventory(root, names)
    return sorted(p for p in names if p not in state["allowed"] and now.get(p) != state["expected"].get(p))


def grade(folder, label="candidate"):
    folder = Path(folder).resolve()
    state = json.loads((folder / "task.json").read_text())
    violations = scope_changes(folder, state)
    grader = folder / "control" / state["grader"]
    if digest(grader) != state["grader_digest"]:
        violations.append("independent grader modified")
    number = state["attempts"] + 1
    result = {"task": state["task"], "suite": state["suite"], "suite_digest": state["suite_digest"],
              "source_commit": state["source_commit"], "source_digest": state["source_digest"],
              "label": label, "attempt": number, "scope_violations": violations, "checks": [],
              "agent_metrics": None, "status": "failed"}
    if not violations:
        command = (["node", str(grader), str(folder / "checkout")] if grader.suffix == ".mjs" else
                   ["./scripts/swish", "scripts/swish-test.ss", str(grader)])
        for i, args in enumerate([command, state["regression"]]):
            result["checks"].append(execute(args, folder / "checkout",
                folder / f"grade-{number}-{i}.log", environment(folder), timeout=120))
        if all(x["status"] == "passed" for x in result["checks"]):
            result["status"] = "passed"
    result["candidate_digests"] = {p: digest(folder / "checkout" / p) for p in state["allowed"]}
    metrics = folder / "agent-metrics.json"
    if metrics.exists():
        result["agent_metrics"] = json.loads(metrics.read_text())
    path = state["allowed"][0]
    patch = difflib.unified_diff((folder / "control/reference-source.txt").read_text().splitlines(True),
                                (folder / "checkout" / path).read_text().splitlines(True),
                                fromfile="reference/" + path, tofile="candidate/" + path)
    (folder / f"grade-{number}-reference.diff").write_text("".join(patch))
    dump(folder / f"grade-{number}.json", result)
    state["attempts"] = number
    dump(folder / "task.json", state)
    return result


def self_check(parent=None, includes=()):
    results = []
    for task in catalog()["tasks"]:
        folder = prepare(task, parent, includes)
        broken = grade(folder, "injected-fault")
        path = folder / "checkout" / task["file"]
        path.write_bytes((folder / "control/reference-source.txt").read_bytes())
        repaired = grade(folder, "reference-restored")
        test = folder / "checkout" / "tests/workbench.test.mjs"
        test.write_text(test.read_text() + "\n// unauthorized acceptance change\n")
        tampered = grade(folder, "acceptance-tampered")
        ok = (broken["status"] == "failed" and broken["checks"] and
              broken["checks"][0]["status"] == "failed" and repaired["status"] == "passed" and
              tampered["status"] == "failed" and bool(tampered["scope_violations"]))
        row = {"task": task["id"], "artifacts": str(folder), "passed": bool(ok),
               "fault_detected": broken["status"], "reference": repaired["status"],
               "tamper_rejected": bool(tampered["scope_violations"])}
        results.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--prepare", choices=[x["id"] for x in catalog()["tasks"]])
    group.add_argument("--grade", type=Path)
    group.add_argument("--self-check", action="store_true")
    group.add_argument("--prepare-all", action="store_true")
    parser.add_argument("--artifacts-parent", type=Path)
    parser.add_argument("--include", action="append", default=[], help="explicit untracked context file")
    args = parser.parse_args()
    if args.prepare_all:
        rows = []
        source_digest = None
        for task in catalog()["tasks"]:
            folder = prepare(task, args.artifacts_parent, args.include)
            current = json.loads((folder / "task.json").read_text())["source_digest"]
            if source_digest and current != source_digest:
                raise ValueError("source changed between tasks; do not compare these candidates")
            source_digest = current
            rows.append({"task": task["id"], "artifacts": str(folder), "source_digest": current})
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return 0
    if args.prepare:
        task = next(x for x in catalog()["tasks"] if x["id"] == args.prepare)
        print(prepare(task, args.artifacts_parent, args.include))
        return 0
    if args.grade:
        result = grade(args.grade)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result["status"] == "passed" else 1
    rows = self_check(args.artifacts_parent, args.include)
    print("Grader calibration only; this is not an AI model benchmark.")
    return 0 if all(x["passed"] for x in rows) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError) as error:
        print(f"Evaluation blocked: {error}", file=sys.stderr)
        sys.exit(2)
