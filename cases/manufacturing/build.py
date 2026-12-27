#!/usr/bin/env python3
"""Render deterministic reference snapshots; never run or modify an MES factory."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "authoring"))
from factories import all_cases
from oracles import all_oracles


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=False)+"\n").encode("utf-8")


def case_readme(c):
    objects = c.engineering["objects"]
    rows = ["# "+c.code+"｜"+c.title, "", "版本：参考资料 v1。数据为合成工程夹具；平台场景执行状态为 **not-run**。", "",
            "本包从空库存、空在制、空工单开始。工程定义、外部输入和独立验收预期分别保存，不预填派工、实耗、放行或完工事实。", "",
            "## 资料入口", "", "- [工程对象、工艺、关系与约束](engineering.json)",
            "- [来料、需求、量测输入与场景](inputs.json)", "- [独立验收预期及手算数量基准](expectations.json)",
            "- [需求覆盖矩阵](coverage.json)", "- [平台适配缺口](platform-gaps.json)",
            "- [全包使用与验证方法](../../README.md)", "", "## 工厂边界", ""]
    for key, value in c.boundary.items():
        rows.append("- **"+key+"**："+("；".join(value) if isinstance(value,list) else value))
    rows += ["", "## 产品与基线", "", "| 产品 | 配置 |", "|---|---|"]
    for o in objects:
        if o["type"] == "item" and o["kind"] == "finish":
            config={k:v for k,v in o.items() if k not in {"id","type","label","revision","provenance","kind","unit","store_ref","identity"}}
            rows.append("| `"+o["id"]+"` | "+json.dumps(config,ensure_ascii=False)+" |")
    rows += ["", f"正常基线需求：`{c.main}` × {c.quantity}，交期为相对起点后 {c.due_s} s。交期是输入约束，未宣称在给定资源与日历下必能准时。",
             "所有成品和自制中间件均有独立路线；BOM 是净需求，辅助材料与实际损耗另记。inputs.json 的 variant_profiles 为每个产品提供独立空起点、需求、来料和原始观察输入，expectations.json 另存各变体的独立物料预期。G13 验证各变体工程；混流、替代、换型等由专用场景覆盖。", "",
             "## 全部制造路线", "", "| 路线与输出 | 工艺步骤 |", "|---|---|"]
    for o in objects:
        if o["type"] == "route":
            steps=[s for s in objects if s["type"] == "process_step" and s["route_ref"] == o["id"]]
            rows.append("| `"+o["id"]+"` → `"+o["output_item_ref"]+"` | "+" → ".join(s["label"] for s in steps)+" |")
    rows += ["", "## 业务办理流程", ""]
    for o in objects:
        if o["type"] == "workflow":
            steps=[s["label"] for s in objects if s["type"]=="business_step" and s["workflow_ref"]==o["id"]]
            rows.append("- **"+o["label"]+"**："+" → ".join(steps))
    rows += ["", "流程说明表达业务证据与责任要求，不是可绕过受信内核的执行状态机。统一业务对象字段与关系见 [business-objects.json](../../contracts/business-objects.json)。", "",
             "## 场景与验收", "", "每个场景均有同 ID 对应的独立预期。场景输入中的批号、件号是夹具符号，适配器须绑定到真实创建的本轮对象，不能直接插入制造记录。", "",
             "| 场景 | 目的 | 类别 |", "|---|---|---|"]
    for s in sorted(c.scenarios,key=lambda s:s["id"]):
        rows.append("| `"+s["id"]+"` | "+s["title"]+" | "+s["category"]+" |")
    rows += ["", "## 保留的缺口", ""]
    for gap in c.gaps:
        rows.append("- **"+gap["title"]+"**："+gap["missing"]+"。"+gap["impact"]+"。")
    rows += ["", "本包未包含新 Factory DSL 适配器，也未改变现有元模型、编译器、执行内核或前端。即使数据校验通过，上述执行要求仍待实现及实际验收。",
             "", "来源范围见 [sources.json](../../sources.json)；全部工程数值均为本案例合成假设，不能作为真实生产批准参数。", ""]
    return "\n".join(rows).encode("utf-8")


def render():
    files={}
    catalog=[]
    oracles=all_oracles()
    for c in all_cases():
        base="v1/"+c.slug+"/"
        profiles=[]
        for product in [o for o in c.objects if o["type"]=="item" and o["kind"]=="finish"]:
            quantity={"A":1,"B":4,"C":1,"D":1,"E":1,"F":20}[c.code]
            net=c.material_requirements(product["id"],quantity)
            auxiliary=[dict(row) for row in c.auxiliary_materials]
            if product["id"]=="C-P":
                auxiliary.extend([dict(item_ref="C-wire-green",quantity=100,unit="mm",purpose="T5 首件破坏试样"),
                                  dict(item_ref="C-T5",quantity=1,unit="piece",purpose="T5 首件破坏试样")])
            procurement=dict(net)
            for row in auxiliary:procurement[row["item_ref"]]=procurement.get(row["item_ref"],0)+row["quantity"]
            deliveries=[]
            for n,(uid,amount) in enumerate(sorted(procurement.items()),1):
                if getattr(amount,"denominator",1)!=1:raise ValueError("fractional variant procurement: "+uid)
                deliveries.append(dict(id=product["id"]+"-delivery-%03d"%n,item_ref=uid,quantity=int(amount),unit=c.index[uid]["unit"],
                                       external_lot=product["id"]+"-SUP-%03d"%n,arrival_s=0,receipt_intent="receive-as-quarantine",
                                       supplier=c.ref("person-supplier"),manufactured_at_s=-86400,
                                       source_package=dict(id=product["id"]+"-PKG-%03d"%n,kind="spool" if c.code=="C" and "-wire-" in uid else "container",quantity=int(amount),unit=c.index[uid]["unit"],sealed_at_arrival=True),
                                       quality_plan_ref=c.ref("iqc-"+uid[len(c.code)+1:])))
                if "material_grade" in c.index[uid]:deliveries[-1]["material_heat"]=product["id"]+"-STEEL-HEAT-%03d"%n
                if (c.code=="B" and uid.rsplit("-",1)[-1] in ("mcu","transceiver","driver","protection","r10k","r1k","c100n","c10u")) or (c.code=="C" and uid.rsplit("-",1)[-1] in ("T1","T2","T3","T4","T5")):
                    deliveries[-1]["source_package"]["kind"]="reel"
            profile=dict(id=product["id"]+"-profile",initial_state=c.inputs["initial_state"],
                         demand=dict(id=product["id"]+"-profile-demand",product_ref=product["id"],quantity=quantity,unit=product["unit"],earliest_s=0,due_s=c.due_s),
                         deliveries=deliveries,auxiliary_materials=auxiliary,
                         observation_sources="use these profile sources for matching current tasks; no outcome injection",
                         measurement_sources=copy.deepcopy(c.inputs["measurement_sources"]),process_inputs=copy.deepcopy(c.process_inputs),
                         raw_observation_overrides=[],execution_status="not-run")
            if c.code=="A":
                diameter=7496 if product["id"]=="A-L" else 9000 if product["id"]=="A-X" else 7500
                profile["raw_observation_overrides"].append(dict(kind="ball-grade",diameter_um=diameter))
                for source in profile["process_inputs"]:
                    if source["kind"]=="ball-group-observation":source.update(diameter_um=diameter,item_ref="A-ball-X" if product["id"]=="A-X" else "A-ball-S",group=("X-" if product["id"]=="A-X" else "S-")+str(diameter))
            if c.code=="C":
                profile["sampling_plan_ref"]="C-destructive-samples-option" if product["id"]=="C-P" else "C-destructive-samples"
                if product["id"]=="C-P":
                    sample=next(x for x in profile["process_inputs"] if x["kind"]=="destructive-first-article-observations")
                    sample["plan_ref"]=profile["sampling_plan_ref"]
                    sample["terminal_refs"].append("C-T5");sample["pull_force_N"].append(45)
            if c.code=="F":
                color=product["color"]
                profile["raw_observation_overrides"]=[dict(kind="formula-and-viscosity",formula_ref=c.ref("formula-"+color),before_mPa_s=1600,after_mPa_s=1250,requested_water_addition_g=1000)]
                for source in profile["measurement_sources"]:
                    if source["characteristic_ref"]=="F-qc-"+color+"-viscosity":source["values"]=[1600]
                for source in profile["process_inputs"]:
                    if "formula_ref" in source:source["formula_ref"]=c.ref("formula-"+color)
            profiles.append(profile)
        c.inputs["variant_profiles"]=profiles
        for s in c.scenarios:
            s["staging_contract"]={
                "start":"empty-initial-state",
                "preconditions":"instantiate definitions, receive and inspect necessary material, release authorized work and reach the relevant current task through the kernel",
                "binding":"scenario symbols identify selected objects within this isolated fixture; bind them to actually created identities",
                "stimulus":"submit only the stated intent, observation, delivery or fault at its applicable task; no wall-clock business script",
                "scope":"assertions cover the named subcase; unrelated baseline objects must not satisfy its evidence",
                "missing_adapter":"BLOCKED, never substitute prewritten dispatch, consumption or quality decisions",
            }
        files[base+"engineering.json"]=encoded(c.engineering)
        files[base+"inputs.json"]=encoded(c.inputs)
        files[base+"expectations.json"]=encoded(oracles[c.code])
        rows=[]
        for rule in c.constraints:
            scenarios=[s for s in c.scenarios if rule["id"] in s["constraint_refs"]]
            rows.append(dict(constraint_id=rule["id"],requirement=rule["rule"],object_refs=rule["applies_to_refs"],
                             scenario_ids=[s["id"] for s in scenarios],oracle_ids=[s["oracle_id"] for s in scenarios],
                             gap_ids=[g["id"] for g in c.gaps if rule["id"] in g["constraint_refs"]],
                             runtime_acceptance="not-executed"))
        files[base+"coverage.json"]=encoded(dict(format="o2mes-requirement-coverage/1",case_id=c.code,requirements=rows))
        files[base+"platform-gaps.json"]=encoded(dict(
            format="o2mes-platform-gap-review/1",case_id=c.code,
            review_basis="inspected working-tree definitions and execution paths; no case run, no universal absence proof",
            existing_concepts="PPR, route, material, resource, quality, genealogy and fulfillment have platform counterparts; that is not evidence these complete cases execute",
            adapter_status="not-implemented",findings=c.gaps,
            required_adapter_contract=["map into the one Factory metamodel and IR","diagnose unsupported semantics without dropping data",
                                       "bind external inputs through existing authenticated gateways","collect current-attempt facts for independent assertions"],
            result_policy="unsupported, blocked, unverified and failed stay distinct; none count as passed"))
        files[base+"README.md"]=case_readme(c)
        catalog.append(dict(case_id=c.code,path="v1/"+c.slug,title=c.title,
                            objects=len(c.objects),relations=len(c.relations),constraints=len(c.constraints),
                            routes=sum(o["type"]=="route" for o in c.objects),steps=sum(o["type"]=="process_step" for o in c.objects),
                            variants=sum(o["type"]=="item" and o["kind"]=="finish" for o in c.objects),
                            scenarios=len(c.scenarios),assertions=sum(len(x["assertions"]) for x in oracles[c.code]["scenarios"]),
                            platform_execution="not-run"))
    files["catalog.json"]=encoded(dict(format="o2mes-reference-catalog/1",version="1.0.0",cases=catalog))
    return files


def manifest(root, files):
    paths={str(p.relative_to(root)) for pattern in ("*.py","authoring/*.py","contracts/*","README.md","sources.json","requirements.json","platform-review.json") for p in root.glob(pattern) if p.is_file()}
    hashes={path:hashlib.sha256(data).hexdigest() for path,data in files.items()}
    for path in sorted(paths):
        hashes[path]=hashlib.sha256((root/path).read_bytes()).hexdigest()
    return encoded(dict(format="o2mes-reference-integrity/1",algorithm="sha256",scope="authored sources, contracts, documentation and generated snapshot; reports are excluded",files=dict(sorted(hashes.items()))))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write",action="store_true",help="write only this package's known generated paths")
    parser.add_argument("--output",type=Path,default=ROOT,help="snapshot destination; authored files remain in this package")
    args=parser.parse_args()
    files=render()
    files["manifest.json"]=manifest(ROOT,files)
    if args.write:
        for relative,data in files.items():
            destination=args.output/relative
            destination.parent.mkdir(parents=True,exist_ok=True)
            destination.write_bytes(data)
        print(json.dumps({"generated_files":len(files),"output":str(args.output)},ensure_ascii=False))
        return 0
    differences=[path for path,data in files.items() if not (args.output/path).is_file() or (args.output/path).read_bytes()!=data]
    print(json.dumps({"deterministic_snapshot":"PASS" if not differences else "FAIL","differences":differences},ensure_ascii=False))
    return 1 if differences else 0


if __name__=="__main__":
    raise SystemExit(main())
