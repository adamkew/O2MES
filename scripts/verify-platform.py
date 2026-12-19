"""Run the platform acceptance gates in dependency order on fresh test data."""
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "test-results" / "platform"
SCHEME = ["./scripts/swish", "scripts/swish-test.ss", "--progress", "suite-verbose"]


def mat(*names):
    return [*SCHEME, *(f"tests/{name}.ms" for name in names)]


def run(name):
    return [sys.executable, "-B", f"tests/{name}.py"]


# P19–21 exercise work-order documents across releases and authenticated
# role changes. Their design and Operations UI run after the Studio build.
GATES = [
    ("P15", [mat("checkpoint", "journal", "engine", "engine-integrity"), run("checkpoint")]),
    ("P16", [mat("behavior", "shared-flow", "factory-operations")]),
    ("P17", [run("evolution")]),
    ("P18", [run("gates")]),
    ("P19-P21", [mat("factory-apps"), run("deviation_review"), run("business_app")]),
    ("P22", [mat("factory-engine", "smt-parity", "factory-integrity"), run("derivation"), run("smt")]),
    ("P23", [run("smt_live")]),
    ("P24-P25", [[*run("gateway"), "--browser"], run("studio_backup"), run("production_lifecycle"), run("material_control")]),
    ("P26", [mat("forecast", "factory-simulation"), run("forecast")]),
    ("Studio", [["npm", "run", "build"], ["node", "tests/platform.mjs"], ["node", "tests/business-app.mjs"],
                ["node", "tests/studio-reuse.mjs"], ["node", "tests/derivation.mjs"], ["node", "tests/production-design.mjs"]]),
]


def execute(command, log):
    def invoke(args):
        return subprocess.run(args, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)

    if command[:len(SCHEME)] != SCHEME:
        return invoke(command)
    # swish-test writes an adjacent .mo for each test suite. Separate the
    # platform run from a developer running test-mat in the same checkout.
    with TemporaryDirectory(dir=OUT) as folder:
        suites = []
        for source in command[len(SCHEME):]:
            target = Path(folder) / Path(source).name
            shutil.copyfile(ROOT / source, target)
            suites.append(str(target.relative_to(ROOT)))
        return invoke([*SCHEME, *suites])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    report = []
    for stage, commands in GATES:
        with (OUT / f"{stage}.log").open("w", encoding="utf-8") as log:
            for command in commands:
                print(stage, *command, flush=True)
                start = time.monotonic()
                job = execute(command, log)
                report.append(dict(stage=stage, command=command, exit=job.returncode,
                                   seconds=round(time.monotonic()-start, 2)))
                (OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n")
                if job.returncode:
                    sys.exit(f"{stage} failed. See {log.name}")
        print(stage, "passed", flush=True)
    print("P15–P26 passed. Local devices and ERP use software counterparts.")


if __name__ == "__main__":
    main()
