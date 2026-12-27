#!/usr/bin/env python3
"""Probe installed skill loaders without starting an AI turn or changing user config."""
import argparse
import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import tempfile
import time
from common import ROOT, dump
from check import SKILLS, check


def pi_probe(folder, module=None):
    executable = shutil.which("pi")
    if not executable:
        raise ValueError("Pi is not installed")
    version = subprocess.check_output([executable, "--version"], text=True, timeout=20).strip()
    if not module:
        binary = Path(executable).resolve()
        candidates = [binary.parent / "core/skills.js", binary.parent.parent / "core/skills.js",
                      binary.parent.parent / f"install/releases/{version}/node_modules/@earendil-works/pi-coding-agent/dist/core/skills.js"]
        module = next((p for p in candidates if p.is_file()), None)
    if not module:
        raise ValueError("cannot locate installed Pi loader; pass --pi-module explicitly")
    script = """
import {pathToFileURL} from 'node:url';
const {loadSkills}=await import(pathToFileURL(process.argv[1]));
const result=loadSkills({cwd:process.argv[2],agentDir:process.argv[3],skillPaths:[],includeDefaults:true});
console.log(JSON.stringify({skills:result.skills.filter(s=>s.filePath.startsWith(process.argv[2]+'/.pi/skills/'))
  .map(s=>({name:s.name,path:s.filePath})),diagnostics:result.diagnostics.filter(d=>JSON.stringify(d).includes(process.argv[2]+'/.pi/skills/'))}));
"""
    reply = subprocess.check_output(["node", "--input-type=module", "-e", script,
                                     str(module), str(ROOT), str(folder / "pi-config")], text=True, timeout=30)
    result = json.loads(reply)
    result.update(client="pi", version=version, mode="installed native loader; project discovery")
    result["passed"] = {s["name"] for s in result["skills"]} == SKILLS and not result["diagnostics"]
    return result


def codex_probe(folder):
    executable = shutil.which("codex")
    if not executable:
        raise ValueError("Codex CLI is not installed")
    with (folder / "codex-startup.log").open("w") as errors:
        child = subprocess.Popen([executable, "app-server", "--stdio", "--log-dir", str(folder / "codex-logs")],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
                                 text=True, bufsize=1, cwd=ROOT,
                                 env={**os.environ, "CODEX_SQLITE_HOME": str(folder / "codex-state")})
        selector = selectors.DefaultSelector()
        selector.register(child.stdout, selectors.EVENT_READ)

        def send(obj):
            child.stdin.write(json.dumps(obj) + "\n")
            child.stdin.flush()

        def request(number, method, params):
            send({"id": number, "method": method, "params": params})
            until = time.monotonic() + 30
            while time.monotonic() < until:
                if not selector.select(timeout=0.2):
                    continue
                line = child.stdout.readline()
                if not line:
                    raise ValueError("Codex app-server exited; see local startup log")
                response = json.loads(line)
                if response.get("id") == number:
                    if "error" in response:
                        raise ValueError(str(response["error"]))
                    return response["result"]
            raise ValueError("Codex skill discovery timed out")

        try:
            request(1, "initialize", {"clientInfo": {"name": "o2mes_skill_probe", "version": "1"}})
            send({"method": "initialized"})
            basic = {"cwds": [str(ROOT)], "forceReload": True}
            native = request(2, "skills/list", basic)
            request(3, "skills/extraRoots/set", {"extraRoots": [str(ROOT / ".pi/skills")]})
            explicit = request(4, "skills/list", basic)

            def own(result):
                return [{"name": s["name"], "path": s.get("path"), "enabled": s.get("enabled", True)}
                        for row in result.get("data", []) for s in row.get("skills", [])
                        if s["name"] in SKILLS and str(s.get("path", "")).startswith(str(ROOT / ".pi/skills"))]
            skills = own(explicit)
            return {"client": "codex", "mode": "app-server skills/extraRoots/set then skills/list; process-local",
                    "version": subprocess.check_output([executable, "--version"], text=True, timeout=10).strip(),
                    "native_discovery": own(native), "skills": skills,
                    "project_diagnostics": [{"cwd": row.get("cwd"),
                        "matches": [s for s in row.get("skills", []) if s.get("name") in SKILLS],
                        "errors": [e for e in row.get("errors", []) if str(e.get("path", "")).startswith(str(ROOT))]}
                        for row in explicit.get("data", [])],
                    "passed": {s["name"] for s in skills if s["enabled"]} == SKILLS,
                    "limits": "explicit API discovery only; does not configure the desktop or CLI default roots"}
        finally:
            selector.close()
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client", choices=["static", "pi", "codex", "all"], default="static")
    parser.add_argument("--pi-module", type=Path)
    args = parser.parse_args()
    folder = Path(tempfile.mkdtemp(prefix="o2mes-skills-"))
    results = [{"client": "static", **check()}]
    for client in (["pi", "codex"] if args.client == "all" else [args.client]):
        if client == "static":
            continue
        try:
            results.append(pi_probe(folder, args.pi_module) if client == "pi" else codex_probe(folder))
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            results.append({"client": client, "passed": False, "status": "blocked", "error": str(error)})
    dump(folder / "report.json", results)
    print(json.dumps({"results": results, "artifacts": str(folder)}, ensure_ascii=False, indent=2))
    return 0 if all(r["passed"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
