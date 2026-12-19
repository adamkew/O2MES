"""Falsify offline pilot checks with fixed independent CSV examples and a local gateway."""
from copy import deepcopy
import csv
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import unittest

import gateway as gw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import pilot
FLANGE = pilot.EXAMPLES / "flange"
SMT = pilot.EXAMPLES / "smt"


def save(folder, name, rows):
    with (folder / (name + ".csv")).open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=pilot.columns(name))
        writer.writeheader()
        writer.writerows(rows)


def rows(folder, name):
    return [r for _, r in pilot.read_records(folder, name, {})]


class Electronics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = pilot.sample()

    def test_rework_and_serial(self):
        report = pilot.compare(self.data, SMT, demo=True)
        self.assertTrue(report["matched"])
        self.assertEqual(sum(report["counts"].values()), 68)
        self.assertEqual(report["counts"]["components"], 3)
        self.assertEqual(report["counts"]["readings"], 5)
        self.assertEqual(report["counts"]["work"], 14)

    def test_same_output_wrong_lineage(self):
        for table, key, before, after in [
                ("materials", "lot", "REEL-A", "REEL-B"),
                ("components", "sources", "REEL-A", "REEL-B"),
                ("components", "lot", "WIRE-23", "WIRE-A"),
                ("components", "reference", "SCAN-23", ""),
                ("readings", "value", "4700", "5000"),
                ("decisions", "action", "rework", "accept")]:
            with self.subTest(table=table, field=key), TemporaryDirectory() as tmp:
                folder = shutil.copytree(SMT, Path(tmp) / "e13")
                sample = rows(folder, table)
                row, = [r for r in sample if before in r[key]]
                row[key] = row[key].replace(before, after)
                save(folder, table, sample)
                issue, = pilot.compare(self.data, folder, demo=True)["differences"]
                self.assertEqual((issue["field"], issue["source"]), (key, row["source"]))

    def test_cross_job_serial_and_disappearing_failure(self):
        other = deepcopy(self.data)
        other["units"][0]["order"] = "other"
        with self.assertRaisesRegex(ValueError, "所属工单"):
            pilot.compare(other, SMT, demo=True)
        with TemporaryDirectory() as tmp:
            folder = shutil.copytree(SMT, Path(tmp) / "e13")
            save(folder, "readings", [r for r in rows(SMT, "readings") if r["pass"] == "true"])
            issue, = pilot.compare(self.data, folder, demo=True)["differences"]
            self.assertEqual(issue["issue"], "missing")
            self.assertEqual(issue["key"]["reference"], "@lab-87")


class Offline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.example = pilot.sample("flange")

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = shutil.copytree(FLANGE, Path(tmp.name) / "station")
        self.data = deepcopy(self.example)

    def compare(self, tolerance=0):
        return pilot.compare(self.data, self.folder, tolerance, demo=True)

    def test_fixed_vouchers_and_live_guard(self):
        report = self.compare()
        self.assertTrue(report["matched"])
        self.assertEqual(sum(report["counts"].values()), 20)
        with self.assertRaisesRegex(ValueError, "生产发布号"):
            pilot.compare(self.data, self.folder)

    def test_correct_total_does_not_hide_wrong_source(self):
        for name, field, value in [("order", "project", "copy"), ("order", "release", "2"),
                                   ("materials", "lot", "PL-09"), ("materials", "bin", "QUARANTINE"),
                                   ("work", "step", "补钻"), ("crew", "serial", "other"),
                                   ("crew", "employee", "other"), ("readings", "value", "10021"),
                                   ("readings", "unit", "mm"), ("decisions", "reference", "obsolete"),
                                   ("erp", "deliverable_qty", "9")]:
            with self.subTest(name=name, field=field):
                sample = rows(FLANGE, name)
                i = 1 if field == "employee" else 0
                sample[i][field] = value
                save(self.folder, name, sample)
                issue, = self.compare()["differences"]
                self.assertEqual((issue["field"], issue["line"], issue["source"]),
                                 (field, i + 2, sample[i]["source"]))
                shutil.copyfile(FLANGE / (name + ".csv"), self.folder / (name + ".csv"))

    def test_missing_extra_duplicate_and_clock(self):
        save(self.folder, "readings", [])
        record, = rows(self.folder, "erp")
        save(self.folder, "erp", [record, record, dict(record, key="copy")])
        work = rows(self.folder, "work")
        work[2]["start_ms"] = "690009"
        save(self.folder, "work", reversed(work))
        self.assertEqual([d["issue"] for d in self.compare()["differences"]],
                         ["mismatch", "missing", "duplicate", "unexpected"])
        self.assertEqual(len(self.compare(2)["differences"]), 3)
        with self.assertRaises(ValueError):
            self.compare(-1)

    def test_unrecorded_makeup_allocation(self):
        self.data['job']['corrections'][-1]['makeup_available_qty'] = 1
        with self.assertRaisesRegex(ValueError, '末次调整'):
            self.compare()

    def test_late_hold_must_reach_erp(self):
        j = self.data["job"]
        self.data["seq"] = 45
        held = dict(held_qty=10, deliverable_qty=0, shortage_qty=10, uncovered_qty=10)
        j.update(held)
        j["corrections"].append(dict(j["corrections"][0], seq=45, time_ms=2000000, **held))
        issue = self.compare()["differences"][-1]
        self.assertEqual(issue["key"]["key"], "@adjust/factory/45/MO-OP")
        self.assertEqual(issue["issue"], "missing")
        order, = rows(self.folder, "order")
        save(self.folder, "order", [dict(order, **held)])
        original, = rows(self.folder, "erp")
        save(self.folder, "erp", [original, dict(original, key="@adjust/factory/45/MO-OP",
                                                 seq=45, source="ERP-HOLD", **held)])
        self.assertTrue(self.compare()["matched"])

    def test_missing_source_and_stale_files(self):
        record, = rows(self.folder, "decisions")
        save(self.folder, "decisions", [dict(record, source="")])
        with self.assertRaisesRegex(ValueError, "原始凭据"):
            self.compare()
        with self.assertRaises(FileExistsError):
            pilot.template(self.folder)
        self.data["job"]["phase"] = "held"
        with self.assertRaisesRegex(ValueError, "结单"):
            self.compare()


