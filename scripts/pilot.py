#!/usr/bin/env python3
"""Offline, single-work-order reconciliation. No write path to Studio or ERP."""
import argparse
import csv
from hashlib import sha256
import io
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "tests/fixtures/pilot"
# The first fields identify the same physical record on the two sides.
# The last CSV column points back to the independent shop-floor voucher.
TABLES = {
    "order": ((), "project site schedule part recipe release version qty unit phase good held_qty "
              "scrapped_qty deliverable_qty shortage_qty makeup_qty uncovered_qty release_ms end_ms"),
    "materials": (("seq",), "action part lot bin qty unit time_ms"),
    "work": (("token",), "recipe step lots qty dispatch_ms accepted_ms start_ms end_ms outcome good rework scrap"),
    "crew": (("token", "resource"), "pool physical serial employee certificate"),
    "readings": (("reference",), "token lot piece characteristic revision lower upper value unit gauge employee "
                 "failed pass supersedes time_ms"),
    "decisions": (("token",), "lot reference action actor time_ms"),
    "components": (("serial", "slot"), "finished_lot sku lot ordinal sources reference held scrapped"),
    "erp": (("key",), "seq good held_qty scrapped_qty deliverable_qty shortage_qty makeup_qty makeup_available_qty uncovered_qty"),
}


def columns(name):
    keys, fields = TABLES[name]
    return ["job", *keys, *fields.split(), "source"]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def template(folder):
    folder.mkdir(parents=True, exist_ok=False)
    for name in TABLES:
        with (folder / (name + ".csv")).open("x", encoding="utf-8-sig", newline="") as f:
            csv.writer(f).writerow(columns(name))


def read_records(folder, name, hashes):
    filename = name + ".csv"
    data = (folder / filename).read_bytes()
    hashes[filename] = sha256(data).hexdigest()
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    fields = columns(name)
    require(sorted(reader.fieldnames or []) == sorted(fields), f"{filename} 列名缺失、重复或不在模板内")
    for row in reader:
        require(None not in row and None not in row.values(), f"{filename} 第 {reader.line_num} 行列数不符")
        require(row["source"].strip(), f"{filename} 第 {reader.line_num} 行缺少原始凭据号")
        yield reader.line_num, row


def show(value):
    if isinstance(value, list):
        return "|".join(value)
    return str(value)


def project_job(snapshot, demo):
    require(snapshot.get("ok") is True and isinstance(snapshot.get("job"), dict), "需要 GET /job 返回的单张工单")
    job = snapshot["job"]
    project = snapshot["project"]
    require(all(isinstance(x, str) and x.strip() for x in (project, snapshot["site"], job["id"])),
            "项目、站点和工单号不能为空")
    if not demo:
        require(type(job["release"]) is int and job["release"] > 0, "现场对账需要带生产发布号的工单快照")
    require(type(snapshot["seq"]) is int and snapshot["seq"] > 0, "缺少快照事件序号")
    require(job["phase"] in ("completed", "short_closed"), "本轮只核对完工或短结的工单，请留待结单后核对")
    erp = []
    for change in job["corrections"]:
        seq = change["seq"]
        require(0 < seq <= snapshot["seq"] and (not erp or seq > erp[-1]["seq"]), "调整记录乱序或超过快照")
        key = f"{project}/{job['id']}"
        erp.append(dict(change, key=f"@adjust/{project}/{seq}/{job['id']}" if erp else key))
    require(erp and all(job[k] == erp[-1][k] for k in TABLES["erp"][1].split() if k != "seq"),
            "工单末次调整与当前交付数不一致")
    work = job["resource_actuals"]
    records = {
        "order": [dict(job, site=snapshot["site"], project=project)],
        "materials": job["material_actuals"],
        "work": work,
        "crew": [dict(member, token=r["token"]) for r in work for member in r["crew"]],
        "readings": job["measurements"],
        "decisions": job["decisions"],
        "erp": erp,
    }
    require(all(isinstance(v, list) and v for v in records.values()), "试点需要投料、报工、实测、处置和 ERP 交付依据")
    units = snapshot["units"]
    require(type(snapshot["serialized"]) is bool and isinstance(units, list), "缺少工单序列号快照")
    if snapshot["serialized"]:
        require(len(units) == job["good"] == len({u["id"] for u in units}), "成品序列号与入库数不符")
    else:
        require(not units, "非序列化产品不能混入成品序列号")
    components = []
    for u in units:
        require(u["order"] == job["id"] and u["sku"] == job["part"] and u["parts"],
                "成品所属工单或装配明细不符")
        for part in u["parts"]:
            components.append(dict(part, serial=u["id"], finished_lot=u["lot"],
                                   held=u["held"], scrapped=u["scrapped"]))
    records["components"] = components
    require(any(m["action"] == "consumed" for m in records["materials"]) and
            any(m["action"] == "received" and m["part"] == job["part"] for m in records["materials"]),
            "缺少实耗或目标物料入库记录")
    require(all(row["job"] == job["id"] for k in ("readings", "decisions") for row in records[k]),
            "工单与检验记录不匹配")
    return records


