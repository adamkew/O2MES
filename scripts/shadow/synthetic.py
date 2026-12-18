"""Pin all inputs to the read-only mount and the output to this run."""
import json
from pathlib import Path
import subprocess
import sys

run, hours, seed, fleet = sys.argv[1:]
example = Path("/plant/examples/smoke-run.json")
config = json.loads(example.read_text())
config["inputs"] = {k: str((example.parent / v).resolve()) for k, v in config["inputs"].items()}
config["generation"]["fleet_count"] = int(fleet)
config["execution"].update(horizon_us=int(hours) * 3_600_000_000,
                           max_settlements=100_000, master_seed=int(seed))
config["output"].update(directory="/out/simulation", topology_directory="/out/topologies", run_id=run)
path = Path("/out/config.json")
path.write_text(json.dumps(config, indent=2))
subprocess.run([sys.executable, "-m", "fab_sim.cli", "run", "--config", str(path)], check=True)