def exercise_gateway(folder, link):
    with gw.gateway(folder, link, "factory", folder / "gateway.db", direct=True) as call:
        call("ERP", "/erp", dict(id="intake", job="MO-OP", revision=1, schedule="ERP", sku="FLANGE",
                                 unit="件", quantity=10, priority=10, release_ms=0,
                                 due_ms=4102444800000, recipe="法兰-A"))
        gw.command(call, "planner", "release-job", "MO-OP")
        tokens = {}
        for old, step in zip(("18", "21", "26", "31"), ("钢板下料", "铣端面", "钻孔", "法兰终检")):
            run, = call("audit", "/status")["runs"]
            assert run["step"] == step
            tokens[old] = run["token"]
            gw.complete(call, run)
        gw.command(call, "P08", "reading", run["token"], "HoleDiameter", 1, 10000, "um",
                   "CMM-1", "P08", 0, "CMM-TEST", "-")
        gw.command(call, "P08", "quality", run["token"], "P08", "accept", "合格", "CMM-TEST")
        # The ERP sender owns an independent non-blocking lock. A completed
        # /sync request can mean only that another sender is in flight.
        gw.eventually(lambda: call("audit", "/sync", {})["outbox"].get("sent") == 1)
        packet = link.accepted["factory/MO-OP"]
        assert len(link.accepted) == 1 and link.attempts[0] == link.attempts[1]
        call("P08", "/job?job=MO-OP", expected=403)
        snapshot = call("audit", "/job?job=MO-OP")
        assert snapshot["job"] == packet["job"] and snapshot["project"] == "factory"
        # Only bind varying clocks, token ids and event positions here.
        # Business values come from the fixed sample or the software ERP.
        j = snapshot["job"]
        for name in pilot.TABLES:
            records = rows(FLANGE, name)
            for index, row in enumerate(records):
                if "token" in row:
                    row["token"] = tokens[row["token"]]
                if "reference" in row:
                    row["reference"] = "CMM-TEST"
                if name == "order":
                    row.update(release=1, release_ms=j["release_ms"], end_ms=j["end_ms"])
                if name == "materials":
                    material = j["material_actuals"][index]
                    row.update(seq=material["seq"], time_ms=material["time_ms"])
                if name == "work":
                    r = j["resource_actuals"][index]
                    for k in ("dispatch_ms", "accepted_ms", "start_ms", "end_ms"):
                        row[k] = r.get(k, "")
                if name in ("readings", "decisions"):
                    row["time_ms"] = j["measurements" if name == "readings" else name][index]["time_ms"]
                if name == "erp":
                    row.update(key=packet["key"], seq=packet["seq"])
            save(folder, name, records)
        file = folder / "job.json"
        file.write_text(json.dumps(snapshot))
        command = [sys.executable, "-B", "scripts/pilot.py", "check", "--mes", file, "--records", folder]
        def run_check(code):
            result = subprocess.run(command, capture_output=True, text=True)
            assert result.returncode == code, (result.stdout, result.stderr)
            return json.loads(result.stdout)
        assert run_check(0)["matched"]
        materials = rows(folder, "materials")
        materials[0]["lot"] = "PL-INCORRECT"
        save(folder, "materials", materials)
        issue, = run_check(1)["differences"]
        assert issue["field"] == "lot" and issue["mes"] == "PL-01"
        assert call("audit", "/job?job=MO-OP") == snapshot
        print("Pilot gateway: flange, ERP retry, 20 records, lot substitution detected, snapshot unchanged")


def gateway_test():
    with TemporaryDirectory() as tmp, gw.child("./bin/studio", "0", "0", tmp) as studio:
        folder = Path(tmp)
        people = {name: dict(info, token_sha256=gw.sha256(gw.SECRETS[name].encode()).hexdigest())
                  for name, info in gw.ACCOUNTS.items()}
        (folder / "users.json").write_text(json.dumps(people))
        with gw.ThreadingHTTPServer(("127.0.0.1", 0), gw.Link) as link:
            link.studio, link.attempts, link.accepted = studio, [], {}
            threading.Thread(target=link.serve_forever, daemon=True).start()
            try:
                exercise_gateway(folder, link)
            finally:
                link.shutdown()


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("enable assertions")
    if "--gateway" in sys.argv:
        gateway_test()
    else:
        unittest.main()
