"""Independent approval of a specific model release."""
from hashlib import sha256

from ledger import audit, encode
from policy import identifier, require


def release(db, relay, actor, path, body):
    require(path[1:] in relay.people[actor].get("release", []), "release permission required", 403)
    # Store only a fingerprint of the submitted change, not a second model
    # repository. Studio also rechecks project, baseline, tests and generation.
    change = {k: v for k, v in body.items() if k not in ("author", "reviewer", "gate")}
    binding = sha256(encode(change).encode()).hexdigest()
    if path == "/qualify":
        require(body.get("author") == actor and "reviewer" not in body and "gate" not in body,
                "applicant identity mismatch", 403)
    else:
        require(identifier(body.get("gate")) and body.get("reviewer") == actor,
                "reviewer identity and gate required", 403)
        gate = db.execute("SELECT * FROM gates WHERE id=?", (body["gate"],)).fetchone()
        require(gate is not None and gate["author"] != actor and not gate["reviewer"]
                and body.get("author", gate["author"]) == gate["author"]
                and gate["binding"] == binding and (path == "/rollback") == ("target" in body),
                "expected an independent reviewer and an unused matching gate", 403)
    result = relay.studio(path).request(body, timeout=120)
    with db:
        if path == "/qualify":
            require(result.get("author") == actor and identifier(result.get("id")), "invalid gate", 502)
            key = result["id"]
            if result.get("pass") is True:
                db.execute("INSERT INTO gates(id,author,binding) VALUES(?,?,?)", (key, actor, binding))
            outcome = "passed" if result.get("pass") else "failed"
        else:
            key, outcome = body["gate"], "applied"
            db.execute("UPDATE gates SET reviewer=? WHERE id=?", (actor, key))
        audit(db, actor, key, path, outcome, binding)
    return result
