"""Bridge a released MES program to a device driver, not to a human command.

The driver owns the authenticated transport and deduplicates downloads by
(token, reference) within one release. No file paths or download bytes are
accepted from a production command. Never download again on reconnect.
"""
from dataclasses import dataclass
from hashlib import sha256


@dataclass(frozen=True)
class Readback:
    token: int
    serial: str
    code: str
    revision: int
    image: bytes
    settings: tuple  # (name, value, engineering unit) from the controller


@dataclass(frozen=True)
class DeviceProgram:
    token: int
    machine: str
    serial: str
    reference: str
    code: str
    revision: int
    digest: str
    settings: tuple

    @classmethod
    def resolve(cls, status, token, reference, values):
        """Resolve setpoints by name in model order; no guessed defaults."""
        run = next((r for r in status['runs'] if r['token'] == token), None)
        if not run or run['state'] != 'accepted' or not run.get('needs_program'):
            raise ValueError('No accepted program request')
        p = run['needs_program']
        machine = run['machine']
        binding = next((b for b in status['device_bindings'] if b['machine'] == machine), None)
        if not binding or not p['device_required'] or not p['digest'] or not any(
                c['token'] == token and c['machine'] == machine and c['phase'] == 'queued'
                for c in status['device_cycles']):
            raise ValueError('Require a queued, bound machine and approved program digest')
        if not reference or reference == '-' or set(values) != {s['id'] for s in p['settings']}:
            raise ValueError('Missing download reference or mismatched setpoints')
        settings = []
        for s in p['settings']:
            v = values[s['id']]
            if type(v) is not int or not s['lower'] <= v <= s['upper']:
                raise ValueError('Setpoint outside approved bounds: ' + s['id'])
            settings.append((s['id'], v, s['unit']))
        return cls(token, machine, binding['serial'], reference, p['code'], p['revision'], p['digest'], tuple(settings))

    def observe(self, actual):
        """Fresh controller read for start, recovery or completion frames."""
        if (actual.token != self.token or actual.serial != self.serial or actual.code != self.code
                or type(actual.revision) is not int or actual.revision != self.revision
                or sha256(actual.image).hexdigest() != self.digest or actual.settings != self.settings
                or any(type(v) is not int for _, v, _ in actual.settings)):
            raise ValueError('Controller readback differs from the approved execution')
        return [self.reference, actual.code, actual.revision, self.digest,
                *(v for row in actual.settings for v in row)]

    def load(self, image, driver):
        if sha256(image).hexdigest() != self.digest or driver.serial != self.serial:
            raise ValueError('Wrong file or device; download refused')
        driver.download(self.token, self.reference, self.code, self.revision, image, self.settings)
        ref, code, revision, *payload = self.observe(driver.readback(self.token))
        return ['device-program', self.token, self.machine, code, revision, ref, *payload]
