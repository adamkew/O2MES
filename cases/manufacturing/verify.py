#!/usr/bin/env python3
"""Check an isolated copy, mutation tests, and two independent render destinations."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parent


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report-dir",type=Path,required=True)
    args=parser.parse_args()
    args.report_dir.mkdir(parents=True,exist_ok=True)
    reports={}
    with tempfile.TemporaryDirectory(prefix="o2mes-manufacturing-reference-") as temporary:
        sandbox=Path(temporary)/"package"
        shutil.copytree(ROOT,sandbox,ignore=shutil.ignore_patterns("__pycache__","reports","*.pyc"))
        commands=[("snapshot",[sys.executable,"-B","build.py"]),
                  ("data",[sys.executable,"-B","check.py","--report",str(args.report_dir.resolve()/"data-check.json")])]
        for name,command in commands:
            completed=subprocess.run(command,cwd=sandbox,text=True,capture_output=True)
            reports[name]={"exit_code":completed.returncode,"stdout":completed.stdout,"stderr":completed.stderr}
        test_code="""import json,unittest
suite=unittest.defaultTestLoader.discover('.',pattern='test_check.py')
result=unittest.TextTestRunner(verbosity=2).run(suite)
print(json.dumps({'tests_run':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skipped':len(result.skipped),'successful':result.wasSuccessful()}))
raise SystemExit(0 if result.wasSuccessful() else 1)
"""
        completed=subprocess.run([sys.executable,"-B","-c",test_code],cwd=sandbox,text=True,capture_output=True)
        reports["mutation_tests"]={"exit_code":completed.returncode,"stdout":completed.stdout,"stderr":completed.stderr}
        generated=[]
        for name in ("first","second"):
            destination=Path(temporary)/name
            completed=subprocess.run([sys.executable,"-B","build.py","--write","--output",str(destination)],cwd=sandbox,text=True,capture_output=True)
            if completed.returncode:
                reports["render_"+name]={"exit_code":completed.returncode,"stderr":completed.stderr}
            generated.append({str(p.relative_to(destination)):hashlib.sha256(p.read_bytes()).hexdigest() for p in destination.rglob("*") if p.is_file()})
        equal=bool(generated[0]) and generated[0]==generated[1]
        reports["reproducibility"]={"exit_code":0 if equal else 1,"byte_identical":equal,"generated_files":len(generated[0])}
    status="PASS" if all(row["exit_code"]==0 for row in reports.values()) else "FAIL"
    result={"format":"o2mes-reference-isolated-verification/1","status":status,
            "manifest_sha256":hashlib.sha256((ROOT/"manifest.json").read_bytes()).hexdigest(),
            "python_version":sys.version.split()[0],"isolation":"temporary package copy; no production service or factory data access",
            "platform_execution":"NOT_RUN","site_acceptance":"NOT_RUN","checks":reports}
    (args.report_dir/"verification.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":status,"reports":str(args.report_dir),"mutation_tests":reports["mutation_tests"]["stdout"].strip(),
                      "reproducibility":reports["reproducibility"],"platform_execution":"NOT_RUN"},ensure_ascii=False,indent=2))
    return 0 if status=="PASS" else 1


if __name__=="__main__":raise SystemExit(main())
