"""Isolated Awlsim S7 process image and retained command latch."""
import fcntl
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import signal
import socketserver
import struct

from awlsim.core.main import AwlSim
from awlsim.awlcompiler.tokenizer import AwlParser

PROGRAM = Path(__file__).with_name('permit.awl')


def encode(x):
    return json.dumps(x, sort_keys=True, separators=(',', ':')).encode()


class Controller:
    def __init__(self, directory, session, key):
        self.root = Path(directory)
        self.key = bytes.fromhex(key)
        if len(self.key) != 32:
            raise ValueError('bad controller key')
        self.session = session
        self.boot = secrets.token_hex(12)
        self.lock = (self.root/'plc.lock').open('a+b')
        fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.path = self.root/'retain.json'
        self.program = hashlib.sha256(PROGRAM.read_bytes()).hexdigest()
        self.state = self.load()
        parser = AwlParser()
        parser.parseText(PROGRAM.read_text())
        self.cpu = sim = AwlSim()
        sim.load(parser.getParseTree(), rebuild=True)
        sim.startup()
        sim.cpu.flags.getRawDataBytes()[:4] = struct.pack('>I', self.state['starts'])

    def sign(self, text):
        return hmac.digest(self.key, (self.session + '/' + text).encode(), 'sha256').hex()

    def load(self):
        self.health = 'missing'
        if self.path.exists():
            self.health = 'corrupt'
            raw = self.path.read_bytes()
            mac, _, body = raw.partition(b'\n')
            if hmac.compare_digest(mac, self.sign('retain/' + body.hex()).encode()):
                record = json.loads(body)
                if record['program'] == self.program:
                    self.health = 'ok'
                    return record
        # A cold restart with no image has no outputs. Only inspection
        # and a signed, boot-specific reinitialization can proceed.
        return dict(seq=0, digest='', pending=False, starts=0, program=self.program)

    def save(self):
        body = encode(self.state)
        tmp = self.path.with_suffix('.tmp')
        with tmp.open('wb') as f:
            f.write(self.sign('retain/' + body.hex()).encode() + b'\n' + body)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.path)
        fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def scan(self, x):
        if x['session'] != self.session:
            raise ValueError('wrong controller')
        s = self.state
        seq, digest, phase = x['seq'], x['digest'], x['phase']
        passive = phase == 'permit' and x.get('inspect', False) and x['count'] == 0
        reset = passive and self.health != 'ok' and hmac.compare_digest(
            x.get('approval', ''), self.sign(f"reset/{self.boot}/{seq}/{x['actual']}/{x['witness']}"))
        bits = [self.health == 'ok', s['pending'], digest == s['digest'], passive,
                reset, phase == 'commit', phase == 'permit']
        cpu = self.cpu.cpu
        inputs = struct.pack('>B3xIIII', sum(int(b) << i for i, b in enumerate(bits)),
                             seq, s['seq'], x['count'], x['actual'])
        cpu.storeInputRange(0, bytearray(inputs))
        self.cpu.runCycle()
        mask = cpu.fetchOutputByte(0)
        action = {1:'issue', 2:'resume', 4:'echo', 8:'inspect', 16:'reset', 32:'commit'}.get(mask, 'hold')
        if action in ('issue', 'reset', 'commit'):
            s.update(seq=seq, digest=digest, pending=action == 'issue',
                     starts=int.from_bytes(cpu.flags.getRawDataBytes()[:4], 'big'))
            self.save()
            self.health = 'ok'
        return dict(action=action, seq=seq, boot=self.boot, health=self.health, starts=s['starts'],
                    inputs=inputs.hex(), outputs=mask, digest=digest)


class IO(socketserver.StreamRequestHandler):
    def handle(self):
        request = json.loads(self.rfile.readline(4096))
        if request['session'] != plc.session:
            return
        if request['phase'] == 'power' and os.getenv('LINE_DRILL') == '1':
            s = plc.state
            if s['pending'] and (s['seq'], s['digest']) == (request['seq'], request['digest']):
                print(encode(dict(cut=request['seq'], boot=plc.boot, starts=s['starts'],
                                  **request['point'])).decode(), flush=True)
                os.kill(os.getpid(), signal.SIGKILL)
            return
        result = plc.scan(request)
        print(encode(result).decode(), flush=True)
        self.wfile.write(encode(result) + b'\n')


if __name__ == '__main__':
    plc = Controller('/retain', os.environ['LINE_SESSION'], os.environ.pop('PLC_KEY'))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('', 10001), IO) as server:
        print(encode(dict(ready=plc.session, boot=plc.boot, health=plc.health, **plc.state)).decode(), flush=True)
        server.serve_forever()
