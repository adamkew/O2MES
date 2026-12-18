"""SimFactory plant-side integration fixture. No O2MES files or stdin.
Start and assignment are external. Movement, energy, tool cycles, quality,
material events and warehouse receipts come from the original station models.
"""
import asyncio
import json
import logging
import os
import signal
from pathlib import Path
from random import SystemRandom

import yaml
from vfactory.core import Plant, Buffer

PLC = bool(os.getenv("PLC_HOST"))
if PLC:
    import field_io

SESSION = os.environ["LINE_SESSION"]
STAMP = SystemRandom().randint(1, 65535)
CNC = [f"CNC{i}" for i in range(1, 7)]
FLOW = {"cnc": ("cnc_in", "deb_in", "machined"),
        "deburr": ("deb_in", "ins_in", "deburred"),
        "inspection": ("ins_in", "fg", "inspected")}
TAGS = {"cnc": ["Production/ActiveProgram/Step", "Tools/ActiveTool",
                "Monitoring/Spindle/ActualSpeed", "Monitoring/Spindle/Load",
                "Monitoring/Vibration/RMS", "Quality/BoreDiameter", "Production/LastCycleTime"],
        "deburr": ["Robot/J1", "Brush/Wear"],
        "inspection": ["Probe/HoleIndex", "Result/Last", "Result/LastPart"],
        "warehouse": ["Crane/Position", "Stock/Count"]}
STATES = ["Idle", "Moving", "Loading", "Unloading", "Blocked", "Charging"]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def external_dispatch():
    return []


