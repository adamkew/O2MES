"""PySCFabSim-release plug-in. Emits observations only. No O2MES dependency."""
import argparse
import json
import sys

from simulation.greedy import (FileInstance, Randomizer, dispatcher_map,
                               get_lots_to_dispatch_by_machine, read_all)
from simulation.plugins.interface import IPlugin
from simulation.tools import get_interval


def tool(machine):
    return f"{machine.family}:{machine.idx}"


def lot_id(lot):
    return f"{lot.name}:{lot.idx}"


def first_wip_index(orders, horizon):
    """FileInstance numbers orders first, including one release beyond its horizon."""
    count = 0
    for order in orders:
        interval = get_interval(order["REPEAT"], order["RUNITS"])
        for i in range(order["RPT#"]):
            count += 1
            if i * interval > horizon:
                break
    return count


class Observer(IPlugin):
    def __init__(self, run, limit, first_wip):
        self.first_wip = first_wip
        self.run, self.limit = run, limit
        self.seq = 0
        self.running = {}
        self.returned = {}
        self.machines = {}

    def emit(self, instance, event, **payload):
        if instance.current_time > self.limit:
            return
        self.seq += 1
        print(json.dumps(dict(schema_version="pyscfab-v1", run_id=self.run,
                              event_sequence=self.seq, event_id=f"{self.run}:{self.seq}",
                              simulation_time_us=round(instance.current_time * 1_000_000),
                              event_type=event, payload=payload), separators=(",", ":")), flush=True)

    def on_lots_release(self, instance, lots):
        for lot in lots:
            self.emit(instance, "lot_admitted", lot_id=lot_id(lot), product_id=lot.part_name,
                      wafer_count=lot.pieces, priority=lot.priority, release_at=lot.release_at,
                      initial_step=lot.actual_step.order if lot.actual_step else 1,
                      initial_wip=lot.idx >= self.first_wip)

    def on_dispatch(self, instance, machine, lots, machine_end_time, lot_end_time):
        group = f"group:{self.seq + 1}"
        assert machine.idx not in self.machines
        self.machines[machine.idx] = group
        members = [dict(lot_id=lot_id(lot), visit_id=f"{lot.idx}:{group}") for lot in lots]
        if len(lots) > 1:
            self.emit(instance, "batch_committed", id=group, members=members, tool_id=tool(machine))
        for member, lot in zip(members, lots):
            assert lot.idx not in self.running
            obs = dict(id=member["visit_id"], lot_id=member["lot_id"], tool_id=tool(machine),
                       source_step_id=str(lot.actual_step.order), execution_id=group)
            self.running[lot.idx] = (obs, len(lot.processed_steps))
            self.emit(instance, "processing_started", **obs)

    def on_machine_free(self, instance, machine):
        # The machine and the members can become available at different times.
        group = self.machines.pop(machine.idx, None)
        if group is not None:
            self.emit(instance, "machine_released", tool_id=tool(machine), execution_id=group)

    def on_step_done(self, instance, lot, step):
        # A skipped optional step may still decide rework. processed_steps
        # was truncated by the simulator before on_lot_free, so preserve its
        # actual decision source here. This does not synthesize a visit.
        if (step is not None and lot.idx in self.running and lot.actual_step is not None
                and step.order > int(self.running[lot.idx][0]["source_step_id"])
                and lot.actual_step.order == step.rework_step):
            self.returned[lot.idx] = str(step.order)

    def on_lot_free(self, instance, lot):
        # Forecast timestamps can move after a breakdown. Wait for the actual release.
        active = self.running.pop(lot.idx, None)
        if active:
            obs, previous_count = active
            # The simulator has now resolved sampling and any return.
            # Export the actual skipped suffix, never draw another random number.
            following = lot.actual_step.order if lot.actual_step else None
            skipped = [str(step.order) for step in lot.processed_steps[previous_count + 1:]]
            if lot.idx in self.returned:
                obs["skipped_return_from"] = self.returned.pop(lot.idx)
            self.emit(instance, "lot_free", **obs, skipped_steps=skipped,
                      next_step_id=str(following) if following is not None else None)

    def on_lot_done(self, instance, lot):
        self.on_lot_free(instance, lot)
        self.emit(instance, "lot_exited", lot_id=lot_id(lot))

    def on_breakdown(self, instance, event):
        self.emit(instance, "breakdown", tool_id=tool(event.machine))

    def on_preventive_maintenance(self, instance, event):
        self.emit(instance, "preventive_maintenance", tool_id=tool(event.machine))

    def on_cqt_violated(self, instance, machine, lot):
        self.emit(instance, "cqt_violated", tool_id=tool(machine), lot_id=lot_id(lot))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("dataset")
    p.add_argument("run")
    p.add_argument("--hours", type=int, default=24)
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--with-wip", action="store_true")
    args = p.parse_args()
    if args.hours < 1:
        p.error("--hours must be positive")
    files = read_all(args.dataset, preprocessors=[])
    if not args.with_wip:
        files["WIP.txt"] = []
    limit = args.hours * 3600
    Randomizer().random.seed(args.seed)
    horizon = limit + 86400
    observer = Observer(args.run, limit, first_wip_index(files["order.txt"], horizon))
    sim = FileInstance(files, horizon, True, [observer])
    while not sim.done and not sim.next_decision_point() and sim.current_time <= limit:
        machine, lots = get_lots_to_dispatch_by_machine(sim, dispatcher_map["fifo"])
        if lots is None:
            sim.usable_machines.remove(machine)
        else:
            sim.dispatch(machine, lots)
    sim.finalize()
    print(f"{observer.seq} observations, {args.hours}h horizon", file=sys.stderr)


if __name__ == "__main__":
    main()
