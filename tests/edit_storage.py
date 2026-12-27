"""Offline engineering transaction experiment. Only fresh temporary databases.

The examiner supplies identity and immutable edit evidence, not the user payload.
No project server, production tables, network, retries, or wall-clock leases.
"""
import json
import multiprocessing as mp
import os
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def check(mode, **fields):
    result = subprocess.run(['./scripts/swish', 'tests/edit-storage.ss', mode],
                            input=encode(fields), capture_output=True, text=True, timeout=60)
    if result.returncode:
        if result.returncode != 2 or result.stdout:
            raise RuntimeError('unexpected verifier failure', result.returncode)
        raise ValueError(result.stderr[:250])
    return json.loads(result.stdout)


SCHEMA = '''
CREATE TABLE versions(project TEXT, gen INTEGER, body TEXT NOT NULL, saved_by TEXT,
  PRIMARY KEY(project,gen), UNIQUE(project,saved_by));
CREATE TABLE evidence(project TEXT, slot TEXT, owner TEXT, origin INTEGER, expected INTEGER,
  kind TEXT NOT NULL, proof TEXT NOT NULL, PRIMARY KEY(project,slot));
CREATE TABLE workspace(owner TEXT, name TEXT, rev INTEGER, raw TEXT NOT NULL,
  PRIMARY KEY(owner,name,rev));
CREATE TABLE outgoing(project TEXT, token TEXT, owner TEXT NOT NULL, intent TEXT NOT NULL,
  PRIMARY KEY(project,token));
CREATE TABLE requests(project TEXT, token TEXT, owner TEXT NOT NULL, intent TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','rejected','committed')),
  candidate TEXT, target INTEGER, PRIMARY KEY(project,token),
  CHECK((status='committed') = (target IS NOT NULL)),
  CHECK(status='rejected' OR candidate IS NOT NULL),
  FOREIGN KEY(project,target) REFERENCES versions(project,gen));
CREATE UNIQUE INDEX one_pending ON requests(project) WHERE status='pending';
'''


@contextmanager
def connection(path, write=False):
    # Never create a missing database on recovery.
    db = sqlite3.connect(path.as_uri() + '?mode=rw', uri=True, isolation_level=None, timeout=15)
    try:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA synchronous=FULL')
        db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
        yield db
        db.commit()
    finally:
        db.close()  # any unfinished transaction rolls back


def version(db, project, gen):
    row = db.execute('SELECT body FROM versions WHERE project=? AND gen=?', (project, gen)).fetchone()
    if not row:
        raise ValueError('version unavailable')
    return json.loads(row[0])


def prepare(path, owner, project, intent):
    # Project + slot references a separately retained, immutable edit decision.
    # Never use the current generation as a substitute for the retained one.
    with connection(path) as db:
        evidence = db.execute('SELECT origin,expected,kind,proof FROM evidence '
                              'WHERE project=? AND slot=? AND owner=?',
                              (project, intent['slot'], owner)).fetchone()
        if not evidence:
            raise ValueError('no retained edit')
        origin, expected, kind, proof = evidence
        if expected != intent['expected']:
            raise ValueError('wrong editing base')
        start = version(db, project, origin)['model']
        head = version(db, project, expected)['model']
    scenes = {k: intent[k] for k in ('cases', 'selected')}
    edit = intent['edit']
    if kind == 'graph':
        answer = check('graph', project=project, expected=expected, start=start, head=head,
                       record=proof, pause=edit, **scenes)
    elif kind == 'joint':
        answer = check('joint', project=project, head=head, review=proof, candidate=edit, **scenes)
    else:
        raise ValueError('not a complete proposal')
    if 'held' in answer:
        raise ValueError(answer['held'])
    return encode(dict(model=answer['result'], **scenes))


def outcome(db, key, owner, payload):
    row = db.execute('SELECT owner,intent,status,candidate,target FROM requests '
                     'WHERE project=? AND token=?', key).fetchone()
    if not row:
        return 'unknown'
    who, original, status, body, target = row
    if who != owner:
        return 'unavailable'
    if original != payload:
        return 'different-intent'
    if status == 'committed':
        saved = db.execute('SELECT body,saved_by FROM versions WHERE project=? AND gen=?',
                           (key[0], target)).fetchone()
        if saved != (body, key[1]) or target != json.loads(original)['expected'] + 1:
            return 'inconsistent'
        return f'committed:{target}'
    return status