class Line:
    def __init__(self):
        config = yaml.safe_load(Path("/plant/plants/foundry-housing.yaml").read_text())
        config["plant"].update(start="2026-12-17T07:00:00", seed=7, dt=1.0)
        p = self.p = Plant(config)
        self.fleet, self.store = p.find("AGV"), p.find("ASRS1")
        self.vehicles = {a["id"]: a for a in self.fleet.agvs}
        # O2MES takes over task assignment including the final partial load.
        # Fleet.step retains path planning, travel, charge, pickup and unload.
        self.fleet._new_tasks = external_dispatch
        self.fleet.set("Setpoint/BinSize", 1)
        p.stations = {k: p.find(k) for k in CNC + ["DEB1", "INS1", "AGV", "ASRS1"]}
        p.plan.orders = []
        p.plan.update()
        for st in p.stations.values():
            st.enabled = st is self.fleet
            if st.kind in FLOW:
                # A one-place feed gate prevents an idle machine taking the
                # head of a common FIFO instead of its dispatched serial.
                gate = st.id + "-gate"
                p.buffers[gate] = Buffer(gate, 1)
                st.cfg.setdefault("ports", {}).update({"in": gate, "out": FLOW[st.kind][1]})
        self.active, self.orders, self.parts = {}, {}, {}
        self.seen = set()
        self.by_lot = {}
        self.drill = os.getenv("LINE_DRILL") == "1"
        self.incidents = set()
        self.events = []
        self.stamp = STAMP
        self.last = None
        self.cursor = None
        self.history = []
        self.starts = {}
        p.part_hooks.append(self.observe)
        for i in range(16):
            self.fleet.add_tag(f"Line/R{i}", 0, modbus=dict(unit=41, addr=i, fmt="uint16"))

    def observe(self, part, station, event, data):
        require(self.parts[part["lot"]] is part, "unrecognized part")
        source = self.active.get(data.get("agv", station))
        require(source and source["d"]["lot"] == part["lot"], "event from another lot")
        self.events.append(dict(job=part["order"], lot=part["lot"], token=source["d"]["token"],
                                piece=part["id"], machine=station, event=event,
                                t=self.p.t, data={k: v for k, v in data.items() if k != "truth"}))
        if station in self.active:
            x = self.active[station]
            require(x["d"]["job"] == part["order"], "different job at station")
            if event in ("machined", "deburred", "inspected", "stored"):
                x["event"] = event
                x["result"] = data

    def queue(self, d):
        job, key = d["job"], d["machine"]
        require(d["token"] not in self.seen and key not in self.active, "duplicate or busy")
        require(d["product"] == self.p.plan.product["code"] and d["qty"] == 1, "wrong product")
        require(key in self.vehicles or key in self.p.stations and key != "AGV", "unknown machine")
        if key in self.vehicles:
            require(d["action"] == "transfer" and
                    (d["from"], d["to"]) in [("raw", "cnc_in"), ("fg", "cnc_in"), ("fg", "asrs")],
                    "vehicle route mismatch")
        elif key == self.store.id:
            require((d["action"], d["from"], d["to"]) == ("putaway", "asrs", "stock"),
                    "storage route mismatch")
        else:
            require(d["action"] == "process" and
                    (d["from"], d["to"]) == FLOW[self.p.find(key).kind][:2], "station route mismatch")
        lot, total = d["lot"], d["orderQty"]
        require(isinstance(total, int) and total > 0, "invalid work order quantity")
        require(not any(x["d"]["lot"] == lot for x in self.active.values()), "duplicate lot in flight")
        if d["from"] == "raw":
            require(lot not in self.by_lot and d["piece"] == "-", "duplicate or preassigned lot")
            if job not in self.orders:
                order = dict(code=job, product=d["product"], qty=total, done=0, born=0)
                self.p.plan.orders.append(order)
                self.orders[job] = order
            require(list(self.by_lot.values()).count(job) < total, "order overrun")
            self.by_lot[lot] = job
        else:
            require(self.by_lot.get(lot) == job and lot in self.parts
                    and self.parts[lot]["id"] == d["piece"], "wrong order, part or lot")
        require(self.orders[job]["qty"] == total, "work order quantity changed")
        self.active[key] = dict(d=d, phase="queued", event=None, result={}, prior=None)
        self.seen.add(d["token"])

    def feed(self, source, part):
        q = self.p.buffers[source].items
        require(any(p is part for p in q), "part not at source")
        q.remove(part)

    def start(self, d):
        p = self.p
        job, key = d["job"], d["machine"]
        x = self.active[key]
        require(x["phase"] == "queued" and x["d"] == d, "wrong start token")
        if d["from"] == "raw":
            # Select the exact released order instead of the upstream
            # autonomous planner's 3% overrun allowance.
            p.plan.order = self.orders[job]
            require(self.orders[job]["born"] < d["orderQty"], "extra casting")
            self.parts[d["lot"]] = part = p.new_part(defects={}, lot=d["lot"])
            p.buffers["raw"].put(part)
        part = self.parts[d["lot"]]
        require(part["order"] == job and part["lot"] == d["lot"], "identity mismatch")
        require(d["token"] not in self.starts, "duplicate physical start")
        self.starts[d["token"]] = [part["id"], int(p.t)]
        x.update(phase="starting", part=part, t0=p.t)
        if key in self.vehicles:
            src, dest = d["from"], d["to"]
            a = self.vehicles[key]
            require((src, dest) in [("raw", "cnc_in"), ("fg", "cnc_in"), ("fg", "asrs")] and a["state"] == "Idle"
                    and not a["load"], "vehicle or transport route unavailable")
            # Separate pickup bays at the same coordinates. A later order
            # may arrive first. The native vehicle still has to pick it up.
            bay = src + "-" + key
            self.fleet.nodes[bay] = self.fleet.nodes[src]
            self.feed(src, part)
            p.buffers[bay] = Buffer(bay, 1)
            p.buffers[bay].put(part)
            a.update(task="move-" + str(d["token"]), src=bay, dest=dest, phase="pickup", state="Moving")
            self.fleet._route(a, bay)
        else:
            st = p.find(key)
            if st is self.store:
                require(part in st.queue and not st.crane_left and len(st.stock) < st.slots, "not delivered to ASRS")
                st.queue.remove(part)
                st.queue.insert(0, part)
            else:
                source, _, _ = FLOW[st.kind]
                self.feed(source, part)
                gate = st.buf("in", source)
                require(not len(gate) and st.part is None, "occupied feed gate")
                gate.put(part)
                if self.drill and st.kind == "cnc" and "offset" not in self.incidents:
                    # Model a calibration shift on one part, upstream of the
                    # actual diameter calculation and the noisy probe.
                    x["comp"] = st.comp
                    st.comp += 0.008
                    self.incidents.add("offset")
                    self.note(x, "tool-offset", delta_mm=0.008)
            st.enabled = True

    def note(self, x, kind, **data):
        d = x["d"]
        self.events.append(dict(job=d["job"], lot=d["lot"], token=d["token"], machine=d["machine"],
                                event=kind, t=self.p.t, piece=x["part"]["id"], data=data))

    def inject(self):
        # A disabled drill never changes operator-initiated production.
        if not self.drill:
            return
        for key, x in self.active.items():
            if x["phase"] != "running":
                continue
            if key in self.vehicles:
                a = self.vehicles[key]
                if "block" not in self.incidents and a["state"] == "Moving" and a["load"]:
                    # Use the upstream per-vehicle obstruction timer. The
                    # fleet-level agv_block can pick an unrelated empty cart.
                    a["block"] = 42
                    self.incidents.add("block")
                    self.note(x, "obstruction", seconds=42)
                if x.get("stalled") and a["block"] <= 0:
                    require(a["path"] and a["load"][0] is x["part"], "lost load or route")
                    a["state"] = "Moving"
            elif key in CNC and self.p.t >= 350 and "stop" not in self.incidents:
                st = self.p.find(key)
                if st.part is x["part"] and st.get("Monitoring/Spindle/ActualSpeed") > 0:
                    require(not st.inject("failure"), "fault injection failed")
                    st.failure.repair_left = 95
                    self.incidents.add("stop")
                    self.note(x, "drive-failure", seconds=95)

    def read(self, key, x):
        d, p, part = x["d"], self.p, x["part"]
        fault = part["status"] == "SCRAP" or part.get("inspection", {}).get("result") == "NG"
        if key in self.vehicles:
            a = self.vehicles[key]
            started = bool(a["load"])
            if started:
                require(len(a["load"]) == 1 and a["load"][0] is part, "load mismatch")
            finished = x["phase"] == "running" and not started and a["state"] == "Idle"
            if finished:
                received = self.store.queue if d["to"] == "asrs" else p.buffers[d["to"]].items
                require(any(item is part for item in received), "no destination receipt")
                x["event"] = "at-destination"
            state = a["state"]
            tags = {"X": round(a["x"], 2), "Y": round(a["y"], 2)}
            marker = state
        else:
            st = p.find(key)
            state = st.state
            started = state == "Executing"
            tags = {t: st.get(t) for t in TAGS[st.kind]}
            tags["power_kw"] = round(st.power_kw, 3)
            if st is self.store:
                finished = x["event"] == "stored" and part in st.stock and not st.crane_left
                if finished:
                    require(self.orders[d["job"]]["done"] == sum(
                        1 for item in st.stock if item["order"] == d["job"]), "storage mismatch")
            else:
                _, dest, expected = FLOW[st.kind]
                finished = x["event"] == expected and state == "Idle" and st.part is None
                if finished:
                    require(part in p.buffers[dest].items, "no station output")
            marker = (state, tags.get("Production/ActiveProgram/Step"))
        if not started and x["phase"] == "starting" and not fault:
            return None
        stalled = state in ("Stopped", "Blocked") and not finished
        if stalled and x.get("stalled") and not fault:
            return None
        if x.get("stalled") and not stalled:
            require(state in ("Moving", "Executing") and started, "wrong state after repair")
            self.note(x, "restored")
        phase = ("fault" if fault or stalled else "ready" if x.get("stalled") else
                 "complete" if finished else "start" if x["phase"] == "starting" else "sample")
        x["stalled"] = stalled
        if stalled and key in CNC:
            # Upstream failure freezes the last tags. A stopped spindle
            # has no fresh speed sample. Do not count its stale reading.
            tags["Monitoring/Spindle/ActualSpeed"] = None
            tags["Monitoring/Spindle/Load"] = None
        if phase == "sample" and x["prior"] == marker and p.t - x["last"] < 75:
            return None
        x.update(prior=marker, last=p.t, phase="running")
        if finished or fault:
            if "comp" in x:
                p.find(key).comp = x["comp"]
            if key not in self.vehicles:
                p.find(key).enabled = False
            del self.active[key]
        return dict(token=d["token"], job=d["job"], piece=part["id"], lot=part["lot"],
                    machine=key, phase=phase, state=state, elapsed=int((p.t-x["t0"])*1000),
                    tags=tags, event=x["event"], data=x["result"], recoverable=stalled and not fault)

    def retained(self, key, x):
        d, part = x["d"], x["part"]
        if key in self.vehicles:
            a = self.vehicles[key]
            require(len(a["load"]) == 1 and a["load"][0] is part, "unconfirmed cargo")
            state = a["state"]
        else:
            st = self.p.find(key)
            actual = (st.queue[0] if st.queue else None) if st is self.store else st.part
            require(actual is part, "unconfirmed WIP")
            state = st.state
        return dict(token=d["token"], lot=part["lot"], job=part["order"], machine=key,
                    piece=part["id"], state=state, elapsed=int((self.p.t-x["t0"])*1000))

    def tick(self):
        self.inject()
        self.p.step()
        frames = []
        for key, x in list(self.active.items()):
            if x["phase"] != "queued":
                f = self.read(key, x)
                if f:
                    frames.append(f)
        return frames

    def registers(self, seq):
        regs = [seq, self.stamp, len(self.store.stock), int(self.store.crane_left > 0),
                self.fleet.done, len(self.store.queue), int(self.p.t) % 65536]
        for a in self.vehicles.values():
            regs.extend([STATES.index(a["state"]), len(a["load"]), round(10*a["soc"])])
        require(len(regs) == 16, "unexpected fleet")
        for i, value in enumerate(regs):
            self.fleet.set(f"Line/R{i}", value)
        return regs

    def autonomous(self, store):
        # No MES command is accepted by this path. Only previously started
        # work can move, and all native evidence survives a second outage.
        if not any(x["phase"] == "running" for x in self.active.values()):
            return
        self.events = []
        frames = self.tick()
        regs = self.registers(self.last["rx"]["seq"])
        if frames or self.events:
            self.history.append(dict(sim=int(self.p.t), frames=frames, events=self.events, registers=regs))
        store.save(self)

    def power_loss(self, store, serial, token, piece, **evidence):
        store.save(self)
        print(encode(dict(power_loss=serial, token=token, sim=int(self.p.t), piece=piece,
                          starts=len(self.starts), **evidence)), flush=True)
        os.kill(os.getpid(), signal.SIGKILL)
        os._exit(137)

    def cycle(self, msg, store=None, permit=None):
        # Dispatch and start are part of a single persistent instruction.
        # Reentry resumes at the next tick, never from the input queue.
        if self.cursor:
            require(self.cursor["msg"] == msg, "different command in flight")
        else:
            require(not self.history or msg.get("inspect"), "reconcile offline receipts first")
            self.events = []
            for d in msg["dispatch"]:
                self.queue(d)
            for d in msg["start"]:
                self.start(d)
            self.cursor = dict(msg=msg, frames=[], ticks=0)
            if store and (msg["dispatch"] or msg["start"]):
                store.save(self)
        work = self.cursor
        if msg.get("inspect"):
            require(not msg["dispatch"] and not msg["start"], "non-passive inspection")
            self.events = [e for h in self.history for e in h["events"]]
            work["frames"] = [f for h in self.history for f in h["frames"] if f["phase"] == "complete"]
        elif any(x["phase"] != "queued" for x in self.active.values()):
            while work["ticks"] < 80 and not work["frames"]:
                work["frames"] = self.tick()
                work["ticks"] += 1
                # Cut power *after* the simulator took the part, while the
                # MQTT request still has no application acknowledgement.
                cut = next((d for d in msg["start"] if d["machine"] in CNC), None)
                if store and self.drill and cut and "power" not in self.incidents:
                    self.incidents.add("power")
                    part = self.parts[cut["lot"]]
                    require(self.p.find(cut["machine"]).part is part, "no work in spindle")
                    self.power_loss(store, msg["seq"], cut["token"], part["id"], ticks=work["ticks"])
                # Interrupt inside a multi-step command, while the native
                # spindle is drawing load. The cursor must run more ticks on
                # recovery and never load the original workpiece again.
                if (store and self.drill and "cutting" not in self.incidents
                        and 3 <= work["ticks"] < 80 and not work["frames"]):
                    for key in CNC:
                        station = self.p.find(key)
                        rpm = station.get("Monitoring/Spindle/ActualSpeed")
                        load = station.get("Monitoring/Spindle/Load")
                        if station.state == "Executing" and rpm > 0 and load > 0:
                            x = self.active[key]
                            require(station.part is x["part"], "wrong part during cutting")
                            self.incidents.add("cutting")
                            self.power_loss(store, msg["seq"], x["d"]["token"], station.part["id"],
                                            ticks=work["ticks"], machine=key, rpm=rpm, load=load,
                                            step=station.get("Production/ActiveProgram/Step"))
                if (PLC and self.drill and store and "plc-power" not in self.incidents
                        and self.p.t > 205 and work["ticks"] >= 2 and not work["frames"]):
                    station = next((self.p.find(key) for key in CNC if self.p.find(key).state == "Executing"
                                    and self.p.find(key).get("Monitoring/Spindle/ActualSpeed") > 0
                                    and self.p.find(key).get("Monitoring/Spindle/Load") > 0), None)
                    if station:
                        self.incidents.add("plc-power")
                        store.save(self)
                        field_io.scan(self, msg, "power", dict(ticks=work["ticks"], sim=int(self.p.t),
                            machine=station.id, piece=station.part["id"], token=self.active[station.id]["d"]["token"],
                            rpm=station.get("Monitoring/Spindle/ActualSpeed"),
                            load=station.get("Monitoring/Spindle/Load")))
                if store:
                    store.save(self)
        regs = self.registers(msg["seq"])
        common = dict(session=SESSION, seq=msg["seq"], sim=int(self.p.t))
        spindles = []
        for key in CNC:
            st = self.p.find(key)
            if st.part is not None:
                spindles.append(dict(machine=key, state=st.state, piece=st.part["id"],
                                     job=st.part["order"], step=st.get("Production/ActiveProgram/Step"),
                                     rpm=st.get("Monitoring/Spindle/ActualSpeed") if st.state == "Executing" else 0,
                                     load=st.get("Monitoring/Spindle/Load") if st.state == "Executing" else 0))
        snapshot = dict(**common, frames=work["frames"], spindles=spindles,
                        busy=[x["machine"] for x in spindles])
        try:
            snapshot["retained"] = [self.retained(key, x) for key, x in self.active.items()
                                    if x["phase"] == "running"]
        except ValueError:
            # Between native output and idle there is no positive holder
            # proof. Do not infer a completed visit in this interval.
            if msg.get("inspect"):
                raise
        if msg.get("inspect"):
            snapshot["history"] = self.history
            self.history = []
        if PLC:
            field_io.snapshot_io(self, snapshot, permit)
        reply = dict(**common, stamp=self.stamp, queued=msg["dispatch"], events=self.events,
                     starts=len(self.starts), orders=[dict(o) for o in self.p.plan.orders])
        self.last = dict(rx=msg, tx=reply, ua=snapshot, hr=regs)
        self.cursor = None
        if store:
            store.save(self)
        return snapshot, reply


