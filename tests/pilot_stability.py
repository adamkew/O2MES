"""Local SMT pilot. Run from the repo root with python3 -B tests/pilot_stability.py.

Only the local Studio process is real. Device/quality replies are software inputs.
The generated report measures HTTP round trips, not physical cycle times.
"""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
import json
from math import ceil
import os
from pathlib import Path
import select
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Event
from time import perf_counter

from gateway import child, request
from semantic_http import audit

STEPS = ("钢板下料", "铣端面", "钻孔", "法兰终检")
SMT_STEPS = ("锡膏印刷", "SPI", "贴片", "回流焊", "AOI", "焊点复核与补焊", "ICT",
             "整机装配", "固件烧录", "FCT", "包装贴标")
LAB = {"SPI": ("PasteHeight", 1, 110, "um"), "AOI": ("Defects", 1, 0, "count"),
       "ICT": ("Rail", 2, 3300, "mV"), "FCT": ("Output", 3, 5000, "mV")}
RAW = {"PCB": 1, "PASTE": 1, "MCU": 1, "CAP": 4, "CASE": 1, "CABLE": 1}


def milliseconds(start):
    return round((perf_counter() - start) * 1000, 3)


def latency(values):
    ordered = sorted(values)
    return dict(samples=len(values), p50=ordered[ceil(.50 * len(values)) - 1],
                p95=ordered[ceil(.95 * len(values)) - 1], max=ordered[-1])


@contextmanager
def crashable_studio(directory):
    # Retain the Popen handle so SIGKILL can only target this test's own child.
    with subprocess.Popen(["./bin/studio", "0", "0", directory], stdout=subprocess.PIPE) as proc:
        try:
            assert select.select([proc.stdout], [], [], 30)[0], "Studio readiness timeout"
            yield json.loads(proc.stdout.readline())["port"]
        finally:
            proc.kill()
            proc.wait(timeout=10)
    assert proc.returncode == -signal.SIGKILL


