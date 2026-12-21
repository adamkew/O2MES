"""Local site policy and wire formats. Domain decisions remain in the MES."""
from hashlib import sha256
from pathlib import Path
from hmac import compare_digest
import json
import re


class Refused(Exception):
    def __init__(self, status, reason):
        self.status, self.reason = status, reason
        super().__init__(reason)


def require(condition, reason="invalid request", status=400):
    if not condition:
        raise Refused(status, reason)


def identifier(value):
    return isinstance(value, str) and 1 <= len(value) <= 96 and value.isprintable() and bool(value.strip())


TOKEN_ACTIONS = {"ack", "begin-work", "suspend", "continue-work", "lost", "report", "finish-work",
                 "record-unit", "release-resource", "ack-instruction"}
ASSIGNED = TOKEN_ACTIONS | {"invoke-operation", "consume-input", "scan-material", "bind-unit", "fit-input", "verify-batch", "prove-program", "divert"}
# Workspaces describe human roles only. Authentication, token ownership
# and release grants are independent of the navigation.
OPERATIONS = json.loads(Path(__file__).with_name("operations.json").read_text(encoding="utf-8"))
ORDER_CHANGES = set(OPERATIONS["orderChanges"])
PERMISSIONS = {key: set(role["commands"]) for key, role in OPERATIONS["roles"].items()}
for job_role in ("operator", "leader", "planner", "inspector", "warehouse", "maintenance"):
    PERMISSIONS[job_role].update(("workflow-step", "app-step"))
PERMISSIONS["operator"] |= ASSIGNED
PERMISSIONS["planner"] |= ORDER_CHANGES
for case_role in ("inspector", "planner", "operator"):
    PERMISSIONS[case_role].add("case-step")
ACTIONS = OPERATIONS["actions"]
for key in set.union(*PERMISSIONS.values(), {"schedule-job"}):
    spec = ACTIONS[key]
    if not (spec["label"] and spec["receipt"] and spec["tone"] in {"primary", "normal", "danger"}):
        raise ValueError("Invalid presentation for command " + key)
PERMISSIONS.update(edge=TOKEN_ACTIONS | {"fault", "prove-program", "invoke-operation"}, erp=ORDER_CHANGES | {"schedule-job"},
                   auditor=set(), staff=set())


def workspace_for(role):
    spec = OPERATIONS["roles"].get(role)
    if spec is None:
        return None
    return dict(name=spec["name"], title=spec["title"],
                areas=[dict(id=key, name=OPERATIONS["areas"][key]["name"]) for key in spec["areas"]])


# S-expression positions include the verb. Some contracts refer to a resource,
# others to an employee. A client may never supply an unrelated identity.
EMPLOYEE = {"ship-outside": 1, "sign-outside": 1, "receive-outside": 1, "document-outside": 1,
            "select-kit": 3, "unselect-kit": 3, "prepare-kit": 3, "deliver-input": 3, "exchange-input": 3, "return-input": 3,
            "receive-material": 7, "inspect-material": 7, "release-material": 4, "return-material": 3,
            "authorize-job": 2, "authorize-rework": 4, "deliver-rework": 3, "return-rework": 3,
            "receive-output": 4, "reconcile-job": 2,
            "measure": 3, "disposition": 2, "verify-repair": 2, "count-stock": 5, "reconcile": 2,
            "move-stock": 4, "start-repair": 2, "finish-repair": 2}
RESOURCE = {"app-step": 6, "case-step": 5, "correct-first": 3, "invoke-operation": 3, "bind-unit": 3, "fit-input": 6, "verify-batch": 4, "divert": 2, "workflow-step": 3,
            "reading": 7, "quality": 2, "verify": 3, "confirm-wip": 3, "approve-recovery": 4, "withdraw-dispatch": 2,
            "move-next": 3, "consume-input": 5, "remove-part": 3, "replace-part": 4, "investigate": 2, "close-case": 2, "recheck": 8, "scrap-unit": 2,
            "scan-material": 5, "approve-substitute": 4, "settle-kit": 2, "clear-wait": 5}
ERP_FIELDS = ("schedule", "job", "sku", "unit", "quantity", "priority", "release_ms", "due_ms", "recipe")
RESOURCE["consume-rework"] = 4
RESOURCE["ack-instruction"] = 5
EMPLOYEE.update({"open-quality": 5, "investigate-quality": 5, "review-quality": 4, "execute-quality": 4, "reopen-quality": 4, "verify-quality": 4,
                "open-capa": 7, "amend-capa": 6, "plan-capa-task": 8, "review-capa": 4,
                "complete-capa-task": 4, "verify-capa": 4, "open-calibration": 3,
                "record-calibration": 9, "review-calibration": 4})


def permissions(person):
    # A staffed inspection station may acknowledge its own dispatch as well
    # as record measurements. The immutable dispatch is checked on delivery.
    if person["role"] == "inspector" and person.get("resource"):
        return PERMISSIONS["inspector"] | TOKEN_ACTIONS
    return PERMISSIONS[person["role"]]


