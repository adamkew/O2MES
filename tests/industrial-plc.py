"""Run inside the isolated Awlsim container."""
import os
import sys
import tempfile
from unittest import TestCase, main

sys.path.insert(0, '/controller')
from plc import Controller


class Scan(TestCase):
    def test_new_authorization_is_bound_to_physical_snapshot(self):
        with tempfile.TemporaryDirectory() as root:
            key = os.urandom(32).hex()
            plc = Controller(root, 'test', key)
            self.addCleanup(plc.lock.close)
            sign = plc.sign(f'reset/{plc.boot}/20/7/slots')
            request = dict(session='test', seq=20, digest='inspection', phase='permit', count=0,
                           inspect=True, actual=7, witness='slots', approval=sign)
            for change in (dict(witness='other'), dict(actual=8), dict(seq=21), dict(approval=''),
                           dict(inspect=False), dict(count=1), dict(phase='commit')):
                denied = plc.scan({**request, **change})
                self.assertIn(denied['action'], ('inspect', 'hold'))
                self.assertEqual(denied['starts'], 0)
                self.assertFalse(plc.path.exists())
            self.assertEqual(plc.scan(request)['action'], 'reset')
            self.assertEqual(plc.scan(request)['action'], 'echo')
            self.assertEqual(plc.state['starts'], 7)
            plc.lock.close()
            plc.path.unlink()
            restarted = Controller(root, 'test', key)
            self.addCleanup(restarted.lock.close)
            self.assertEqual(restarted.health, 'missing')
            self.assertEqual(restarted.scan(request)['action'], 'inspect')
            self.assertFalse(restarted.path.exists())

    def test_cold_start_and_restart(self):
        key = os.urandom(32).hex()
        with tempfile.TemporaryDirectory() as root:
            def boot():
                return Controller(root, 'test', key)
            plc = boot()

            def scan(expected, seq, phase='permit', digest='a', count=0, inspect=False, approval=''):
                reply = plc.scan(dict(session='test', digest=digest, seq=seq, actual=4, count=count,
                                      inspect=inspect, approval=approval, witness='id', phase=phase))
                self.assertEqual(reply['action'], expected)
                return reply['starts']

            self.assertEqual(plc.health, 'missing')
            scan('hold', 1, count=2)
            scan('inspect', 1, inspect=True)
            sign = plc.sign(f'reset/{plc.boot}/1/4/id')
            self.assertEqual(scan('reset', 1, inspect=True, approval=sign), 4)
            scan('hold', 3)
            self.assertEqual(scan('issue', 2, count=2), 6)
            plc.lock.close()
            plc = boot()
            self.assertEqual(scan('resume', 2, count=2), 6)
            scan('hold', 2, digest='b')
            scan('hold', 3)
            scan('commit', 2, 'commit')
            self.assertEqual(scan('echo', 2, count=2), 6)
            scan('hold', 1)
            plc.lock.close()
            plc.path.write_bytes(plc.path.read_bytes()[:-1])
            plc = boot()
            self.assertEqual(plc.health, 'corrupt')
            scan('hold', 3, count=2)
            scan('inspect', 1, inspect=True, approval=sign)
            plc.lock.close()


if __name__ == '__main__':
    main()