class Trial:
    def __init__(self, orders, line="smt"):
        self.project = "smt" if line == "smt" else "factory"
        self.orders = [f"PILOT-{i:05d}" for i in range(1, orders + 1)]
        self.timings = defaultdict(list)
        self.seq = self.in_progress_reads = 0

    def call(self, group, body=None, path="live", reject=False):
        start = perf_counter()
        status, reply = request(self.port, f"/api/projects/{self.project}/" + path, body)
        self.timings[group].append(milliseconds(start))
        assert status == (400 if reject else 200) and reply["ok"] != reject, (group, body, reply)
        return reply

    @contextmanager
    def dashboard(self):
        stop = Event()

        def watch():
            while not stop.is_set():
                view = self.call("dashboard", {"query": "status"})
                assert view["seq"] >= self.seq, "dashboard sequence regressed"
                self.seq = view["seq"]
                self.in_progress_reads += bool(view["runs"])
                stop.wait(.005)

        with ThreadPoolExecutor(max_workers=1) as pool:
            reader = pool.submit(watch)
            try:
                yield
            finally:
                stop.set()
                reader.result()

    def retry(self, body, receipt):
        copy = self.call("retry", body)
        assert copy["duplicate"] and not copy["dispatches"]
        assert all(receipt[k] == copy[k] for k in ("first", "last", "time_ms"))

    def send(self, key, *cmd, retry=False):
        body = dict(id=key, revision=1, command=cmd)
        reply = self.call("command", body)
        assert not reply["duplicate"], key
        if retry:
            self.retry(body, reply)
        return reply

    def manufacture_flange(self):
        # Yield once with an active drilling token. Keep the original start
        # receipt outside the Studio process to retry after journal recovery.
        for index, job in enumerate(self.orders):
            if index == self.opening:
                depleted = self.call("status", {"query": "status"})
                assert sum(b["qty"] for b in depleted["stock"] if b["sku"] == "PLATE") == 0
                assert len(depleted["orders"]) == self.opening and not depleted["wip"]
                self.send("top-up", "receive", "PL-PILOT", "PLATE", len(self.orders) - index)
            reply = self.send(job, "order", job, "FLANGE", 1, 10, 4102444800000, retry=True)
            for step in STEPS:
                dispatch, = reply["dispatches"]
                assert dispatch[2] == step and dispatch[5] == 1, dispatch
                token = dispatch[1]
                if step in ("铣端面", "钻孔"):
                    self.send(f"ack-{token}", "ack", token)
                    start = self.send(f"start-{token}", "begin-work", token)
                    if job == self.orders[len(self.orders) // 2] and step == "钻孔":
                        yield dict(id=f"start-{token}", revision=1, command=["begin-work", token]), start
                reply = self.send(f"end-{token}", "finish-work", token)
            ref = "QC-" + job
            self.send(ref, "reading", token, "HoleDiameter", 1, 10000, "um", "CMM-1", "P08", 0, ref, "-")
            done = self.send("release-" + job, "quality", token, "P08", "accept", "演练合格", ref, retry=True)
            assert not done["dispatches"]

    def manufacture_smt(self):
        # Use the E01 BOM and independent station readings. Each delivery
        # enters only after the seated stock for the material is exhausted.
        for index, job in enumerate(self.orders):
            missing = [sku for sku, qty in RAW.items() if index * qty == self.stock[sku]]
            if missing:
                view = self.call("status", {"query": "status"})
                assert not view["wip"] and len(view["orders"]) == index
                for sku in missing:
                    assert not sum(b["qty"] for b in view["stock"] if b["sku"] == sku)
                    source = "REEL-C" if sku == "MCU" else sku + "-PILOT"
                    qty = RAW[sku] * (len(self.orders) - index)
                    self.send("supply-" + sku, "receive", source, sku, qty)
            self.send("plan-" + job, "schedule-job", "ERP", job, "CTRL-1", "台", 1, 10, 0, 4102444800000, "BOX-A")
            reply = self.send(job, "release-job", job, retry=True)
            # Simulate an operator going off duty in the middle of printing.
            # The reference model has a continuous calendar, not a timed shift.
            handover = index == len(self.orders) // 2
            for step in SMT_STEPS:
                dispatch, = reply["dispatches"]
                assert dispatch[2] == step and dispatch[5] == 1, dispatch
                token = dispatch[1]
                if step not in ("焊点复核与补焊", "整机装配", "包装贴标"):
                    self.send(f"ack-{token}", "ack", token)
                    start = self.send(f"start-{token}", "begin-work", token)
                    if step == "锡膏印刷" and handover:
                        worker = dispatch[6]
                        self.send("off-duty", "absent", worker)
                        yield dict(id=f"start-{token}", revision=1, command=["begin-work", token]), start
                        self.send("stop", "verify", token, "failed", "LEAD-1", "STOP-PRINT")
                        approved = self.send("handover", "approve-recovery", token, "resume",
                                             "PRINT-1", "LEAD-1", "HANDOVER-PRINT")
                        replacement, = approved["dispatches"]
                        assert replacement[1] != token and replacement[2:4] == [step, "PRINT-1"]
                        assert {worker, replacement[6]} == {"SMT-1", "SMT-2"}
                        self.call("stale_token", dict(id="stale", revision=1,
                                  command=["finish-work", token]), reject=True)
                        token = replacement[1]
                        self.send(f"ack-{token}", "ack", token)
                        self.send(f"start-{token}", "begin-work", token)
                        self.send("on-duty", "restore", worker)
                reply = self.send(f"end-{token}", "finish-work", token)
                if step in LAB:
                    ref = f"{step}-{job}"
                    self.send(ref, "reading", token, *LAB[step], step + "-1", "QA-1", 0, ref, "-")
                    reply = self.send("release-" + ref, "quality", token, "QA-1", "accept", "演练合格",
                                      ref, retry=step == "FCT")
            assert not reply["dispatches"]

    def verify_smt(self, result, compiled, jobs, counts):
        n = len(self.orders)
        assert result["manifest"] == compiled["manifest"] and result["ir"] == compiled["ir"]
        assert result["verification"]["bound"] == counts["dispatched"] == 11 * n + 1
        assert counts["interrupted"] == counts["recovery-approved"] == 1
        assert counts["ordered"] == counts["fulfilled"] == counts["serialized"] == result["serial"] == n
        assert counts["reported"] == 11 * n and counts["received"] == 2 * n
        assert counts["consumed"] == 7 * n and counts["reading"] == counts["quality-decision"] == 4 * n
        units = {u["order"]: u for u in result["execution"]["units"]}
        assert len(units) == len({u["id"] for u in units.values()}) == n
        events = result["events"]
        consumed = Counter()
        reels = Counter()
        handover = None
        for j in jobs:
            assert j["phase"] == "completed" and j["good"] == j["deliverable_qty"] == 1
            actions = j["resource_actuals"]
            assert tuple(a["step"] for a in actions if a["outcome"] == "reported") == SMT_STEPS
            if j["id"] == self.orders[n // 2]:
                assert len(actions) == 12 and actions[0]["outcome"] == "interrupted"
                assert actions[0]["employee"] != actions[1]["employee"]
                handover = dict(job=j["id"], prior_employee=actions[0]["employee"],
                                replacement_employee=actions[1]["employee"], stale_token_rejected=True)
            else:
                assert len(actions) == 11
            materials = j["material_actuals"]
            raw = [m for m in materials if m["action"] == "consumed"]
            assert len(raw) == 7 and {m["part"]: m["qty"] for m in raw} == dict(RAW, PCBA=1)
            print_op = actions[0]
            assert print_op["consume_at"] == "begin"
            assert print_op["dispatch_ms"] <= print_op["accepted_ms"] <= print_op["start_ms"]
            for m in raw:
                consumed[m["part"]] += m["qty"]
                if m["part"] in ("PCB", "PASTE", "MCU", "CAP"):
                    # Use request ids, not millisecond equality: dispatch,
                    # ack and begin can arrive in the same millisecond.
                    op = print_op if m["part"] in ("PCB", "PASTE") else next(a for a in actions if a["step"] == "贴片")
                    assert events[m["seq"] - 1]["request_id"] == f'start-{op["token"]}'
                    assert m["token"] == op["token"] and m["time_ms"] == op["start_ms"]
            board, product = [m for m in materials if m["action"] == "received"]
            assert (board["part"], board["qty"], board["bin"]) == ("PCBA", 1, "WIP")
            assert (product["part"], product["qty"], product["bin"]) == ("CTRL-1", 1, "FG")
            unit = units[j["id"]]
            assert unit["lot"] == product["lot"] and not (unit["held"] or unit["scrapped"])
            chip, = [m for m in raw if m["part"] == "MCU"]
            pcb, = [p for p in unit["parts"] if p["sku"] == "PCBA"]
            assert board["lot"] == pcb["lot"] and chip["lot"] in pcb["sources"]
            reels[chip["lot"]] += 1
            assert len(j["measurements"]) == len(j["decisions"]) == 4
            for step, m, d in zip(LAB, j["measurements"], j["decisions"]):
                assert (m["characteristic"], m["revision"], m["value"], m["unit"]) == LAB[step]
                assert m["reference"] == d["reference"] == step + "-" + j["id"]
                assert m["token"] == d["token"] and m["pass"] and d["action"] == "accept"
                assert m["gauge"] == step + "-1" and m["inspector"] == "QA-1"
                assert m["lot"] == d["lot"] == (product if step == "FCT" else board)["lot"]
        assert reels == Counter({"REEL-A": min(2, n), "REEL-B": min(max(0, n - 2), 6), "REEL-C": max(0, n - 8)})
        supplies = []
        done = 0
        for entry in events:
            e = entry["event"]
            if e[0] == "fulfilled":
                done += 1
            if e[0] == "supplied":
                _, source, sku, qty = e
                assert done * RAW[sku] == self.stock[sku] and qty == (n - done) * RAW[sku]
                supplies.append(dict(seq=entry["seq"], after_completed_orders=done, stock_before=0,
                                     source=source, sku=sku, qty=qty))
        remaining = {sku: sum(b["qty"] for b in result["stock"] if b["sku"] == sku) for sku in RAW}
        assert remaining == {sku: max(0, self.stock[sku] - n * qty) for sku, qty in RAW.items()}
        goods = [b for b in result["stock"] if b["sku"] == "CTRL-1"]
        assert sorted(b["owner"] for b in goods) == sorted(self.orders)
        assert all(b["qty"] == 1 and b["bin"] == "FG" and not b["held"] for b in goods)
        return dict(steps_completed=counts["reported"], handover=handover, consumed=consumed,
                    consumed_by_reel=reels, replenishment=supplies, remaining=remaining,
                    serials=len(units), controllers_received=len(goods), inspection_counts={s: n for s in LAB})

    def verify(self, result, compiled):
        n = len(self.orders)
        assert result["mode"] == "live" and result["fulfilled"]
        assert not (result["wip"] or result["runs"] or result["scrap"] or result["reworked"])
        assert [e["seq"] for e in result["events"]] == list(range(1, result["seq"] + 1))
        counts = Counter(e["event"][0] for e in result["events"])
        jobs = result["operations"]["jobs"]
        assert sorted(j["id"] for j in jobs) == sorted(self.orders)
        assert sorted(o["id"] for o in result["orders"] if o["closed"] and o["good"] == 1) == sorted(self.orders)
        if self.project == "smt":
            evidence = self.verify_smt(result, compiled, jobs, counts)
        else:
            evidence = self.verify_flange(result, compiled, jobs, counts)
        archived = self.call("archive", path="releases/1")
        assert archived["events"] == result["events"]
        assert all(result[k] == v for k, v in archived["status"].items())
        return dict(evidence, events=result["seq"], completed_orders=len(jobs), dispatched=counts["dispatched"],
                    readings=counts["reading"], open_lots=len(result["wip"]),
                    duplicate_receipts_verified=len(self.timings["retry"]), archived_replay_equal=True)

    def verify_flange(self, result, compiled, jobs, counts):
        n = len(self.orders)
        audit(result, compiled)
        for name in ("ordered", "consumed", "reading", "quality-decision", "received", "fulfilled"):
            assert counts[name] == n, (name, counts[name])
        assert counts["dispatched"] == counts["reported"] == 4 * n
        expected = sorted(self.orders)
        consumed = Counter()
        for j in jobs:
            assert j["phase"] == "completed" and j["good"] == j["deliverable_qty"] == 1
            assert tuple(r["step"] for r in j["resource_actuals"]) == STEPS
            raw, product = j["material_actuals"]
            assert (raw["action"], raw["part"], raw["qty"]) == ("consumed", "PLATE", 1)
            consumed[raw["lot"]] += raw["qty"]
            assert (product["action"], product["part"], product["qty"]) == ("received", "FLANGE", 1)
            reading, = j["measurements"]
            decision, = j["decisions"]
            assert reading["lot"] == decision["lot"] == product["lot"]
            assert reading["reference"] == decision["reference"] == "QC-" + j["id"]
            assert reading["characteristic"] == "HoleDiameter" and reading["pass"] and decision["action"] == "accept"
            assert (reading["value"], reading["unit"], reading["gauge"], reading["inspector"]) == (
                10000, "um", "CMM-1", "P08")
        assert consumed["PL-01"] == min(self.opening, n)
        assert consumed["PL-PILOT"] == max(0, n - self.opening)
        replenishment = None
        supplies = [e for e in result["events"] if e["event"][0] == "supplied"]
        if n > self.opening:
            receipt, = supplies
            assert receipt["event"] == ["supplied", "PL-PILOT", "PLATE", n - self.opening]
            before = [e["event"] for e in result["events"] if e["seq"] < receipt["seq"]]
            assert sum(e[0] == "fulfilled" for e in before) == self.opening
            assert sum(e[4] for e in before if e[0] == "consumed" and e[2] == "PL-01") == self.opening
            replenishment = dict(seq=receipt["seq"], after_completed_orders=self.opening, stock_before=0,
                                 source="PL-PILOT", qty=n - self.opening)
        else:
            assert not supplies
        plates = sum(b["qty"] for b in result["stock"] if b["sku"] == "PLATE")
        assert plates == max(0, self.opening - n)
        flanges = [b for b in result["stock"] if b["sku"] == "FLANGE"]
        assert sorted(b["owner"] for b in flanges) == expected
        assert all(b["qty"] == 1 and b["bin"] == "WIP-01" and not b["held"] for b in flanges)
        return dict(replenishment=replenishment,
                    plates_opening=self.opening, plates_replenished=max(0, n - self.opening),
                    plates_consumed=counts["consumed"], consumed_by_lot=consumed, plates_remaining=plates,
                    flanges_received=counts["received"])

    def run(self, directory):
        stream = self.manufacture_smt() if self.project == "smt" else self.manufacture_flange()
        with crashable_studio(directory) as self.port:
            compiled = self.call("active", path="active")
            initial = self.call("status", {"query": "status"})
            assert compiled["revision"] == 1 and initial["seq"] == 0
            self.stock = Counter()
            for b in initial["stock"]:
                self.stock[b["sku"]] += b["qty"]
            self.opening = self.stock["PLATE"]
            with self.dashboard():
                body, start = next(stream)
            before = self.call("audit", {"query": "result"})
            run, = before["runs"]
            assert run["token"] == body["command"][1]
            if self.project == "smt":
                assert run["step"] == "锡膏印刷" and run["state"] == "unknown" and run["cause"] == "absent"
            else:
                assert run["step"] == "钻孔" and run["state"] == "running"
            crash = perf_counter()
        with child("./bin/studio", "0", "0", directory) as self.port:
            recovered = self.call("audit", {"query": "result"})
            elapsed = milliseconds(crash)
            assert recovered == before, "WIP changed on restart"
            self.retry(body, start)
            self.call("id_conflict", dict(body, command=["finish-work", run["token"]]), reject=True)
            after_retry = self.call("audit", {"query": "result"})
            assert recovered == after_retry, "duplicate or conflict mutated state"
            with self.dashboard():
                extra = next(stream, None)
                assert extra is None
            result = self.call("audit", {"query": "result"})
            assert self.in_progress_reads > 0
            return dict(recovery=dict(kill_to_full_read_ms=elapsed, at_seq=before["seq"], token=run["token"],
                                      wip_equal=True, retry_equal=True, conflict_rejected=True),
                        evidence=self.verify(result, compiled))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--line", choices=("smt", "flange"), default="smt")
    parser.add_argument("--orders", type=int, help="One unit per order (SMT default 12, flange default 20)")
    parser.add_argument("--out", type=Path, help="JSON report path (default: test-results/pilot/{line}-{orders}.json)")
    args = parser.parse_args()
    if args.orders is None:
        args.orders = 12 if args.line == "smt" else 20
    if args.out is None:
        args.out = Path("test-results/pilot") / f"{args.line}-{args.orders}.json"
    if args.orders < 1 or not __debug__:
        parser.error("Use a positive --orders and enable Python assertions")
    if os.getenv("O2MES_PRODUCTION") == "1" or os.getenv("STUDIO_MODEL") or os.getenv("STUDIO_SCENARIO"):
        parser.error("Run with the built-in demo configuration only")
    trial = Trial(args.orders, args.line)
    report = dict(ok=False, scope="本机 Studio 回环 HTTP，隔离 SQLite，设备及量测为软件对端。未连接真实产线。",
                  started_utc=datetime.now(timezone.utc).isoformat(), orders=args.orders, project=trial.project,
                  recipe="SMT-A + BOX-A" if args.line == "smt" else "法兰-A", units_per_order=1,
                  dashboard_readers=1, percentile_method="nearest rank")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    begin = perf_counter()
    try:
        with TemporaryDirectory(prefix=args.line + "-pilot-") as tmp:
            report.update(trial.run(tmp))
        report["ok"] = True
    except Exception as error:
        report["error"] = repr(error)
        raise
    finally:
        report.update(total_ms=milliseconds(begin), dashboard_in_progress_samples=trial.in_progress_reads,
                      http_ms={key: latency(samples) for key, samples in trial.timings.items()})
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(args.out, report["evidence"], report["recovery"], report["http_ms"])
