#!/usr/bin/env python3
"""Offline backup and restore of a complete O2MES Studio data directory."""
import argparse
from contextlib import ExitStack, closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
from tempfile import TemporaryDirectory
import zipfile

from backup import digest


DB_NAME = re.compile(r"(?:project-[a-zA-Z0-9-]+/)?(?:studio-index|releases|live|(?:live-)?[a-f0-9-]{36})\.db")


def check(valid, message):
    if not valid:
        raise ValueError(message)


def inventory(root):
    names = set()
    for path in root.rglob("*"):
        name = path.relative_to(root).as_posix()
        check(not path.is_symlink(), f"link not allowed: {name}")
        if path.is_dir():
            check(re.fullmatch("project-[a-zA-Z0-9-]+", name), f"unknown directory: {name}")
            continue
        check(path.is_file() and path.stat().st_nlink == 1, f"expected a regular file: {name}")
        if DB_NAME.fullmatch(name):
            names.add(name)
        else:
            # A SQLite backup incorporates committed WAL pages. Copying old
            # -shm, -wal or rollback journals into the target would be unsafe.
            main = re.sub("-(journal|wal|shm)$", "", name)
            check(name == ".DS_Store" or (DB_NAME.fullmatch(main) and (root / main).is_file()),
                  f"unknown Studio file: {name}")
    check({"releases.db", "studio-index.db"} <= names, "missing Studio catalog")
    return names


def reader(path):
    check(path.is_file() and not path.is_symlink(), f"missing or linked database: {path}")
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)


def commissioned(index, project):
    rows = index.execute("""SELECT revision,journal,gate FROM commissions
                            WHERE project=? ORDER BY revision""", (project,)).fetchall()
    for number, (revision, journal, gate) in enumerate(rows, 1):
        check(revision == number and re.fullmatch(r"live-[a-f0-9-]{36}\.db", journal) and gate,
              "invalid commissioning history")
    return rows


def reconcile(studio_dir, gateway_path, project, erp_keys=None):
    """Read-only offline check, also run before accepting gateway traffic.

    Studio owns an exclusive lock on releases.db. Read its independent
    commissioning index and the WAL journals, never bypass that lock.
    A queued matching request is safe after a lost HTTP response. Neither
    side may forget a request which the other side has already committed.
    """
    root, gateway = Path(studio_dir), Path(gateway_path)
    check(re.fullmatch("[a-zA-Z0-9-]+", project), "invalid project")
    folder = root if project == "default" else root / ("project-" + project)
    check(not root.is_symlink() and not folder.is_symlink(), "linked Studio directory")
    with closing(reader(root / "studio-index.db")) as index, closing(reader(gateway)) as gw:
        index.execute("BEGIN")
        gw.execute("BEGIN")
        row = index.execute("SELECT family FROM projects WHERE id=?", (project,)).fetchone()
        check(row and gw.execute("SELECT project FROM site").fetchall() == [(project,)],
              "gateway and Studio projects differ")
        history = commissioned(index, project)
        revision = len(history)
        reviewed = {r[0] for r in gw.execute("SELECT id FROM gates WHERE reviewer IS NOT NULL")}
        check(reviewed == {r[2] for r in history}, "gateway approvals and Studio releases differ")
        requests = {}
        head = 0
        # Factory journals retain the full prefix. Route logs are separate.
        for rev, journal, _ in (history[-1:] if row[0] == "factory" else history):
            with closing(reader(folder / journal)) as db:
                db.execute("BEGIN")
                check(db.execute("SELECT journal,revision FROM commission").fetchall() == [(journal, rev)],
                      "journal identity mismatch")
                head, = db.execute("SELECT last_seq FROM stream WHERE id=1 AND mode='live'").fetchone()
                windows = (db.execute("SELECT revision,after_seq FROM release_windows ORDER BY revision DESC")
                           .fetchall() if row[0] == "factory" else [(rev, 0)])
                check(windows and windows[0][0] == rev and windows[-1][1] == 0, "invalid release windows")
                for key, first, time, count, payload in db.execute("""
                        SELECT r.request_id,r.first_seq,r.time_ms,r.event_count,p.payload
                          FROM requests r LEFT JOIN gateway_payloads p ON p.first_seq=r.first_seq
                         WHERE r.request_id GLOB 'gw/*'"""):
                    owner = next(n for n, start in windows if start < first)
                    check(payload and first + count - 1 <= head and key[3:] not in requests,
                          "invalid gateway journal entry: " + key)
                    requests[key[3:]] = (owner, first, first + count - 1, time, json.loads(payload)["command"])
        pending = []
        for key, rev, state, command, response in gw.execute(
                "SELECT id,revision,state,command,response FROM inbox ORDER BY n"):
            record = requests.pop(key, None)
            check(state in ("applied", "queued", "rejected"), "invalid inbox state")
            if state == "queued":
                pending.append(key)
            if not record:
                check(state != "applied", "Studio missing applied request: " + key)
                continue
            owner, first, last, time, payload = record
            check(state != "rejected" and rev == owner and json.loads(command) == payload,
                  "request conflict: " + key)
            if state == "applied":
                receipt = json.loads(response)
                check([receipt.get(k) for k in ("first", "last", "time_ms", "revision")]
                      == [first, last, time, owner], "receipt conflict: " + key)
            else:
                check(owner == revision, "queued receipt belongs to an earlier release: " + key)
        check(not requests, "gateway missing committed requests: " + ", ".join(list(requests)[:5]))
        sent = set()
        for job, seq, payload, state in gw.execute("SELECT job,seq,payload,state FROM outbox"):
            if state == "watching":
                check(not seq and not payload, "invalid pending ERP job")
                continue
            data = json.loads(payload)
            key = f"@adjust/{project}/{seq}/{job}" if seq else f"{project}/{job}"
            check(state in ("queued", "sent") and data.get("key") == key and data.get("project") == project
                  and data.get("job", {}).get("id") == job and 0 < data["revision"] <= revision
                  and 0 < data["seq"] <= head and (not seq or seq == data["seq"]),
                  "ERP payload does not match the restored journal: " + key)
            if state == "sent":
                sent.add(key)
        audited = {r[0] for r in gw.execute("""SELECT request_id FROM audit WHERE outcome='sent'
                                              AND action IN ('job-response','job-adjustment')""")}
        check(sent == audited, "missing ERP acknowledgements in gateway audit")
        if erp_keys is not None:
            check(isinstance(erp_keys, list) and set(erp_keys) == sent, "ERP acknowledgement keys differ")
        cursor = gw.execute("SELECT COALESCE(MAX(n),0) FROM audit").fetchone()[0]
        return dict(ok=True, project=project, revision=revision, journal=history[-1][1] if history else None,
                    last_seq=head, last_audit=cursor, queued=pending,
                    acknowledged=sorted(sent), external_erp_checked=erp_keys is not None)


