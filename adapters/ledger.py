"""Durable local command inbox, ERP outbox and append-only audit journal."""
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import time
from contextlib import closing

from policy import require


def now():
    return time.time_ns() // 1_000_000


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return db


def initialize(path, project):
    with closing(connect(path)) as db, db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
          CREATE TABLE IF NOT EXISTS site(k INTEGER PRIMARY KEY CHECK(k=1), project TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS inbox(
              n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, actor TEXT NOT NULL, revision INTEGER NOT NULL,
              command TEXT NOT NULL, created INTEGER NOT NULL, attempts INTEGER DEFAULT 0,
              state TEXT DEFAULT 'queued', response TEXT, error TEXT);
          CREATE INDEX IF NOT EXISTS pending_commands ON inbox(state,n);
          CREATE TABLE IF NOT EXISTS outbox(
              job TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, payload TEXT, state TEXT DEFAULT 'watching',
              created INTEGER NOT NULL, attempts INTEGER DEFAULT 0, error TEXT,
              last_attempt INTEGER DEFAULT 0, PRIMARY KEY(job,seq));
          CREATE INDEX IF NOT EXISTS outstanding_actuals ON outbox(state,last_attempt,created);
          CREATE TABLE IF NOT EXISTS gates(
              id TEXT PRIMARY KEY, author TEXT NOT NULL, binding TEXT NOT NULL, reviewer TEXT);
          CREATE TABLE IF NOT EXISTS audit(
              n INTEGER PRIMARY KEY, time_ms INTEGER NOT NULL, actor TEXT NOT NULL,
              request_id TEXT, action TEXT NOT NULL, outcome TEXT NOT NULL, detail TEXT);
          CREATE TRIGGER IF NOT EXISTS no_replace BEFORE INSERT ON audit
            WHEN EXISTS (SELECT 1 FROM audit WHERE n=NEW.n)
            BEGIN SELECT RAISE(ABORT,'immutable audit'); END;
          CREATE TRIGGER IF NOT EXISTS no_edit BEFORE UPDATE ON audit
            BEGIN SELECT RAISE(ABORT,'immutable audit'); END;
          CREATE TRIGGER IF NOT EXISTS no_delete BEFORE DELETE ON audit
            BEGIN SELECT RAISE(ABORT,'immutable audit'); END;
        """)
        db.execute("INSERT OR IGNORE INTO site VALUES(1,?)", (project,))
        require(db.execute("SELECT project FROM site").fetchone()[0] == project,
                "gateway database belongs to another project")


def audit(db, actor, key, action, outcome, detail=None):
    db.execute("INSERT INTO audit(time_ms,actor,request_id,action,outcome,detail) VALUES(?,?,?,?,?,?)",
               (now(), actor, key, action, outcome, detail))


def enqueue(db, actor, route, body, command):
    key, revision, payload = body["id"], body["revision"], encode(command)
    with db:
        cur = db.execute("INSERT OR IGNORE INTO inbox(id,actor,revision,command,created) VALUES(?,?,?,?,?)",
                         (key, actor, revision, payload, now()))
        prior = db.execute("SELECT actor,revision,command FROM inbox WHERE id=?", (key,)).fetchone()
        require(tuple(prior) == (actor, revision, payload), "request id conflict", 409)
        audit(db, actor, key, route, "queued" if cur.rowcount else "duplicate", payload)
        return not cur.rowcount


def metrics(db):
    result = {}
    for table in ("inbox", "outbox"):
        result[table] = {r[0]: r[1] for r in db.execute(
            f"SELECT state,COUNT(*) FROM {table} GROUP BY state")}
        result[table + "_retries"] = db.execute(
            f"SELECT COALESCE(SUM(MAX(attempts-1,0)),0) FROM {table}").fetchone()[0]
        row = db.execute(f"SELECT created,error FROM {table} WHERE state='queued' ORDER BY created LIMIT 1").fetchone()
        result[table + "_oldest_ms"] = max(0, now() - row[0]) if row else 0
        result[table + "_error"] = row[1] if row else None
    result["last_audit"] = db.execute("SELECT COALESCE(MAX(n),0) FROM audit").fetchone()[0]
    return result


def snapshot(source, dest):
    """SQLite consistent copy, also used to restore to a new, offline endpoint."""
    require(not any(os.path.lexists(str(dest) + suffix) for suffix in ("", "-wal", "-shm", "-journal")),
            "destination exists")
    with TemporaryDirectory(dir=dest.parent) as folder:
        path = Path(folder) / "gateway.db"
        with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as src, \
                closing(sqlite3.connect(path)) as dst:
            src.backup(dst)
            dst.execute("PRAGMA journal_mode=DELETE")
            require(dst.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "corrupt database")
            project = dst.execute("SELECT project FROM site WHERE k=1").fetchone()[0]
            for table in ("audit", "inbox", "outbox"):
                dst.execute(f"SELECT 1 FROM {table} LIMIT 1")
        path.chmod(0o600)
        os.link(path, dest)
        return project