def normalize(name, job, row):
    # Missing optional observations are empty, never converted to a zero clock.
    optional = {
        "work": ("accepted_ms", "start_ms", "good", "rework", "scrap"),
        "crew": ("physical", "serial", "employee", "certificate"),
    }.get(name, ())
    result = {"job": job}
    for field in columns(name)[1:-1]:
        if field in optional and (field not in row or row[field] is False):
            result[field] = ""
        elif field in ("pass", "held", "scrapped"):
            require(type(row[field]) is bool, f"{name} 缺少 {field} 判定")
            result[field] = "true" if row[field] else "false"
        elif name == "components" and field == "reference" and row[field] == "":
            result[field] = ""
        elif field == "release" and row[field] is False:
            result[field] = "simulation"
        else:
            value = row[field]
            require(value is not None and type(value) is not bool and show(value).strip(),
                    f"MES {name} 缺少 {field}")
            result[field] = show(value)
    return result


def compare(snapshot, folder, tolerance=0, *, demo=False):
    require(type(tolerance) is int and tolerance >= 0, "时间允许误差须为非负整数毫秒")
    records = project_job(snapshot, demo)
    job = snapshot["job"]["id"]
    differences, counts, hashes = [], {}, {}
    for name, rows in records.items():
        key_fields = ["job", *TABLES[name][0]]
        expected, seen = {}, set()
        for raw in rows:
            row = normalize(name, job, raw)
            key = tuple(row[k] for k in key_fields)
            require(key not in expected, f"MES {name} 记录键重复 {key}")
            expected[key] = row
        for line, actual in read_records(folder, name, hashes):
            key = tuple(actual[k] for k in key_fields)
            require(all(k.strip() for k in key), f"{name}.csv 第 {line} 行缺少记录键")
            ident = dict(table=name, key=dict(zip(key_fields, key)), line=line, source=actual["source"])
            if key in seen:
                differences.append(dict(ident, issue="duplicate"))
            elif key not in expected:
                differences.append(dict(ident, issue="unexpected"))
            else:
                for column, value in expected[key].items():
                    observed = actual[column]
                    if observed == value:
                        continue
                    if (column.endswith("_ms") and observed.isascii() and observed.isdecimal()
                            and value.isdecimal() and abs(int(observed) - int(value)) <= tolerance):
                        continue
                    differences.append(dict(ident, issue="mismatch", field=column, mes=value, observed=observed))
            seen.add(key)
        for key in expected:
            if key not in seen:
                differences.append(dict(table=name, issue="missing", key=dict(zip(key_fields, key))))
        counts[name] = len(expected)
    return dict(mode="simulation" if demo else "offline", project=snapshot["project"], site=snapshot["site"],
                job=job, seq=snapshot["seq"], release=snapshot["job"]["release"], tolerance_ms=tolerance,
                matched=not differences, counts=counts, differences=differences, sha256=hashes)


def sample(line="smt"):
    project, model, scene, expected = (
        ("smt", "electronics", "E13", "PILOT") if line == "smt"
        else ("factory", "precision", "O01", "MO-OP"))
    folder = ROOT / "examples" / project
    result = subprocess.run(["./bin/mes", "factory", folder / (model + ".scm"), folder / (scene + ".scm")],
                            cwd=ROOT, capture_output=True, check=True)
    data = json.loads(result.stdout)
    ops = data["operations"]
    job, = ops["jobs"]
    require(data["mode"] == "simulation" and job["id"] == expected, f"{scene} 演练输入不符")
    return dict(ok=True, project=project, site=ops["site"], seq=data["seq"], job=job,
                serialized=line == "smt", units=data["execution"]["units"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("template").add_argument("directory", type=Path)
    for action in ("check", "demo"):
        cmd = sub.add_parser(action)
        if action == "check":
            cmd.add_argument("--mes", required=True, type=Path, help="GET /job JSON 快照")
        else:
            cmd.add_argument("--line", choices=("smt", "flange"), default="smt")
        cmd.add_argument("--records", type=Path, required=action == "check")
        cmd.add_argument("--tolerance-ms", type=int, default=0)
        cmd.add_argument("--out", type=Path, help="只创建新文件，不覆盖以往结果")
    args = parser.parse_args()
    if args.action == "template":
        template(args.directory)
        return 0
    demo = args.action == "demo"
    data = json.dumps(sample(args.line), ensure_ascii=False).encode() if demo else args.mes.read_bytes()
    snapshot = json.loads(data)
    require(isinstance(snapshot, dict), "工单快照应为 JSON 对象")
    report = compare(snapshot, args.records or EXAMPLES / args.line, args.tolerance_ms, demo=demo)
    report["sha256"]["mes"] = sha256(data).hexdigest()
    text = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if args.out:
        with args.out.open("x", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    return 0 if report["matched"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, csv.Error, subprocess.SubprocessError) as exc:
        print(f"无法完成核对，{exc}", file=sys.stderr)
        sys.exit(2)