def load_accounts(path):
    people = json.loads(path.read_text(encoding="utf-8"))
    require(isinstance(people, dict) and people, "expected a nonempty account mapping")
    hashes = set()
    for name, person in people.items():
        require(identifier(name) and not name.startswith("@") and isinstance(person, dict), "invalid account")
        role, digest = person.get("role"), person.get("token_sha256")
        require(isinstance(role, str) and role in PERMISSIONS, "invalid role")
        require(isinstance(digest, str) and re.fullmatch("[0-9a-f]{64}", digest)
                and digest not in hashes, "invalid or duplicate token digest")
        hashes.add(digest)
        grants = person.get("release", [])
        require(isinstance(grants, list) and all(x in ("qualify", "publish", "rollback") for x in grants),
                "invalid release grants")
        if "resource" in person or role in {"edge", "operator"}:
            require(identifier(person.get("resource")), "resource binding required")
    return people


def authenticate(accounts, header):
    require(header.startswith("Bearer ") and len(header) > 7, "authentication required", 401)
    value = sha256(header[7:].encode()).hexdigest()
    for name, person in accounts.items():
        if compare_digest(value, person["token_sha256"]):
            return name
    raise Refused(401, "authentication required")


def scan(text, actor, resource):
    require(isinstance(text, str), "expected barcode text")
    fields = text.split("|")
    op = fields[0]
    try:
        if op == "RECEIVE" and len(fields) in (4, 5):
            return ["receive", fields[1], fields[2], *map(int, fields[3:])]
        if op == "START" and len(fields) == 2:
            return ["release-job", fields[1]]
        if op == "REPORT" and len(fields) == 5:
            return ["report", *map(int, fields[1:])]
        if op == "MEASURE" and len(fields) == 5:
            return ["measure", int(fields[1]), fields[2], actor, int(fields[3]), fields[4]]
        if op == "READING" and len(fields) in (10, 11):
            _, token, spec, rev, value, unit, gauge, failed, ref, prior, *piece = fields
            return ["reading", int(token), spec, int(rev), int(value), unit, gauge, resource,
                    int(failed), ref, prior, *map(int, piece)]
        if op == "UNIT" and len(fields) == 4:
            _, token, uid, ref = fields
            return ["bind-unit", int(token), uid, resource, ref]
        if op == "FIT" and len(fields) == 7:
            _, token, position, station, source, uid, ref = fields
            return ["fit-input", int(token), int(position), station, source, uid, resource, ref]
        if op == "MATERIAL" and len(fields) == 6:
            _, token, lot, source, qty, ref = fields
            return ["scan-material", int(token), lot, source, int(qty), resource, ref]
        if op == "PART" and len(fields) == 6:
            _, serial, slot, lot, ordinal, ref = fields
            return ["confirm-part", serial, int(slot), lot, int(ordinal), ref]
    except ValueError:
        pass
    raise Refused(400, "invalid barcode")


def translate(path, body, actor, person):
    require(identifier(body.get("id")) and type(body.get("revision")) is int and 0 < body["revision"] < 2**63,
            "expected request id and positive revision")
    fields = set(body) - {"id", "revision"}
    if path == "/erp":
        require(fields == set(ERP_FIELDS), "invalid ERP schedule")
        return ["schedule-job", *(body[field] for field in ERP_FIELDS)]
    if path == "/scan":
        require(fields == {"barcode"})
        return scan(body["barcode"], actor, person.get("resource", actor))
    require(fields == {"command"})
    return body["command"]


def authorize(accounts, actor, cmd):
    person = accounts.get(actor)
    require(person, "account disabled", 403)
    require(isinstance(cmd, list) and cmd and identifier(cmd[0])
            and all(identifier(x) or type(x) is int and abs(x) < 2**63 for x in cmd))
    op = cmd[0]
    require(op in permissions(person), "role cannot perform command", 403)
    # Signal with evidence addresses a controlled inspection. A simpler
    # specification-based disposition is recorded under the employee ID.
    if op == "signal":
        pos, identity = 4, actor if len(cmd) == 6 else person.get("resource", actor)
    elif op in RESOURCE:
        pos, identity = RESOURCE[op], person.get("resource", actor)
    elif op in EMPLOYEE:
        pos, identity = EMPLOYEE[op], actor
    else:
        pos = None
    if pos is not None:
        require(len(cmd) > pos and cmd[pos] == identity, "identity mismatch", 403)
    if op == "app-step":
        require(len(cmd) >= 10 and cmd[7] == person['role'], 'wrong application role', 403)
    if op == "case-step":
        required = {"investigate": "inspector", "measure": "inspector", "propose": "inspector",
                    "review": "planner", "rework": "operator", "close": "planner"}
        require(person["role"] == required.get(cmd[4]), "wrong nonconformance role", 403)
    if op == "settle-kit":
        require(len(cmd) == 5 and type(cmd[1]) is int and cmd[1] > 0
                and type(cmd[3]) is int and cmd[3] >= 0 and identifier(cmd[4]),
                "expected dispatch token, planner resource, returned kit count and evidence")
    if person["role"] == "edge" and op == "fault":
        require(cmd[1:] == [person["resource"]], "unassigned machine", 403)
    if op in ASSIGNED:
        require(len(cmd) > 1 and type(cmd[1]) is int and cmd[1] > 0, "invalid dispatch token")
