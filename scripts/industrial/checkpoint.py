"""Private, per-session simulator memory. No plant commands or MES data here."""
import fcntl
import hashlib
import hmac
import os
import pickle
from pathlib import Path


class Checkpoint:
    def __init__(self, directory, session, key):
        self.path = Path(directory) / 'line.state'
        # Key material lives outside of the writable plant mount.
        if len(key) != 64:
            raise ValueError("missing per-session key")
        self.key = hmac.digest(bytes.fromhex(key), ('simfactory-v1/' + session).encode(), 'sha256')
        self.lock = self.path.with_suffix('.lock').open('a+b')
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.lock.close()
            raise

    def load(self, required):
        if not self.path.is_file():
            if required:
                raise ValueError("missing plant state, recovery refused")
            return None
        raw = self.path.read_bytes()
        signature, image = raw[:32], raw[32:]
        # Never deserialize network data or a modified / foreign volume.
        if not hmac.compare_digest(signature, hmac.digest(self.key, image, 'sha256')):
            raise ValueError("wrong session or damaged plant checkpoint")
        return pickle.loads(image)

    def save(self, line):
        # One atomic image, including random generators, pending instruction,
        # delivery counters, actual part object references and last response.
        image = pickle.dumps(line, protocol=5)
        signature = hmac.digest(self.key, image, hashlib.sha256)
        tmp = self.path.with_suffix('.tmp')
        with tmp.open('wb') as output:
            output.write(signature)
            output.write(image)
            output.flush()
            os.fsync(output.fileno())
        os.replace(tmp, self.path)
        fd = os.open(self.path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
        return signature.hex()
