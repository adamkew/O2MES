"""Observe public part events from SimFactory's foundry / CNC example."""
import json
from pathlib import Path
import sys

import yaml
from vfactory.core import Plant

run, hours, seed = sys.argv[1:]
config = yaml.safe_load(Path("/plant/plants/foundry-housing.yaml").read_text())
config["plant"].update(start="2026-12-17T07:00:00", seed=int(seed))
plant = Plant(config)
seq = 0


def observe(part, station, event, data):
    global seq
    seq += 1
    payload = dict(sn=part["id"], station=station, data={k: v for k, v in data.items() if k != "truth"})
    print(json.dumps(dict(schema_version="machining-v1", run_id=run, event_sequence=seq,
                          event_id=f"{run}:{seq}", simulation_time_us=round(plant.t * 1_000_000),
                          event_type=event, payload=payload), default=str, ensure_ascii=False))


# Snapshot only changes of the actual load, never a scheduled pickup or ETA.
loads = {}


def observe_vehicles():
    for fleet in plant.of_kind("agv"):
        for vehicle in fleet.agvs:
            key = vehicle["id"]
            members = [part["id"] for part in vehicle["load"]]
            prior = loads.get(key)
            if members and not prior:
                data = dict(move=f"{run}:{seq + 1}", vehicle=key, members=members,
                            origin=vehicle["src"], destination=vehicle["dest"])
                loads[key] = data
                observe({"id": members[0]}, fleet.id, "transport_loaded", data)
            elif prior and not members:
                # AS/RS receives into a queue. The later crane "stored"
                # event can be minutes away and cannot release this vehicle.
                proof = dict(prior)
                if prior["destination"] == "asrs":
                    warehouse = plant.of_kind("warehouse")[0]
                    present = {item["id"] for item in warehouse.queue + warehouse.stock}
                    proof["received"] = [sn for sn in prior["members"] if sn in present]
                observe({"id": prior["members"][0]}, fleet.id, "transport_unloaded", proof)
                del loads[key]
            elif prior and prior["members"] != members:
                raise RuntimeError("unexpected partial load change")


plant.step_hooks.append(observe_vehicles)
plant.part_hooks.append(observe)
plant.run_for(int(hours) * 3600)
