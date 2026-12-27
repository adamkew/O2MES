"""Architecture study, fixed examiner inputs only. No existing DB or service."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import sys
import zlib

ROOT = Path(__file__).resolve().parents[3]
if Path.cwd().resolve() != ROOT or not __debug__:
    raise SystemExit('Run with assertions enabled from the repository root')
sys.path.insert(0, str(ROOT / 'tests'))
import edit_storage as lab


@contextmanager
def exercise():
    case = lab.Storage()
    try:
        case.setUp()
        yield case
        case.integrity()
    finally:
        if not case.doCleanups():
            raise RuntimeError('fixture cleanup failed')


def before_registration():
    # Same issuer, project and token. A window changes the selected scene
    # AFTER saving its outgoing copy but BEFORE the first writer registration.
    with exercise() as t:
        call = t.call('reserve')
        lab.stage(call)
        first = t.run_one('reserve', selected='check')
        original = lab.operate(*call)
        finished = t.run_one('finish', selected='check')
        recovered = lab.operate(t.path, 'recover', 'a', lab.GRAPH, 'one')
        with lab.connection(t.path) as db:
            selected = lab.version(db, lab.GRAPH, 9)['selected'] if finished == 'committed:9' else None
        print('first-arrival:', first, original, finished, recovered, selected)
        # Never accept an acknowledgement for the wrong original intent.
        assert recovered != 'committed:9'


def frozen_control():
    # Local positive control: compare the later form with the retained
    # envelope before first dispatch. A mismatch cannot dispatch either.
    # A separate unchanged submission sends only the retained bytes.
    with exercise() as t:
        request = t.call('reserve')
        lab.stage(request)
        path, _, owner, project, token, _, _ = request
        with lab.connection(path) as db:
            saved, = db.execute('SELECT intent FROM outgoing WHERE project=? AND token=? AND owner=?',
                                (project, token, owner)).fetchone()
        def send(form):
            if form[2:5] != (owner, project, token) or form[5] != saved:
                return 'reconfirm'
            return lab.operate(path, 'reserve', owner, project, token, saved)
        for form in (t.call('reserve', selected='check'), t.call('reserve', expected=9),
                     t.call('reserve', cases=[lab.SCENES['cases'][0]])):
            assert send(form) == 'reconfirm'
        assert lab.operate(path, 'recover', owner, project, token) == 'unknown'
        assert t.generations() == [7, 8]
        assert send(request) == 'pending'
        assert lab.operate(path, 'finish', owner, project, token, saved) == 'committed:9'
        assert lab.operate(path, 'recover', owner, project, token) == 'committed:9'
        with lab.connection(path) as db:
            assert lab.version(db, project, 9)['selected'] == 'dry'
        print('sender-control: held 3 unchanged committed:9 dry')


def pending_scope():
    with exercise() as t:
        lab.stage(t.call('reserve'))
        assert t.run_one('reserve') == 'pending'
        second = t.run_one('reserve', 'b', 'second')
        assert t.run_one('fence') == 'rejected'
        result = t.run_one('query', 'b', 'second')
        assert t.generations() == [7, 8]
        print('other-request: while-pending', second, 'after-fence', result)


# Measure payloads, not per-table indexes. Never combine outgoing and writer
# data, independent evidence or distinct projects. A shared target is a
# *single* copy, not two independent sources of proof.
COLUMNS = [('versions', 'body', 'target'), ('evidence', 'proof', 'authority'),
           ('outgoing', 'intent', 'sender'), ('requests', 'intent', 'writer'),
           ('requests', 'candidate', 'target')]


def sample(t, project):
    with lab.connection(t.path) as db:
        for table, column, scope in COLUMNS:
            sql = f'SELECT {column} FROM {table} WHERE project=? ORDER BY rowid'
            for (value,) in db.execute(sql, (project,)):
                assert isinstance(value, str)
                yield scope, value.encode('utf-8')


def measure(rows, shared, compressed):
    # Same 4 KiB SQLite layout for each alternative. An ordinal represents
    # each original column position, including duplicated references.
    with closing(sqlite3.connect(':memory:')) as db:
        db.execute('PRAGMA page_size=4096')
        db.execute('PRAGMA foreign_keys=ON')
        if shared:
            db.execute('CREATE TABLE objects(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)')
            db.execute('CREATE TABLE slots(n INTEGER PRIMARY KEY, ref INTEGER NOT NULL REFERENCES objects)')
        else:
            db.execute('CREATE TABLE slots(n INTEGER PRIMARY KEY, payload BLOB NOT NULL)')
        seen = {}
        for n, (scope, raw) in enumerate(rows):
            data = zlib.compress(raw, 6) if compressed else raw
            if shared:
                key = (scope, raw)
                if key not in seen:
                    seen[key] = db.execute('INSERT INTO objects(payload) VALUES(?)', (data,)).lastrowid
                data = seen[key]
            db.execute('INSERT INTO slots VALUES(?,?)', (n, data))
        db.commit()
        table = 'objects' if shared else 'slots'
        size, count = db.execute(f'SELECT sum(length(payload)),count(*) FROM {table}').fetchone()
        src = 'slots JOIN objects ON ref=id' if shared else 'slots'
        recovered = [zlib.decompress(blob) if compressed else blob
                     for (blob,) in db.execute(f'SELECT payload FROM {src} ORDER BY n')]
        assert recovered == [raw for _, raw in rows]
        pages, = db.execute('PRAGMA page_count').fetchone()
        return count, size, pages


def costs():
    with exercise() as t:
        for slot, token, selected, generation in [('a', 'one', 'dry', 9), ('pin', 'one', 'dry', 13),
                                                   ('next', 'two', 'check', 14)]:
            call = t.call('reserve', slot, token, selected=selected)
            lab.stage(call)
            assert lab.operate(*call) == 'pending'
            assert t.run_one('finish', slot, token, selected=selected) == f'committed:{generation}'
            assert lab.operate(t.path, 'recover', *call[2:5]) == f'committed:{generation}'
        for project in (lab.GRAPH, lab.JOINT):
            rows = list(sample(t, project))
            print(project, 'slots', len(rows), 'bytes by role', json.dumps({
                k: sum(len(x) for role, x in rows if role == k)
                for k in ('target', 'authority', 'sender', 'writer')}))
            for shared, compressed in [(False, False), (True, False), (False, True), (True, True)]:
                print(' shared', shared, 'zlib', compressed, 'objects bytes pages', *measure(rows, shared, compressed))


if __name__ == '__main__':
    print('SQLite', sqlite3.sqlite_version, 'zlib', zlib.ZLIB_RUNTIME_VERSION)
    lab.Storage.setUpClass()
    before_registration()
    frozen_control()
    pending_scope()
    costs()
