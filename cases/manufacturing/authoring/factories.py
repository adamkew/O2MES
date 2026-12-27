"""Independently authored six-factory engineering requirements and stimulus data."""
from common import Case


def bearing():
    c = Case("A", "A-bearing", "精密深沟球轴承制造厂", {
        "in_house": ["内外圈锻车热磨超精", "逐件确权", "实测选配", "装配注脂密封", "终检包装"],
        "purchased": ["钢坯", "分级钢球", "保持架", "密封件", "润滑脂", "包装"],
        "products": ["S 系列密封、金属防尘盖、另一游隙组", "X 系列较大规格"],
        "physical_design_boundary": "尺寸、球数、公差和加工参数均为合成算例；不声称为 NTN 产品图纸"}, ["NTN-process", "NTN-handbook"])
    resources = [("saw", "下料机", "machine", "forge"), ("press", "锻压与扩孔机", "machine", "forge"),
                 ("anneal", "退火炉", "machine", "heat"), ("lathe", "数控车床一", "machine", "turn"),
                 ("lathe2", "数控车床二", "machine", "turn"), ("furnace", "淬火炉", "machine", "heat"),
                 ("temper", "回火炉", "machine", "heat"), ("washer", "清洗机", "machine", "clean"),
                 ("face-grind", "双端面磨床", "machine", "grind"), ("inner-grind", "内圈磨床", "machine", "inner"),
                 ("outer-grind", "外圈磨床", "machine", "outer"), ("superfinish", "沟道超精机", "machine", "finish"),
                 ("match", "选配合套台", "machine", "assembly"), ("grease", "定量注脂机", "machine", "assembly"),
                 ("seal", "密封压装机", "machine", "assembly"), ("dimension", "尺寸圆度量仪", "gauge", "metrology"),
                 ("roughness", "粗糙度仪", "gauge", "metrology"), ("hardness", "硬度计", "gauge", "heat"),
                 ("crack", "裂纹检查工位", "gauge", "heat"), ("clearance", "游隙量仪", "gauge", "test"),
                 ("vibration", "振动与旋转试台", "gauge", "test"), ("mold-s", "S 系列锻模", "tool", "toolroom"),
                 ("mold-x", "X 系列锻模", "tool", "toolroom"), ("wheel-i", "内沟砂轮", "tool", "toolroom"),
                 ("wheel-o", "外沟砂轮", "tool", "toolroom"), ("basket", "炉筐", "fixture", "heat"),
                 ("tray", "盘穴周转夹具", "fixture", "wip")]
    for r in resources:
        c.resource(*r, calendar="continuous" if r[0] in ("anneal", "furnace", "temper") else "calendar")
    c.item("grease-material", "润滑脂", unit="mg")
    c.item("box", "单套包装盒")
    c.item("label", "产品标签")
    for series, outer, inner, ball, count in [("S", 46016, 31000, 7500, 9), ("X", 56018, 38000, 9000, 10)]:
        for ring in ("I", "O"):
            key = series + ring
            c.item("blank-" + key, key + "轴承钢坯", material_grade="SYN-BRG-STEEL", traceability="steel-heat-and-supplier-lot")
            c.item(key, key + "套圈", "make", groove_nominal_um=inner if ring == "I" else outer,
                   geometry_series=series, physical_identity="tray-cavity-with-handover")
            machine = "inner-grind" if ring == "I" else "outer-grind"
            steps = [("cut", "下料", "saw", "run", 30), ("forge", "加热锻压", "press", "run", 40),
                     ("pierce", "冲孔扩孔", "press", "run", 30), ("anneal", "退火", "anneal", "heat", 3600),
                     ("clean1", "清理", "washer", "run", 30), ("blank-check", "毛坯检验", "dimension", "inspect", 30),
                     ("faces", "车端面", "lathe", "run", 40), ("diameter", "车内外径", "lathe", "run", 60),
                     ("groove", "车沟道", "lathe", "run", 60), ("seal-slot", "车密封槽", "lathe", "run", 35),
                     ("deburr", "去毛刺", "lathe", "run", 20), ("first", "独立首件与巡检", "dimension", "inspect", 60),
                     ("load", "装筐与炉次成员核对", "furnace", "run", 60), ("quench", "淬火", "furnace", "heat", 1800),
                     ("temper", "回火", "temper", "heat", 2400), ("clean2", "热后清洗", "washer", "run", 40),
                     ("hardness", "硬度检查", "hardness", "inspect", 45), ("distortion", "变形检查", "dimension", "inspect", 40),
                     ("crack", "裂纹检查", "crack", "inspect", 40), ("grind-face", "磨两端面", "face-grind", "run", 60),
                     ("grind-fit", "磨配合面", machine, "run", 90), ("grind-groove", "磨沟道", machine, "run", 90),
                     ("superfinish", "沟道超精", "superfinish", "run", 60), ("clean3", "终清洗", "washer", "run", 30),
                     ("measure", "沟径与圆度终测", "dimension", "inspect", 45), ("roughness", "粗糙度终测", "roughness", "inspect", 30)]
            c.route(key, key, steps)
            c.bom(key, "blank-" + key, 1, key + ".cut", "raw")
            c.require_resource(key + ".forge", "mold-" + series.lower())
            c.require_resource(key + ".quench", "basket")
            c.require_resource(key + ".grind-groove", "wheel-i" if ring == "I" else "wheel-o")
            c.index[c.ref(key + ".diameter")]["resource_requirements"][0]["eligible_resource_refs"].append(c.ref("lathe2"))
            c.index[c.ref("lathe2")]["capability_refs"].append(c.ref("cap-lathe")) if c.ref("cap-lathe") not in c.index[c.ref("lathe2")]["capability_refs"] else None
            nominal = inner if ring == "I" else outer
            c.spec(key + "-groove", "沟径", key + ".measure", "dimension", "um", nominal-8, nominal+8)
            c.spec(key + "-round", "圆度", key + ".measure", "dimension", "um", 0, 3)
            c.spec(key + "-rough", "表面粗糙度", key + ".roughness", "roughness", "nm", 0, 120)
            c.spec(key + "-hard", "硬度示例", key + ".hardness", "hardness", "HRC_x10", 580, 640)
        c.item("ball-" + series, series + "钢球", diameter_um=ball, size_group="nominal", purchase_or_make="buy-v1; make requires a separate retained future scope")
        c.item("cage-" + series, series + "保持架组件")
        c.item("seal-" + series, series + "密封圈")
    c.item("shield-S", "S 系列金属防尘盖")
    for product, series, sealing, clearance in [("A-S", "S", "seal-S", [12,20]), ("A-Z", "S", "shield-S", [12,20]),
                                               ("A-L", "S", "seal-S", [22,30]), ("A-X", "X", "seal-X", [12,24])]:
        c.item(product, product + "深沟球轴承", "finish", geometry_series=series, clearance_window_um=clearance)
        c.route(product, product, [("verify", "清洁与有效量测核对", "match", "run", 20),
                 ("select", "尺寸分组及动态选配", "match", "run", 30), ("fit", "合套装球与分球", "match", "run", 40),
                 ("cage", "保持架装配", "match", "run", 30), ("wash", "清洗干燥", "washer", "run", 30),
                 ("clearance", "装后游隙检测", "clearance", "inspect", 30), ("grease", "定量注脂", "grease", "run", 20),
                 ("seal", "双侧密封或防尘盖装配", "seal", "run", 30), ("vibrate", "振动检测", "vibration", "test", 30),
                 ("rotate", "旋转阻力检查", "vibration", "test", 30), ("mark", "标识核对", "packing", "run", 10),
                 ("pack", "包装与交接", "packing", "pack", 20)])
        for part, qty, step, purpose in [(series+"I",1,"fit","component"), (series+"O",1,"fit","component"),
                ("ball-"+series,9 if series=="S" else 10,"fit","component"),("cage-"+series,1,"cage","component"),
                (sealing,2,"seal","component"),("grease-material",1800 if series=="S" else 2400,"grease","process"),
                ("label",1,"mark","packaging"),("box",1,"pack","packaging")]:
            c.bom(product,part,qty,product+"."+step,purpose)
        c.spec(product+"-clearance", "装后径向游隙", product+".clearance", "clearance", "um", *clearance)
        c.spec(product+"-vibration", "振动算例", product+".vibrate", "vibration", "um_per_s", 0, 100)
        c.spec(product+"-rotation", "旋转阻力算例", product+".rotate", "vibration", "mNm", 0, 30)
    c.add("selection_standard", "match-rule", "跨零件选配规范", input_item_refs=[c.ref("SI"),c.ref("SO"),c.ref("ball-S")],
          input_characteristic_refs=[c.ref("qc-SI-groove"),c.ref("qc-SO-groove")],
          screening_expression="outer_groove_um - inner_groove_um - 2 * ball_diameter_um",
          screening_window_um=[12,20], applicable_product_refs=[c.ref("A-S"),c.ref("A-Z")],
          boundary="仅合成软件筛选量，忽略几何和测力修正；装后实测仍独立裁决")
    for suffix, series, product, window in [("large-clearance","S","A-L",[22,30]),("x","X","A-X",[12,24])]:
        c.add("selection_standard", "match-"+suffix, product+"选配规范",
              input_item_refs=[c.ref(series+"I"),c.ref(series+"O"),c.ref("ball-"+series)],
              input_characteristic_refs=[c.ref("qc-"+series+"I-groove"),c.ref("qc-"+series+"O-groove")],
              screening_expression="outer_groove_um - inner_groove_um - 2 * ball_diameter_um",
              screening_window_um=window,applicable_product_refs=[c.ref(product)],
              boundary="钢球采购项允许有不同实测尺寸组；不得只读物料标称直径")
    c.add("grading_standard","ball-grading","钢球实测分组",item_refs=[c.ref("ball-S"),c.ref("ball-X")],
          groups=[dict(group="S-7500",item_ref=c.ref("ball-S"),diameter_um=7500),
                  dict(group="S-7496",item_ref=c.ref("ball-S"),diameter_um=7496),
                  dict(group="X-9000",item_ref=c.ref("ball-X"),diameter_um=9000)],
          mixing="one qualified diameter group per bearing",gauge_ref=c.ref("dimension"))
    c.add("furnace_standard", "furnace-rule", "合炉与批次继承", capacity_piece=60,
          compatibility_keys=["material_grade","heat_recipe_revision","quench_medium","allowed_geometry_group"],
          equipment_ref=c.ref("furnace"), raw_curve_required=True, member_identity="source-lot-plus-tray-cavity",
          output_accounting=["released", "held", "scrapped", "sampled"])
    c.add("spc_plan", "spc-groove", "外沟径个体值图", characteristic_ref=c.ref("qc-SO-groove"),
          lower=46010, center=46016, upper=46022, unit="um", rules=["outside-3sigma","eight-same-side","six-trending"],
          effect="open-investigation; product disposition remains independent")
    for args in [
        ("selection", "按有效实测选配", "候选引用两圈与球组的有效测量及规范版本；互斥占用，实装时重核", ["match-rule"]),
        ("furnace", "炉次与拆批继承", "只合并兼容成员；拆出数量守恒，钢厂炉批与处理炉次分别保留", ["furnace-rule"]),
        ("allowance", "返磨余量", "剩余余量不足不准继续磨削；返工次数未用完不能替代材料判断", ["SI.grind-groove","SO.grind-groove"]),
        ("identity", "批转件及盘穴交接", "批量制圈后逐件盘穴确权；移动有交接，不能按 FIFO 推断实物", ["SI","SO","tray"])]:
        c.constraint(*args)
    c.scenario("S01", "球组数量足够但只有一组可配", ["selection"], {"inner_um":31000,"outer_um":46016,"balls":[{"id":"BALL-A","diameter_um":7500,"quantity":9},{"id":"BALL-B","diameter_um":7496,"quantity":9}],"window_um":[12,20]})
    c.scenario("S02", "两套争用同一内圈", ["selection","atomicity"], {"requests":[{"request_id":"R1","inner":"I1","outer":"O1"},{"request_id":"R2","inner":"I1","outer":"O2"}],"concurrent":True})
    c.scenario("S03", "选配后更正沟径", ["selection","quality"], {"old_outer_um":46016,"corrected_outer_um":46030,"inner_um":31000,"ball_um":7500,"submit_evidence":"old-reading"})
    c.scenario("S04", "筛选合格而装后游隙超差", ["selection","quality"], {"screening_um":16,"actual_clearance_um":22,"product_ref":c.ref("A-S")})
    c.scenario("S05", "余量不足返磨", ["allowance","rework"], {"remaining_allowance_um":3,"required_removal_um":5,"remaining_rework_count":2})
    c.scenario("S06", "合炉拆批与来源继承", ["furnace","material","identity"], {"members":[{"lot":"RING-1","steel_heat":"STEEL-1","qty":20},{"lot":"RING-2","steel_heat":"STEEL-2","qty":40}],"capacity":60,"requested_split_quantities":[20,20,20]}, "positive")
    c.scenario("S07", "同型量仪之一失准", ["calibration","identity"], {"affected_gauge":"G-1","observations":[{"piece":"O1","gauge":"G-1"},{"piece":"O2","gauge":"G-2"}],"assembly_observations":[{"product":"P1","outer":"O1"},{"product":"P2","outer":"O2"}]})
    c.scenario("S08", "多规格换型与工具适配", ["resources","furnace"], {"product_ref":c.ref("A-X"),"presented_mold_ref":c.ref("mold-s"),"requested_shared_machine_ref":c.ref("lathe")})
    c.scenario("S09", "SPC 异常不等同尺寸超差", ["quality","calibration"], {"values_um":[46017,46018,46017,46019,46018,46020,46019,46018],"center_um":46016,"control_limits_um":[46010,46022],"spec_limits_um":[46008,46024],"plan_ref":c.ref("spc-groove")})
    c.scenario("S10", "不同淬火介质禁止合炉", ["furnace","resources"], {"member_quantities":[20,40],"capacity":60,"quench_media":["SYN-OIL","SYN-WATER"],"requested_furnaces":1})
    c.scenario("S11", "所有系列的实测选配", ["selection"], {"requests":[{"product_ref":c.ref("A-L"),"inner_um":31000,"outer_um":46016,"ball_um":7496},{"product_ref":c.ref("A-X"),"inner_um":38000,"outer_um":56018,"ball_um":9000}]},"positive")
    c.gap("selection", "实测选配与批转件", ["selection","identity"], "跨件读数访问、候选凭据和原子占用；批量到盘穴实物身份", ["mes/factory/setup.sls","mes/factory/pieces.sls","metamodels/factory.scm"], "S01-S04/S07 不能用安装位扫码或 FIFO 冒充通过")
    c.gap("heat", "完整热处理与余量裁决", ["furnace","allowance"], "工艺曲线、跨单炉次及余量驱动修复语义", ["mes/factory/flow.sls","mes/factory/resources.sls"], "保留全部炉次、兼容与返磨反例")
    c.baseline("A-S",120,86400)
    return c.finish()


