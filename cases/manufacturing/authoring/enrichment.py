"""Explicit engineering controls, business handovers, and fixture-only assumptions."""
from itertools import combinations


CONTROLS = {
    "A": {
        "forge": {"workpiece_temperature_mC": 1050000, "die_revision": 1},
        "anneal": {"setpoint_mC": 780000, "hold_s": 3600, "cooling": "controlled-furnace"},
        "quench": {"setpoint_mC": 840000, "hold_s": 1800, "medium": "SYN-QUENCH-OIL", "curve_interval_s": 60},
        "temper": {"setpoint_mC": 170000, "hold_s": 2400, "curve_interval_s": 60},
        "grind-groove": {"maximum_removal_per_pass_um": 5, "minimum_remaining_allowance_um": 5},
        "superfinish": {"target_Ra_nm": 120, "qualified_tool_revision": 1},
        "grease": {"dose_tolerance_mg": 50},
    },
    "B": {
        "print-a": {"stencil_thickness_um": 120, "squeegee_speed_mm_per_s": 50},
        "print-b": {"stencil_thickness_um": 120, "squeegee_speed_mm_per_s": 50},
        "reflow-a": {"zone_setpoints_mC": [150000,180000,220000,245000,220000], "time_above_217C_s": 60},
        "reflow-b": {"zone_setpoints_mC": [150000,180000,220000,245000,220000], "time_above_217C_s": 60},
        "coat": {"dry_film_um": [30,70], "connector_mask_required": True},
        "cure": {"setpoint_mC": 80000, "hold_s": 1800},
        "torque": {"point_count": 4, "torque_mNm": [800,1200]},
    },
    "C": {
        "cut": {"length_tolerance_mm": 2},
        "strip": {"strip_length_um": 3500, "tolerance_um": 200, "broken_strands_allowed": 0},
        "crimp": {"crimp_height_um": [1400,1500], "minimum_pull_N": 40},
        "splice": {"approved_joint_program": "SYN-SPLICE-1", "bare_conductor_exposed_after_insulation": False},
        "electrical": {"maximum_resistance_mOhm": 500, "minimum_isolation_kOhm": 1000, "all_endpoint_pairs": True},
    },
    "D": {
        "hob": {"normal_module_um": 2000, "helix_angle_mdeg": 15000, "pressure_angle_mdeg": 20000},
        "external": {"supplier_recipe": "SYN-CARBURIZE-1", "effective_depth_um": [600,900], "surface_HRC_x10": [580,640]},
        "adjust": {"residual_endplay_um": [50,100], "record_actual_shim_stack": True},
        "no-load": {"input_speed_rpm": 1500, "load_Nm": 0, "minimum_duration_s": 600},
        "load": {"input_speed_rpm": 1500, "load_Nm": 100, "minimum_duration_s": 900, "curve_interval_s": 10},
        "leak": {"ambient_mC": 20000, "maximum_temperature_rise_mK": 40000, "maximum_noise_dBA_x10": 800, "allowed_visible_leaks": 0},
    },
    "E": {
        "weld": {"qualified_weld_program": "SYN-WELD-1", "every_declared_point_required": True},
        "bake1": {"setpoint_mC": 170000, "hold_s": 1800, "curve_interval_s": 60},
        "bake2": {"setpoint_mC": 140000, "hold_s": 1800, "curve_interval_s": 60},
        "grade": {"cell_voltage_mV": [3500,3600], "maximum_group_spread_mV": 20, "maximum_capacity_spread_permille": 20},
        "tighten": {"torque_mNm": [45000,55000], "angle_mdeg": [60000,120000], "point_count": 16},
        "water": {"duration_s": 180, "visible_leak_count": 0},
    },
    "F": {
        "weigh": {"individual_dose_tolerance_g": 100, "scale_zero_required": True},
        "premix": {"speed_rpm": 300, "duration_s": 600},
        "disperse": {"speed_rpm": 1200, "duration_s": 1200, "maximum_temperature_mC": 45000},
        "grind": {"maximum_fineness_um": 30, "maximum_temperature_mC": 45000},
        "blend": {"speed_rpm": 300, "duration_s": 600},
        "adjust": {"maximum_extra_water_g": 2000, "new_sample_required": True},
        "filter": {"nominal_mesh_um": 50, "weigh_retention": True},
        "fill": {"net_mass_g": 5000, "tolerance_g": 10},
    },
}

