#!/usr/bin/env python3
"""Single-project, loopback-only O2MES site gateway."""
import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import threading
from time import monotonic
from urllib.parse import parse_qs, urlsplit

from ledger import audit, connect, encode, enqueue, initialize, metrics, snapshot
from policy import Refused, authenticate, authorize, identifier, load_accounts, permissions, require, translate, workspace_for
from relay import Relay, Unavailable
from station import work, dispatches
from workflow import release


def query(db, relay, actor, path, params):
    person = relay.people[actor]
    role = person["role"]
    if path == "/session":
        return dict(ok=True, project=relay.project, actor=actor, role=role, resource=person.get("resource"),
                    workspace=workspace_for(role), commands=sorted(permissions(person)), release=person.get("release", []))
    if path == "/receipt":
        key = params.get("id", [""])[0]
        require(identifier(key), "missing request id")
        row = db.execute("SELECT state,response,revision FROM inbox WHERE id=? AND actor=?", (key, actor)).fetchone()
        require(row, "receipt not found", 404)
        result = json.loads(row["response"]) if row["response"] else None
        if result:
            result["dispatches"] = []  # history is not an instruction to dispatch again
        return dict(ok=True, id=key, revision=row["revision"], state=row["state"], result=result)
    if path == "/work":
        require(role != "staff", "production role required", 403)
        return work(relay, actor)
    if path == "/selection-plan":
        # A proposal includes source and reading identifiers. Aggregate access
        # and merely being able to view the production station do not suffice.
        require(role == "planner" or (role == "warehouse" and "select-kit" in permissions(person)),
                "selection planning not allowed", 403)
        require(set(params) == {"wip", "revision", "seq"} and all(len(v) == 1 for v in params.values()),
                "expected one WIP and a pinned production snapshot")
        wip, revision, seq = (params[k][0] for k in ("wip", "revision", "seq"))
        require(identifier(wip) and re.fullmatch(r"[1-9][0-9]{0,17}", revision)
                and re.fullmatch(r"[0-9]{1,18}", seq), "invalid WIP or snapshot")
        result = relay.live.post({"query": "selection-plan", "revision": int(revision), "seq": int(seq), "wip": wip})
        require((result.get("revision"), result.get("seq")) == (int(revision), int(seq)),
                "production snapshot changed", 409)
        return dict(result, project=relay.project)
    if path == "/dispatches":
        require(role in ("edge", "operator", "inspector") and person.get("resource"),
                "assigned resource required", 403)
        return dispatches(relay, person)
    if path in ("/events", "/audit"):
        raw = params.get("after", ["0"])[0]
        require(re.fullmatch(r"[0-9]{1,18}", raw), "invalid cursor")
        after = int(raw)
    if path == "/audit":
        require(role == "auditor", "auditor required", 403)
        rows = db.execute("SELECT * FROM audit WHERE n>? ORDER BY n LIMIT 256", (after,))
        return {"ok": True, "records": [dict(row) for row in rows]}
    if path == "/metrics":
        require(role in ("auditor", "planner"), "monitoring not allowed", 403)
        return {"ok": True, "project": relay.project, **metrics(db)}
    if path == "/events":
        require(role not in ("staff", "erp", "manager", "supervisor", "leader"), "event viewer required", 403)
        result = relay.live.post({"query": "events", "after": after})
        events = result["events"]
        result["cursor"] = events[-1]["seq"] if events else after
        if role == "edge":
            result["events"] = [e for e in events if e["event"][0] == "dispatched"
                                and e["event"][4] == person["resource"]]
        return result
    require(role in ("auditor", "planner", "erp"), "use the assigned station for production data", 403)
    if path == "/status":
        return relay.live.post({"query": "status"})
    if path == "/job":
        job = params.get("job", [""])[0]
        require(identifier(job), "missing job")
        result = relay.live.post({"query": "job-response", "job": job})
        # An offline comparison must distinguish identical job IDs at two sites.
        return dict(result, project=relay.project)
    raise Refused(404, "unknown path")