def copy_databases(source, target):
    with ExitStack() as stack:
        def reserve(name):
            handle = stack.enter_context(closing(sqlite3.connect(
                (source / name).resolve().as_uri() + "?mode=rw", uri=True, timeout=0)))
            # The primary Studio deployment holds releases.db exclusively
            # from startup to shutdown. Keep all reservations until done.
            try:
                handle.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as error:
                raise ValueError(f"stop Studio and other writers before backup: {name}") from error

        check(source.is_dir() and not source.is_symlink(), "expected a Studio data directory")
        names = inventory(source)
        reserve("releases.db")
        check(names == inventory(source), "Studio directory changed")
        for name in sorted(names - {"releases.db"}):
            reserve(name)
        for name in names:
            path = target / name
            path.parent.mkdir(exist_ok=True)
            # A separate read connection can see all committed WAL pages
            # while the reserved writer prevents another commit.
            with closing(reader(source / name)) as src, closing(sqlite3.connect(path)) as dst:
                src.backup(dst)
                dst.execute("PRAGMA journal_mode=DELETE")
        check(names == inventory(source), "Studio directory changed")


def verify(root):
    names = inventory(root)
    expected = {"studio-index.db"}
    with closing(reader(root / "studio-index.db")) as index:
        projects = {row[0] for row in index.execute("SELECT id FROM projects")}
        check("default" in projects, "missing default project")
        runs = list(index.execute("SELECT id,project_id,seq FROM runs"))
        production = bool(index.execute("SELECT 1 FROM sqlite_schema WHERE name='commissions'").fetchone())
        commissioned_logs = {}
        if production:
            for (project,) in index.execute("SELECT DISTINCT project FROM commissions"):
                check(project in projects, "commissioned project is missing")
                prefix = "" if project == "default" else "project-" + project + "/"
                expected.add(prefix + "releases.db")
                for revision, journal, gate in commissioned(index, project):
                    check(index.execute("SELECT 1 FROM gates WHERE id=? AND project=?", (gate, project)).fetchone(),
                          "missing approval for commissioned project")
                    commissioned_logs[prefix + journal] = revision
        check(not index.execute("""SELECT 1 FROM app_events e LEFT JOIN app_models m
              ON m.project=e.project AND m.version=e.version WHERE m.project IS NULL LIMIT 1""").fetchone(),
              "missing application model for audit event")
        tables = ["app_models", "gates", "acceptance"]
        if index.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='derivations'").fetchone():
            tables.append("derivations")
            check(not index.execute("""SELECT 1 FROM derivations d LEFT JOIN acceptance a ON a.project=d.project
                  WHERE a.approval IS NOT 1 OR a.template <> '' LIMIT 1""").fetchone(),
                  "missing acceptance for a derived factory")
        for table in tables:
            check(all(row[0] in projects for row in index.execute(f"SELECT DISTINCT project FROM {table}")),
                  "unknown project in " + table)
    logs = {}
    for run, project, seq in runs:
        check(project in projects and re.fullmatch("[a-f0-9-]{36}", run), "invalid simulation reference")
        logs[run + ".db"] = ("simulation", seq)
    for name in names:
        with closing(reader(root / name)) as db:
            check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
                  and not db.execute("PRAGMA foreign_key_check").fetchone(), "bad SQLite database: " + name)
            if Path(name).name == "releases.db":
                check(db.execute("SELECT production FROM runtime_mode").fetchall() == [(int(production),)],
                      "mixed production and demonstration catalogs")
                expected.add(name)
                prefix = name[:-len("releases.db")]
                check(not prefix or prefix[len("project-"):-1] in projects, "orphan release catalog")
                rows = list(db.execute("SELECT revision,journal FROM releases ORDER BY revision"))
                check((production or rows) and [r[0] for r in rows] == list(range(1, len(rows)+1)),
                      "release sequence gap")
                for revision, journal in rows:
                    check(re.fullmatch(r"live(?:-[a-f0-9-]{36})?\.db", journal), "invalid journal name")
                    if production:
                        check(commissioned_logs.get(prefix + journal) == revision, "unregistered release")
                    logs[prefix + journal] = ("live", None)
    check(commissioned_logs.keys() <= logs.keys(), "missing commissioned release")
    check(names == expected | set(logs), "missing or unreferenced Studio journal")
    for name, (mode, seq) in logs.items():
        with closing(reader(root / name)) as db:
            if name in commissioned_logs:
                check(db.execute("SELECT journal,revision FROM commission").fetchall()
                      == [(Path(name).name, commissioned_logs[name])], "wrong commissioned journal")
            row = db.execute("""SELECT mode,last_seq,(SELECT COUNT(*) FROM events),
                (SELECT COALESCE(MAX(seq),0) FROM events),
                (SELECT COALESCE(SUM(event_count),0) FROM requests) FROM stream WHERE id=1""").fetchone()
            check(row and row[0] == mode and len(set(row[1:])) == 1
                  and (seq is None or row[1] == seq), "journal mismatch: " + name)
    return {"format": "o2mes-studio/1", "projects": sorted(projects), "runs": len(runs),
            "files": {name: digest(root / name) for name in sorted(names)}}


