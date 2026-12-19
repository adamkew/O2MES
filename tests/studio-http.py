"""Exercise the complete Swish service with a throwaway live stream."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import subprocess
import urllib.request

with TemporaryDirectory() as tmp:
    with subprocess.Popen(["./bin/studio", "0", "0", tmp], stdout=subprocess.PIPE) as proc:
        try:
            origin = "http://127.0.0.1:%d/api/projects/default/" % json.loads(proc.stdout.readline())["port"]
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            def call(path, body=None):
                req = urllib.request.Request(origin + path, data=None if body is None else json.dumps(body).encode(),
                                             headers={"Content-Type": "application/json"})
                with client.open(req, timeout=5) as response:
                    data = json.load(response)
                assert data["ok"], data
                return data

            model = call("workspace")
            preview = call("preview", {k: model[k] for k in ("source", "scenario")})
            assert preview["model"] == model["model"]
            assert not call("runs")["runs"]
            route = model["model"]["routes"][0]
            request = {"id": "r1", "revision": 1, "command": ["release", "ABC", route["id"]]}
            assert call("live", request)["dispatches"][0]["token"] == 2
            assert call("live", request)["duplicate"]
            job = call("simulate", {k: model[k] for k in ("source", "scenario")})
            assert job["events"] == preview["events"] == call("runs/" + job["id"])["events"]
            assert call("live", {"query":"status"})["seq"] == 2
            assert Path(tmp, "live.db").is_file()
        finally:
            proc.terminate()
print("studio integration: live stream and simulation isolated")
