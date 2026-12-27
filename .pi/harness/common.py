"""Local, dependency-free snapshot and evidence helpers. Not an OS sandbox."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import signal
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
DEPENDENCIES = ("node_modules", ".runtime/adamkew-swish", ".runtime/goeteia")
EXCLUDED = {".git", ".runtime", "node_modules", "test-results", "__pycache__"}


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(part)
    return h.hexdigest()


def dump(path, value):
    path = Path(path)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(path)


def safe_source(name):
    p = Path(name)
    return (bool(p.parts) and not p.is_absolute() and ".." not in p.parts and
            not any(x in EXCLUDED for x in p.parts) and
            not str(p).startswith("web/dist/") and
            not p.name.startswith(".env") and p.name not in {"auth.json", "credentials.json"} and
            not p.name.endswith((".db", ".db-wal", ".db-shm", ".ms.mo", ".pyc", ".pem", ".key")))


def entry(root, name):
    p = root / name
    if not p.exists() and not p.is_symlink():
        return None
    if not p.resolve().is_relative_to(root.resolve()):
        raise ValueError(f"source symlink escapes checkout: {name}")
    if p.is_symlink():
        if Path(os.readlink(p)).is_absolute():
            raise ValueError(f"absolute symlink is not portable: {name}")
        return {"link": os.readlink(p)}
    if not p.is_file():
        raise ValueError(f"not a regular source file: {name}")
    return {"sha256": digest(p), "executable": bool(p.stat().st_mode & 0o111)}


def source_names(root, includes=()):
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
    names = {p for p in tracked if p and safe_source(p)}
    for extra in includes:
        if not safe_source(extra):
            raise ValueError(f"excluded source path: {extra}")
        p = root / extra
        if not p.exists():
            raise ValueError(f"missing explicit include: {extra}")
        candidates = p.rglob("*") if p.is_dir() else [p]
        for child in candidates:
            name = str(child.relative_to(root))
            if (child.is_file() or child.is_symlink()) and safe_source(name):
                names.add(name)
    return sorted(names)


def inventory(root, names):
    return {name: entry(root, name) for name in names}


def tree_inventory(root):
    return inventory(root, sorted(str(p.relative_to(root)) for p in root.rglob("*")
                                  if (p.is_file() or p.is_symlink()) and
                                  ".git" not in p.relative_to(root).parts and
                                  "__pycache__" not in p.relative_to(root).parts))


def fresh_folder(parent=None):
    if parent:
        parent = Path(parent).resolve()
        if not parent.is_dir():
            raise ValueError("artifact parent must already exist")
    return Path(tempfile.mkdtemp(prefix="o2mes-harness-", dir=parent)).resolve()


def snapshot(root=ROOT, includes=(), dependencies=(), parent=None):
    root = Path(root).resolve()
    if parent and Path(parent).resolve().is_relative_to(root):
        raise ValueError("artifacts must be outside the source checkout")
    if any(name not in DEPENDENCIES for name in dependencies):
        raise ValueError("only named development dependencies can be copied")
    names = source_names(root, includes)
    before = inventory(root, names)
    for name, info in before.items():
        if info and "link" in info:
            target_name = str((root / name).resolve().relative_to(root))
            if target_name not in before or before[target_name] is None:
                raise ValueError(f"source symlink target is not in snapshot: {name}")
    folder = fresh_folder(parent)
    checkout = folder / "checkout"
    checkout.mkdir()
    for name, info in before.items():
        if info is None:
            continue
        target = checkout / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if "link" in info:
            target.symlink_to(info["link"])
        else:
            shutil.copy2(root / name, target)
    if inventory(root, names) != before or inventory(checkout, names) != before:
        raise ValueError(f"source changed during snapshot; retained {folder}")
    manifest = {
        "format": 1, "source_commit": subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=root).decode().strip(),
        "source_digest": hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest(),
        "files": before, "explicit_includes": list(includes),
        "dependencies": {}, "isolation": "copied source and named dependencies; no runtime stores; not OS sandbox",
    }
    for name in dependencies:
        source = root / name
        if not source.is_dir() or source.is_symlink():
            raise ValueError(f"missing local dependency directory: {name}; no automatic install")
        dep_before = tree_inventory(source)
        target = checkout / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(source, target, symlinks=True,
                        ignore=shutil.ignore_patterns(".git", "__pycache__"))
        if tree_inventory(target) != dep_before or tree_inventory(source) != dep_before:
            raise ValueError(f"dependency changed during copy: {name}")
        manifest["dependencies"][name] = {
            "files": len(dep_before),
            "digest": hashlib.sha256(json.dumps(dep_before, sort_keys=True).encode()).hexdigest(),
        }
    dump(folder / "manifest.json", manifest)
    (folder / "tmp").mkdir()
    return folder, manifest


def environment(folder):
    env = {k: v for k, v in os.environ.items()
           if k in {"PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "SHELL",
                    "SYSTEMROOT", "COMSPEC", "CHROME_BIN"}}
    env.update(TMPDIR=str(folder / "tmp"), PYTHONDONTWRITEBYTECODE="1", CI="1")
    return env


def execute(command, cwd, log, env, timeout=600):
    start = time.monotonic()
    with Path(log).open("w") as output:
        try:
            child = subprocess.Popen(command, cwd=cwd, env=env, stdout=output,
                                     stderr=subprocess.STDOUT, start_new_session=True)
        except OSError as error:
            output.write(str(error) + "\n")
            return {"command": command, "status": "blocked", "exit": None, "seconds": 0}
        status, cleanup_error = "failed", None
        try:
            code = child.wait(timeout=timeout)
            status = "passed" if code == 0 else "failed"
        except subprocess.TimeoutExpired:
            code, status = None, "timeout"
        finally:
            # Kill only the process group created for this gate, including leftovers.
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            except PermissionError:
                cleanup_error = "process-group cleanup denied"
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except PermissionError:
                    cleanup_error = "process-group cleanup denied"
                    child.kill()
                child.wait()
            # A completed leader can leave descendants that ignore SIGTERM.
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            except PermissionError:
                cleanup_error = "process-group cleanup denied"
        if cleanup_error:
            status = "blocked"
        return {"command": command, "status": status, "exit": code,
                "cleanup_error": cleanup_error,
                "seconds": round(time.monotonic() - start, 3)}
