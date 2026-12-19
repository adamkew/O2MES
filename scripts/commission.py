#!/usr/bin/env python3
"""Import a Studio project, request acceptance or review a specific release."""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
from policy import Refused, require
from relay import Endpoint, Unavailable


def submit(args):
    package = json.loads(args.package.read_text(encoding="utf-8"))
    require(isinstance(package, dict) and package.get("format") == "o2mes-project/2",
            "export a project package from Studio")
    require(not any(key in package for key in ("copy", "derive")) and "source" in package,
            "expected the saved source and scenes")
    secret = args.token_file.read_text(encoding="utf-8").strip()
    require(secret and secret.isascii() and secret.isprintable(), "invalid credential file")
    importing = args.action == "import"
    port = args.port or (7311 if importing else 7313)

    def endpoint(path, data=None):
        return Endpoint(f"http://127.0.0.1:{port}" + path, secret).request(data, timeout=120)

    if importing:
        require(endpoint("/api/projects/default/releases").get("production"), "expected production Studio")
        return endpoint("/api/projects", package)

    session = endpoint("/session")
    require(session["project"] == args.project, "gateway project mismatch")
    selected = next((c for c in package["cases"] if c["id"] == package["selected"]), None)
    require(selected, "missing selected scene")
    change = dict(source=package["source"], scenario=selected["scenario"], expected=args.expected,
                  note=args.note, wip=args.wip)
    if args.site_confirmation:
        change["siteConfirmation"] = args.site_confirmation
    if args.action == "qualify":
        return endpoint("/qualify", dict(change, author=session["actor"]))
    return endpoint("/publish", dict(change, gate=args.gate, reviewer=session["actor"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    for action in ("import", "qualify", "publish"):
        cmd = actions.add_parser(action)
        cmd.add_argument("package", type=Path)
        cmd.add_argument("--token-file", type=Path, required=True,
                         help="Studio service credential for import, individual account token otherwise")
        cmd.add_argument("--port", type=int, help="loopback Studio port for import, gateway port otherwise")
        if action != "import":
            cmd.add_argument("--project", required=True)
            cmd.add_argument("--note", required=True)
            cmd.add_argument("--expected", type=int, required=True, help="0 for first release")
            cmd.add_argument("--site-confirmation", help="field binding verification document id")
            cmd.add_argument("--wip", choices=("pin", "block"), default="block")
        if action == "publish":
            cmd.add_argument("--gate", required=True, help="id of the reviewed acceptance report")
    result = submit(parser.parse_args())
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result.get("pass") is False:
        raise SystemExit("acceptance failed")


if __name__ == "__main__":
    try:
        main()
    except (Refused, Unavailable, OSError, KeyError, TypeError, ValueError) as exc:
        raise SystemExit(exc.reason if isinstance(exc, Refused) else str(exc))
