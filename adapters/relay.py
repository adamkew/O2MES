"""Translate and forward observations only. No machine state lives here."""
from http.client import HTTPConnection, HTTPException
import json
import threading
from urllib.parse import quote, urlsplit

from ledger import audit, encode, now
from policy import ASSIGNED, Refused, authorize, require


class Unavailable(Exception):
    pass


class Endpoint:
    def __init__(self, url, secret=None):
        self.secret = secret
        parts = urlsplit(url)
        require(parts.scheme == "http" and parts.hostname == "127.0.0.1" and parts.port
                and not (parts.username or parts.password or parts.fragment or parts.query),
                "only local http://127.0.0.1:PORT endpoints are accepted")
        self.port, self.path = parts.port, parts.path.rstrip("/") or "/"

    def post(self, data, key=None):
        return self.request(data, key)

    def request(self, data=None, key=None, timeout=4):
        # No automatic redirects, proxy inheritance or implicit HTTP retries.
        client = HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        headers = {"Content-Type": "application/json"}
        if self.secret:
            headers["Authorization"] = "Bearer " + self.secret
        if key:
            headers["Idempotency-Key"] = key
        try:
            if data is None:
                client.request("GET", self.path, headers=headers)
            else:
                client.request("POST", self.path, encode(data).encode(), headers)
            response = client.getresponse()
            size = 16 * 1024 * 1024
            content = response.read(size + 1)
            if len(content) > size or response.status not in (200, 201, 400, 409):
                raise Unavailable(f"upstream HTTP {response.status}")
            body = json.loads(content)
            if not isinstance(body, dict) or type(body.get("ok")) is not bool:
                raise Unavailable("invalid upstream response")
            if not body["ok"] or response.status >= 400:
                raise Refused(409, str(body.get("error", "rejected"))[:256])
            return body
        except (OSError, HTTPException, ValueError) as exc:
            raise Unavailable("upstream unavailable or unreadable") from exc
        finally:
            client.close()


