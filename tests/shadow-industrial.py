"""Isolated device fixtures. All clients under test are Swish Scheme."""
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import tempfile
import time

sdk = Path(os.getenv("INDUSTRIAL_PREFIX", ".runtime/industrial-sdk")).resolve()
helpers = Path(".runtime/adamkew-swish/build/opc-ua")
env = dict(os.environ, DYLD_LIBRARY_PATH=str(sdk / "lib"), LD_LIBRARY_PATH=str(sdk / "lib"))


def address():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return str(s.getsockname()[1])


def observe(*args):
    return subprocess.check_output(["bin/observe", *args], timeout=18)


def ingest(name, raw):
    summary = json.loads(subprocess.check_output(["bin/shadow", "industrial", name, "-"],
                                                input=raw, timeout=18))
    assert summary["mode"] == "shadow" and summary["counts"] == {"sample": 1}, summary
    assert summary["observations"] == 1 and summary["duplicates"] == 0
    return summary["point"]["value"]


def modbus():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(12)
        port = str(listener.getsockname()[1])
        with subprocess.Popen(["bin/observe", "modbus", "holding", "1", "127.0.0.1", port,
                               "1", "23", "2"], stdout=subprocess.PIPE) as proc:
            conn, _ = listener.accept()
            with conn:
                conn.settimeout(4)
                with conn.makefile("rb") as src:
                    req = src.read(12)
                    assert req[2:] == struct.pack(">HHBBHH", 0, 6, 1, 3, 23, 2)
                    conn.sendall(req[:2] + struct.pack(">HHBBBHH", 0, 7, 1, 3, 4, 326, 22))
                    assert src.read(1) == b""
            data, _ = proc.communicate(timeout=5)
            assert proc.returncode == 0
            assert ingest("modbus", data) == [326, 22]
    print("Modbus TCP FC03 → Shadow OK")


def opcua():
    port = address()
    server = subprocess.Popen([helpers / "swish-opc-ua-test-server", port], stdout=subprocess.PIPE, text=True)
    try:
        ready, ns = server.stdout.readline().split()
        assert ready == "ready"
        data = observe("opcua", "node", "1", port, f"ns={ns};s=reading")
        assert ingest("opcua", data)["Body"] == -1234
    finally:
        server.terminate()
        server.wait(timeout=5)
    print("OPC UA loopback → Shadow OK")


def mqtt():
    port = address()
    broker = shutil.which("mosquitto") or sdk / "sbin/mosquitto"
    publisher = shutil.which("mosquitto_pub") or sdk / "bin/mosquitto_pub"
    server = subprocess.Popen([broker, "-p", port], env=env, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                time.sleep(.05)
        assert server.poll() is None
        topic = "lab/o2mes/point"
        message = json.dumps(dict(schema_version="point-v1", event_id="mqtt:1", run_id="mqtt",
                                  simulation_time_us=100, event_type="point_read", event_sequence=1,
                                  payload={"address": topic, "value": 33}))
        subprocess.run([publisher, "-h", "127.0.0.1", "-p", port, "-q", "1", "-t", topic,
                        "-r", "-m", message], env=env, check=True, timeout=4)
        data = observe("mqtt", "127.0.0.1", port, topic, "1")
        assert ingest("mqtt", data) == 33
    finally:
        server.terminate()
        server.wait(timeout=5)
    print("MQTT QoS 1 → Shadow OK")


with tempfile.TemporaryDirectory() as tmp:
    os.environ["O2MES_SHADOW_DIR"] = tmp
    modbus()
    opcua()
    mqtt()
