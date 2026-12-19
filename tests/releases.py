"""Model lifecycle through the real Studio HTTP and TCP ports. Only disposable journals."""
import json
import socket
import sqlite3
import subprocess
import tempfile
import urllib.request
import urllib.error
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


@contextmanager
def server(directory):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        tcp = sock.getsockname()
    with subprocess.Popen(["./bin/studio", "0", str(tcp[1]), directory], stdout=subprocess.PIPE) as proc:
        try:
            origin = "http://127.0.0.1:%d/api/projects/" % json.loads(proc.stdout.readline())["port"]

            def api(endpoint, payload=None, ok=True, project="default"):
                body = None if payload is None else json.dumps(payload).encode()
                req = urllib.request.Request(origin+project+"/"+endpoint, data=body, headers={"Content-Type":"application/json"})
                client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                try:
                    with client.open(req, timeout=10) as res:
                        data = json.load(res)
                except urllib.error.HTTPError as error:
                    assert error.code == 400
                    data = json.load(error)
                assert ok is None or ok == data["ok"], data
                return data

            def send(**payload):
                with socket.create_connection(tcp, timeout=5) as s, s.makefile("rb") as stream:
                    s.sendall(json.dumps(payload).encode()+b"\n")
                    return json.loads(stream.readline())

            yield api, send
        finally:
            proc.terminate()


with tempfile.TemporaryDirectory() as tmp:
    with server(tmp) as (api, send):
        assert api("releases")["revision"] == 1
        assert api("active")["model"] == api("workspace")["model"]
        example = api("workspace", project="review")
        assert api("compile", {"model":example["model"]})["source"] == example["source"]
        sample = {k:example[k] for k in ("source", "scenario")}
        preview = api("preview", sample)
        report = api("validate", dict(sample, baseline=api("workspace", project="retest")["source"]))
        assert report["first_event"]["after"]["seq"] == 7
        assert not api("runs")["runs"]
        request = dict(sample, expected=1, note="新增复核")
        api("publish", dict(request, scenario="(scenario)"), False)
        api("publish", dict(request, scenario='(scenario (at 0 "a" (block "QA")))'), False)
        api("publish", dict(request, source=sample["source"].replace('"返修"', '"报废"')), False)
        assert not send(id="a", command=["block","CNC-01"])["ok"]
        assert send(id="a", revision=1, command=["block","CNC-01"])["ok"]
        api("publish", request, False)
        assert send(id="b", revision=1, command=["unblock","CNC-01"])["ok"]
        with ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda _:api("publish", request, None), range(2)))
            assert sum(r["ok"] for r in results) == 1
        assert api("active")["model"] == example["model"]
        assert send(query="status")["revision"] == 2
        assert not send(id="r", command=["release","A","轴件"])["ok"]
        assert not send(id="r", revision=1, command=["release","A","轴件"])["ok"]
        assert send(id="r", revision=2, command=["release","A","轴件"])["dispatches"][0]["token"] == 2
        rollback = dict(expected=2,target=1,note="回滚检验")
        api("rollback",rollback,False)
        for i,cmd in enumerate([["complete","A",2],["fail","A",4,"外径偏大"]]):
            api("live", dict(id=str(i),revision=2,command=cmd))
        assert api("live", {"query":"status"})["orders"][0]["stage"] == "质量复核"
        api("rollback",rollback,False)

    with server(tmp) as (api, send):
        assert api("active")["revision"] == 2
        assert send(query="status")["orders"][0]["ticket"] == 5
        for i,cmd in enumerate([["signal","A",5,"返修"],["complete","A",7],["complete","A",9]]):
            assert send(id=f"p{i}",revision=2,command=cmd)["ok"]
        history = api("releases/2")
        assert [e["event"] for e in history["events"]] == [e["event"] for e in preview["events"]]
        assert history["frames"][3]["decision"]["to"] == "车削"
        api("publish",dict(request, expected=2),False)
        assert api("rollback",rollback)["revision"] == 3
        assert not send(id="old",revision=2,command=["block","QA"])["ok"]
        assert api("releases/2") == history
        assert api("releases/1")["status"]["seq"] == 2
        assert send(query="status")["seq"] == 0
        api("rollback",rollback,False)

    with server(tmp) as (api, send):
        assert api("active")["revision"] == 3
        assert api("active")["model"] == api("workspace")["model"]
        assert api("releases/2") == history
        assert api("releases")["releases"][0]["origin"] == 1
        assert send(query="status")["orders"] == []
    with sqlite3.connect(Path(tmp,"releases.db")) as db:
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        try:
            db.execute("update releases set version=99")
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError("release history must be immutable")
        journal = db.execute("select journal from releases where revision=2").fetchone()[0]
    with sqlite3.connect(Path(tmp,journal)) as db:
        db.execute("update events set kind='changed' where seq=1")
    with server(tmp) as (api, send):
        api("releases/2",ok=False)
        api("rollback",dict(rollback,expected=3,target=2),False)
        assert send(query="status")["revision"] == 3

print("releases: guarded concurrent activation, restart, parity, rollback, stale clients and audit passed")