def interrupt(stop, position):
    if stop == position:
        os._exit(73)  # child only: no exception handling, connection close or reply


def stage(call):
    # Retain the exact outgoing intent before dispatch. Reopening the work
    # must not itself run reserve/finish, even if nothing reached the writer.
    path, _, owner, project, token, payload, _ = call
    with connection(path, True) as db:
        db.execute('INSERT INTO outgoing VALUES(?,?,?,?)', (project, token, owner, payload))


def operate(path, action, owner, project, token, payload=None, stop=None, barrier=None):
    key = (project, token)
    with connection(path) as db:
        if action == 'recover':
            row = db.execute('SELECT intent FROM outgoing WHERE project=? AND token=? AND owner=?',
                             (*key, owner)).fetchone()
            return outcome(db, key, owner, row[0]) if row else 'unavailable'
        state = outcome(db, key, owner, payload)
    if action == 'query' or state not in ('pending', 'unknown'):
        return state
    if action == 'reserve' and state == 'pending':
        return state
    intent = json.loads(payload)
    # Manufacture/preview outside the writer lock. Records referenced by slot
    # and version are append-only. Recheck the project head under the lock.
    if action == 'reserve':
        candidate = prepare(path, owner, project, intent)
    if barrier is not None:
        barrier.wait(timeout=45)
    interrupt(stop, 'before-lock')
    with connection(path, write=True) as db:
        state = outcome(db, key, owner, payload)
        if state not in ('pending', 'unknown'):
            return state
        if action == 'fence':
            # Explicit examiner decision only. Fence the exact attempt even
            # if a delayed registration has not arrived yet. Never reopen it.
            if state == 'unknown' and not db.execute(
                    'SELECT 1 FROM outgoing WHERE project=? AND token=? AND owner=? AND intent=?',
                    (*key, owner, payload)).fetchone():
                return 'unavailable'
            db.execute('INSERT INTO requests VALUES(?,?,?,?,\'rejected\',NULL,NULL) '
                       'ON CONFLICT(project,token) DO UPDATE SET status=\'rejected\'',
                       (*key, owner, payload))
        elif action == 'reserve' and state == 'unknown':
            busy = db.execute("SELECT 1 FROM requests WHERE project=? AND status='pending'",
                              (project,)).fetchone()
            gen = db.execute('SELECT max(gen) FROM versions WHERE project=?', (project,)).fetchone()[0]
            status = 'rejected' if busy or gen != intent['expected'] else 'pending'
            db.execute('INSERT INTO requests VALUES(?,?,?,?,?,?,NULL)',
                       (*key, owner, payload, status, candidate if status == 'pending' else None))
            interrupt(stop, 'registration')
        elif action == 'finish' and state == 'pending':
            expected = intent['expected']
            inserted = db.execute('''INSERT INTO versions
                SELECT project,?,candidate,token FROM requests
                WHERE project=? AND token=? AND ?=(SELECT max(gen) FROM versions WHERE project=?)''',
                                  (expected + 1, *key, expected, project)).rowcount
            interrupt(stop, 'version')
            db.execute('UPDATE requests SET status=?, target=? WHERE project=? AND token=?',
                       ('committed' if inserted else 'rejected', expected + 1 if inserted else None, *key))
            interrupt(stop, 'receipt')
        result = outcome(db, key, owner, payload)
    interrupt(stop, 'after-commit')
    return result


def worker(pipe, args, barrier):
    pipe.send(operate(*args, barrier=barrier))
    pipe.close()


def windows(*calls):
    # Separate interpreters and SQLite connections. Both have finished their
    # initial reads (and any validation) before racing for the write lock.
    ctx = mp.get_context('spawn')
    barrier = ctx.Barrier(len(calls)) if len(calls) > 1 else None
    jobs = []
    try:
        for args in calls:
            reader, writer = ctx.Pipe(duplex=False)
            child = ctx.Process(target=worker, args=(writer, args, barrier))
            child.start()
            writer.close()
            jobs.append((child, reader))
        results = []
        for child, reader in jobs:
            child.join(90)
            if child.exitcode == 73:
                results.append('interrupted')
            elif child.exitcode == 0:
                results.append(reader.recv())
            else:
                raise RuntimeError('unexpected child exit', child.exitcode)
        return results
    finally:
        for child, reader in jobs:
            if child.is_alive():
                child.kill()
                child.join()
            reader.close()


