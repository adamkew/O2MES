"""Offline selection and custody policy. No server, queue or plant database."""
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'adapters'))
from gateway import query
from policy import Refused, authorize


class SelectionPlan(unittest.TestCase):
    def setUp(self):
        self.live = Mock()
        self.live.post.return_value = dict(ok=True, revision=3, spec_revision=1, seq=11, recommended=[])
        self.params = dict(revision=['3'], seq=['11'], wip=['@B1'])

    def read(self, role, **changes):
        relay = SimpleNamespace(project='trial', people={'viewer': {'role': role}}, live=self.live)
        return query(None, relay, 'viewer', '/selection-plan', dict(self.params, **changes))

    def test_read_pins_both_boundaries_without_enqueue(self):
        for role in ('planner', 'warehouse'):
            result = self.read(role)
            self.assertEqual(result['project'], 'trial')
            self.assertEqual((result['revision'], result['spec_revision']), (3, 1))
            self.live.post.assert_called_with(dict(query='selection-plan', revision=3, seq=11, wip='@B1'))
        self.assertEqual(self.live.post.call_count, 2)

    def test_no_detail_by_role_or_ambiguous_request(self):
        for role in ('operator', 'inspector', 'manager', 'erp', 'auditor', 'staff'):
            with self.assertRaises(Refused) as denied:
                self.read(role)
            self.assertEqual(denied.exception.status, 403)
        for params in (dict(wip=['@B1', '@B2']), dict(seq=['-1']), dict(revision=['0']), dict(job=['other'])):
            with self.assertRaises(Refused):
                self.read('planner', **params)
        self.live.post.assert_not_called()

    def test_stale_reply_not_returned(self):
        for field in ('seq', 'revision'):
            with self.assertRaises(Refused) as stale:
                self.read('warehouse', **{field: ['12']})
            self.assertEqual(stale.exception.status, 409)


class OutsideCustody(unittest.TestCase):
    def test_employee_and_role_are_both_required(self):
        roles = {'warehouse': 'store', 'planner': 'plan', 'operator': 'op', 'manager': 'view'}
        people = {name: dict(role=role) for role, name in roles.items()}
        for role, verb, fields in (
                ('warehouse', 'ship-outside', ['SEND', 'HT', '@B1', 23, 'UID']),
                ('planner', 'sign-outside', ['SIGN', 'SEND', 'HT']),
                ('warehouse', 'receive-outside', ['IN', 'SEND', 'HT', 'F7', '-', 'UID']),
                ('planner', 'document-outside', ['CHECK', 'IN', 'REPORT', 'UID'])):
            with self.subTest(command=verb):
                actor = roles[role]
                authorize(people, actor, [verb, actor, *fields])
                for other in people.keys() - {actor}:
                    for principal, claimed in ((actor, other), (other, other)):
                        with self.assertRaises(Refused) as denied:
                            authorize(people, principal, [verb, claimed, *fields])
                        self.assertEqual(denied.exception.status, 403)


if __name__ == '__main__':
    unittest.main()
