"""Synthetic engineering source records. No MES execution or state transitions."""
from fractions import Fraction


class Case:
    def __init__(self, code, slug, title, boundary, sources):
        self.code, self.slug, self.title = code, slug, title
        self.objects, self.relations, self.constraints, self.scenarios, self.gaps = [], [], [], [], []
        self.index = {}
        self.boundary, self.sources = boundary, sources
        self.main, self.quantity = None, None
        self.auxiliary_materials, self.process_inputs = [], []
        self.add("factory", "factory", title, boundary=boundary)
        self.add("calendar", "calendar", "合成日历：每日一班八小时", period_s=86400,
                 intervals_s=[[0, 28800]], epoch="relative-zero", horizon_s=864000)
        self.add("calendar", "continuous", "连续设备日历", period_s=86400,
                 intervals_s=[[0, 86400]], epoch="relative-zero", horizon_s=864000)
        for code, name in [("quarantine", "来料待检"), ("raw", "合格物料库"),
                           ("wip", "在制缓冲"), ("held", "隔离区"), ("finished", "成品待收"),
                           ("scrap", "报废与废弃物"), ("toolroom", "工装量具间")]:
            self.place(code, name, "store")
        roles = [("engineer", "制造工程师"), ("planner", "生产计划员"), ("leader", "班组长"),
                 ("operator", "操作员"), ("inspector", "检验员"), ("reviewer", "独立质量复核员"),
                 ("warehouse", "仓管员"), ("maintenance", "设备与计量员"),
                 ("logistics", "物流员"), ("supplier", "外部供应方"), ("analyst", "分析员")]
        for code, name in roles:
            self.add("role", "role-" + code, name, read_scope="assigned-domain",
                     permission_source="authenticated-gateway; role label is not authorization")
            self.add("person", "person-" + code, "合成人员·" + name,
                     role_refs=[self.ref("role-" + code)], calendar_ref=self.ref("calendar"))
            self.add("qualification", "qualification-" + code, name + "测试资格",
                     person_ref=self.ref("person-" + code), role_ref=self.ref("role-" + code),
                     valid_from_s=0, valid_until_s=864000, revision=1)
        self.resource("receipt", "收料点数与标识工位", "machine", "raw")
        self.resource("incoming-gauge", "来料检查仪", "gauge", "quarantine")
        self.resource("packing", "包装与交付工位", "machine", "finished")
        self.resource("cart", "共享配送车", "transport", "wip")
        self.add("interface", "erp-interface", "需求与收货回执接口", direction="bidirectional",
                 input_fields=["request_id", "external_order", "product", "quantity", "unit", "due_s", "revision"],
                 receipt_fields=["request_id", "received_at_s", "external_reference"],
                 rule="回执不代替制造实收；重复 request_id 不产生第二次业务效果")
        self.add("interface", "device-interface", "设备与量测输入接口", direction="inbound",
                 input_fields=["device_id", "epoch", "request_id", "piece_or_lot", "step", "attempt", "program_revision", "metric", "value", "unit", "observed_at_s"],
                 rule="原始观察可为不合格；是否接受、消耗、放行由受信执行裁决")
        self.add("interface", "station-interface", "鉴权岗位意图接口", direction="bidirectional",
                 input_fields=["request_id", "actor", "object", "attempt", "prior_evidence", "intent", "values"],
                 rule="拒绝不改变制造状态；未知结果查原请求，禁止新号盲重试")
        self.common_constraints()
        self.business_workflows()

    def ref(self, code):
        return code if code.startswith(self.code + "-") else self.code + "-" + code

    def add(self, object_type, code, label, **fields):
        uid = self.ref(code)
        if uid in self.index:
            raise ValueError("duplicate source object " + uid)
        row = dict(id=uid, type=object_type, label=label, revision=1, provenance="synthetic-engineering")
        row.update(fields)
        self.objects.append(row)
        self.index[uid] = row
        return uid

    def place(self, code, name=None, kind="shop"):
        uid = self.ref("place-"+code)
        if uid not in self.index:
            self.add("place", "place-"+code, name or code, kind=kind, parent_ref=self.ref("factory"))
        return uid

    def resource(self, code, name, kind="machine", place="shop", capacity=1, calendar="calendar"):
        location = self.place(place)
        cap = "cap-" + code
        self.add("capability", cap, name + "能力", resource_kind=kind)
        uid = self.add("resource", code, name, kind=kind, place_ref=location,
                       capability_refs=[self.ref(cap)], capacity=capacity, capacity_unit="piece",
                       calendar_ref=self.ref(calendar), serial="SYNTHETIC-" + self.ref(code),
                       exclusive=True)
        if kind in ("machine", "transport", "tool", "fixture"):
            self.add("maintenance_plan", "pm-" + code, name + "维护计划", resource_ref=uid,
                     interval_s=604800, maximum_cycles=10000, technician_role_ref=self.ref("role-maintenance"),
                     verifier_role_ref=self.ref("role-reviewer"),
                     checks=["状态与磨损检查", "执行修复并保留原故障", "独立验收后恢复资格"])
        if kind == "gauge":
            self.add("calibration_plan", "cal-" + code, name + "校准计划", resource_ref=uid,
                     interval_s=86400, technician_role_ref=self.ref("role-maintenance"),
                     verifier_role_ref=self.ref("role-reviewer"),
                     points=[dict(point="ZERO", nominal=0, tolerance=1, unit="count"),
                             dict(point="SPAN", nominal=100, tolerance=1, unit="count")],
                     boundary="归一化校准器测试读数；不是物理仪器计量规程")
        return uid

    def item(self, code, label, kind="buy", unit="piece", **attrs):
        identity = attrs.pop("identity", "lot" if kind == "buy" else "lot-and-piece")
        uid = self.add("item", code, label, kind=kind, unit=unit,
                       store_ref=self.place("raw" if kind == "buy" else "finished" if kind == "finish" else "wip"),
                       identity=identity, **attrs)
        self.add("drawing", "drawing-" + code, label + "资料定义", item_ref=uid,
                 specification=attrs or {"description": label}, approval="synthetic-reference-only")
        if kind == "buy":
            self.add("incoming_plan", "iqc-" + code, label + "来料检验", item_ref=uid,
                     inspector_role_ref=self.ref("role-inspector"), reviewer_role_ref=self.ref("role-reviewer"),
                     gauge_ref=self.ref("incoming-gauge"), sample_count=1,
                     checks=[{"feature": "identity", "method": "label-and-source-document", "required": True},
                             {"feature": "package-defects", "unit": "count", "lower": 0, "upper": 0}],
                     release_requires=["all-required-evidence", "independent-review", "no-active-hold"])
        return uid

    def route(self, code, item, steps, output_quantity=1):
        route = self.add("route", "route-" + code, code + "制造路线", output_item_ref=self.ref(item),
                         output_quantity=output_quantity, output_unit=self.index[self.ref(item)]["unit"])
        previous = []
        for step_code, label, resource, kind, duration in steps:
            role = "inspector" if kind in ("inspect", "test") else "warehouse" if kind in ("receive", "pack") else "operator"
            sid = self.ref(code + "." + step_code)
            resource_id = self.ref(resource)
            iid = self.add("instruction", "wi-" + code + "." + step_code, label + "作业指导",
                           content=["核对在制身份、图纸与工艺版次、人员和资源资格", label,
                                    "记录实际来源、原始读数或交接凭据；异常转独立处置"],
                           acknowledgment="before-and-after", owner_role_ref=self.ref("role-engineer"))
            self.add("process_step", code + "." + step_code, label, route_ref=route, kind=kind,
                     resource_requirements=[dict(capability_ref=self.ref("cap-" + resource),
                                                 eligible_resource_refs=[resource_id], quantity=1)],
                     place_ref=self.index[resource_id]["place_ref"], role_ref=self.ref("role-" + role),
                     predecessor_refs=list(previous), instruction_ref=iid,
                     timing=dict(setup_s=120, cycle_s=duration, basis="batch" if kind in ("heat", "mix", "cure") else "piece"),
                     transfer=dict(identity="explicit-lot-or-piece", receiving_role_ref=self.ref("role-" + role),
                                   capacity=20 if kind not in ("heat", "mix") else 60),
                     material_line_refs=[], quality_refs=[], parameters=[])
            previous = [sid]
        return route

    def bom(self, parent, child, qty, step, purpose="component", per=1):
        uid = self.ref("mbom-%04d" % (len(self.relations) + 1))
        row = dict(id=uid, type="mbom", parent_ref=self.ref(parent), child_ref=self.ref(child),
                   quantity=qty, per=per, unit=self.index[self.ref(child)]["unit"],
                   consume_step_ref=self.ref(step), purpose=purpose, revision=1)
        self.relations.append(row)
        self.index[self.ref(step)]["material_line_refs"].append(uid)
        if purpose == "component":
            self.relations.append(dict(id=uid.replace("mbom", "ebom"), type="ebom",
                                       parent_ref=self.ref(parent), child_ref=self.ref(child),
                                       quantity=qty, per=per, unit=row["unit"], revision=1, mbom_line_ref=uid))
        return uid

    def relation(self, code, kind, **fields):
        self.relations.append(dict(id=self.ref(code), type=kind, **fields))

    def spec(self, code, label, step, gauge, unit, lower, upper, method="逐件实测", sample=1):
        uid = self.add("quality_characteristic", "qc-" + code, label, step_ref=self.ref(step),
                       gauge_ref=self.ref(gauge), unit=unit, lower=lower, upper=upper,
                       method=method, sample_count=sample, mode="all" if sample == 1 else "sample",
                       conditions={"temperature_mC": 20000, "evidence": "raw-value-and-condition-record"},
                       correction="append-superseding-evidence; preserve-original", inspector_role_ref=self.ref("role-inspector"))
        self.index[self.ref(step)]["quality_refs"].append(uid)
        return uid

    def constraint(self, code, title, rule, refs=None, layer="runtime", parameters=None):
        uid = self.ref("rule-" + code)
        self.constraints.append(dict(id=uid, label=title, rule=rule, enforcement=layer,
                                     applies_to_refs=[self.ref(x) for x in (refs or ["factory"])],
                                     owner_role_ref=self.ref("role-engineer"), parameters=parameters or {},
                                     requirement_status="required", acceptance="pending-execution"))
        return uid

    def scenario(self, code, title, rules, inputs, kind="negative", baseline="clean", setup=None):
        self.scenarios.append(dict(id=self.ref(code), title=title, category=kind, baseline=baseline,
                                   constraint_refs=[self.ref("rule-" + r) for r in rules],
                                   setup=setup or [], inputs=inputs,
                                   execution_status="not-run", oracle_id=self.ref("expected-" + code)))

    def gap(self, code, title, rules, missing, evidence, impact):
        self.gaps.append(dict(id=self.ref("gap-" + code), title=title,
                              constraint_refs=[self.ref("rule-" + r) for r in rules],
                              status="unsupported-or-unverified", missing=missing,
                              evidence=evidence, impact=impact, disposition="retain-requirement",
                              execution="not-run"))

    def common_constraints(self):
        for code, title, rule, layer in [
            ("definition", "工程独立建模", "无订单、运行、布局和制造单元仍可建立完整工程；缺引用必须定位拒绝", "static"),
            ("material", "来源与实耗守恒", "来料量=在库+备料未耗+实耗+退供+有凭据损耗；上层不重复展开已装下层", "runtime"),
            ("quality", "有效量测与独立放行", "规范、单位、量具、测量条件和访问轮次匹配；原始失败与更正均保留", "runtime"),
            ("resources", "资源与资格", "占用不超容量；同时验证设备、工装、人员日历和资格；换型需重做适用首件", "runtime"),
            ("planning", "计划不写现场", "同一需求和已声明输入比较交期、在制和等待；候选不得创建制造事件或占用现场库存", "runtime"),
            ("authorization", "读写范围与岗位独立性", "预览不授权，汇总不下发明细；检验人不得自批，维修人与复机验收人独立", "runtime"),
            ("atomicity", "重复与部分失败", "同一请求重送效果至多一次；明确拒绝前后制造账相同；结果未知查原请求", "runtime"),
            ("rework", "返工轮次", "原耗不重复扣减，追加实耗独立记录；拆换、返工后旧质量证据不能放行新轮次", "runtime"),
            ("history", "历史版本与重放", "按原制品、窗口、运行和完整事务查询；新草稿不重解释旧事实，回放不发设备命令", "runtime"),
            ("receipt", "实收对账", "质量放行、包装、仓管实收、工单对账与外部回执分别留证；缺量不得全额关单", "runtime"),
            ("calibration", "校准与影响追溯", "有效量具取证；发现失准按可信校准以来实际关联调查，不将可疑范围判为全部不合格", "runtime"),
            ("analysis", "独立分析入口", "从质量或交付问题定位授权原始依据，定义分母和时间窗；改进成为新工程或计划提案", "review")]:
            self.constraint(code, title, rule, layer=layer)

    def business_workflows(self):
        definitions = [
            ("engineering", "制造方法与版本发布", [("define", "engineer", "建对象、关系、工艺与规范", "definition"),
                ("review", "reviewer", "核对变更及独立验证依据", "authorization"),
                ("activate", "leader", "受控启用工程制品及窗口", "history")]),
            ("planning", "需求与方案比选", [("demand", "planner", "核对需求数量、配置和交期", "planning"),
                ("compare", "planner", "比较资源、物料和交付方案", "resources"),
                ("release", "leader", "核适用制品后释放计划", "planning")]),
            ("incoming", "到货检验放行", [("receive", "warehouse", "实点到货并登记原批", "material"),
                ("measure", "inspector", "按来料计划提交原始检查", "quality"),
                ("release", "reviewer", "独立放行或隔离", "authorization")]),
            ("fulfillment", "制造履约与实收", [("admit", "planner", "核齐套、路线、版本与授权", "material"),
                ("deliver", "warehouse", "备料与实际交接", "material"),
                ("perform", "operator", "按实际派工核身份、程序、开工与报工", "resources"),
                ("inspect", "inspector", "检验本轮实际产出", "quality"),
                ("receive", "warehouse", "实点合格成品并入库", "receipt"),
                ("reconcile", "planner", "核清在制、损耗、未决事项与实收", "receipt")]),
            ("nonconformance", "质量与返工", [("hold", "inspector", "保留原始失败并隔离相关对象", "quality"),
                ("propose", "engineer", "核修复可行性及追加用料", "rework"),
                ("review", "reviewer", "独立批准返工、报废或有条件处置", "authorization"),
                ("repair", "operator", "执行获准返工、拆换及实耗", "rework"),
                ("recheck", "inspector", "新轮次复检并保留旧证据", "quality")]),
            ("maintenance", "设备维修与计量", [("stop", "maintenance", "冻结设备资格并登记影响", "resources"),
                ("service", "maintenance", "实修或校准并记录前后读数", "calibration"),
                ("verify", "reviewer", "独立验收设备，产品影响另行结案", "authorization")]),
            ("analysis", "问题调查与改进", [("question", "analyst", "明确问题、对象、时点和指标口径", "analysis"),
                ("trace", "analyst", "沿原始身份和授权范围取证", "history"),
                ("feedback", "engineer", "提交新版方法或计划提案", "planning")])]
        for code, label, nodes in definitions:
            wid = self.add("workflow", "flow-" + code, label, purpose="business-reference-not-executable-state-machine")
            for i, (key, role, action, rule) in enumerate(nodes):
                self.add("business_step", "flow-" + code + "." + key, action, workflow_ref=wid,
                         role_ref=self.ref("role-" + role), constraint_refs=[self.ref("rule-" + rule)],
                         predecessor_refs=[] if i == 0 else [self.ref("flow-" + code + "." + nodes[i-1][0])],
                         input_contract=["object_identity", "applicable_revision", "latest_evidence", "actor_qualification"],
                         output_contract=["request_receipt", "actual_evidence_reference"],
                         rejection_invariant="manufacturing-state-and-events-unchanged")
        for code, name, formula in [("fpy", "首次合格率", "首次检验通过件数/首次受检件数；返工通过不改写分子"),
                                    ("delivery", "按期实收率", "截止交期已实收合格数量/原需求数量，按配置与订单分组"),
                                    ("yield", "实际收率", "实际合格产出/按明确单位折算的实际投入，损耗与在制单列"),
                                    ("wip", "在制峰值", "给定运行时间窗的实际在制数量峰值；不混单位")]:
            self.add("metric", "metric-" + code, name, formula=formula, owner_role_ref=self.ref("role-analyst"),
                     required_evidence=["run", "release", "transaction", "time_window", "unit", "population"])

    def baseline(self, main, quantity, due_s):
        self.main, self.quantity = self.ref(main), quantity
        self.due_s = due_s

    def auxiliary(self, item, quantity, purpose):
        self.auxiliary_materials.append(dict(item_ref=self.ref(item), quantity=quantity,
                                             unit=self.index[self.ref(item)]["unit"], purpose=purpose))

    def require_resource(self, step, resource):
        self.index[self.ref(step)]["resource_requirements"].append(
            dict(capability_ref=self.ref("cap-" + resource), eligible_resource_refs=[self.ref(resource)], quantity=1))

    def common_scenarios(self):
        self.scenario("G00", "零库存到实收的正常闭环", ["material", "quality", "receipt", "resources"],
                      {"use": "all-baseline-deliveries-demands-and-raw-observation-sources"}, "positive")
        self.scenario("G01", "无订单建模与缺引用定位", ["definition"],
                      {"demands": [], "edits": [{"operation": "remove-reference-target", "target": self.main}],
                       "views": ["tree", "canvas", "source", "inspector"]}, "engineering")
        self.scenario("G02", "两方案比较不改变现场", ["planning", "analysis"],
                      {"strategies": ["earliest-due-first", "same-configuration-first"],
                       "demand_snapshot": "baseline", "release_to_production": False}, "planning")
        self.scenario("G03", "待检物料提前使用", ["material", "quality"],
                      {"request": "consume-before-incoming-review", "source": "first-baseline-delivery"},
                      setup=["从零接收首批物料为待检，尚未提交独立放行"])
        self.scenario("G04", "两工单争用资源与资格到期", ["resources"],
                      {"duplicate_demand": {"new_id": self.ref("demand-002"), "quantity": 1},
                       "qualification_window_s": [0, 100], "start_request_at_s": 100,
                       "competing_resource": "first-required-exclusive-resource"})
        self.scenario("G05", "检验人与批准人相同", ["authorization", "quality"],
                      {"measure_actor_ref": self.ref("person-inspector"),
                       "review_actor_ref": self.ref("person-inspector"), "intent": "release-material"})
        self.scenario("G06", "同请求重复和最后一步失败", ["atomicity", "material"],
                      {"request_id": self.ref("duplicate-request"), "delivery": "first-baseline-delivery",
                       "repeat_count": 2, "separate_failure_case": {"fail_at": "last-validation-before-commit"}})
        self.scenario("G07", "返工后复用旧轮次读数", ["rework", "quality"],
                      {"inspection_rounds": [1, 2], "submitted_round": 1, "current_round": 2,
                       "additional_material": {"approved": False, "quantity": 1}},
                      setup=["正常输入推进到第一次检验；提交不合格原始读数并按批准路线返工，取得第二轮待检"])
        self.scenario("G08", "维修自验与校准失准追溯", ["calibration", "authorization"],
                      {"technician_ref": self.ref("person-maintenance"), "verifier_ref": self.ref("person-maintenance"),
                       "calibration_raw": {"point": "SPAN", "found": 105, "left": 100, "unit": "count"},
                       "comparison_gauge": "different-physical-device-same-type"})
        self.scenario("G09", "提交结果未知与恢复重放", ["atomicity", "history"],
                      {"request_id": self.ref("uncertain-request"), "disconnect": "after-commit-before-receipt",
                       "restart": True, "lookup_original_request": True, "replay_device_io": False}, "recovery")
        self.scenario("G10", "新版生效后追旧件", ["history", "analysis"],
                      {"engineering_revisions": [1, 2], "historical_query_revision": 1,
                       "changed_field": "quality-upper-bound", "read_at": "complete-transaction-boundary"}, "history")
        self.scenario("G11", "成品少收与外部回执延迟", ["receipt", "material"],
                      {"demand_quantity": self.quantity, "physical_receipt_quantity": max(0, self.quantity - 1),
                       "external_ack": "delayed", "intent": "close-full-demand"})
        self.scenario("G12", "从独立问题取证与汇总越权", ["analysis", "authorization"],
                      {"entry": "quality-problem", "job_number_supplied": False, "role_scope": "summary-only",
                       "requested_data": ["aggregate-count", "raw-measurements", "other-factory-detail"]}, "analysis")
        self.scenario("G13", "全部产品变体独立工程检查", ["definition", "planning"],
                      {"product_refs": [o["id"] for o in self.objects if o["type"] == "item" and o["kind"] == "finish"],
                       "check": ["material-lines", "route", "quality-specification", "configuration-compatibility"]}, "engineering")

    def material_requirements(self, item, quantity):
        totals = {}
        def visit(uid, n):
            obj = self.index[uid]
            if obj["kind"] == "buy":
                totals[uid] = totals.get(uid, Fraction()) + n
                return
            for row in self.relations:
                if row["type"] == "mbom" and row["parent_ref"] == uid:
                    visit(row["child_ref"], n * Fraction(row["quantity"], row["per"]))
        visit(item, Fraction(quantity))
        return totals

    def finish(self):
        from enrichment import enrich
        enrich(self)
        for step in list(self.objects):
            if step["type"] == "process_step" and step["kind"] in ("inspect", "test") and not step["quality_refs"]:
                asset = step["resource_requirements"][0]["eligible_resource_refs"][0]
                gauge = asset if self.index[asset]["kind"] == "gauge" else self.ref("incoming-gauge")
                key = step["id"][len(self.code)+1:]
                self.spec(key + "-defects", step["label"] + "缺陷数", key, gauge, "count", 0, 0,
                          method="按该工步指导核对全部声明检查项，记录缺陷数和原始项明细")
        self.common_scenarios()
        supplies = []
        procurement = self.material_requirements(self.main, self.quantity)
        for extra in self.auxiliary_materials:
            procurement[extra["item_ref"]] = procurement.get(extra["item_ref"], Fraction()) + extra["quantity"]
        for i, (uid, qty) in enumerate(sorted(procurement.items()), 1):
            if qty.denominator != 1:
                raise ValueError("nonintegral baseline procurement " + uid + " " + str(qty))
            supplies.append(dict(id=self.ref("delivery-%03d" % i), item_ref=uid, quantity=qty.numerator,
                                 unit=self.index[uid]["unit"], external_lot=self.ref("SUP-%03d" % i),
                                 supplier=self.ref("person-supplier"), arrival_s=0,
                                 receipt_intent="receive-as-quarantine", quality_plan_ref=self.ref("iqc-" + uid[len(self.code)+1:])))
            delivery=supplies[-1]
            item=self.index[uid]
            carrier="spool" if self.code=="C" and "-wire-" in uid else "reel" if (self.code=="B" and "manufacturer_part" in item and uid.rsplit("-",1)[-1] not in ("panel","bottom","cover","screw","label","box")) or (self.code=="C" and uid.rsplit("-",1)[-1] in ("T1","T2","T3","T4","T5")) else "container"
            delivery["source_package"]=dict(id=self.ref("PKG-%03d"%i),kind=carrier,quantity=qty.numerator,unit=item["unit"],sealed_at_arrival=True)
            delivery["manufactured_at_s"]=-86400
            if "material_grade" in item:
                delivery["material_heat"]=self.ref("STEEL-HEAT-%03d"%i)
        samples = []
        for obj in self.objects:
            if obj["type"] == "quality_characteristic":
                samples.append(dict(characteristic_ref=obj["id"], step_ref=obj["step_ref"],
                                    gauge_ref=obj["gauge_ref"], unit=obj["unit"],
                                    values=[(obj["lower"] + obj["upper"]) // 2],
                                    repeat="for-each-requested-sample", conditions=obj["conditions"],
                                    attempt="bind-current-request; never-copy-prior-reading"))
        if self.code == "F":
            for sample in samples:
                if sample["characteristic_ref"] == "F-qc-White-viscosity":
                    sample["values"] = [1600]
                    sample["note"] = "normal baseline intentionally requires approved adjustment and a fresh recheck"
        self.inputs = dict(format="o2mes-reference-inputs/1", case_id=self.code,
                           initial_state=dict(time_s=0, inventory=[], wip=[], orders=[], reservations=[], manufacturing_events=[]),
                           deliveries=supplies,
                           auxiliary_materials=self.auxiliary_materials,
                           process_inputs=self.process_inputs,
                           demands=[dict(id=self.ref("demand-001"), product_ref=self.main, quantity=self.quantity,
                                         unit=self.index[self.main]["unit"], earliest_s=0, due_s=self.due_s, priority=50)],
                           measurement_sources=samples,
                           resource_observations=dict(
                               trigger="only-at-current-qualification-calibration-or-setup-task",
                               calibration_points=[dict(point="ZERO",found=0,left=0,unit="count"),dict(point="SPAN",found=100,left=100,unit="count")],
                               program_echo="echo the requested program identity and revision from the bound device",
                               condition_observation="no-fault-found",maintenance_observation="declared-checks-completed",
                               boundary="observations do not grant qualification; independent acceptance is still required"),
                           actor_intents=[dict(role_ref=self.ref("role-" + x),
                                               trigger="only-when-authorized-current-task-is-present",
                                               action=action) for x, action in [
                               ("warehouse", "实点收到来源批，按请求配送和实收；不提交质量通过结果"),
                               ("inspector", "取得所需原始读数；不替独立复核者批准"),
                               ("reviewer", "核完整证据后提交独立处置意图"),
                               ("leader", "对核准计划提交释放意图"),
                               ("engineer", "提交获准工程及异常修复提案；不直接改制造事实"),
                               ("maintenance", "实际维护与校准取证，申请独立资格验收"),
                               ("logistics", "按当前请求实点装载、到站交接；送达不冒充耗用"),
                               ("operator", "核当前对象身份、程序与资料，提交开工、实耗、报工和转序意图"),
                               ("planner", "准入、追加申请与实收对账意图；缺条件保持受阻")]],
                           device_sources=dict(mode="synthetic-observations-on-request", readiness="not-connected",
                                               prohibits=["inject-dispatch", "inject-consumption", "inject-release", "inject-manufacturing-events"]),
                           scenarios=self.scenarios)
        self.engineering = dict(format="o2mes-manufacturing-reference/1", case_id=self.code,
                                title=self.title, revision=1, boundary=self.boundary, source_ids=self.sources,
                                provenance=dict(all_numeric_parameters="synthetic-test-assumptions", random_generation=False,
                                                factory_approved_materials=False, runtime_facts_included=False),
                                objects=self.objects, relations=self.relations, constraints=self.constraints)
        return self