GRAPH, JOINT = 'trial-A', 'BCM-lab'
SCENES = dict(cases=[dict(id='dry', title='无单', scenario='(scenario)'),
                     dict(id='check', title='复核', scenario='; 无订单\n(scenario)')], selected='dry')


class Storage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = check('fixtures')

    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix='o2-edit-test-')
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name).resolve() / 'isolated.sqlite'
        self.path.touch(exist_ok=False)
        f = self.data
        with connection(self.path, True) as db:
            db.executescript(SCHEMA)
            for project, n, model in [(GRAPH, 7, f['start']), (GRAPH, 8, f['head']), (JOINT, 12, f['base'])]:
                db.execute('INSERT INTO versions VALUES(?,?,?,NULL)',
                           (project, n, encode(dict(model=model, **SCENES))))
            for slot in ('a', 'b'):
                db.execute('INSERT INTO evidence VALUES(?,?,?,7,8,\'graph\',?)',
                           (GRAPH, slot, slot, f[slot]['record']))
            for slot, n in [('pin', 12), ('next', 13)]:
                db.execute('INSERT INTO evidence VALUES(?,?,?,?,?,\'joint\',?)',
                           (JOINT, slot, 'a', n, n, f[slot+'Review']))
        self.addCleanup(self.integrity)

    def integrity(self):
        with connection(self.path) as db:
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
            self.assertFalse(db.execute('PRAGMA foreign_key_check').fetchall())
            self.assertFalse(db.execute('''SELECT 1 FROM versions v LEFT JOIN requests r
                ON r.project=v.project AND r.token=v.saved_by AND r.target=v.gen
                WHERE v.saved_by IS NOT NULL AND (r.status IS NOT 'committed' OR r.candidate!=v.body)''').fetchall())

    def call(self, action, slot='a', token='one', stop=None, **changes):
        graph = slot in ('a', 'b')
        intent = dict(slot=slot, expected=8 if graph else (12 if slot == 'pin' else 13),
                      edit=self.data[slot]['pause'] if graph else self.data[slot], **SCENES)
        intent.update(changes)
        return (self.path, action, slot if graph else 'a', GRAPH if graph else JOINT,
                token, encode(intent), stop)

    def run_one(self, action, *args, **kw):
        return operate(*self.call(action, *args, **kw))

    def generations(self, project=GRAPH):
        with connection(self.path) as db:
            return [n for n, in db.execute('SELECT gen FROM versions WHERE project=? ORDER BY gen', (project,))]

    def test_incomplete_workspace_does_not_become_a_version(self):
        raw = self.data['partial']
        with connection(self.path, True) as db:
            db.execute('INSERT INTO workspace VALUES(?,?,?,?)', ('a', 'blank', 1, raw))
        with connection(self.path) as db:
            restored, = db.execute('SELECT raw FROM workspace WHERE owner=? AND name=? AND rev=?',
                                   ('a', 'blank', 1)).fetchone()
        self.assertEqual(restored, raw)
        self.assertEqual(check('resume', partial=restored), dict(raw='4e', source='; 未采用\n(shift "早班" 864', undo=0))
        with self.assertRaisesRegex(ValueError, 'unconfirmed-group'):
            check('compile', partial=restored)
        with self.assertRaisesRegex(ValueError, 'invalid-pause'):
            self.run_one('reserve', edit=raw)
        self.assertEqual(self.run_one('query', edit=raw), 'unknown')
        self.assertEqual(self.generations(), [7, 8])

    def test_origin_registration_scene_and_owner_checks(self):
        with self.assertRaisesRegex(ValueError, 'edit-record-mismatch'):
            self.run_one('reserve', edit=self.data['b']['pause'])
        with self.assertRaisesRegex(ValueError, 'wrong editing base'):
            self.run_one('reserve', expected=9)
        # Alternative generation-8 fixture, not an in-place history edit.
        with connection(self.path) as db:
            start, head = [version(db, GRAPH, i)['model'] for i in (7, 8)]
            proof, = db.execute("SELECT proof FROM evidence WHERE project=? AND slot='a'", (GRAPH,)).fetchone()
        other = head.replace('"reg-0"', '"recreated"')
        self.assertNotEqual(other, head)
        held = check('graph', project=GRAPH, expected=8, start=start, head=other,
                     record=proof, pause=self.data['a']['pause'], **SCENES)
        self.assertEqual(held, {'held': 'identity-changed'})
        with self.assertRaisesRegex(ValueError, 'no retained edit'):
            prepare(self.path, 'b', GRAPH, dict(slot='a', expected=8))
        with self.assertRaisesRegex(ValueError, 'unknown selection'):
            self.run_one('reserve', selected='missing')
        with self.assertRaisesRegex(ValueError, 'expected one'):
            self.run_one('reserve', cases=[SCENES['cases'][0], dict(SCENES['cases'][1], scenario='(broken)')])
        bad = '(scenario (at 1 "x" (order "J" "UNKNOWN" 1 1 100)))'
        with self.assertRaisesRegex(ValueError, 'select a schedule and recipe'):
            self.run_one('reserve', cases=[dict(SCENES['cases'][0], scenario=bad)])
        self.assertEqual(self.run_one('query'), 'unknown')

    def test_registration_loss_and_explicit_fence(self):
        for point in ('before-lock', 'registration'):
            request = self.call('reserve', token=point, stop=point)
            stage(request)
            self.assertEqual(windows(request), ['interrupted'])
            self.assertEqual(windows((self.path, 'recover', 'a', GRAPH, point)), ['unknown'])
            self.assertEqual(self.run_one('fence', 'b', point), 'unavailable')
            self.assertEqual(self.run_one('fence', token=point, selected='check'), 'unavailable')
            self.assertEqual(self.run_one('finish', token=point), 'unknown')
            self.assertEqual(self.run_one('fence', token=point), 'rejected')
            self.assertEqual(self.run_one('reserve', token=point), 'rejected')
        self.assertEqual(self.generations(), [7, 8])

    def test_pending_survives_crash_before_commit(self):
        for point in ('version', 'receipt'):
            request = self.call('reserve', token=point, stop='after-commit')
            stage(request)
            self.assertEqual(windows(request), ['interrupted'])
            self.assertEqual(windows(self.call('finish', token=point, stop=point)), ['interrupted'])
            self.assertEqual(windows((self.path, 'recover', 'a', GRAPH, point)), ['pending'])
            self.assertEqual(self.run_one('reserve', 'b', point+'-other'), 'rejected')
            self.assertEqual(self.generations(), [7, 8])
            self.assertEqual(self.run_one('fence', token=point), 'rejected')
            self.assertEqual(self.run_one('finish', token=point), 'rejected')

    def test_two_windows_and_stale_baseline(self):
        statuses = windows(self.call('reserve'), self.call('reserve', 'b', 'two'))
        self.assertCountEqual(statuses, ['pending', 'rejected'])
        winner, key = [('a', 'one'), ('b', 'two')][statuses.index('pending')]
        self.assertEqual(windows(self.call('finish', winner, key), self.call('finish', winner, key)),
                         ['committed:9', 'committed:9'])
        self.assertEqual(self.run_one('reserve', token='stale'), 'rejected')
        self.assertEqual(self.generations(), [7, 8, 9])
        with connection(self.path) as db:
            body = version(db, GRAPH, 9)['model']
            readback = check('inspect', model=body, project=GRAPH, generation=9)
            self.assertEqual(readback['cycles'], [4100 if winner == 'a' else 4200, 4300, 4000])
            self.assertEqual(version(db, GRAPH, 7)['model'], self.data['start'])
            self.assertEqual(version(db, GRAPH, 8)['model'], self.data['head'])

    def test_other_project_operation_advances_head_after_registration(self):
        self.assertEqual(self.run_one('reserve', 'pin'), 'pending')
        # A separate operation writes even the exact same candidate. Its
        # generation is NOT an acknowledgement for the reserved request.
        with connection(self.path, True) as db:
            db.execute('INSERT INTO versions SELECT project,13,candidate,NULL FROM requests '
                       'WHERE project=? AND token=?', (JOINT, 'one'))
        self.assertEqual(self.run_one('query', 'pin'), 'pending')
        self.assertEqual(windows(self.call('finish', 'pin')), ['rejected'])
        self.assertEqual(self.run_one('query', 'pin'), 'rejected')
        with connection(self.path) as db:
            self.assertEqual(version(db, JOINT, 13)['model'], self.data['pin'])
        self.assertEqual(self.generations(JOINT), [12, 13])

    def test_duplicate_delivery_and_conflicting_payload(self):
        self.assertEqual(windows(self.call('reserve'), self.call('reserve')), ['pending', 'pending'])
        for changes in [dict(selected='check'), dict(expected=9), dict(edit=self.data['b']['pause']),
                        dict(cases=[SCENES['cases'][0], dict(SCENES['cases'][1], title='改名')])]:
            self.assertEqual(self.run_one('finish', **changes), 'different-intent')
            self.assertEqual(self.run_one('fence', **changes), 'different-intent')
        self.assertEqual(self.run_one('query', 'b'), 'unavailable')
        self.assertEqual(self.run_one('fence', 'b'), 'unavailable')
        self.assertEqual(self.run_one('query'), 'pending')
        self.assertEqual(self.run_one('finish'), 'committed:9')
        self.assertEqual(self.run_one('fence'), 'committed:9')
        self.assertEqual(self.run_one('reserve'), 'committed:9')
        self.assertEqual(self.generations(), [7, 8, 9])

    def test_delayed_commit_racing_explicit_fence(self):
        self.assertEqual(self.run_one('reserve'), 'pending')
        first, second = windows(self.call('finish'), self.call('fence'))
        self.assertEqual(first, second)
        self.assertIn(first, ('rejected', 'committed:9'))
        self.assertEqual(self.run_one('query'), first)
        self.assertEqual(self.generations(), [7, 8] if first == 'rejected' else [7, 8, 9])

    def test_lost_reply_and_same_artifact_next_revision(self):
        f = self.data
        self.assertEqual(f['base']['source'], f['pin']['source'])
        self.assertNotEqual(f['base']['pack'], f['pin']['pack'])
        with self.assertRaisesRegex(ValueError, '移交材料与复核候选不符'):
            self.run_one('reserve', 'pin', edit=f['base'])
        with self.assertRaisesRegex(ValueError, 'source and engineering decisions disagree'):
            self.run_one('reserve', 'pin', edit=dict(f['pin'], source=f['next']['source']))
        self.assertEqual(self.run_one('reserve'), 'pending')  # same token, unrelated project
        stage(self.call('reserve', 'pin'))
        self.assertEqual(self.run_one('reserve', 'pin'), 'pending')
        self.assertEqual(windows(self.call('finish', 'pin', stop='after-commit')), ['interrupted'])
        self.assertEqual(windows(self.call('query', 'pin')), ['committed:13'])
        self.assertEqual(self.run_one('query', 'pin', token='unrelated'), 'unknown')
        self.assertEqual(self.run_one('query'), 'pending')
        self.assertEqual(self.run_one('reserve', 'next', 'two', selected='check'), 'pending')
        self.assertEqual(self.run_one('finish', 'next', 'two', selected='check'), 'committed:14')
        self.assertEqual(windows((self.path, 'recover', 'a', JOINT, 'one')), ['committed:13'])
        self.assertEqual(windows((self.path, 'recover', 'b', JOINT, 'one')), ['unavailable'])
        with connection(self.path) as db:
            for n, slot, before, values in [(13, 'pin', 'base', [13000]*3), (14, 'next', 'pin', [12800, 12800, 13000])]:
                prior, saved = version(db, JOINT, n-1), version(db, JOINT, n)
                self.assertEqual(prior['model'], f[before])
                self.assertEqual(saved['model'], f[slot])
                self.assertEqual(saved['selected'], 'dry' if n == 13 else 'check')
                review, = db.execute('SELECT proof FROM evidence WHERE project=? AND slot=?', (JOINT, slot)).fetchone()
                result = check('joint', project=JOINT, head=prior['model'], review=review, candidate=saved['model'],
                               cases=saved['cases'], selected=saved['selected'])
                self.assertEqual(result['sameArtifact'], n == 13)
                self.assertEqual(result['ict'], values)


if __name__ == '__main__':
    unittest.main()
