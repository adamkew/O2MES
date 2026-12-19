"""A valid but substituted route journal cannot authorize a release."""
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from semantic_http import studio


def rename_order(path, old, new):
    # Simulate a maintenance mistake in the disposable journal. Both copies
    # are valid histories, with exactly the same timestamps and token numbers.
    with closing(sqlite3.connect(path)) as db, db:
        names = (f'"{old}"', f'"{new}"')
        assert db.execute("UPDATE requests SET command=replace(command,?,?)", names).rowcount == 3
        assert db.execute("UPDATE events SET payload=replace(payload,?,?)", names).rowcount == 5


def main():
    with TemporaryDirectory() as tmp, studio(tmp, "review") as api:
        path = Path(tmp) / "project-review" / "live.db"
        active = api("active")
        candidate = dict(active["model"], version=active["model"]["version"] + 1)
        source = api("compile", {"model": candidate})["source"]
        request = dict(source=source, scenario=active["scenario"], note="复核切版", expected=1)
        for command in [["release", "A", "轴件"], ["complete", "A", 2], ["complete", "A", 4]]:
            api("live", dict(id=str(command[-1]), revision=1, command=command))
        original = api("releases/1")
        assert original["status"]["settled"] and original["status"]["seq"] == 5
        rename_order(path, "A", "B")
        replay = api("releases/1")["status"]
        live = api("live", {"query": "status"})
        assert replay["settled"] and replay["seq"] == live["seq"] == 5
        assert replay["orders"][0]["id"] == "B" and live["orders"][0]["id"] == "A"
        assert "生产日志已变化" in api("publish", request, reject=True)["error"]
        assert api("active")["revision"] == 1
        assert api("live", {"query": "status"}) == live
        rename_order(path, "B", "A")
        assert api("publish", request)["revision"] == 2
        assert api("releases/1") == original
    print("P6: same-length journal substitution stopped, original release verified")


if __name__ == "__main__":
    main()
