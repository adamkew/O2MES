#!/usr/bin/env python3
"""Run one authorized Pi baseline task in a new SDK process; never resume a user session."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from common import ROOT, digest, dump, environment, execute


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--allow-model", action="store_true", help="the user authorized this independent model call")
    parser.add_argument("--probe", action="store_true", help="resolve settings and tools without a model call")
    parser.add_argument("--pi-package", type=Path)
    parser.add_argument("--node", type=Path)
    parser.add_argument("--pi-config", type=Path, default=Path.home() / ".pi/agent")
    args = parser.parse_args()
    if not args.probe and not args.allow_model:
        parser.error("independent model calls require task authorization and --allow-model")
    folder = args.task.resolve()
    if folder.is_relative_to(ROOT):
        parser.error("trial must be outside the source checkout")
    previous = folder / "agent-metrics.json"
    if previous.exists() and json.loads(previous.read_text()).get("status") != "probe-only":
        parser.error("this candidate already has an attempt; create a new task instead of overwriting evidence")
    executable = shutil.which("pi")
    if not executable and not args.pi_package:
        parser.error("Pi is not installed; no automatic install")
    version = subprocess.check_output([executable,"--version"], text=True, timeout=20).strip() if executable else None
    package = args.pi_package or args.pi_config / f"install/releases/{version}/node_modules/@earendil-works/pi-coding-agent"
    # Match the managed Pi launcher's Node, not an older unrelated system Node.
    managed = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))) / "pi-node/current/bin/node"
    node = args.node or (managed if managed.is_file() else Path(shutil.which("node") or "node"))
    runner = ROOT / ".pi/harness/pi-trial.mjs"
    state = json.loads((folder / "task.json").read_text())
    settings = json.loads((args.pi_config / "settings.json").read_text())
    if not settings.get("defaultProvider") or not settings.get("defaultModel"):
        parser.error("an explicit current Pi default provider/model is required")
    invocation = {"task":state["task"],"runner_digest":digest(runner),"prompt_digest":digest(folder / "prompt.txt"),
                  "source_digest":state["source_digest"],"default_provider":settings["defaultProvider"],
                  "default_model":settings["defaultModel"],"node_version":subprocess.check_output([str(node),"--version"],text=True).strip(),
                  "mode":"probe" if args.probe else "new-process; read/edit tools; no transcript"}
    command = [str(node),str(runner),str(package),str(folder),str(args.pi_config)]
    if args.probe:
        command.append("--probe")
    invocation["execution"] = execute(command, folder / "checkout", folder / "agent-run.log", environment(folder), timeout=330)
    dump(folder / "agent-invocation.json", invocation)
    metrics = json.loads(previous.read_text()) if previous.exists() else {"status":"setup-blocked"}
    print(json.dumps({"task":state["task"],"artifacts":str(folder),"execution":invocation["execution"],"metrics":metrics},ensure_ascii=False,indent=2))
    return 0 if invocation["execution"]["status"]=="passed" and metrics["status"] in {"probe-only","completed"} else 1


if __name__ == "__main__":
    sys.exit(main())