def submit(db, relay, actor, path, body):
    if path == "/qualify":
        return 200, release(db, relay, actor, path, body)
    if path in ("/publish", "/rollback"):
        # A lost acknowledgement may already represent a committed order.
        # Its retry must still address the original production revision.
        require(relay.admission.acquire(blocking=False), "gateway is changing revision", 409)
        try:
            require(relay.lock.acquire(blocking=False), "gateway is forwarding commands", 409)
            try:
                require(not db.execute("SELECT 1 FROM inbox WHERE state='queued' LIMIT 1").fetchone(),
                        "sync pending commands before changing revision", 409)
                return 200, release(db, relay, actor, path, body)
            finally:
                relay.lock.release()
        finally:
            relay.admission.release()
    if path == "/sync":
        require(relay.people[actor]["role"] in {"planner", "auditor"}, "not authorized to sync", 403)
        ran = relay.flush(db)
        relay.publish(db)
        with db:
            audit(db, actor, None, path, "ran" if ran else "busy")
        return 200, {"ok": True, "ran": ran, **metrics(db)}
    require(path in ("/commands", "/scan", "/erp"), "unknown path", 404)
    person = relay.people[actor]
    command = translate(path, body, actor, person)
    authorize(relay.people, actor, command)
    with relay.admission:
        duplicate = enqueue(db, actor, path, body, command)
    relay.flush(db)
    row = db.execute("SELECT state,response FROM inbox WHERE id=?", (body["id"],)).fetchone()
    if row["state"] == "queued":
        return 202, {"ok": True, "state": "queued", "id": body["id"], "duplicate": duplicate}
    response = json.loads(row["response"])
    if duplicate and response["ok"]:
        response.update(duplicate=True, dispatches=[])
    if person["role"] == "edge" and response["ok"]:
        response["dispatches"] = [d for d in response["dispatches"] if d[3] == person["resource"]]
    return response.pop("status", 200), dict(response, id=body["id"], state=row["state"])


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, *args):
        # Structured audit below. Do not persist request headers or query strings.
        pass

    def send_json(self, status, result):
        raw = encode(result).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def handle_request(self):
        request = urlsplit(self.path)
        path, relay = request.path, self.server.relay
        if self.command == "GET" and path == "/health":
            return self.send_json(200, {"ok": True})
        # Only route the initial login page. Credentials, API calls and
        # offline submissions stay on the project's own origin and queue.
        if self.command == "GET" and path == "/" and self.server.stations:
            projects = parse_qs(request.query, keep_blank_values=True).get("project", [relay.project])
            if len(projects) != 1:
                return self.send_json(400, {"ok": False, "error": "expected a single project"})
            project = projects[0]
            if project != relay.project:
                port = self.server.stations.get(project)
                if not port or "Authorization" in self.headers:
                    return self.send_json(403, {"ok": False, "error": "station not available"})
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{port}/?project={project}")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Referrer-Policy", "no-referrer")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        if self.command == "GET" and path in ("/", "/station.js", "/station.css"):
            asset, mime = {"/": ("station.html", "text/html"), "/station.js": ("station.js", "text/javascript"),
                           "/station.css": ("station.css", "text/css")}[path]
            raw = Path(__file__).with_name(asset).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; "
                             "form-action 'none'; object-src 'none'; base-uri 'none'")
            self.end_headers()
            return self.wfile.write(raw)
        actor, key = "@anonymous", None
        with closing(connect(self.server.database)) as db:
            try:
                actor = authenticate(relay.people, self.headers.get("Authorization", ""))
                if self.command == "GET":
                    return self.send_json(200, query(db, relay, actor, path, parse_qs(request.query)))
                require(not self.headers.get("Transfer-Encoding"))
                require(self.headers.get_content_type() == "application/json", "expected application/json", 415)
                size = int(self.headers.get("Content-Length", "0"))
                limit = 1048576 if path in ("/qualify", "/publish", "/rollback") else 65536
                require(0 < size <= limit, f"body must be 1 to {limit} bytes", 413)
                body = json.loads(self.rfile.read(size))
                require(isinstance(body, dict))
                key = body["id"] if identifier(body.get("id")) else None
                status, result = submit(db, relay, actor, path, body)
            except Refused as exc:
                status, result = exc.status, {"ok": False, "error": exc.reason}
                with db:
                    audit(db, actor, key, path[:100], "denied", exc.reason)
            except (ValueError, RecursionError):
                status, result = 400, {"ok": False, "error": "invalid request"}
            except (Unavailable, sqlite3.Error):
                status, result = 503, {"ok": False, "error": "service unavailable"}
            self.send_json(status, result)

    do_POST = do_GET = handle_request