async def main():
    from amqtt.broker import Broker
    from amqtt.client import MQTTClient
    from asyncua import Server, ua
    from vfactory.protocols.modbus import ModbusAdapter

    from checkpoint import Checkpoint
    store = Checkpoint('/state', SESSION, os.environ.pop('LINE_STATE_KEY'))
    line = store.load(os.getenv('LINE_RESTORE') == '1')
    restored = line is not None
    if not restored:
        line = Line()
        store.save(line)
    seq = line.last["rx"]["seq"] if line.last else 0
    mb = ModbusAdapter(line.p, port=5020)
    await mb.start()
    server = Server()
    await server.init()
    server.set_endpoint("opc.tcp://0.0.0.0:4840")
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    ns = await server.register_namespace("urn:o2mes:line")
    require(ns == 2, "unexpected UA namespace")
    node = await server.nodes.objects.add_variable(ua.NodeId("Line/Snapshot", ns), "Snapshot", "{}")
    if PLC:
        inventory = await server.nodes.objects.add_variable(ua.NodeId("Line/Onsite", ns), "Onsite", "{}")
    if line.last:
        await node.write_value(encode(line.last['ua']))
    await server.start()
    broker = Broker({"listeners": {"default": {"type": "tcp", "bind": "0.0.0.0:1883"}},
                     "plugins": {"amqtt.plugins.authentication.AnonymousAuthPlugin": {"allow_anonymous": True}}})
    await broker.start()
    client = MQTTClient()
    await client.connect("mqtt://127.0.0.1:1883/")
    topic = f"o2mes/{SESSION}"
    await client.subscribe([(topic + "/command", 1)])
    print(encode(dict(ready=SESSION, machines=list(line.p.stations), vehicles=list(line.vehicles),
                      restored=restored, seq=seq, sim=int(line.p.t), stamp=line.stamp,
                      pending=line.cursor["msg"]["seq"] if line.cursor else 0,
                      ticks=line.cursor["ticks"] if line.cursor else 0, starts=len(line.starts))), flush=True)

    # A lost polling link leaves the local device clock running. Updates
    # are serialized on this event loop with the next passive inspection.
    async def watchdog():
        while True:
            await asyncio.sleep(0.024)
            connection = broker.sessions.get(SESSION)
            if seen_client and not line.cursor and not (connection and connection[0].transitions.state == "connected"):
                line.autonomous(store)

    # A restored controller starts in hold. Once attached, it keeps
    # running its accepted work when the actual MQTT client disappears.
    seen_client = False
    clock = asyncio.create_task(watchdog())
    while True:
        if clock.done():
            clock.result()
        packet = await client.deliver_message()
        if getattr(packet, "retain", False):
            continue
        msg = json.loads(packet.data)
        if msg.get("session") != SESSION:
            continue
        try:
            if clock.done():
                clock.result()
            if msg["seq"] < seq:
                continue
            permit = field_io.scan(line, msg, "permit") if PLC else None
            if msg["seq"] == seq:
                if PLC:
                    require(permit["action"] in ("echo", "resume"), "PLC replay mismatch")
                    if permit["action"] == "resume":
                        require(field_io.scan(line, msg, "commit")["action"] == "commit", "PLC commit refused")
                require(line.last and msg == line.last["rx"] and not line.history,
                        "ambiguous or stale command")
                reply = line.last["tx"]
            else:
                require(seq + 1 == msg["seq"] <= 65535, "unexpected command sequence")
                if PLC:
                    require(permit["action"] in ("issue", "resume", "inspect", "reset"), "invalid permit")
                    if permit["action"] == "resume" and msg["start"]:
                        require(line.cursor and line.cursor["msg"] == msg, "ambiguous start")
                    if permit["action"] == "issue":
                        require(not line.cursor, "cannot reissue interrupted command")
                snapshot, reply = line.cycle(msg, store, permit)
                seq = msg["seq"]
                if PLC and permit["action"] in ("issue", "resume"):
                    require(field_io.scan(line, msg, "commit")["action"] == "commit", "PLC commit refused")
                if PLC and permit["action"] == "inspect":
                    await inventory.write_value(encode(field_io.field_inventory(line, seq, permit["boot"])))
                await node.write_value(encode(snapshot))
                mb.sync()
                print(encode(line.last), flush=True)
                # Second crash window: durable output and stock are already
                # committed, but the requester has not received the result.
                stored = next((f for f in snapshot["frames"] if f["event"] == "stored"
                               and f["phase"] == "complete"), None)
                if line.drill and stored and len(line.store.stock) == 1:
                    line.power_loss(store, seq, stored["token"], stored["piece"], committed=True)
            seen_client = True
            await client.publish(topic + "/receipt", encode(reply).encode(), qos=1)
        except (ConnectionError, TimeoutError) as exc:
            # Loss of the control permissive freezes the process image.
            # Keep the MQTT, OPC UA and Modbus services independently alive.
            seen_client = False
            await client.publish(topic + "/receipt", encode(dict(session=SESSION, seq=msg["seq"], error=str(exc))).encode(), qos=1)
        except Exception as exc:
            await client.publish(topic + "/receipt", encode(dict(session=SESSION, seq=msg["seq"], error=str(exc))).encode(), qos=1)
            raise


if __name__ == "__main__":
    logging.basicConfig(level=logging.ERROR)
    asyncio.run(main())
