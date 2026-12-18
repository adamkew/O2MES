"""Recovery must fail closed before reading a foreign or incomplete image."""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "industrial"))
from checkpoint import Checkpoint


class CheckpointTest(unittest.TestCase):
    def test_identity_and_atomicity(self):
        with tempfile.TemporaryDirectory() as root:
            key = os.urandom(32).hex()
            state = Checkpoint(root, 'session-a', key)
            with state.lock:
                with self.assertRaises(BlockingIOError):
                    Checkpoint(root, 'session-a', key)
                self.assertIsNone(state.load(False))
                with self.assertRaises(ValueError):
                    state.load(True)
                piece = dict(id='work-1')
                state.save(dict(cursor=1, holder=piece, visit=piece))
                # Simulate an interruption between the write and the rename.
                with patch("checkpoint.os.replace", side_effect=OSError("interrupted")):
                    with self.assertRaises(OSError):
                        state.save(dict(cursor=2))
                loaded = state.load(True)
                self.assertEqual(loaded['cursor'], 1)
                self.assertIs(loaded['holder'], loaded['visit'])
                state.save(dict(cursor=3))
                self.assertEqual(state.load(True), dict(cursor=3))
            with patch("checkpoint.pickle.loads") as decode:
                for session, secret in [('other-session', key), ('session-a', os.urandom(32).hex())]:
                    candidate = Checkpoint(root, session, secret)
                    with candidate.lock, self.assertRaises(ValueError):
                        candidate.load(True)
                candidate = Checkpoint(root, 'session-a', key)
                with candidate.lock:
                    raw = candidate.path.read_bytes()
                    for altered in [raw[:-1], raw[:32] + b'foreign', b'']:
                        candidate.path.write_bytes(altered)
                        with self.assertRaises(ValueError):
                            candidate.load(False)
                decode.assert_not_called()


class FieldReviewTest(unittest.TestCase):
    def test_disputed_work_cards(self):
        from types import SimpleNamespace
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
        from station import work
        cycle = dict(token=17, review='missing', piece='P01', observed='-', review_mode='onsite')
        status = dict(revision=1, seq=24, name='Test', device_cycles=[cycle],
                      wip=[dict(id='A', recipe='Test', order='W', reason='lost', phase='running')],
                      runs=[dict(token=17, machine='BELT', worker='OP', qty=1, members=['A'], state='unknown',
                                 step='Load', equipment_state='', cause='lost', epoch=3)])
        active = dict(revision=1, ir=[dict(recipe='Test', op='Load', control=dict(planner='PLAN'))],
                      model=dict(parts=[], recipes=[]))
        relay = SimpleNamespace(live=SimpleNamespace(post=lambda query: status), compiled=active,
            people={'reviewer': dict(role='planner', resource='PLAN'), 'other': dict(role='planner', resource='OTHER'),
                    'worker': dict(role='operator', resource='OP')})
        def task(actor='reviewer'):
            return next(c for c in work(relay, actor)['cards'] if c['section'] == '派工')
        self.assertIn('等待独立复读', task()['detail'])
        self.assertFalse(task()['actions'])
        cycle.update(review='conflict', observed='P02', survey_ref='OBS', survey_phase='ready')
        self.assertIn('P02', task()['detail'])
        self.assertIn('原位续作', task()['detail'])
        self.assertEqual([a['command'][:4] for a in task()['actions']], [['confirm-wip', 17, 3, 'PLAN']])
        self.assertFalse(task('other')['actions'])
        self.assertFalse(task('worker')['actions'])
        cycle.update(survey_phase='complete')
        self.assertIn('补收完工', task()['detail'])
        cycle.update(review_mode='hold')
        self.assertIn('保持锁定', task()['detail'])
        self.assertFalse(task()['actions'])

    def test_role_and_bound_identity(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
        from policy import authorize, Refused
        accounts = {"reviewer": dict(role="planner", resource="PLAN"),
                    "staff": dict(role="operator", resource="OP"),
                    "edge": dict(role="edge", resource="BELT")}
        confirm = ["confirm-wip", 17, 3, "PLAN", "B-1", "P01", "OBS", "CHECK"]
        authorize(accounts, "reviewer", confirm)
        for actor, cmd in [("staff", confirm), ("edge", confirm),
                           ("reviewer", [*confirm[:3], "OTHER", *confirm[4:]]),
                           ("reviewer", ["device-survey", 3, 17]),
                           ("staff", ["device-discrepancy", 17, 3])]:
            with self.assertRaises(Refused) as error:
                authorize(accounts, actor, cmd)
            self.assertEqual(error.exception.status, 403)


if __name__ == "__main__":
    unittest.main()