def bcm():
    c = Case("B", "B-bcm", "汽车车身控制器制造厂", {
        "in_house":["双面 SMT", "插件选择焊", "位置保持分板", "ICT 与烧录", "涂覆固化", "整机装配与 EOL"],
        "purchased":["四拼裸板", "电子元器件", "壳体与连接器", "工艺辅料"],
        "products":["B-Base", "B-Plus", "B-Service"],
        "physical_design_boundary":"合成 BCM 制造结构、位号和测试规范；不提供可用于实车的电路设计或软件"}, ["Eurocircuits-assembly"])
    for args in [("printer","锡膏印刷机","machine","smt"),("spi","SPI","gauge","smt"),
                 ("mounter","高速贴片机","machine","smt"),("fine","精密贴片机","machine","smt"),
                 ("reflow","回流炉","machine","smt"),("aoi","AOI","gauge","smt"),
                 ("xray","X-Ray","gauge","smt"),("flip","翻板定向工位","machine","smt"),
                 ("tht","插件台","machine","tht"),("solder","选择焊机","machine","tht"),
                 ("cleaner","板清洗机","machine","tht"),("depanel","分板机","machine","depanel"),
                 ("ict","ICT","gauge","board-test"),("flash","烧录器","machine","board-test"),
                 ("functional","功能测试台","gauge","board-test"),("rework","电子维修台","machine","repair"),
                 ("coater","选择性涂覆机","machine","coating"),("cure","固化炉","machine","coating"),
                 ("assembly","整机装配台","machine","assembly"),("torque","拧紧工具","tool","assembly"),
                 ("eol","EOL 台","gauge","test"),("stencil-a","A 面钢网","fixture","toolroom"),
                 ("stencil-b","B 面钢网","fixture","toolroom"),("feeder","飞达","fixture","toolroom"),
                 ("ict-fixture","ICT 针床","fixture","toolroom"),("flash-fixture","烧录夹具","fixture","toolroom")]:
        c.resource(*args)
    for code,label in [("panel","四拼裸板"),("mcu","控制芯片"),("transceiver","通信收发器"),
                       ("driver","输出驱动器"),("protection","附加保护器件"),("r10k","10 kΩ 电阻"),
                       ("r1k","1 kΩ 电阻"),("c100n","100 nF 电容"),("c10u","10 μF 电容"),
                       ("connector","通孔连接器"),("bottom","底壳"),("cover","上盖"),
                       ("screw","紧固螺钉"),("label","整机标签"),("box","包装盒")]:
        c.item(code,label,manufacturer_part="SYN-"+code.upper())
    for code,label in [("paste","锡膏"),("flux","助焊剂"),("coating-material","涂覆料"),("cleaning-fluid","清洗剂")]:
        c.item(code,label,unit="mg",exposure_limit_s=14400, shelf_life_s=2592000)
    for hardware, drivers, protections in [("H1",4,0),("H2",6,2)]:
        board="board-"+hardware
        pcba="pcba-"+hardware
        c.item(board, hardware+"已贴装分板板件","make",hardware_revision=hardware,panel_positions=4)
        c.item(pcba, hardware+"合格 PCBA","make",hardware_revision=hardware)
        steps=[("identify","拼板标识与位置确认","printer","run",15),
               ("load-a","A 面程序钢网与上料核验","printer","run",40),
               ("print-a","A 面印刷","printer","run",30),("spi-a","A 面 SPI","spi","inspect",20),
               ("place-a","A 面高速贴装","mounter","run",40),("fine-a","A 面精密贴装","fine","run",40),
               ("reflow-a","A 面回流","reflow","heat",300),("aoi-a","A 面 AOI","aoi","inspect",30),
               ("flip","翻板定向","flip","run",20),("load-b","B 面程序钢网与上料核验","printer","run",40),
               ("print-b","B 面印刷","printer","run",30),("spi-b","B 面 SPI","spi","inspect",20),
               ("place-b","B 面高速贴装","mounter","run",40),("fine-b","B 面精密贴装","fine","run",40),
               ("reflow-b","B 面回流","reflow","heat",300),("aoi-b","B 面 AOI","aoi","inspect",30),
               ("xray","隐蔽焊点按计划 X-Ray","xray","inspect",40),("tht","插件极性核对","tht","run",40),
               ("solder","选择性焊接","solder","run",90),("clean","清洗","cleaner","run",60),
               ("depanel","分板及固定坐标子板确权","depanel","run",40)]
        c.route(hardware,board,steps,output_quantity=4)
        c.require_resource(hardware+".load-a","stencil-a")
        c.require_resource(hardware+".load-b","stencil-b")
        c.require_resource(hardware+".place-a","feeder")
        c.bom(board,"panel",1,hardware+".identify","transformation",per=4)
        for part,qty,step in [("mcu",1,"fine-a"),("transceiver",2,"fine-a"),("driver",drivers,"fine-b"),
                              ("r10k",12,"place-a"),("r1k",12,"place-b"),("c100n",12,"place-a"),
                              ("c10u",6,"place-b"),("connector",2,"tht")]:
            c.bom(board,part,qty,hardware+"."+step)
        if protections:
            c.bom(board,"protection",protections,hardware+".fine-b")
        for part,qty,step in [("paste",150,"print-a"),("paste",150,"print-b"),("flux",100,"solder"),("cleaning-fluid",1000,"clean")]:
            c.bom(board,part,qty,hardware+"."+step,"process")
        c.spec(hardware+"-spi-a","锡膏高度 A",hardware+".spi-a","spi","um",90,130)
        c.spec(hardware+"-spi-b","锡膏高度 B",hardware+".spi-b","spi","um",90,130)
        c.add("panel_layout","panel-"+hardware,hardware+"拼板坐标",board_item_ref=c.ref(board),panel_item_ref=c.ref("panel"),
              positions=[dict(position="P%02d"%i,x_mm=x,y_mm=y,orientation_deg=0) for i,x,y in [(1,0,0),(2,100,0),(3,0,80),(4,100,80)]],
              underside_transform="x -> 200-x; preserve physical position ID",missing_position_requires="explicit-disposition-evidence")
        placements=[]
        for part,prefix,qty,side in [("mcu","U",1,"A"),("transceiver","TC",2,"A"),("driver","D",drivers,"B"),
                                     ("protection","P",protections,"B"),("r10k","RA",12,"A"),("r1k","RB",12,"B"),
                                     ("c100n","CA",12,"A"),("c10u","CB",6,"B"),("connector","J",2,"THT")]:
            for i in range(1,qty+1):
                placements.append(dict(designator=prefix+str(i),item_ref=c.ref(part),side=side,
                                       x_mm=5*(len(placements)%12+1),y_mm=5*(len(placements)//12+1),orientation_deg=0,
                                       feeder_slot=part if side!="THT" else "manual"))
        c.add("placement_definition","placements-"+hardware,hardware+"逐位号清单",board_item_ref=c.ref(board),placements=placements)
        c.route(pcba,pcba,[("ict","ICT","ict","test",60),("flash","烧录与回读","flash","run",45),
                          ("function","板级功能测试","functional","test",60),("mask","遮蔽禁涂区","coater","run",20),
                          ("coat","涂覆","coater","run",30),("cure","固化与实际回执","cure","cure",1800),
                          ("inspect","涂覆覆盖及禁涂区检查","aoi","inspect",30)])
        c.bom(pcba,board,1,pcba+".ict")
        c.bom(pcba,"coating-material",800,pcba+".coat","process")
        c.require_resource(pcba+".ict","ict-fixture")
        c.require_resource(pcba+".flash","flash-fixture")
        c.spec(pcba+"-voltage","板电源输出",pcba+".function","functional","mV",4900,5100)
    for product, hardware, firmware in [("B-Base","H1","FW-1"),("B-Plus","H2","FW-2"),("B-Service","H1","FW-S")]:
        c.item(product,product+"控制器","finish",hardware_revision=hardware,firmware_configuration=firmware)
        c.route(product,product,[("identify","机身身份与配置核对","assembly","run",20),
                 ("fit","PCBA 实装及壳体装配","assembly","run",45),("torque","四点顺序拧紧","assembly","run",40),
                 ("config","软件配置回读核对","flash","run",30),("eol","整机 EOL","eol","test",60),
                 ("label","标签核对","packing","run",10),("pack","包装","packing","pack",20)])
        for part,qty,step,purpose in [("pcba-"+hardware,1,"fit","component"),("bottom",1,"fit","component"),
                 ("cover",1,"fit","component"),("screw",4,"torque","component"),("label",1,"label","packaging"),("box",1,"pack","packaging")]:
            c.bom(product,part,qty,product+"."+step,purpose)
        c.require_resource(product+".torque","torque")
        c.spec(product+"-eol","整机通信响应时间",product+".eol","eol","ms",0,50)
    c.add("compatibility_matrix","software-matrix","软硬件与测试版兼容",rows=[
        dict(product_ref=c.ref(p),hardware=h,firmware=f,ict_revision=h+"-ICT1",eol_revision=p+"-EOL1")
        for p,h,f in [("B-Base","H1","FW-1"),("B-Plus","H2","FW-2"),("B-Service","H1","FW-S")]])
    c.add("torque_plan","torque-plan","四点拧紧",sequence=["T1","T3","T2","T4"],unit="mNm",lower=800,upper=1200,
          per_point_evidence=True,rework_invalidates="all-disturbed-points-and-EOL")
    c.add("exposure_policy","exposure","物料暴露时限",item_refs=[c.ref("paste"),c.ref("mcu")],
          max_open_s=14400,pause_requires="verified-controlled-storage",expired_action="hold; no clock reset by relabel")
    c.item("r10k-alt","10 kΩ 合成备选电阻",manufacturer_part="SYN-R10K-ALT")
    c.relation("substitute-r10k","substitution",primary_item_ref=c.ref("r10k"),alternative_item_ref=c.ref("r10k-alt"),
               applicable_product_refs=[c.ref("B-Base"),c.ref("B-Service")],effective_window_s=[0,7776000],
               approval="synthetic-qualification-1",quantity_ratio=[1,1],requires_actual_source_trace=True)
    for args in [("panel","位置保持分板","一拼四个固定位置；坏位留证，不重排剩余子板号，重复分板不得重产",["panel-H1","panel-H2"]),
                 ("feeders","程序面别与料盘防错","逐位号核对板面、程序、飞达、槽位、料盘与有效换料区间",["placements-H1","placements-H2"]),
                 ("firmware","软硬件兼容","产品固件、设备作业程序、ICT 和 EOL 版本独立核验",["software-matrix"]),
                 ("exposure","暴露累计","开封和受控存储证据连续；超限不继续上线",["exposure"]),
                 ("torque","点位与实装谱系","每点拧紧留证，换板或拆壳后复测；一块板只在一台有效实装",["torque-plan"])]:
        c.constraint(*args)
    c.scenario("S01","次面错用首面程序",["feeders"],{"required_side":"B","reported_side":"A","reported_program_revision":"H1-A1"})
    c.scenario("S02","槽位料号不符",["feeders"],{"slot":"r10k","required_item_ref":c.ref("r10k"),"scanned_item_ref":c.ref("r1k")})
    c.scenario("S03","拼板坏位与补板余额",["panel","material"],{"panels":3,"positions_each":4,"aoi_defects":[{"panel":"PN2","position":"P03","defect_count":1}],"demand":12,"extra_panels":1,"extra_panel_defect_counts":[0,0,0,0],"disposition_intent":"request independent scrap approval for PN2:P03 after defect confirmation; no automatic scrap"})
    c.scenario("S04","换机沿用旧机回读",["feeders","resources"],{"old_machine":"M1","new_machine":"M2","submitted_program_echo_machine":"M1"})
    c.scenario("S05","不匹配固件",["firmware"],{"product_ref":c.ref("B-Base"),"hardware":"H1","firmware":"FW-2","ict_raw_defects":0})
    c.scenario("S06","返修通过保留首次失败",["quality","rework"],{"attempt_values_mV":[5200,5000],"limits_mV":[4900,5100],"tested_boards":1})
    c.scenario("S07","两机抢装同一 PCBA",["torque","atomicity"],{"board":"PCBA-1","housing_requests":["BCM-1","BCM-2"],"concurrent":True})
    c.scenario("S08","换板后旧 EOL",["torque","rework"],{"old_board":"PCBA-1","new_board":"PCBA-2","eol_board":"PCBA-1","current_installation_round":2,"submitted_round":1})
    c.scenario("S09","开封累计超过期限",["exposure"],{"open_intervals_s":[[0,8000],[9000,16000]],"limit_s":14400})
    c.scenario("S10","替代料超出批准配置",["feeders","material"],{"product_ref":c.ref("B-Plus"),"proposed_item_ref":c.ref("r10k-alt"),"substitution_ref":c.ref("substitute-r10k")})
    c.scenario("S11","AOI 原报警与人工复判并存",["quality","authorization"],{"aoi_defect_count":1,"manual_review_observation":"false-call","reviewer_ref":c.ref("person-reviewer"),"intent":"clear-current-hold-without-erasing-original"},"positive")
    c.gap("identity","拼板、位号与暴露模型",["panel","feeders","exposure"],"位置保持的一对多产出、逐位号供料谱系及暴露时钟",["metamodels/factory.scm","mes/factory/flow.sls","mes/factory/setup.sls"],"保留四拼、双面及超时场景，不改为外购合格单板")
    c.gap("software","产品固件与拧紧点",["firmware","torque"],"产品软硬件矩阵、点位曲线和原始测试文件契约",["mes/factory/setup.sls","tests/factory-proof.ms"],"设备程序回读不能替代固件写入或逐点通过")
    c.baseline("B-Base",12,57600)
    return c.finish()


def harness():
    c=Case("C","C-harness","汽车低压线束制造厂",{
        "in_house":["裁剥压接", "接点连接", "预装", "工装板布线", "导通短路与外观检测", "返修"],
        "purchased":["线盘", "端子", "连接器壳体", "锁止和保护附件"],
        "products":["左门 C-L", "右门 C-R", "含接点和密封支路 C-P"],
        "physical_design_boundary":"独立合成连接网络，视图基准为插合面；不是实车接线图"},["Yazaki-process","Sumitomo-crimp"])
    for args in [("cutter","裁剥机","machine","wire"),("crimper","压接机","machine","wire"),
                 ("height","压接测高仪","gauge","quality"),("pull","拉力试验机","gauge","quality"),
                 ("welder","接点连接机","machine","splice"),("preassembly","逐孔预装台","machine","assembly"),
                 ("board-l","左门工装板","fixture","assembly"),("board-r","右门工装板","fixture","assembly"),
                 ("board-p","选装工装板","fixture","assembly"),("wrap","布线包扎台","machine","assembly"),
                 ("tester","全网电测试台","gauge","test"),("length","长度检具","gauge","test"),
                 ("die-t1","T1 压接模具","tool","toolroom"),("die-t2","T2 压接模具","tool","toolroom"),
                 ("die-t3","T3 压接模具","tool","toolroom"),("die-t4","T4 压接模具","tool","toolroom"),
                 ("die-t5","T5 压接模具","tool","toolroom"),("pin-tool","退针工具","tool","toolroom")]:
        c.resource(*args)
    for code,color,area in [("red","红",50),("black","黑",50),("yellow","黄",35),("blue","蓝",35),("green","绿",35)]:
        c.item("wire-"+code,color+"导线",unit="mm",cross_section_mm2_x100=area,color=color)
    for code,label in [("T1","端子 T1"),("T2","端子 T2"),("T3","端子 T3"),("T4","端子 T4"),("T5","端子 T5"),
                       ("J1","四孔连接器壳体"),("J2","两孔壳体 J2"),("J3","两孔壳体 J3"),("J4","单孔密封壳体"),
                       ("lock","二次锁片"),("clip","固定卡扣"),("seal","防水栓"),("splice-sleeve","接点绝缘套"),
                       ("label","线束标签"),("bag","包装袋")]:
        c.item(code,label)
    c.item("tube","保护套管",unit="mm")
    c.item("tape","包扎胶带",unit="mm")
    nets={}
    for product, lengths in [("C-L",[850,850,620,620]),("C-R",[900,900,650,650]),("C-P",[850,850,620,620])]:
        c.item(product,product+"线束","finish",connector_view="mating-face")
        wires=[("W01","red",lengths[0],"J1:01","T1","J2:01","T2"),
               ("W02","black",lengths[1],"J1:02","T1","J2:02","T2"),
               ("W03","yellow",lengths[2],"J1:03","T3","J3:01","T4"),
               ("W04","blue",lengths[3],"J1:04","T3","J3:02","T4")]
        if product=="C-P":
            wires=wires[1:]+[("W01A","red",300,"J1:01","T1","SPL1",None),
                            ("W01B","red",550,"SPL1",None,"J2:01","T2"),
                            ("W05","green",400,"SPL1",None,"J4:01","T5")]
        netrows=[]
        for wire,color,length,a,ta,b,tb in wires:
            segment=product+"-"+wire
            c.item(segment,segment+"端接线段","make",cut_length_mm=length,endpoint_labels=[a,b])
            c.route(segment,segment,[("cut","测长裁切与线号标记","cutter","run",15),("strip","两端剥皮核伤丝","cutter","run",10),
                     ("seal","按端别穿栓","crimper","run",5),("crimp","逐端压接","crimper","run",20),
                     ("inspect","压接高度与外观检查","height","inspect",20)])
            c.bom(segment,"wire-"+color,length,segment+".cut","raw")
            for end,terminal in [("A",ta),("B",tb)]:
                if terminal:
                    c.bom(segment,terminal,1,segment+".crimp")
                    c.require_resource(segment+".crimp","die-"+terminal.lower())
                    c.index[c.ref(segment+".crimp")]["resource_requirements"][-1]["operation_phase"]=end
            if product=="C-P" and wire=="W05":
                c.bom(segment,"seal",1,segment+".seal")
            c.spec(segment+"-height","压接高度算例",segment+".inspect","height","um",1400,1500)
            netrows.append(dict(wire=wire,segment_ref=c.ref(segment),a=a,b=b,length_mm=length,
                                terminal_a_ref=c.ref(ta) if ta else None,terminal_b_ref=c.ref(tb) if tb else None))
        c.route(product,product,[("kit","配置与支路齐套核对","preassembly","run",30),
                 ("splice","配置要求的接点连接与绝缘","welder","run",40),
                 ("insert","逐孔插接与回拉","preassembly","run",90),("lock","二次锁止","preassembly","run",20),
                 ("lay","按工装板布线","wrap","run",90),("wrap","包扎与保护附件","wrap","run",60),
                 ("dimension","外观与分支尺寸","length","inspect",30),("electrical","全网导通错线短路测试","tester","test",40),
                 ("label","标识核对","packing","run",10),("pack","成套包装","packing","pack",20)])
        c.index[c.ref(product+".splice")]["applicability"]="required" if product=="C-P" else "not-applicable:no-splice-no-task-no-consumption"
        c.require_resource(product+".lay","board-"+product[-1].lower())
        for row in netrows:
            c.bom(product,row["segment_ref"],1,product+".kit")
        for part,qty,step,purpose in [("J1",1,"insert","component"),("J2",1,"insert","component"),("J3",1,"insert","component"),
                ("lock",4 if product=="C-P" else 3,"lock","component"),("clip",4,"wrap","component"),
                ("tube",1000,"wrap","component"),("tape",1500,"wrap","process"),
                ("label",1,"label","packaging"),("bag",1,"pack","packaging")]:
            c.bom(product,part,qty,product+"."+step,purpose)
        if product=="C-P":
            c.bom(product,"J4",1,product+".insert")
            c.bom(product,"splice-sleeve",1,product+".splice")
        c.add("connection_network","net-"+product,product+"连接表",product_ref=c.ref(product),view="mating-face",
              wires=netrows,junctions=["SPL1"] if product=="C-P" else [],
              expected_nets=[["J1:01","J2:01","J4:01"] if product=="C-P" else ["J1:01","J2:01"],
                             ["J1:02","J2:02"],["J1:03","J3:01"],["J1:04","J3:02"]],
              test_pairs="all unordered endpoint pairs, including forbidden cross-net pairs")
        nets[product]=netrows
        c.spec(product+"-resistance","应通网络最大电阻",product+".electrical","tester","mOhm",0,500)
    c.add("crimp_matrix","crimp-matrix","线材端子模具适配",rows=[
        dict(terminal_ref=c.ref(t),die_ref=c.ref("die-"+t.lower()),cross_section_mm2_x100=a,
             crimp_height_um=[1400,1500],minimum_pull_N=40) for t,a in [("T1",50),("T2",50),("T3",35),("T4",35),("T5",35)]],
        first_article_reset=["die-change","terminal-change","wire-section-change","machine-repair"],
        tool_cycles_include=["production","first-article","rework"])
    c.add("sampling_plan","destructive-samples","主型首件破坏试样",output_disposition="destroyed-not-installable",
          material_quantities=[dict(item_ref=c.ref(i),quantity=q,unit=c.index[c.ref(i)]["unit"]) for i,q in
                               [("wire-red",200),("wire-yellow",200),("T1",1),("T2",1),("T3",1),("T4",1)]],
          specimen_count=4, each_wire_length_mm=100, method="每种端子一次单端压接拉脱，试样全部退出生产")
    for item, qty in [("wire-red",200),("wire-yellow",200),("T1",1),("T2",1),("T3",1),("T4",1)]:
        c.auxiliary(item,qty,"四件首件破坏试样；不得回投成品")
    c.process_inputs.append(dict(kind="destructive-first-article-observations",plan_ref=c.ref("destructive-samples"),
                                terminal_refs=[c.ref("T1"),c.ref("T2"),c.ref("T3"),c.ref("T4")],
                                pull_force_N=[45,46,44,45],trigger="after-each-applicable-die-setup; authorize-sampling-before-use"))
    for args in [("network","产品连接关系","端点占孔唯一；接点显式；应通和跨网隔离同时成立",["net-C-L","net-C-R","net-C-P"]),
                 ("crimp","逐端压接与模具","每端关联线盘、端子盘、模具和尝试；换模首件重新取证",["crimp-matrix"]),
                 ("samples","破坏抽样与物料平衡","破坏试样独立扣料和记录去向，不可作为成品用料",["destructive-samples"]),
                 ("configuration","配置工序和多人协作","无支路不产生接点任务；每位操作者只确认本人端点和轮次",["C-L","C-P"])]:
        c.constraint(*args)
    c.scenario("S01","左右门程序与工装错配",["configuration","network"],{"product_ref":c.ref("C-R"),"fixture_ref":c.ref("board-l"),"test_network_ref":c.ref("net-C-L")})
    c.scenario("S02","两端重复占孔",["network"],{"assignments":[{"wire":"W03","end":"B","cavity":"J3:01"},{"wire":"W04","end":"B","cavity":"J3:01"}],"junction_declared":False})
    c.scenario("S03","有四条通路仍错接",["network"],{"observed_pairs":[["J1:01","J2:01"],["J1:02","J2:02"],["J1:03","J3:02"],["J1:04","J3:01"]],"network_ref":c.ref("net-C-L")})
    c.scenario("S04","跨网络桥接",["network"],{"added_connection":["J2:01","J2:02"],"all_required_pairs_conduct":True,"network_ref":c.ref("net-C-L")})
    c.scenario("S05","换模沿用旧首件",["crimp","resources"],{"old_die_ref":c.ref("die-t1"),"new_die_ref":c.ref("die-t2"),"presented_first_article_die_ref":c.ref("die-t1")})
    c.scenario("S06","破坏样本返投",["samples","material"],{"specimen_id":"PULL-1","pull_test_N":45,"intent":"install-tested-specimen","sample_length_mm":100})
    c.scenario("S07","无接点主型与选装支路",["configuration","network"],{"product_refs":[c.ref("C-L"),c.ref("C-P")],"network_refs":[c.ref("net-C-L"),c.ref("net-C-P")]},"positive")
    c.scenario("S08","退针后沿用旧电测",["rework","network"],{"replaced_terminal":"W03:B","current_round":2,"submitted_network_test_round":1,"new_terminal_consumption":1})
    c.scenario("S09","多人协同不可代签他人端点",["configuration","authorization"],{"actor_assignments":{"OP-A":["W01:A","W02:A"],"OP-B":["W03:B","W04:B"]},"submitted_actor":"OP-A","submitted_endpoint":"W03:B"})
    c.gap("network","连接网络和实测比较",["network","configuration"],"产品内部针脚图、接点和全网测点对照语义",["metamodels/factory.scm","mes/factory/setup.sls"],"不能用 mount、BOM 或安装位序号代替端点网络")
    c.gap("crimp","逐端工装和破坏性取样",["crimp","samples"],"模具冲次、逐端首件凭据、取样损耗与实物退出生产",["metamodels/factory.scm","mes/factory/pieces.sls"],"连续长度不得展开成逐毫米扫码件")
    c.baseline("C-L",20,86400)
    return c.finish()


def gearbox():
    c=Case("D","D-gearbox","两级斜齿轮减速机制造厂",{
        "in_house":["齿轮及轴加工", "箱体配对加工", "端盖加工", "轴系分装", "间隙选垫", "总装试车"],
        "outsourced":["齿轮和齿轮轴热处理，保留本厂实物与在外责任"],
        "purchased":["毛坯铸件", "轴承", "键", "密封与紧固件", "油及包装"],
        "products":["D-H 卧式", "D-F 法兰", "D-R 另一速比"],
        "physical_design_boundary":"齿数、尺寸、油量和台架参数为合成工程数据，不证明强度、寿命或实际互换"},["Gleason-gears","ZF-drives"])
    for args in [("lathe","车床","machine","shaft-shop"),("hob","滚齿机","machine","gear-shop"),
                 ("mill","键槽铣床","machine","shaft-shop"),("grind","磨齿机","machine","gear-shop"),
                 ("shaft-grind","轴颈磨床","machine","shaft-shop"),("heat","轴类热处理炉","machine","shaft-shop"),
                 ("hmc","卧式加工中心","machine","housing-shop"),("boring","合镗机","machine","housing-shop"),
                 ("washer","清洗机","machine","clean"),("gear-gauge","齿轮测量中心","gauge","metrology"),
                 ("cmm","三坐标","gauge","metrology"),("hardness","硬度及层深检查工位","gauge","incoming-heat"),
                 ("press","轴系压装机","machine","subassembly"),("assembly","合箱台","machine","assembly"),
                 ("gap-gauge","间隙量仪","gauge","assembly"),("bench","空载负载试验台","gauge","test"),
                 ("shipping","委外交接工位","machine","subcontract"),("hob-tool","滚刀","tool","toolroom"),
                 ("mandrel","齿轮芯轴","fixture","toolroom"),("paired-fixture","箱体配对夹具","fixture","housing-shop"),
                 ("torque","定扭工具","tool","assembly")]:
        c.resource(*args)
    for part,label in [("BR1","输入轴承"),("BR2","中间轴承"),("BR3","输出轴承"),("K1","一级键"),("K2","二级键"),
                       ("spacer","隔套"),("seal","油封"),("bolt-m8","M8 紧固件"),("bolt-m6","M6 紧固件"),
                       ("washer-part","垫圈"),("nameplate","铭牌"),("crate","包装箱"),
                       ("shim-50","50 μm 垫片"),("shim-100","100 μm 垫片"),("shim-200","200 μm 垫片")]:
        c.item(part,label)
    c.item("oil","润滑油",unit="g")
    c.add("external_party","heat-supplier","合成热处理供应商",custody="external-separate-ledger",capacity_contract_piece=40,
          return_lead_s=86400,required_evidence=["dispatch-line","original-lot","supplier-furnace","receipt-line","inspection"])
    for part, teeth, handed in [("input-shaft",20,"right"),("middle-shaft",24,"right"),("G1",60,"left"),("G2",72,"left"),("G1R",80,"left")]:
        c.item("raw-"+part,part+"毛坯",material_grade="SYN-GEAR-STEEL")
        c.item(part,part+"齿轮或齿轮轴","make",teeth=teeth,helix_hand=handed,normal_module_um=2000,
               helix_angle_mdeg=15000,pressure_angle_mdeg=20000)
        steps=[("turn","车削基准与轴颈或孔","lathe","run",120),("key","键槽或工艺槽加工","mill","run",60),
               ("hob","滚齿","hob","run",180),("chamfer","倒角去毛刺","mill","run",40),
               ("precheck","热前检验","gear-gauge","inspect",60),("send","按原批委外发出","shipping","run",30),
               ("external","供应方热处理交接等待","shipping","external",86400),
               ("return","分批回厂点收","receipt","receive",30),("hardness","热后硬度层深与变形验收","hardness","inspect",60),
               ("datum","修整基准","lathe","run",60),("grind","磨齿与精加工","grind","run",180),
               ("wash","清洗","washer","run",30),("measure","齿形齿向齿距与跳动终测","gear-gauge","inspect",90)]
        c.route(part,part,steps)
        c.index[c.ref(part+".external")]["external_party_ref"]=c.ref("heat-supplier")
        c.index[c.ref(part+".external")]["timing"]["basis"]="external-lead-time; not local resource occupation"
        c.index[c.ref(part+".external")]["resource_requirements"]=[]
        c.bom(part,"raw-"+part,1,part+".turn","raw")
        c.require_resource(part+".hob","hob-tool")
        c.require_resource(part+".grind","mandrel")
        c.spec(part+"-runout","齿圈跳动",part+".measure","gear-gauge","um",0,20)
        c.spec(part+"-depth","有效层深算例",part+".hardness","hardness","um",600,900)
    c.item("raw-output","输出轴毛坯")
    c.item("output-shaft","输出轴","make")
    c.route("output","output-shaft",[("cut","下料与粗车","lathe","run",120),("heat","热处理","heat","heat",3600),
            ("finish","精车","lathe","run",90),("key","铣键槽","mill","run",60),
            ("grind","磨轴颈","shaft-grind","run",90),("measure","尺寸与圆跳动","cmm","inspect",60)])
    c.bom("output-shaft","raw-output",1,"output.cut","raw")
    c.spec("shaft-runout","轴颈圆跳动","output.measure","cmm","um",0,15)
    for kind,centers in [("H",[83,99]),("F",[83,99]),("R",[104,99])]:
        housing="housing-"+kind
        c.item("base-casting-"+kind,kind+"箱座铸件")
        c.item("lid-casting-"+kind,kind+"箱盖铸件")
        c.item(housing,kind+"配对箱体","make",mounting="flange" if kind=="F" else "foot",nominal_centers_mm=centers)
        c.route(housing,housing,[("rough","粗铣基面","hmc","run",180),("finish","精加工结合面","hmc","run",180),
                ("pair","箱座箱盖配对与定位","boring","run",60),("bore","配对合镗轴承孔","boring","run",240),
                ("drill","钻攻","hmc","run",120),("wash","拆洗并保留配对","washer","run",60),
                ("measure","孔距同轴度复核","cmm","inspect",90)])
        c.bom(housing,"base-casting-"+kind,1,housing+".rough","raw")
        c.bom(housing,"lid-casting-"+kind,1,housing+".rough","raw")
        c.require_resource(housing+".pair","paired-fixture")
        c.spec(housing+"-coax","同轴度",housing+".measure","cmm","um",0,20)
    for cover in ("in","middle","out"):
        c.item("cast-cover-"+cover,cover+"端盖铸件")
        c.item("cover-"+cover,cover+"端盖","make")
        c.route("cover-"+cover,"cover-"+cover,[("turn","端盖车削","lathe","run",90),("drill","端盖钻孔","mill","run",60),
                ("wash","清洗","washer","run",30),("measure","配合尺寸检验","cmm","inspect",30)])
        c.bom("cover-"+cover,"cast-cover-"+cover,1,"cover-"+cover+".turn","raw")
    assemblies={"S1":[("input-shaft",1),("BR1",2),("spacer",1)],
                "S2":[("middle-shaft",1),("G1",1),("K1",1),("BR2",2)],
                "S2R":[("middle-shaft",1),("G1R",1),("K1",1),("BR2",2)],
                "S3":[("output-shaft",1),("G2",1),("K2",1),("BR3",2)]}
    for assembly,bom in assemblies.items():
        c.item(assembly,assembly+"轴系","make")
        c.route(assembly,assembly,[("fit","零件核对与齿轮轴承压装","press","run",120),
                                 ("measure","轴向位置与跳动复核","cmm","inspect",60)])
        for part,qty in bom:c.bom(assembly,part,qty,assembly+".fit")
    for product,housing,middle in [("D-H","housing-H","S2"),("D-F","housing-F","S2"),("D-R","housing-R","S2R")]:
        c.item(product,product+"减速机","finish",nominal_ratio=12 if product=="D-R" else 9)
        c.route(product,product,[("kit","轴系箱体齐套核对","assembly","run",60),("mesh","落轴与啮合检查","assembly","run",120),
                ("adjust","实测间隙与选垫调整","gap-gauge","run",90),("close","配盖密封与点位紧固","assembly","run",120),
                ("oil","加注润滑油","assembly","run",30),("no-load","空载试车","bench","test",600),
                ("load","负载试验","bench","test",900),("leak","密封及温升噪声终检","bench","test",120),
                ("mark","铭牌与质量证明","packing","run",20),("pack","包装交付","packing","pack",60)])
        for part,qty,step,purpose in [("S1",1,"kit","component"),(middle,1,"kit","component"),("S3",1,"kit","component"),
                (housing,1,"kit","component"),("cover-in",1,"close","component"),("cover-middle",1,"close","component"),
                ("cover-out",1,"close","component"),("seal",2,"close","component"),("bolt-m8",12,"close","component"),
                ("bolt-m6",8,"close","component"),("washer-part",20,"close","component"),("shim-100",2,"adjust","conditional"),
                ("oil",5000,"oil","process"),("nameplate",1,"mark","packaging"),("crate",1,"pack","packaging")]:
            c.bom(product,part,qty,product+"."+step,purpose)
        c.require_resource(product+".close","torque")
        c.spec(product+"-temperature","温升",product+".leak","bench","mK",0,40000)
        c.spec(product+"-noise","噪声",product+".leak","bench","dBA_x10",0,800)
        c.spec(product+"-load","负载试验振动",product+".load","bench","um_per_s",0,2000)
    c.add("subcontract_contract","custody","外协交接及在外余额",supplier_ref=c.ref("heat-supplier"),
          identity_keys=["dispatch-line","original-lot","recipe-revision","return-receipt"],
          equation="sent = physically-returned + still-outside + authorized-external-scrap + verified-loss",
          returned_equation="physically-returned = released + held + return-pending-inspection",
          rejects=["duplicate-receipt-effect","return-over-outstanding","changed-original-identity"])
    c.add("adjustment_standard","shim-selection","垫片选择",candidate_item_refs=[c.ref("shim-50"),c.ref("shim-100"),c.ref("shim-200")],
          thickness_um=[50,100,200],allowed_count=[0,4],target_endplay_um=[50,100],
          nominal_bom="two 100 um shims only for normal fixture; actual selection and use stay explicit")
    for args in [("subcontract","外协余额与同件回厂","回厂不生成第二次采购；签收、处置和在外量分别核账",["custody"]),
                 ("pairing","箱盖配对与动态选垫","指定箱盖不可互换，调整按实测与选垫规范；更换后重测",["shim-selection","housing-H"]),
                 ("gears","齿轮副与多层需求","齿数、旋向和适用箱体共同核查；BOM 子件只按直接父层展开",["G1","G2","G1R"]),
                 ("bench","试验条件和曲线","负载、转速、持续时间、测点、装配轮次与原始曲线必须对应",["bench"])]:
        c.constraint(*args)
    c.scenario("S01","八台多层需求",["gears","material"],{"product_ref":c.ref("D-H"),"quantity":8},"positive")
    c.scenario("S02","外协首批回厂仅部分放行",["subcontract","material"],{"sent_request_quantity":8,"physical_returns":[5],"incoming_raw_defect_counts":[[0,0,0,0,1]],"review_intent":"independent disposition based on each current inspection","other_components_setup":"receive, inspect and independently review all other required components"})
    c.scenario("S03","重复及超量回厂",["subcontract","atomicity"],{"sent":8,"receipts":[{"id":"RC1","quantity":5},{"id":"RC1","quantity":5},{"id":"RC2","quantity":4}]})
    c.scenario("S04","全部收回仍有隔离",["subcontract","quality"],{"sent_request_quantity":8,"physical_returns":[5,3],"incoming_raw_defect_counts":[[0,0,0,0,1],[0,0,0]],"review_intent":"independent disposition based on each current inspection"})
    c.scenario("S05","同规格箱盖交换",["pairing"],{"authorized_pairs":[["BASE1","LID1"],["BASE2","LID2"]],"requested_pair":["BASE1","LID2"]})
    c.scenario("S06","速比对但旋向不符",["gears"],{"tooth_pairs":[[20,60],[24,72]],"helix_pairs":[["right","right"],["right","left"]]})
    c.scenario("S07","拆箱后借用旧试车报告",["bench","rework"],{"assembly_round":2,"test_round":1,"required_load_Nm":100,"reported_load_Nm":0})
    c.scenario("S08","跨厂放行不等于本站验收",["authorization","quality"],{"external_release_id":"OTHER-FACTORY-REL1","local_incoming_review":None,"requested_item_ref":c.ref("BR1")})
    c.scenario("S09","按实测选择垫片",["pairing"],{"measured_endplay_um":250,"target_um":[50,100],"candidate_shims_um":[50,100,200],"max_count":4},"positive")
    c.gap("subcontract","委外保管与原批回厂",["subcontract"],"外协责任、在外余额、分次回厂和原身份约束",["mes/factory/demand.sls","mes/factory/mom/fulfillment.sls"],"不将供应商伪装成本站设备或采购新件")
    c.gap("pairing","配对选垫和试验条件",["pairing","bench","gears"],"件间配对、动态选垫与多测点曲线判定",["metamodels/factory.scm","mes/factory/setup.sls"],"完整保留跨车间、装调、拆箱复测要求")
    c.baseline("D-H",8,144000)
    return c.finish()


def vehicle():
    c=Case("E","E-vehicle","新能源汽车整车制造厂",{
        "in_house":["冲压", "白车身焊装与闭合件", "涂装", "电池模块及包组装", "动力总成装配", "整车总装", "下线检测返修", "线边物流"],
        "purchased":["预裁钢板坯", "电芯", "电机和逆变器", "底盘及内饰总成", "玻璃与轮胎", "涂料辅料"],
        "products":["E-S 标准续航白色", "E-L 长续航红色", "E-F 标准续航运营配置"],
        "physical_design_boundary":"完整覆盖声明的车间和交接；采购总成内部止于供应边界。合成工程车，不是里达或丰田实车设计，也不验证碰撞、高压安全或法规符合性"},["Toyota-process"])
    for args in [("press","冲压线","machine","stamping"),("trim","修边冲孔机","machine","stamping"),
                 ("panel-gauge","冲压尺寸检具","gauge","stamping"),("welder","车身焊接站","machine","body"),
                 ("closure","闭合件焊接夹具台","machine","body"),("body-gauge","白车身测量站","gauge","body"),
                 ("pretreat","前处理槽组","machine","paint"),("ecoat","电泳槽","machine","paint"),
                 ("sealer","涂胶工位","machine","paint"),("spray","喷涂站","machine","paint"),
                 ("oven","涂装烘干炉","machine","paint"),("paint-gauge","漆膜检测站","gauge","paint"),
                 ("module","电池模块装配台","machine","battery"),("pack","电池包集成台","machine","battery"),
                 ("battery-test","电池包测试台","gauge","battery"),("powertrain","电驱总成装配台","machine","powertrain"),
                 ("drive-test","电驱试验台","gauge","powertrain"),("trim-line","内饰总装工位","machine","assembly"),
                 ("marriage","底盘车身合装站","machine","assembly"),("torque","关键点拧紧工具","tool","assembly"),
                 ("fill","加注与软件配置站","machine","assembly"),("alignment","车轮定位台","gauge","eol"),
                 ("roller","转鼓与制动试验台","gauge","eol"),("water-test","淋雨测试台","gauge","eol"),
                 ("diagnostic","整车诊断仪","gauge","eol"),("repair","整车返修工位","machine","repair"),
                 ("agv","线边配送 AGV","transport","logistics"),("body-jig","车身定位夹具","fixture","body"),
                 ("press-die","冲压模具组","tool","toolroom"),("pack-jig","电池包夹具","fixture","battery")]:
        c.resource(*args)
    panels=["floor","roof","side-left","side-right","firewall","crossmember","hood","tailgate"]
    for door in ("FL","FR","RL","RR"):
        panels.extend(["door-"+door+"-inner","door-"+door+"-outer"])
    for panel in panels:
        c.item("blank-"+panel,panel+"预裁板坯",mass_g=5000,material_grade="SYN-AUTO-SHEET")
        c.item(panel,panel+"冲压件","make",nominal_mass_g=4500)
        c.route(panel,panel,[("stamp","模具核对与冲压成形","press","run",20),("trim","修边冲孔","trim","run",20),
                 ("inspect","尺寸及表面检查","panel-gauge","inspect",20)])
        c.bom(panel,"blank-"+panel,1,panel+".stamp","raw")
        c.require_resource(panel+".stamp","press-die")
        c.add("transformation_account","mass-"+panel,panel+"冲压质量账",item_ref=c.ref(panel),input_mass_g=5000,
              nominal_output_mass_g=4500,nominal_trim_scrap_g=500,scrap_destination_ref=c.place("scrap"))
    for code,label in [("weld-wire","焊接辅料"),("seam-sealer","密封胶"),("pretreat-material","前处理辅料"),
                       ("ecoat-material","电泳涂料"),("paint-white","白色面漆"),("paint-red","红色面漆"),
                       ("clearcoat","清漆"),("coolant","冷却液")]:
        c.item(code,label,unit="g")
    for code,label in [("cell","采购电芯"),("module-frame","模块框架"),("module-busbar","模块连接片"),
                       ("pack-case-8","八模块包箱体"),("pack-case-10","十模块包箱体"),("bms","电池管理系统"),
                       ("thermal-pad","导热垫"),("pack-bolt","包紧固件"),("motor","驱动电机"),("inverter","逆变器"),
                       ("reducer","采购电驱减速器"),("drive-housing","电驱安装座"),("chassis","底盘总成"),
                       ("seat-standard","标准座椅总成"),("seat-fleet","运营座椅总成"),("cockpit","仪表台总成"),
                       ("harness","整车线束总成"),("glass","玻璃组件"),("wheel","车轮总成"),("closure-bolt","闭合件紧固件"),
                       ("critical-bolt","合装关键螺栓"),("vin-label","车架身份标签"),("shipping-cover","运输防护件")]:
        c.item(code,label)
    for door in ("FL","FR","RL","RR"):
        part="door-"+door
        c.item(part,door+"车门总成","make")
        c.route(part,part,[("weld","内外板定位焊接","closure","run",60),("seal","接缝处理","sealer","run",30),
                          ("inspect","车门几何检查","body-gauge","inspect",30)])
        c.bom(part,part+"-inner",1,part+".weld")
        c.bom(part,part+"-outer",1,part+".weld")
        c.bom(part,"weld-wire",100,part+".weld","process")
        c.bom(part,"seam-sealer",100,part+".seal","process")
    c.item("body-white","白车身","make",identity="body-id-before-vin-mapping")
    c.route("body","body-white",[("locate","地板与侧围定位","welder","run",60),("weld","白车身焊接","welder","run",120),
             ("closures","闭合件安装","closure","run",90),("geometry","白车身尺寸与焊点检查","body-gauge","inspect",90),
             ("buffer","入涂装前缓存交接","agv","run",30)])
    for part,qty in [("floor",1),("roof",1),("side-left",1),("side-right",1),("firewall",1),("crossmember",2)]:
        c.bom("body-white",part,qty,"body.weld")
    for part in ["door-FL","door-FR","door-RL","door-RR","hood","tailgate"]:
        c.bom("body-white",part,1,"body.closures")
    c.bom("body-white","closure-bolt",24,"body.closures")
    c.bom("body-white","weld-wire",600,"body.weld","process")
    c.require_resource("body.locate","body-jig")
    for color in ("white","red"):
        part="painted-"+color
        c.item(part,color+"涂装车身","make",color=color)
        c.route(part,part,[("pretreat","前处理与清洁","pretreat","run",300),("ecoat","电泳","ecoat","run",300),
                ("bake1","电泳烘干","oven","cure",1800),("seam","接缝密封","sealer","run",120),
                ("paint","面漆喷涂","spray","run",180),("clear","清漆喷涂","spray","run",120),
                ("bake2","面漆烘干","oven","cure",1800),("inspect","漆膜厚度颜色及缺陷","paint-gauge","inspect",90)])
        for child,qty,step in [("body-white",1,"pretreat"),("pretreat-material",500,"pretreat"),("ecoat-material",2000,"ecoat"),
                               ("seam-sealer",1000,"seam"),("paint-"+color,3000,"paint"),("clearcoat",1500,"clear")]:
            c.bom(part,child,qty,part+"."+step,"component" if child=="body-white" else "process")
        c.spec(part+"-film","漆膜厚度",part+".inspect","paint-gauge","um",80,140)
    c.item("module-16","十六电芯模块","make")
    c.route("module","module-16",[("grade","电芯身份与分组核对","module","run",60),("fit","模块装配与连接","module","run",120),
             ("inspect","模块电气与外观检查","battery-test","test",60)])
    for part,qty in [("cell",16),("module-frame",1),("module-busbar",15)]:c.bom("module-16",part,qty,"module.fit")
    for n in (8,10):
        part="pack-"+str(n)
        c.item(part,str(n)+"模块电池包","make",module_count=n)
        c.route(part,part,[("kit","模块与 BMS 版本核对","pack","run",60),("fit","包内安装与连接","pack","run",180),
                ("close","箱体密封与点位紧固","pack","run",90),("test","绝缘密封及通信测试","battery-test","test",120)])
        for child,qty,step in [("module-16",n,"fit"),("pack-case-"+str(n),1,"fit"),("bms",1,"fit"),
                               ("thermal-pad",n,"fit"),("pack-bolt",24,"close")]:c.bom(part,child,qty,part+"."+step)
        c.require_resource(part+".fit","pack-jig")
    c.item("drive-unit","电驱总成","make")
    c.route("drive","drive-unit",[("fit","电机逆变器减速器装配","powertrain","run",180),("test","电驱总成功能试验","drive-test","test",120)])
    for part in ("motor","inverter","reducer","drive-housing"):c.bom("drive-unit",part,1,"drive.fit")
    for product,color,n,seat in [("E-S","white",8,"seat-standard"),("E-L","red",10,"seat-standard"),("E-F","white",8,"seat-fleet")]:
        c.item(product,product+"整车","finish",body_color=color,battery_modules=n,seat_configuration=seat)
        c.route(product,product,[("vin","车身号与测试 VIN 赋码核对","trim-line","run",20),("trim","线束座椅仪表玻璃装配","trim-line","run",180),
                ("marriage","车身底盘电驱电池合装","marriage","run",180),("tighten","关键点拧紧","marriage","run",90),
                ("wheels","车轮安装","marriage","run",60),("fill","液体加注与配置回读","fill","run",90),
                ("align","车轮定位与外观尺寸","alignment","test",90),("roller","转鼓制动检查","roller","test",120),
                ("water","淋雨密封检查","water-test","test",180),("diagnose","整车诊断与配置终检","diagnostic","test",90),
                ("release","最终质量放行资料核对","diagnostic","inspect",30),("protect","运输防护与交付","packing","pack",30)])
        for part,qty,step,purpose in [("painted-"+color,1,"vin","component"),("vin-label",1,"vin","packaging"),
                (seat,1,"trim","component"),("cockpit",1,"trim","component"),("harness",1,"trim","component"),("glass",1,"trim","component"),
                ("chassis",1,"marriage","component"),("drive-unit",1,"marriage","component"),("pack-"+str(n),1,"marriage","component"),
                ("critical-bolt",16,"tighten","component"),("wheel",4,"wheels","component"),("coolant",5000,"fill","process"),
                ("shipping-cover",1,"protect","packaging")]:c.bom(product,part,qty,product+"."+step,purpose)
        c.require_resource(product+".tighten","torque")
        c.spec(product+"-alignment","车轮定位偏差",product+".align","alignment","mdeg",-100,100)
        c.spec(product+"-brake","制动不平衡算例",product+".roller","roller","permille",0,100)
    c.add("buffer","body-buffer","白车身缓存",capacity_piece=2,identity_key="body-id",place_ref=c.place("body"),
          ordering="explicit-resequence-proposal-and-accepted-release",no_implicit_reordering=True)
    c.add("logistics_plan","line-logistics","线边配送",vehicle_ref=c.ref("agv"),load_capacity_piece=2,
          destination_refs=[c.place("battery"),c.place("assembly"),c.place("paint")],
          identity_keys=["container","delivery-request","item","quantity","source-lot","received-by"],
          precedence="request != departed != arrived != consumed")
    c.add("identity_standard","vin-standard","车身与 VIN 身份契约",physical_key="body-id",
          assigned_identifier="test-VIN",assignment_requires=["unique-allocation","configuration-version","physical-scan"],
          fixture_format=dict(length=17,excluded_letters=["I","O","Q"]),
          boundary="测试编号无真实车辆注册含义；真实 VIN 编码及签发方规则需接入获准来源")
    c.add("torque_plan","critical-torque","合装关键点",points=["M%02d"%i for i in range(1,17)],
          unit="mNm",lower=45000,upper=55000,angle_mdeg=[60000,120000],
          evidence_key=["body-id","point","tool","program-revision","attempt"])
    for args in [("vin","VIN 与在制身份","车身号和 VIN 赋码唯一关联，重打标签不新增车辆",["vin-standard"]),
                 ("mixed","混流配置与缓存","按配置齐套和实际容量进入；重排与返修回线需受控接受",["body-buffer"]),
                 ("binding","关键件和拧紧","电池、电驱、车身序列号与配置匹配；每个拧紧点独立留证",["critical-torque"]),
                 ("logistics","线边物流","按容器与实点交接；到站与实耗分别记账，AGV 也受共享容量约束",["line-logistics"]),
                 ("repair","整车返修与终放行","返修影响的安全及功能检查重新完成；保留原车身份及原失败",["repair"]),
                 ("battery","电池分组与包谱系","电芯到模块到包逐层绑定，测试条件和 BMS 配置匹配",["module-16","pack-8","pack-10"])]:c.constraint(*args)
    c.scenario("S01","混流四车与共享缓存",["mixed","logistics"],{"requested_sequence":["E-S","E-L","E-S","E-F"],"buffer_capacity":2,"simultaneous_body_arrivals":["BODY1","BODY2","BODY3"],"departure_requests":[]})
    c.scenario("S02","重复赋码",["vin","atomicity"],{"requests":[{"body":"BODY1","test_vin":"ZZZAA1000AA000010"},{"body":"BODY2","test_vin":"ZZZAA1000AA000010"}]})
    c.scenario("S03","长续航错装电池",["binding","battery"],{"product_ref":c.ref("E-L"),"scanned_pack_ref":c.ref("pack-8"),"required_pack_ref":c.ref("pack-10")})
    c.scenario("S04","平均扭矩合格但单点失败",["binding"],{"point_values_mNm":[40000,60000]+[50000]*14,"lower":45000,"upper":55000})
    c.scenario("S05","返修回线仍是原车",["repair","mixed","history"],{"body":"BODY2","failed_attempt":1,"repair_attempt":2,"return_station":"EOL","old_receipt_attempt":1})
    c.scenario("S06","送达回执不能替代耗用",["logistics","material"],{"delivery_quantity":2,"arrived_quantity":2,"consumption_requests":[],"requested_report":"consumed"})
    c.scenario("S07","模块不足却报整包",["battery","material"],{"pack_ref":c.ref("pack-8"),"available_modules":7,"cells_per_module":16})
    c.scenario("S08","喷涂换色未清场",["mixed","quality"],{"previous_color":"white","next_color":"red","changeover_cleaning_evidence":None})
    c.scenario("S09","各规格电芯净需求",["battery","material"],{"demands":[{"product_ref":c.ref("E-S"),"quantity":2},{"product_ref":c.ref("E-L"),"quantity":1},{"product_ref":c.ref("E-F"),"quantity":1}]},"positive")
    c.gap("flow","完整整车混流与物流",["vin","mixed","logistics","repair"],"VIN 赋码、跨车间子件、缓存重排与返修再入线的完整契约",["docs/automotive-lydia.md","metamodels/factory.scm"],"保留所有七类区域，不能以原六工序教学模型代替")
    c.gap("components","关键件、点位与电池链",["binding","battery"],"嵌套序列号组合、产品配置、点位原始结果与电池分组条件",["mes/factory/setup.sls","mes/factory/pieces.sls"],"不能用单一物料批号代表电池包或各拧紧点")
    c.baseline("E-S",2,144000)
    return c.finish()


def coating():
    c=Case("F","F-coating","工业水性涂料制造厂",{
        "in_house":["配方称量", "投料分散", "研磨", "调配与取样", "受控调整", "过滤灌装", "留样", "换批清洗"],
        "purchased":["树脂乳液", "颜填料", "水与助剂", "包装容器"],
        "products":["F-White", "F-Gray", "F-Blue"],
        "physical_design_boundary":"合成质量份额用于批次语义验证；不进行树脂合成，不提供可销售的真实化学配方"},["EPA-paint-process"])
    for args in [("scale","配料秤","gauge","weigh"),("dissolver","分散釜","machine","mix"),
                 ("mill","研磨机","machine","grind"),("blend","调配釜","machine","blend"),
                 ("viscometer","黏度计","gauge","lab"),("fineness","细度计","gauge","lab"),
                 ("colorimeter","色差仪","gauge","lab"),("density","密度计","gauge","lab"),
                 ("filter","过滤装置","machine","filter"),("filler","灌装机","machine","packing"),
                 ("checkscale","净重秤","gauge","packing"),("cleaning","清洗工作站","machine","cleaning"),
                 ("tank","周转罐","fixture","wip"),("sample-cabinet","留样柜","fixture","lab")]:c.resource(*args)
    for machine in ("dissolver","blend","tank"):
        c.index[c.ref(machine)]["capacity"]=150000
        c.index[c.ref(machine)]["capacity_unit"]="g"
    for code,label in [("resin","树脂乳液"),("water","工艺水"),("white-pigment","白颜料"),("black-pigment","黑颜料"),
                       ("blue-pigment","蓝颜料"),("filler-material","填料"),("additive","功能助剂"),("clean-water","清洗水")]:c.item(code,label,unit="g")
    for code,label in [("can","5 kg 桶"),("lid","桶盖"),("label","产品批号标签"),("sample-bottle","留样瓶"),("filter-bag","滤袋")]:c.item(code,label)
    formulas={"White":[("resin",30000),("water",45000),("white-pigment",15000),("filler-material",8000),("additive",2000)],
              "Gray":[("resin",30000),("water",45000),("white-pigment",14500),("black-pigment",500),("filler-material",8000),("additive",2000)],
              "Blue":[("resin",30000),("water",45000),("white-pigment",12000),("blue-pigment",3000),("filler-material",8000),("additive",2000)]}
    for color,formula in formulas.items():
        bulk="bulk-"+color
        product="F-"+color
        c.item(bulk,color+"涂料散装批","make",unit="g",nominal_batch_g=100000,color=color)
        c.item(product,color+"5 kg 涂料","finish",net_mass_g=5000,color=color)
        c.route(bulk,bulk,[("weigh","配方版本与逐项称量","scale","run",300),("premix","投料预混","dissolver","mix",600),
                ("disperse","高速分散","dissolver","mix",1200),("grind","研磨","mill","run",1800),
                ("fineness","过程细度取样检验","fineness","inspect",90),("blend","调配","blend","mix",600),
                ("viscosity","黏度取样检验","viscometer","inspect",90),("color","颜色取样检验","colorimeter","inspect",90),
                ("density","密度取样检验","density","inspect",90),("adjust","获准追加与再次调配","blend","mix",300),
                ("recheck","调整后复验","viscometer","inspect",90),("filter","过滤并实称截留量","filter","run",300),
                ("retain","留样与批次质量放行","scale","inspect",90)],output_quantity=100000)
        for part,qty in formula:c.bom(bulk,part,qty,bulk+".weigh","raw",per=100000)
        c.spec(color+"-fine","研磨细度",bulk+".fineness","fineness","um",10,30)
        c.spec(color+"-viscosity","黏度",bulk+".viscosity","viscometer","mPa_s",1000,1500)
        c.spec(color+"-color","色差算例",bulk+".color","colorimeter","deltaE_x1000",0,1000)
        c.spec(color+"-density","密度",bulk+".density","density","mg_per_mL",1000,1500)
        c.spec(color+"-recheck","调整后黏度",bulk+".recheck","viscometer","mPa_s",1000,1500)
        c.add("formula","formula-"+color,color+"配方",bulk_item_ref=c.ref(bulk),nominal_output_g=100000,
              ingredients=[dict(item_ref=c.ref(p),mass_g=q) for p,q in formula],
              allowable_adjustments=[dict(item_ref=c.ref("water"),maximum_g=2000)],
              adjustment_requires=["original-measurement","engineering-reason","independent-approval","actual-dose","new-sample"],
              provenance="synthetic-engineering")
        c.route(product,product,[("fill","按批灌装并保留分装谱系","filler","run",15),("check","逐桶净重检查","checkscale","inspect",10),
                ("close","封盖","filler","run",10),("label","批号与留样关联","packing","run",10),("pack","包装实收","packing","pack",15)])
        c.bom(product,bulk,5000,product+".fill")
        c.bom(product,"can",1,product+".fill")
        c.bom(product,"lid",1,product+".close")
        c.bom(product,"label",1,product+".label","packaging")
        c.spec(color+"-net","包装净重",product+".check","checkscale","g",4990,5010)
    c.add("cleaning_plan","cleaning-plan","换色换批清洗",resource_refs=[c.ref("dissolver"),c.ref("mill"),c.ref("blend"),c.ref("filter"),c.ref("filler")],
          cleaner_item_ref=c.ref("clean-water"),nominal_cleaner_g=10000,
          release_checks=["line-clearance","previous-batch-accounted","rinse-observation","independent-release"],
          next_batch_cannot_start_until="cleaning-release-evidence",spent_cleaner_destination_ref=c.place("scrap"))
    c.add("mass_balance_standard","mass-balance","批次实际质量账",unit="g",
          input_terms=["initial-actual-doses","approved-additional-doses","received-merge-transfers"],
          output_terms=["packaged-good","samples","filter-retention","documented-spillage","remaining-bulk","sent-transfers"],
          tolerance_g=0,rule="每一来源有实际量，合拆批是带谱系的转移，不重复计入总厂投入")
    c.add("retention_plan","retention","留样计划",samples_per_batch=1,net_mass_per_sample_g=100,
          container_item_ref=c.ref("sample-bottle"),store_ref=c.ref("sample-cabinet"),retention_s=31536000,
          identity_keys=["batch","formula-revision","sample-round","container","collector","time"])
    c.auxiliary("water",1000,"合格处置后实投调整水；不自动修改原配方")
    c.auxiliary("sample-bottle",1,"封存 100 g 留样")
    c.auxiliary("filter-bag",1,"本批过滤耗材，污染后退出可用库存")
    c.auxiliary("clean-water",10000,"本批结束后一次清洗；单列清洗水与废液账")
    c.process_inputs.extend([
        dict(kind="process-observations",trigger="when-current-batch-requests-measurement",
             viscosity_before_mPa_s=1600,viscosity_after_mPa_s=1250,
             sampling="过程检查使用封闭回路测量并全量回流；单独封存留样 100 g，任何未回流量必须追加去向"),
        dict(kind="adjustment-request",formula_ref=c.ref("formula-White"),item_ref=c.ref("water"),quantity=1000,unit="g",
             trigger="after-out-of-limit-observation-and-independent-approved-disposition"),
        dict(kind="scale-observations",trigger="at-actual-filtering-sampling-and-packaging",
             sample_g=100,filter_retained_g=300,documented_spill_g=500,remaining_bulk_g=100,
             filled_net_weights_g=[5000]*20,spent_cleaner_g=10000,
             boundary="外部秤读数是输入；来源消耗、损耗确认、收率和放行由执行产生，不预写事实")])
    for args in [("formula","配方版本与动态调整","工艺配方、批次实例与追加批准独立；调整不改原定义和原投料",["formula-White","formula-Gray","formula-Blue"]),
                 ("mass","实际产率与物料平衡","按实称投入与全部去向核算；不得以理论量覆盖实际损耗",["mass-balance"]),
                 ("merge","批次合拆与继承","兼容且放行的来源才可合批；每次分装保留来源比例和数量",["bulk-White","bulk-Gray","bulk-Blue"]),
                 ("cleaning","清洗和占用","清洗占用设备；完整记录清洗水与废液，未放行不能投下一批",["cleaning-plan"]),
                 ("feedback","过程质量反馈","超差取样触发待处置，追加后重新取样；自动过时不代表合格",["retention"]),
                 ("units","质量体积与取样计量","g 与 mL 不可直接相加；换算必须引用该批测定密度及条件",["mass-balance"])]:c.constraint(*args)
    c.scenario("S01","配方比例和称量偏差",["formula","mass"],{"formula_ref":c.ref("formula-White"),"actual_resin_g":31000,"planned_resin_g":30000,"allowed_weighing_deviation_g":100})
    c.scenario("S02","追加后全部去向守恒",["formula","mass","feedback"],{"initial_doses_g":100000,"additional_water_g":1000,"packaged_g":100000,"sample_g":100,"filter_retained_g":300,"spill_g":500,"remaining_g":100},"positive")
    c.scenario("S03","配方不同拒绝合批",["merge"],{"batches":[{"id":"LOT-W","formula_ref":c.ref("formula-White"),"mass_g":50000},{"id":"LOT-B","formula_ref":c.ref("formula-Blue"),"mass_g":50000}],"compatibility_approval":None})
    c.scenario("S04","同配方合批再分装",["merge","mass"],{"sources":[{"id":"LOT-A","mass_g":30000},{"id":"LOT-B","mass_g":70000}],"split_masses_g":[40000,60000],"homogeneous_blend_observation":True},"positive")
    c.scenario("S05","清洗未放行即换色",["cleaning","resources"],{"previous_formula_ref":c.ref("formula-Blue"),"next_formula_ref":c.ref("formula-White"),"cleaning_water_g":10000,"rinse_check":None,"intent":"start-next-batch"})
    c.scenario("S06","调整后沿用旧取样",["feedback","quality"],{"before_adjustment_viscosity_mPa_s":1600,"current_sample_round":2,"submitted_sample_round":1,"additional_water_g":1000})
    c.scenario("S07","未计留样造成多报产量",["mass","receipt"],{"actual_input_g":100000,"sample_g":100,"reported_packaged_g":100000,"all_other_outputs_g":0})
    c.scenario("S08","体积质量混算",["units"],{"actual_volume_mL":1000,"measured_density_mg_per_mL":1250,"reported_mass_g":1000})
    c.scenario("S09","釜容与并发占用",["resources","formula"],{"vessel_capacity_g":150000,"batch_requests_g":[100000,100000],"simultaneous":True})
    c.gap("batch","批次配方与质量守恒",["formula","mass","merge","units"],"可变实际投料、分装产率、质量体积换算与多来源合批谱系",["metamodels/factory.scm","mes/factory/pieces.sls","mes/factory/flow.sls"],"不把每克当独立装配件，不以离散固定 BOM 替代实际批次账")
    c.gap("feedback","过程反馈、清洗与留样",["feedback","cleaning"],"过程取样、追加复验、清洗资格和非成品物料去向",["metamodels/factory.scm","mes/factory/mom/quality.sls"],"完整保留过程制造要求，不宣称离散路线运行等于覆盖")
    c.baseline("F-White",20,57600)
    return c.finish()


def all_cases():
    return [bearing(),bcm(),harness(),gearbox(),vehicle(),coating()]