def archive(source, dest, temp):
    check(not dest.resolve().is_relative_to(source.resolve()), "archive outside the Studio directory")
    data = temp / "data"
    data.mkdir()
    copy_databases(source, data)
    manifest = verify(data)
    out = temp / "backup.zip"
    with zipfile.ZipFile(out, "x", zipfile.ZIP_DEFLATED) as archive:
        for name in manifest["files"]:
            archive.write(data / name, name)
        archive.writestr("manifest.json", json.dumps(manifest, sort_keys=True))
    os.link(out, dest)
    return manifest


def restore(source, dest, temp):
    with zipfile.ZipFile(source) as archive:
        names = archive.namelist()
        check(names.count("manifest.json") == 1 and len(names) == len(set(names)), "duplicate or missing entry")
        check(archive.getinfo("manifest.json").file_size <= 16 * 1024 * 1024, "oversize manifest")
        manifest = json.loads(archive.read("manifest.json"))
        check(isinstance(manifest, dict) and isinstance(manifest.get("files"), dict)
              and manifest.get("format") == "o2mes-studio/1", "invalid manifest")
        files = manifest["files"]
        check(set(names) == set(files) | {"manifest.json"} and all(DB_NAME.fullmatch(n) for n in files),
              "invalid entry name")
        check(sum(entry.file_size for entry in archive.infolist()) <= shutil.disk_usage(temp).free,
              "not enough disk space")
        for name, checksum in files.items():
            result = temp / name
            result.parent.mkdir(exist_ok=True)
            with archive.open(name) as source_db, result.open("xb") as out:
                shutil.copyfileobj(source_db, out)
            check(checksum == digest(result), "checksum mismatch: " + name)
    check(verify(temp) == manifest, "inconsistent backup metadata")
    # Exclusive mkdir keeps existing directories, including empty ones, safe.
    dest.mkdir(mode=0o700)
    for name in files:
        (dest / name).parent.mkdir(exist_ok=True)
        os.link(temp / name, dest / name)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("archive", "restore", "reconcile"))
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--project", help="project id for reconcile")
    parser.add_argument("--erp-keys", type=Path, help="JSON array of confirmed ERP keys for this project")
    args = parser.parse_args()
    os.umask(0o077)
    if args.operation == "reconcile":
        check(args.project, "--project is required")
        keys = json.loads(args.erp_keys.read_text()) if args.erp_keys else None
        print(json.dumps(reconcile(args.source, args.destination, args.project, keys), ensure_ascii=False))
        return
    check(not os.path.lexists(args.destination), "destination already exists")
    action = archive if args.operation == "archive" else restore
    with TemporaryDirectory(dir=args.destination.parent) as folder:
        metadata = action(args.source, args.destination, Path(folder))
        print(json.dumps(dict(metadata, files=len(metadata["files"]), ok=True)))


if __name__ == "__main__":
    try:
        main()
    except (OSError, sqlite3.Error, ValueError, TypeError, zipfile.BadZipFile) as error:
        raise SystemExit(str(error))
