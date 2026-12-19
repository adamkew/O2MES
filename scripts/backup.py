#!/usr/bin/env python3
"""Back up one factory journal (including WAL) and restore into a fresh file."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import zipfile

CLI = Path(__file__).resolve().parents[1] / "bin" / "mes"


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def inspect(db, model):
    with closing(sqlite3.connect(db)) as connection:
        if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if connection.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("SQLite foreign key check failed")
        mode, seq = connection.execute(
            "SELECT mode,last_seq FROM stream WHERE id=1 AND schema_version=3 AND manifest<>''").fetchone() or (None, None)
        if mode not in ("live", "simulation"):
            raise ValueError("expected a factory journal")
        # A single-file archive must not depend on any WAL sidecars.
        connection.execute("PRAGMA journal_mode=DELETE")
    # Force the full audit through the shared interpreter, without device ports.
    subprocess.run([CLI, "factory-replay", model, db, mode], stdout=subprocess.DEVNULL, check=True)
    return {"format": 1, "mode": mode, "last_seq": seq, "model_sha256": digest(model),
            "journal_sha256": digest(db)}


def archive(source, model, folder):
    db = folder / "journal.db"
    # The SQLite online backup API sees committed, uncheckpointed WAL pages.
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as src, \
            closing(sqlite3.connect(db)) as dst:
        src.backup(dst, pages=256)
    meta = inspect(db, model)
    result = folder / "archive.zip"
    with zipfile.ZipFile(result, "x", zipfile.ZIP_DEFLATED) as target:
        target.write(db, "journal.db")
        target.write(model, "model.scm")
        target.writestr("manifest.json", json.dumps(meta, sort_keys=True))
    return result, meta


def restore(source, model, folder):
    db = folder / "journal.db"
    with zipfile.ZipFile(source) as bundle:
        if sorted(bundle.namelist()) != ["journal.db", "manifest.json", "model.scm"]:
            raise ValueError("unexpected archive entries")
        expected = json.loads(bundle.read("manifest.json"))
        with bundle.open("journal.db") as data, db.open("xb") as target:
            shutil.copyfileobj(data, target)
        if (not isinstance(expected, dict)
                or expected.get("journal_sha256") != digest(db)
                or expected.get("model_sha256") != digest(model)
                or hashlib.sha256(bundle.read("model.scm")).hexdigest() != digest(model)):
            raise ValueError("archive or model checksum mismatch")
    actual = inspect(db, model)
    if actual != expected:
        raise ValueError("archive manifest mismatch")
    return db, actual


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("op", choices=("archive", "restore"))
    parser.add_argument("model", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    if any(os.path.lexists(str(args.destination) + ext) for ext in ("", "-wal", "-shm", "-journal")):
        parser.error("destination or its SQLite sidecars already exist")
    action = archive if args.op == "archive" else restore
    with tempfile.TemporaryDirectory(dir=args.destination.parent) as folder:
        result, meta = action(args.source, args.model, Path(folder))
        result.chmod(0o600)
        # Publish only a verified, closed file. link cannot overwrite a file
        # created by another process between the path check and publication.
        os.link(result, args.destination)
        print(json.dumps(meta, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, sqlite3.Error, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        raise SystemExit(str(error))