SPECIAL_WORKFLOWS = {
    "A": [("furnace", "热处理组炉拆批", ["核来源炉批与兼容配方", "逐盘装炉并记录成员", "采集完整热处理曲线", "按实物拆批并核数量", "各输出独立质量处置"]),
          ("selection", "动态选配履约", ["取得圈件和球组有效量测", "计算满足当前产品规范的候选", "原子预占实物并核盘穴", "实装时重核证据和身份", "装后独立游隙检测与释放预占"])],
    "B": [("setup", "换线与物料核对", ["按硬件版核钢网程序与站位", "逐飞达核料盘批号替代资格", "核暴露时钟与首件", "首板独立验收再放量"]),
          ("repair", "单板维修与复测", ["按拼板位置保留缺陷与复判", "批准拆件和追加领料", "按位号记录旧新元件及实耗", "复做受影响 ICT 烧录功能测试", "绑定壳体后整机 EOL"])],
    "C": [("crimp", "逐端压接首件", ["核导线端子模具组合", "领首件试样并计入冲次", "测压接高度和破坏拉脱", "独立首件放行", "批产逐端追溯模具和材料"]),
          ("repair", "连接纠错和协同装配", ["各操作者确认本人端点", "按完整网络辨识错插短路", "批准退针与追加端子", "旧端子退出生产并核新连接", "整网复测后独立放行"])],
    "D": [("outsourcing", "委外与分次回厂", ["按原物料身份登记委外发出", "供应商提供炉次与处理证据", "分次实点回厂并减在外量", "按原批热后独立检验", "合格隔离报废分别对账"]),
          ("assembly", "齐套装调与拆箱", ["核轴系箱体及外购件齐套", "校验齿轮副与配对箱盖", "实测间隙选择垫片", "记录紧固点与实加油量", "按本轮完成空载负载密封试验", "拆箱后评定影响并重新试验"])],
    "E": [("flow", "整车混流与交接", ["核车型配置与车身号", "按容量安排涂装和车身缓存", "提出并接受混流顺序", "物流按容器请求及实点交接", "合装逐件绑定电池电驱", "按点完成拧紧和下线检测"]),
          ("repair", "整车返修与放行", ["隔离原车并保留首次失败", "批准维修任务和拆换物料", "执行修复并更新当前轮次", "评定重测范围及重入线顺序", "完成本轮所需 EOL 后独立放行"])],
    "F": [("batch", "批次称量反馈与分装", ["核配方版次和设备清洁资格", "逐项实称投料并保留原料批", "按实测反馈隔离超差批", "独立批准调整并记录实投", "新样复验后过滤灌装", "核留样损耗余料及实际收率"]),
          ("clean", "换批清洗与设备释放", ["清点余料并结束原批责任", "领清洗物料并占用设备", "记录实际用水和废液", "检查清场与冲洗观察", "独立验收后允许下一批"])],
}


