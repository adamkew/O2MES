"""Isolated SimFactory test fixture. Commands arrive on stdin, never a PLC.
The upstream Plan and Part own order identity, process data and material flow.
"""
import json
import sys
import time
from pathlib import Path

import yaml
from vfactory.core import Buffer, Plant

# Isolate the three original machines and buffers. Only the selected station
# may take a part. Neither upstream casting nor the six-CNC feeder runs here.
config = yaml.safe_load(Path("/plant/plants/foundry-housing.yaml").read_text())
config["plant"].update(start="2026-12-17T07:00:00", seed=7, dt=1.0)
plant = Plant(config)
route = {
    "CNC1": ("cnc_in", "deb_in", "machined"),
    "DEB1": ("deb_in", "ins_in", "deburred"),
    "INS1": ("ins_in", "fg", "inspected"),
}
plant.stations = {k: plant.find(k) for k in route}
tags = {
    "CNC1": ["Production/ActiveProgram/Step", "Tools/ActiveTool",
             "Monitoring/Spindle/ActualSpeed", "Monitoring/Spindle/Load",
             "Monitoring/Vibration/RMS", "Quality/BoreDiameter", "Production/LastCycleTime"],
    "DEB1": ["Robot/J1", "Brush/Wear"],
    "INS1": ["Probe/HoleIndex", "Probe/Depth", "Result/Last", "Result/LastPart"],
}
for st in plant.stations.values():
    st.enabled = False
    # The native automatic feeder can take the next queued item in the
    # same cycle it returns to idle. Only expose the dispatched unit.
    gate = st.id + "-gate"
    plant.buffers[gate] = Buffer(gate, 1)
    st.cfg.setdefault("ports", {}).update({"in": gate, "out": route[st.id][1]})
pending = {}
part = None
terminal = None
seen = set()
jobs = {}
parts = {}
next_station = {}
plant.plan.orders = []


def require(ok, message):
    if not ok:
        raise ValueError(message)


def write(kind, **data):
    print(json.dumps(dict(**pending, kind=kind, sim_ms=round(1000 * plant.t), **data),
                     ensure_ascii=False, allow_nan=False), flush=True)


def observe(p, station, event, data):
    global terminal
    require(p is part and p["order"] == pending["job"], "unexpected part")
    if event in ("scrapped", "scrap", "rework") or event == route[station][2]:
        terminal = event
    write("part", serial=p["id"], event=event, data={k: v for k, v in data.items() if k != "truth"})


plant.part_hooks.append(observe)


def dispatch(d):
    global pending, part
    require(not pending and d["token"] not in seen, "duplicate or concurrent dispatch")
    require(d["qty"] == 1 and d["product"] == plant.plan.product["code"], "unsupported order")
    job, lot, total = d["job"], d["lot"], d["orderQty"]
    stage = next_station.get(lot, 0)
    require(stage < len(route) and d["machine"] == list(route)[stage], "route violation")
    if job not in jobs:
        require(stage == 0 and isinstance(total, int) and total > 0, "unknown order")
        jobs[job] = dict(code=job, product=d["product"], qty=total, done=0, born=0)
        plant.plan.orders.append(jobs[job])
    plant.plan.order = jobs[job]
    require(jobs[job]["qty"] == total, "order quantity changed")
    part = parts.get(lot)
    if stage == 0:
        require(part is None and jobs[job]["born"] < total, "duplicate lot or excess unit")
    else:
        require(part["order"] == job and part["lot"] == lot, "wrong lot")
    pending = d
    seen.add(d["token"])
    write("queued", order=plant.plan.order["code"], born=plant.plan.order["born"])


def start(d):
    global pending, part, terminal
    require(d == pending and pending, "start does not match dispatch")
    machine = d["machine"]
    st = plant.find(machine)
    src, dest, expected = route[machine]
    buf = plant.buffers[src]
    gate = st.buf("in", src)
    require(not len(gate) and st.part is None, "feed gate occupied")
    lot = d["lot"]
    if part is None:
        require(len(buf) == 0, "unexpected material in queue")
        parts[lot] = part = plant.new_part(defects={}, lot=lot)
        buf.put(part)
    # Only the current operator's lot may enter the enabled station.
    require(any(item is part for item in buf.items) and part["order"] == d["job"], "buffer mismatch")
    buf.items.remove(part)
    gate.put(part)
    st.enabled = True
    terminal = previous = None
    began = plant.t
    for tick in range(1800):
        plant.step()
        values = {name: st.get(name) for name in tags[machine]}
        sample = dict(serial=part["id"], state=st.state, tags=values,
                      power_kw=round(st.power_kw, 3), elapsed_ms=round(1000*(plant.t-began)))
        if part["status"] == "SCRAP" or part.get("inspection", {}).get("result") == "NG":
            write("fault", **sample, reason=terminal or part["status"])
            return
        if terminal == expected and st.state == "Idle":
            require(st.part is None and st.buf("out", dest).items[-1] is part, "no output")
            write("complete", **sample, output=st.buf("out", dest).name, event=terminal)
            st.enabled = False
            next_station[lot] = next_station.get(lot, 0) + 1
            pending = {}
            return
        key = (st.state, values.get("Production/ActiveProgram/Step"), values.get("Probe/HoleIndex"))
        if key != previous or tick % 30 == 0:
            write("state", **sample)
            previous = key
        # Pace visual inspection only. Completion is exclusively a native event
        # followed by physical output and Idle. No O2MES duration drives a tick.
        time.sleep(0.015)
    write("fault", **sample, reason="simulation tick limit")


write("ready", machines=list(route), seed=config["plant"]["seed"], product=plant.plan.product["code"])
for line in sys.stdin:
    msg = json.loads(line)
    action = msg.pop("action")
    if action == "init":
        require(not seen and not pending and plant.part_seq == 0, "already initialized")
        plant.part_seq = msg["counter"]
        write("initialized", counter=plant.part_seq)
    elif action == "dispatch":
        dispatch(msg)
    elif action == "start":
        start(msg)
    else:
        raise ValueError("unknown command")