def run(args):
    require(re.fullmatch(r"[a-zA-Z0-9_-]{1,96}", args.project), "invalid project")
    stations = {}
    for entry in args.station:
        match = re.fullmatch(r"([a-zA-Z0-9_-]{1,96})=([1-9][0-9]{0,4})", entry)
        require(match, "expected --station PROJECT=PORT")
        project, port = match[1], int(match[2])
        require(project != args.project and project not in stations and port <= 65535
                and port != args.port, "invalid station route")
        stations[project] = port
    require(0 <= args.interval <= 3600, "invalid interval")
    args.secret = (args.studio_token_file.read_text().strip() if args.studio_token_file
                   else os.environ.get("O2MES_GATEWAY_SECRET"))
    mode = os.environ.get("O2MES_PRODUCTION", "0")
    require(mode in ("0", "1"), "O2MES_PRODUCTION must be 0 or 1")
    production = mode == "1" or args.secret is not None or args.studio_dir
    if production:
        require(args.secret and re.fullmatch(r"[!-~]{32,512}", args.secret),
                "production requires a private Studio gateway secret")
        require(args.studio_dir, "production requires --studio-dir for reconciliation")
    initialize(args.db, args.project)
    relay = Relay(args, load_accounts(args.config))
    if production:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
        from studio_backup import reconcile
        local = reconcile(args.studio_dir, args.db, args.project)
        # Confirm that --studio and --studio-dir actually describe the same
        # commissioned writer before any pending traffic is allowed to flow.
        remote = relay.studio("/releases").request()
        require(remote.get("production") is True and remote["revision"] == local["revision"]
                and (remote.get("journal") or None) == local["journal"],
                "Studio production release does not match the reconciled project")
    stop = threading.Event()

    def periodic():
        while not stop.wait(args.interval):
            try:
                with closing(connect(args.db)) as db:
                    relay.flush(db)
            except sqlite3.Error as exc:
                print("Inbox retry deferred:", exc, file=sys.stderr)

    def outgoing():
        deadline = monotonic() + args.interval
        while not stop.is_set():
            relay.outgoing.wait(max(0, deadline - monotonic()) if args.interval else None)
            relay.outgoing.clear()
            if stop.is_set():
                return
            retry = args.interval and monotonic() >= deadline
            if retry:
                deadline = monotonic() + args.interval
            try:
                with closing(connect(args.db)) as db:
                    relay.publish(db, bool(retry))
            except sqlite3.Error as exc:
                print("ERP delivery deferred:", exc, file=sys.stderr)

    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.database, server.relay = args.db, relay
        server.stations = stations
        if args.interval:
            threading.Thread(target=periodic, daemon=True).start()
        if args.erp:
            threading.Thread(target=outgoing, daemon=True).start()
        print(encode({"port": server.server_port, "project": args.project}), flush=True)
        try:
            server.serve_forever()
        finally:
            stop.set()
            relay.outgoing.set()


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    if sys.argv[1:2] in (["backup"], ["restore"]):
        parser.add_argument("action")
        parser.add_argument("source", type=Path)
        parser.add_argument("destination", type=Path)
        args = parser.parse_args()
        print(encode({"project": snapshot(args.source, args.destination), "ok": True}))
        return
    parser.add_argument("--studio", default="http://127.0.0.1:7311")
    parser.add_argument("--studio-dir", type=Path, help="production Studio data directory for reconciliation")
    parser.add_argument("--studio-token-file", type=Path, help="local Studio gateway credential file")
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", type=int, default=7313)
    parser.add_argument("--station", action="append", default=[], metavar="PROJECT=PORT",
                        help="route the login page to another local project's gateway")
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--erp", help="local HTTP job response receiver")
    parser.add_argument("--interval", type=float, default=3, help="seconds between retries, zero for manual sync")
    run(parser.parse_args())


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, Refused, Unavailable, sqlite3.Error) as exc:
        raise SystemExit(str(exc))