def enrich(c):
    if c.code=="A":
        containers=[]
        for i in range(1,13):
            containers.append(c.add("container_definition","ring-tray-%02d"%i,"空圈件盘 %02d"%i,
                                    place_ref=c.place("wip"),slot_ids=["P%02d"%n for n in range(1,21)],
                                    initial_contents=[],identity_binding="accepted physical handover only"))
        c.add("identity_standard","ring-identity","盘穴件级确权",container_refs=containers,
              source_keys=["steel-heat","machining-lot","furnace-cycle","container-slot","piece-id"],
              transfer_requires=["source-slot-scan","destination-slot-scan","actor","current-attempt"])
        for operation,setpoint,duration in [("anneal",780000,3600),("quench",840000,1800),("temper",170000,2400)]:
            c.process_inputs.append(dict(kind="thermal-curve-observations",operation=operation,unit="mC",
                trigger="when the bound furnace requests observations for the current load",
                samples=[dict(elapsed_s=t,value=setpoint) for t in range(0,duration+1,60)],
                boundary="synthetic already-at-setpoint hold segment; physical heating and cooling qualification remains a separate approved recipe requirement"))
        c.process_inputs.append(dict(kind="ball-group-observation",item_ref=c.ref("ball-S"),group="S-7500",diameter_um=7500,
                                    trigger="incoming grading measurement for the baseline ball lot"))
        for obj in c.objects:
            if obj["type"]=="selection_standard":
                obj["retained_production_requirements"]=["qualified groove geometry model and version","measurement load and temperature correction","contact geometry and uncertainty","independent post-assembly measurement"]
    if c.code=="B":
        parts=["mcu","transceiver","driver","protection","r10k","r1k","c100n","c10u"]
        for part in parts:c.resource("feeder-"+part,part+"专用飞达","fixture","smt")
        for hardware in ("H1","H2"):
            rows=[]
            for part in parts:
                if part=="protection" and hardware=="H1":continue
                rows.append(dict(slot=part,item_ref=c.ref(part),feeder_ref=c.ref("feeder-"+part),
                                 alternate_item_refs=[c.ref("r10k-alt")] if part=="r10k" and hardware=="H1" else [],
                                 reel_identity="bind actual source package at loading",required_interval="from accepted loading through accepted unloading"))
            c.add("feeding_plan","feeding-"+hardware,hardware+"逐槽供料计划",board_item_ref=c.ref("board-"+hardware),rows=rows,
                  machine_refs=[c.ref("mounter"),c.ref("fine")],program_scope=hardware)
        c.process_inputs.append(dict(kind="torque-point-observations",plan_ref=c.ref("torque-plan"),
                                    rows=[dict(point=p,value=1000,unit="mNm",angle_mdeg=90000) for p in ("T1","T3","T2","T4")],
                                    trigger="each requested current fastening point; retain raw record and tool program"))
        c.process_inputs.append(dict(kind="firmware-readback-profiles",profiles=[
            dict(product_ref=c.ref(p),hardware=h,firmware=f,configuration=p) for p,h,f in [("B-Base","H1","FW-1"),("B-Plus","H2","FW-2"),("B-Service","H1","FW-S")]],
            trigger="after current authorized programming request; actual identity and attempt supplied by device binding"))
        replenishment=next(s for s in c.scenarios if s["id"]=="B-S03")["inputs"]
        replenishment["additional_manufacturing_demands"]=[dict(product_ref=c.ref("board-H1"),quantity=4,unit="piece")]
        replenishment["supplemental_delivery_intents"]=[dict(item_ref=uid,quantity=int(qty),unit=c.index[uid]["unit"],
            external_lot="B-S03-EXTRA-"+uid,receipt_intent="receive-as-quarantine")
            for uid,qty in sorted(c.material_requirements(c.ref("board-H1"),4).items())]
    if c.code=="C":
        person=c.add("person","person-operator-2","合成协作操作员",role_refs=[c.ref("role-operator")],calendar_ref=c.ref("calendar"))
        c.add("qualification","qualification-operator-2","协作操作员测试资格",person_ref=person,
              role_ref=c.ref("role-operator"),valid_from_s=0,valid_until_s=7776000)
        standard=c.index[c.ref("destructive-samples")]
        c.add("sampling_plan","destructive-samples-option","含密封支路首件破坏试样",output_disposition="destroyed-not-installable",
              material_quantities=standard["material_quantities"]+[
                  dict(item_ref=c.ref("wire-green"),quantity=100,unit="mm"),dict(item_ref=c.ref("T5"),quantity=1,unit="piece")],
              specimen_count=5,each_wire_length_mm=100,method="主型四种端子再加 T5 单端拉脱，五件试样均退出生产")
        c.process_inputs.append(dict(kind="actor-symbol-binding",bindings={"OP-A":c.ref("person-operator"),"OP-B":person},
                                    boundary="fixture aliases; authorization must still come from the actual gateway"))
        for connector,terminals in [("J1",["T1","T1","T3","T3"]),("J2",["T2","T2"]),("J3",["T4","T4"]),("J4",["T5"])]:
            c.add("connector_definition","connector-"+connector,connector+"插合面孔位",item_ref=c.ref(connector),view="mating-face",
                  cavities=[dict(cavity="%02d"%n,allowed_terminal_refs=[c.ref(t)]) for n,t in enumerate(terminals,1)])
        for network in [o for o in c.objects if o["type"]=="connection_network"]:
            endpoints=sorted(p for net in network["expected_nets"] for p in net)
            same_net={tuple(sorted(pair)) for net in network["expected_nets"] for pair in combinations(net,2)}
            c.process_inputs.append(dict(kind="electrical-pair-observations",network_ref=network["id"],unit="mOhm",
                rows=[dict(endpoints=list(pair),raw_value=200 if pair in same_net else 2000000000) for pair in combinations(endpoints,2)],
                trigger="for the current complete harness test request; observations alone do not decide pass/fail"))
        repair=next(s for s in c.scenarios if s["id"]=="C-S08")["inputs"]
        repair["requested_new_terminal_quantity"]=repair.pop("new_terminal_consumption")
        repair["supplemental_delivery_intents"]=[dict(item_ref=c.ref("T4"),quantity=1,unit="piece",external_lot="C-S08-EXTRA-T4",receipt_intent="receive-as-quarantine")]
    if c.code=="D":
        for name,load,duration in [("no-load",0,600),("load",100,900)]:
            c.process_inputs.append(dict(kind="bench-curve-observations",operation=name,
                rows=[dict(elapsed_s=t,input_rpm=1500,load_Nm=load,temperature_mC=40000,ambient_mC=20000,
                           noise_dBA_x10=400,vibration_um_per_s=1000) for t in range(0,duration+1,10)],
                trigger="current installed gearbox and current bench attempt"))
        c.process_inputs.append(dict(kind="gap-measurement",before_shims_um=275,
                                    trigger="baseline assembly endplay measurement before approved shim selection"))
        next(s for s in c.scenarios if s["id"]=="D-S09")["inputs"]["supplemental_delivery_intents"]=[
            dict(item_ref=c.ref("shim-"+str(thickness)),quantity=4,unit="piece",external_lot="D-S09-SHIM-"+str(thickness),receipt_intent="receive-as-quarantine") for thickness in (50,100,200)]
    if c.code=="E":
        c.process_inputs.append(dict(kind="torque-point-observations",plan_ref=c.ref("critical-torque"),
            rows=[dict(point="M%02d"%i,value=50000,unit="mNm",angle_mdeg=90000) for i in range(1,17)],
            trigger="each current VIN/body fastening point; bind actual tool, program and attempt"))
        c.process_inputs.append(dict(kind="cell-group-observations",rows=[dict(position=i,voltage_mV=3550+(i%2)*10,capacity_uAh=5000000) for i in range(1,17)],
            trigger="each actual set of sixteen identified cells requested for a module; never copy an existing identity binding"))
    if c.code=="F":
        c.process_inputs.append(dict(kind="cleaning-observations",plan_ref=c.ref("cleaning-plan"),
            line_residual_count=0,rinse_color_deltaE_x1000=0,trigger="after actual cleaning, before independent cleaning review"))
    for step in list(c.objects):
        if step["type"] != "process_step":
            continue
        operation = step["id"].rsplit(".", 1)[-1]
        program = c.add("process_program", "program-"+step["id"], step["label"]+"受控程序",
                        step_ref=step["id"], parameters=CONTROLS[c.code].get(operation, {"approved_instruction_required": True}),
                        measurement_conditions={"ambient_mC": 20000},
                        provenance="synthetic-reference-not-production-recipe", effective_window_s=[0,7776000],
                        start_requires=["approved-definition","qualified-resource","correct-physical-identity","current-attempt"],
                        evidence_fields=["program-revision","actual-resource","actor","start-time","end-time","raw-observation"])
        step["program_ref"] = program
        step["parameters"] = [{"source": "program", "program_ref": program}]
        step["completion_contract"] = {
            "required": ["actual-identity","material-use-or-explicit-none","operator-receipt","required-raw-evidence"],
            "when_failed": "hold-current-object; independent-disposition; no-auto-release",
            "evidence_key": ["run","release","work-order","operation","object","attempt","transaction"],
        }
    # The calendars are input constraints, not a precomputed schedule or guaranteed lead time.
    for obj in c.objects:
        if obj["type"] == "calendar":
            obj["horizon_s"] = 7776000
        if obj["type"] == "qualification":
            obj["valid_until_s"] = 7776000
    c.add("inventory_policy","inventory-policy","库存与线边保管规则",
          location_refs=[c.place(x) for x in ("quarantine","raw","wip","held","finished","scrap")],
          partitions=["physical-location","quality-disposition","ownership","reservation","unit"],
          reservation_is_consumption=False,negative_stock_allowed=False,
          count_difference_requires=["physical-count","independent-review","append-only-adjustment"],
          return_requires=["original-issue","physical-receipt","quality-reassessment"])
    c.add("change_control","engineering-change","变更与在制切换",
          controls=["proposal","impact-on-open-orders-and-wip","independent-review","effective-window","explicit-wip-disposition"],
          allowed_wip_dispositions=["complete-under-old-release","hold-for-review","explicit-migration-with-revalidation"],
          old_records="retain-original-artifact-and-contract; never-reinterpret-with-draft")
    c.add("reason_catalog","reason-codes","处置原因代码",
          codes=["IQC_REJECT","PROCESS_OUT_OF_LIMIT","WRONG_IDENTITY","RESOURCE_UNQUALIFIED",
                 "STALE_EVIDENCE","SHORT_MATERIAL","CALIBRATION_SUSPECT","REWORK_APPROVED",
                 "SCRAP_APPROVED","PHYSICAL_COUNT_DIFFERENCE","RECEIPT_PENDING"])
    for code, title, actions in SPECIAL_WORKFLOWS[c.code]:
        wid = c.add("workflow","domain-flow-"+code,title,purpose="business-reference-not-executable-state-machine")
        previous = []
        for i, action in enumerate(actions, 1):
            role = "reviewer" if "独立" in action or "批准" in action else "operator"
            sid = c.add("business_step","domain-flow-%s.%02d"%(code,i),action,workflow_ref=wid,
                        role_ref=c.ref("role-"+role),predecessor_refs=previous,
                        constraint_refs=[r["id"] for r in c.constraints if r["id"].split("rule-")[-1] in (code,"material","quality")],
                        input_contract=["applicable-model","physical-identity","current-task","required-prior-evidence"],
                        output_contract=["intent-receipt","actual-evidence-reference"],
                        rejection_invariant="manufacturing-state-and-events-unchanged")
            previous = [sid]
    # Changeover requests are modeled independently of production acceptance.
    c.scenario("G14","在制变更与共享工装故障",["history","resources","planning"],
               {"old_revision":1,"proposed_revision":2,"wip_created_under":1,
                "activate_proposal_without_wip_disposition":True,"tool_fault_during_task":True,
                "repair_verifier_ref":c.ref("person-reviewer")},"change-and-recovery")