class Relay:
    def __init__(self, args, people):
        self.people, self.project = people, args.project
        self.base = f"{args.studio.rstrip('/')}/api/projects/{args.project}"
        self.secret = args.secret
        self.live = self.studio("/live")
        self.erp = Endpoint(args.erp) if args.erp else None
        self.lock = threading.Lock()
        self.admission = threading.Lock()
        self.outgoing = threading.Event()
        self.erp_lock = threading.Lock()

    def studio(self, path):
        return Endpoint(self.base + path, self.secret)

    def deliver(self, row, cmd):
        actor = row["actor"]
        authorize(self.people, actor, cmd)
        if cmd[0] in ASSIGNED:
            # Check the immutable dispatch, even if an earlier transmission
            # succeeded and lost its HTTP response after closing this token.
            token = cmd[1]
            events = self.live.post({"query": "events", "after": token - 1})["events"]
            event = events[0]["event"] if events else []
            person = self.people[actor]
            slot = 4 if person["role"] == "edge" else 7
            # A reassigned inspection can itself lose the assigned inspector.
            # It never authorizes starting a machine or a new production run.
            allowed = {"dispatched"}
            if cmd[0] == "lost" and person["role"] == "inspector":
                allowed.add("inspection-assigned")
            require(len(event) > slot and event[0] in allowed and event[2] == token
                    and event[slot] == person["resource"], "dispatch resource mismatch", 403)
        receipt = self.live.post({"id": "gw/" + row["id"], "revision": row["revision"], "command": cmd})
        if not all(k in receipt for k in ("first", "last", "time_ms", "duplicate", "dispatches")):
            raise Unavailable("missing receipt")
        return receipt

    def flush(self, db):
        if not self.lock.acquire(blocking=False):
            return False
        try:
            rows = db.execute("SELECT * FROM inbox WHERE state='queued' ORDER BY n LIMIT 64").fetchall()
            for row in rows:
                cmd = json.loads(row["command"])
                try:
                    receipt = self.deliver(row, cmd)
                    state, reason = "applied", None
                except Refused as exc:
                    state, reason = "rejected", exc.reason
                    receipt = {"ok": False, "status": exc.status, "error": reason}
                except Unavailable as exc:
                    state, receipt, reason = "queued", None, str(exc)
                with db:
                    db.execute("UPDATE inbox SET state=?, response=?, error=?, attempts=attempts+1 WHERE n=?",
                               (state, encode(receipt), reason, row["n"]))
                    if self.erp and state == "applied" and cmd[0] in {"schedule-job", "makeup-job"}:
                        db.execute("INSERT OR IGNORE INTO outbox(job,created) VALUES(?,?)", (cmd[2], now()))
                    audit(db, row["actor"], row["id"], cmd[0], state, reason or encode(receipt))
                if state == "queued":
                    break  # preserve arrival order across a lost connection
            if self.erp and rows:
                self.outgoing.set()
            return True
        finally:
            self.lock.release()

    def collect(self, db, limit):
        """Read changes once per pass. Only fetch full actuals on first completion."""
        if not db.execute("SELECT 1 FROM outbox LIMIT 1").fetchone():
            return
        try:
            status = self.live.post({"query": "status"})
        except (Refused, Unavailable) as exc:
            with db:
                db.execute("UPDATE outbox SET error=? WHERE state='watching'", (str(exc),))
            return
        operations = status.get("operations") or {}
        for summary in operations.get("jobs", ()):
            if limit <= 0:
                break
            if summary["phase"] not in ("completed", "cancelled", "short_closed"):
                continue
            job = summary["id"]
            last = db.execute("SELECT seq,state FROM outbox WHERE job=? ORDER BY seq DESC LIMIT 1",
                              (job,)).fetchone()
            if not last:
                continue  # ERP only owns jobs routed through this adapter.
            original = f"{self.project}/{job}"
            if last["state"] == "watching":
                limit -= 1
                try:
                    result = self.live.post({"query": "job-response", "job": job})
                except (Refused, Unavailable) as exc:
                    with db:
                        db.execute("UPDATE outbox SET error=? WHERE job=? AND seq=0", (str(exc), job))
                    continue
                facts = result["job"]
                changes = facts.get("corrections", [])
                seq = changes[0]["seq"] if changes else result["seq"]
                if len(changes) > 1:
                    # A long outage can span completion AND one or more recalls.
                    # Reconstruct the original quantities and original materials.
                    facts.update({k: v for k, v in changes[0].items() if k not in ("seq", "time_ms")})
                    facts["corrections"] = changes[:1]
                    facts["material_actuals"] = [m for m in facts["material_actuals"] if m["seq"] <= seq]
                payload = dict(kind="actual", key=original, project=self.project, revision=result["revision"],
                               site=result["site"], seq=seq, job=facts)
                with db:
                    db.execute("UPDATE outbox SET payload=?,state='queued',created=?,error=NULL "
                               "WHERE job=? AND seq=0", (encode(payload), now(), job))
            else:
                changes = summary.get("corrections", [])
            for before, after in zip(changes, changes[1:]):
                seq = after["seq"]
                if seq <= last["seq"]:
                    continue
                if limit <= 0:
                    break
                # The prefix is outside the project identifier alphabet. A job
                # containing slashes cannot collide with a correction key.
                key = f"@adjust/{self.project}/{seq}/{job}"
                delta = {k: after[k] - before[k] for k in
                         ("good", "held_qty", "scrapped_qty", "deliverable_qty", "shortage_qty",
                          "makeup_qty", "makeup_available_qty", "uncovered_qty")}
                payload = dict(kind="adjustment", key=key, original_key=original, project=self.project,
                               site=operations["site"], revision=status["revision"], seq=seq, delta=delta,
                               previous_seq=before["seq"], job=dict(id=job, **after))
                with db:
                    db.execute("INSERT OR IGNORE INTO outbox(job,seq,payload,state,created) VALUES(?,?,?,'queued',?)",
                               (job, seq, encode(payload), now()))
                limit -= 1

    def publish(self, db, retry=True, limit=16):
        # The only network calls under this lock are in the dedicated ERP
        # thread or a requested /sync. Inbox admission never takes this lock.
        if not self.erp or not self.erp_lock.acquire(blocking=False):
            return False
        try:
            pass_start = now()
            self.collect(db, limit)
            # At most one in-flight message per job. Preserve order across a
            # lost ACK, allowing healthy jobs to pass one with a broken link.
            for _ in range(limit):
                row = db.execute("""
                    SELECT job,seq,payload FROM outbox o WHERE state='queued'
                      AND (last_attempt=0 OR (? AND last_attempt<?))
                      AND NOT EXISTS(SELECT 1 FROM outbox p WHERE p.job=o.job
                                     AND p.seq<o.seq AND p.state!='sent')
                    ORDER BY last_attempt,created,seq LIMIT 1
                """, (retry, pass_start)).fetchone()
                if not row:
                    break
                job, seq, payload = row
                data = json.loads(payload)
                key = data["key"]
                try:
                    ack = self.erp.post(data, quote(key))
                    if ack.get("key") != key:
                        raise Unavailable("ERP acknowledgement key mismatch")
                    state, error = "sent", None
                except (Refused, Unavailable) as exc:
                    state, error = "queued", str(exc)
                with db:
                    db.execute("UPDATE outbox SET state=?,error=?,attempts=attempts+1,last_attempt=? "
                               "WHERE job=? AND seq=?", (state, error, now(), job, seq))
                    audit(db, "@gateway", key, "job-adjustment" if seq else "job-response", state, error)
            return True
        finally:
            self.erp_lock.release()
