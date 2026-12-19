"""Authenticated WIP verification for an electronics line on a private Studio."""
import json
import os
import secrets
import sys
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from gateway import SECRETS, actions, child, command, create, gateway, request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from adapters.device_program import DeviceProgram, Readback


class TestController:
    serial = 'T-1'
    downloads = 0

    def download(self, token, ref, code, rev, image, settings):
        self.downloads += 1
        self.actual = Readback(token, self.serial, code, rev, image, settings)

    def readback(self, token):
        assert token == self.actual.token
        return self.actual


def refused(fn):
    try:
        fn()
    except ValueError:
        return
    raise AssertionError('Expected the adapter to refuse a mismatched readback')


def trial(studio, folder, key):
    image = b'ICT / bench test / revision 2'
    digest = sha256(image).hexdigest()
    source = Path('examples/factory/electronics-line.scm').read_text()
    marker = '(device-contract "process"'
    program = f'(program "ICT-TEST" 2 (setting "target" "mV" 4950 5050) (program-image "{digest}"))'
    (folder / 'line.scm').write_text(source.replace(marker, program + ' ' + marker))
    project = create(studio, folder, 'line.scm', Path('examples/factory/electronics-trial.scm').resolve())
    path = "/api/projects/" + project + "/live"

    def live(*cmd):
        msg = dict(revision=1)
        if cmd:
            msg.update(command=cmd, id=secrets.token_hex(12))
            if cmd[0].startswith(("bind-devices", "device-")):
                msg.update(deviceKey=key)
        else:
            msg.update(query='status')
        code, data = request(studio, path, msg)
        assert code == 200 and data["ok"], data
        return data

    live("bind-devices-v1", "BELT", "B-1", "ICT", "T-1", "LIFT", "R-1")
    live("schedule-job", "ERP", "J", "CTRL", "片", 1, 10, 0, 4102444800000, "电测-A")
    live("release-job", "J")
    run, = live()["runs"]
    token = run["token"]
    holder = [token, "BELT", "J", run["members"][0]]
    route = ["待测库", "电测台"]
    for phase in ("claim", "queued"):
        live("device-frame-v2", *holder, phase, "-", 0, "Waiting", phase, "-", 0, "-", phase, *route)
    live("ack", token)
    live("begin-work", token)
    queued, = live()['runs']
    assert queued['device_controlled'] and queued['phase'] == 'permitted' and queued['equipment_state'] == 'Starting'
    live("device-frame-v2", *holder, "start", "P01", 1, "Executing", "移载", "-", 0, "-", "START", *route)
    live('suspend', token, 'internal')
    live("lost", token)
    assert live()['runs'][0]['previous'] == 'paused'
    epoch = live()["runs"][0]["epoch"]
    live("device-discrepancy", token, epoch, "conflict", "P02", "EXC")
    people = {name: dict(role=role, resource=who, token_sha256=sha256(SECRETS[name].encode()).hexdigest())
              for name, role, who in [("planner", "planner", "PLAN"), ("lead", "planner", "OTHER"),
                                      ("E1", "operator", "OP")]}
    (folder / "users.json").write_text(json.dumps(people))
    link = SimpleNamespace(studio=studio, server_port=studio)
    with gateway(folder, link, project, folder / "relay.db", direct=True) as call:
        def checks(who):
            return [a for a in actions(call, who) if a[0] in ("verify", "confirm-wip")]
        assert not checks("planner")
        survey = ["device-survey", epoch, *holder, "ready", "P01", 7, "Executing", "移载",
                  "-", 0, "-", "READ", *route]
        command(call, "planner", *survey, expected=403)
        live(*survey)
        cmd, = checks("planner")
        assert cmd[:4] == ["confirm-wip", token, epoch, "PLAN"] and cmd[6] == "READ"
        assert not checks("lead") and not checks("E1")
        cmd[4], cmd[5], cmd[7] = "B-1", "P01", "FIELD"
        for other in ("lead", "E1"):
            command(call, other, *cmd, expected=403)
        command(call, "planner", *cmd[:5], "P02", *cmd[6:], expected=409)
        assert live()["runs"][0]["state"] == "unknown"
        assert command(call, "planner", *cmd)["state"] == "applied"
        assert not checks("planner")
        resumed, = live()["runs"]
        assert resumed["token"] == token and resumed["state"] == "running"
        print("Authenticated electronics station: lock, independent observation, identity checks and resume passed")

    live('device-frame-v2', *holder, 'complete', 'P01', 8, 'Idle', '已到站', '到站', 1, '片', 'END', *route)
    live('finish-work', token)
    run, = live()['runs']
    token = run['token']
    holder = [token, 'ICT', 'J', run['members'][0]]
    route = ['电测台', '复核位']
    for phase in ('claim', 'queued'):
        live('device-frame-v2', *holder, phase, '-', 0, 'Waiting', phase, '-', 0, '-', 'ICT-' + phase, *route)
    live('ack', token)
    driver = TestController()
    status = live()
    refused(lambda: DeviceProgram.resolve(status, token, 'LOAD', {'target': 6000}))
    instance = DeviceProgram.resolve(status, token, 'LOAD', {'target': 5000})
    refused(lambda: instance.load(b'other', driver))
    assert not driver.downloads
    cmd = instance.load(image, driver)
    # The same numerical values on an unauthenticated connection are not a readback.
    for fake in (cmd, ['device-idle', 0, token, 'ICT', 'T-1', 'J', holder[-1], 'CANCEL']):
        code, data = request(studio, path, dict(revision=1, id='forged', command=fake))
        assert code != 200 or not data['ok']
    live(*cmd)
    live('begin-work', token)
    live('device-frame-v2', *holder, 'start', 'P01', 1, 'Executing', '通电', '-', 0, '-', 'ICT-START', *route,
         *instance.observe(driver.readback(token)))
    refused(lambda: instance.observe(replace(driver.actual, image=b'changed after start')))
    live('device-frame-v2', *holder, 'complete', 'P01', 5, 'Idle', '完成', '电压', 5000, 'mV', 'ICT-END', *route,
         *instance.observe(driver.readback(token)))
    live('finish-work', token)
    code, data = request(studio, path, dict(revision=1, query='job-response', job='J'))
    assert code == 200 and driver.downloads == 1
    actual = next(a for a in data['job']['resource_actuals'] if a['token'] == token)
    assert actual['program']['digest'] == digest and actual['program']['completion_ref'] == 'ICT-END'
    assert actual['piece'] == 'P01' and actual['serial'] == driver.serial
    print('Program: released digest, driver download, authenticated start + completion readback passed')


if __name__ == "__main__":
    key = secrets.token_hex(32)
    with TemporaryDirectory() as tmp, patch.dict(os.environ, O2MES_DEVICE_KEY=key):
        with child("./bin/studio", "0", "0", tmp) as studio:
            os.environ.pop("O2MES_DEVICE_KEY")
            trial(studio, Path(tmp), key)
