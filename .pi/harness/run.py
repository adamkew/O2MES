#!/usr/bin/env python3
"""Run existing gates serially in a copied checkout; retain evidence on failure."""
import argparse
import json
from pathlib import Path
import platform
import subprocess
import sys
from common import ROOT, dump, environment, execute, inventory, snapshot, source_names


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["fast", "core", "browser", "integration", "full"], default="fast")
    parser.add_argument("--include", action="append", default=[], help="explicit untracked source path; never runtime data")
    parser.add_argument("--artifacts-parent", type=Path)
    parser.add_argument("--allow-services", action="store_true", help="task authorizes temporary test services")
    parser.add_argument("--plan", action="store_true", help="show fixed commands without copying or running")
    args = parser.parse_args()
    config = json.loads((ROOT / ".pi/harness/gates.json").read_text())
    selected = config["profiles"][args.profile]
    gates = [(name, config["gates"][name]) for name in selected]
    if args.plan:
        print(json.dumps(gates, ensure_ascii=False, indent=2))
        return 0
    if any(g.get("services") for _, g in gates) and not args.allow_services:
        parser.error("this profile starts isolated services; use --allow-services only with task authorization")
    dependencies = sorted({p for _, gate in gates for p in gate["dependencies"]})
    includes = [".pi/harness", *args.include]
    folder, manifest = snapshot(includes=includes, dependencies=dependencies, parent=args.artifacts_parent)
    print(f"Artifacts: {folder}", flush=True)
    report = {"format": 1, "profile": args.profile, "source_commit": manifest["source_commit"],
              "source_digest": manifest["source_digest"], "python": platform.python_version(),
              "platform": platform.platform(), "gates": [], "status": "running"}
    dump(folder / "report.json", report)
    env = environment(folder)
    for name, gate in gates:
        print(f"START {name}", flush=True)
        result = execute(gate["command"], folder / "checkout", folder / f"{name}.log", env,
                         gate.get("timeout", 600))
        result.update(gate=name, log=f"{name}.log")
        report["gates"].append(result)
        dump(folder / "report.json", report)
        print(f"{result['status'].upper()} {name} ({result['seconds']}s)", flush=True)
        if result["status"] != "passed":
            break
    report["not_run"] = selected[len(report["gates"]):]
    current = inventory(ROOT, source_names(ROOT, includes))
    report["source_changes"] = sorted(p for p in set(current) | set(manifest["files"])
                                      if current.get(p) != manifest["files"].get(p))
    report["source_unchanged"] = not report["source_changes"]
    report["status"] = ("passed" if not report["not_run"] and report["source_unchanged"] and
                        all(r["status"] == "passed" for r in report["gates"]) else "failed")
    report["limits"] = ["local software checks only; not field acceptance", "no remote CI installed",
                        "source isolation is not an OS security sandbox"]
    dump(folder / "report.json", report)
    print(f"{report['status'].upper()}: {folder / 'report.json'}")
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"Harness blocked: {error}", file=sys.stderr)
        sys.exit(2)
