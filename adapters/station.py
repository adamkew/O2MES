"""Project model-bound tasks for the authenticated station. MES rechecks every write."""
import time
from policy import require, permissions, OPERATIONS, ACTIONS
from fulfillment import fulfillment_tasks
from assurance import assurance_tasks


def field(label, options=None):
    return dict(label=label, options=options)


def number(label, low=0, high=2147483647):
    return dict(label=label, min=low, max=high)


def dispatches(relay, person):
    status = relay.live.post({"query": "status"})
    slot = "machine" if person["role"] == "edge" else "worker"
    runs = [r for r in status["runs"] if r[slot] == person["resource"]]
    return dict(ok=True, project=relay.project, resource=person["resource"], revision=status["revision"],
                seq=status["seq"], runs=runs, valid_tokens=[r["token"] for r in runs
                if r["state"] in ("dispatched", "accepted", "running", "paused")])


PHASES = {"awaiting-stock": "待仓库实点接收", "processed": "待转序", "dispatched": "待接单", "accepted": "待开工", "permitted": "已许可，待设备开工", "running": "执行中", "paused": "已暂停",
          "inspecting": "待检", "unknown": "待核实", "pending": "待审批", "held": "已冻结",
          "scheduled": "待投放", "completed": "已完成", "cancelled": "已撤销", "waiting": "等待",
          "short_closed": "已短结", "open": "待维修", "working": "维修中", "review": "待验收",
          "closed": "已关闭", "available": "可用", "offline": "离线", "unqualified": "资质无效",
          "calibration": "量具校准已过期", "off-shift": "未开班", "busy": "占用"}
PROOF = field("凭据编号")
REASON = field("原因或依据")
VALUE = number("实测值", -2147483648)
LABELS = {"accept": "放行", "rework": "返工", "scrap": "报废", "reject": "拒收",
          "resume": "继续", "transfer": "转机", "restart": "重做", "reinspect": "换人重检"}


def area_for(role, section):
    # A cross-domain task stays with its responsible station. For example,
    # independently accepting a repair belongs to maintenance.
    if section in ("流程", "业务单据"):
        return OPERATIONS["roles"][role]["areas"][0]
    if section in ("维修", "资源"):
        return "maintenance"
    if section in ("检验", "单件", "召回") or (role == "inspector" and section == "派工"):
        return "quality"
    if section == "库存" or (section == "在制" and role in ("warehouse", "inspector")):
        return "inventory"
    return "production"


def management_cards(card, status, ops, detailed):
    # Summaries have exactly the same event boundary as the task cards.
    # Keep the manager's response aggregate-only, including at the API.
    sections = {"production": "工单", "quality": "检验", "inventory": "库存", "maintenance": "维修"}
    if not ops:
        card("工单", "工艺执行", "此工厂未配置制造运营。")
        return
    for area, spec in OPERATIONS["areas"].items():
        values = ops["indicators"][area]
        detail = " · ".join(f"{label} {values[key]}" for key, label in spec["indicators"].items())
        d = ops["delivery"]
        if area == "production":
            total = d["commitments"]
            detail += (f'\n原单净可交达标 {d["covered"]}/{total}' if total else "\n暂无有效原单")
        for group, key, label, owner in OPERATIONS["attention"]:
            if (group == "delivery" and area == "production") or group == area:
                count = (d if group == "delivery" else values)[key]
                if count:
                    detail += f'\n{label} {count} · {OPERATIONS["roles"][owner]["name"]}'
        card(sections[area], spec["name"], detail, indicators=values)
    if detailed:
        for lot in status["wip"]:
            card("在制", lot["id"], f'{lot["order"]} · {lot["step"]} × {lot["qty"]} · {lot.get("detail") or PHASES.get(lot["phase"], lot["phase"])}')
        for m in ops["measurements"]:
            if not m["pass"]:
                card("检验", m["spec"], f'#{m["token"]} · {m["value"]} {m["unit"]} · 超差')
        for gap in ops.get("material_gaps", []):
            card("库存", gap["sku"], f'缺口 {gap["short"]} {gap["unit"]}')


def work(relay, actor):
    person = relay.people[actor]
    role, resource = person["role"], person.get("resource", actor)
    allowed = permissions(person)
    status = relay.live.post({"query": "status"})
    revision = status["revision"]
    # Compiled project definitions are immutable for a given release.
    active = getattr(relay, "compiled", None)
    if not active or active["revision"] != revision:
        active = relay.studio("/active").request()
        require(active.get("revision") == revision, "生产版本已切换，请刷新", 409)
        relay.compiled = active
    require("runs" in status and "ir" in active, "岗位终端需要已发布的工厂模型", 409)
    model = active["model"]
    org = next(iter(model.get("operations", [])), {})
    ops, execution = status.get("operations") or {}, status.get("execution") or {}
    steps = {(s["recipe"], s["op"]): s for s in active["ir"]}
    control = next((s["control"] for s in active["ir"] if s.get("control")), None)
    lots = {x["id"]: x for x in status["wip"]}
    parts = {p["id"]: p for p in model["parts"]}
    cards = []

    def card(section, title, detail, *, indicators=None):
        actions = []
        entry = dict(area=area_for(role, section), section=section, title=title, detail=detail, actions=actions)
        if indicators is not None:
            entry["indicators"] = indicators
        cards.append(entry)

        def add(label, verb, *args):
            if verb in allowed:
                spec = ACTIONS[verb]
                actions.append(dict(label=label, command=[verb, *args], tone=spec["tone"], receipt=spec["receipt"]))
                return actions[-1]
        return add

    for case in execution.get("workflows", []):
        if case["state"] == "open" and resource in case["actors"] and "workflow-step" in allowed:
            step = case["stages"][case["position"]-1]
            add = card("流程", case["workflow"] + " · " + step["id"],
                       f'{case["job"]} / {case["lot"]} · {case["reason"]} · 返回 {case["resume"]}'
                       + (' · 超时转办 ' if case.get('overdue') else ' · ') + case.get('active_skill', step['skill']))
            choices = {o['result']: o['result'] + ' → ' + o['target'] for o in step.get('outcomes', [])}
            if step['action'] == 'authorize':
                choices = {'hold': '暂缓，继续锁定', 'release': '独立复核通过，放行'}
            if case.get('hold_ref'):
                cards[-1]['detail'] += '\n暂缓凭据 · ' + case['hold_ref']
            add("完成节点", "workflow-step", case["id"], case["position"], resource,
                field("已验收的维修单号" if step["action"] == "repair" else "办理结果", choices or None), PROOF,
                *([case['hold_ref']] if case.get('hold_ref') else []))

    if role in ("supervisor", "manager"):
        management_cards(card, status, ops, role == "supervisor")

    if role in ("planner", "erp", "auditor", "operator", "leader", "supervisor"):
        if "schedule-job" in allowed:
            for recipe in model["recipes"]:
                part = parts[recipe["part"]]
                add = card("计划", recipe["id"], f'{part["id"]} · {part["unit"]}')
                add("排入计划", "schedule-job", field("计划", [s["id"] for s in org.get("schedules", [])]),
                    field("工单号"), part["id"], part["unit"], number("计划数量", 1), number("优先级", 0, 100),
                    0, number("交期", 1, 8640000000000000) | {"datetime": True}, recipe["id"])
        for job in ops.get("jobs", []):
            key, state = job["id"], job["phase"]
            stage = "已投放，未开工" if state == "running" and job["start_ms"] is False else PHASES.get(state, state)
            detail = (f'{job["part"]} · {job["recipe"]} · {stage} · 优先级 {job["priority"]}\n'
                       f'计划 {job["qty"]}　入库 {job["good"]}　可交 {job.get("deliverable_qty", job["good"])}'
                       f'　冻结 {job.get("held_qty", 0)}　报废 {job.get("scrapped_qty", 0)}'
                       f'　已补产 {job["makeup_qty"]}　未交 {job["uncovered_qty"]}')
            if job.get("makeup_for"):
                detail += f'\n原工单 {job["makeup_for"]}'
            if job.get("short_reason"):
                detail += " · 短结依据 " + job["short_reason"]
            if state == "scheduled":
                recipe = next((p for p in model["recipes"] if p["id"] == job["recipe"]), None)
                if recipe and recipe["steps"]:
                    op = recipe["steps"][0]
                    execution_step = steps.get((job["recipe"], op["id"]), {})
                    strategy = (execution_step.get("control") or {}).get("strategy", {}).get("mode", "standard")
                    needs = "、".join(x["pool"] for x in op["requires"])
                    hints = OPERATIONS["startHints"]
                    detail += (f'\n首工序 {op["id"]} · 需要 {needs} · 按齐套、班次和资源条件派工。'
                               + hints.get(strategy, hints["standard"]))
            add = card("工单", key, detail)
            if state == "scheduled":
                if not ops.get('fulfillment') or any(x['id'] == key and x['ready_to_release'] for x in ops['fulfillment']['jobs']):
                    add("投放工单", "release-job", key)
                add("撤单", "cancel-job", key, REASON)
            elif state in ("waiting", "running"):
                add("挂起", "hold-job", key, REASON)
            elif state == "held":
                add("恢复", "resume-job", key)
            if state in ("scheduled", "held", "waiting", "running"):
                add("调整优先级", "reprioritize-job", key, number("优先级", 0, 100), REASON)
                if not job.get("makeup_for") and (state == 'scheduled' or not ops.get('fulfillment')):
                    add("调整数量", "resize-job", key, number("新计划数量", job["good"] + 1, 1000000), REASON)
                if state != "scheduled" and job["can_withdraw"] and not ops.get('fulfillment'):
                    add("短结", "short-close-job", key, REASON)
            elif job["makeup_available_qty"] > 0:
                add("下达补产", "makeup-job", key, field("补产工单号"), number("补产数量", 1, job["makeup_available_qty"]), REASON)

    if role in ("operator", "inspector", "edge", "planner", "auditor", "leader"):
        cycles = {x["token"]: x for x in status.get("device_cycles", [])}
        for release in status.get("pending_releases", []):
            if role == "edge" and release["machine"] == resource:
                card("派工", f'#{release["token"]}  等待设备释放', resource + " · 已报工")(
                    "确认释放", "release-resource", release["token"], resource, PROOF)
        for r in status["runs"]:
            if role == "edge" and r["machine"] != resource:
                continue
            if role in ("operator", "inspector") and r["worker"] != resource:
                if role != "inspector" or not any(c["resource"] == r["worker"] and c["employee"] == actor
                                                   for c in ops.get("capabilities", [])):
                    continue
            token, state = r["token"], r["state"]
            lot = lots[r["members"][0]]
            step = steps[(lot["recipe"], r["step"])]
            c = step.get("control")
            detail = f'{lot["order"]} · {", ".join(r["members"])} × {r["qty"]}\n{r["machine"]} / {r["worker"]}'
            if standard := r.get('station_standard'):
                detail += f'\n工序标准 · {standard["id"]} · {standard["digest"]}'
                for m in ops.get('staged', []):
                    if m['token'] == token and m['policy'] == 'manual':
                        detail += f'\n待实耗 · {m["sku"]} × {m["qty"]} · {m["source"]}'
            materials = [m for m in ops.get("staged", []) if m["token"] == token and m["policy"] == "scan"]
            for m in materials:
                detail += f'\n{"已扫码" if m["scanned"] else "待投料"} · {m["sku"]} × {m["qty"]} · {m["source"]}'
                if role == "operator":
                    card("库存", f'{m["lot"]} · {m["sku"]}', f'#{token} · {m["source"]} × {m["qty"]} · '
                         + ("已扫码" if m["scanned"] else "待投料，请在生产管理中扫码"))
            if r["equipment_state"]:
                detail += " · " + r["equipment_state"]
            device = cycles.get(token, {})
            automatic = r["device_controlled"]
            cycle = device if state == "unknown" and device.get("review") else None
            if cycle:
                problem = ("设备读数缺失" if cycle["review"] == "missing"
                           else f'设备回传 {cycle["observed"]}，工件号冲突')
                detail += f'\n原工件 {cycle["piece"]} · {problem}'
                if cycle["review_mode"] != "onsite":
                    detail += "\n工艺要求保持锁定"
                elif not cycle.get("survey_ref"):
                    detail += "\n已锁定，等待独立复读"
                else:
                    outcome = "补收完工" if cycle["survey_phase"] == "complete" else "原位续作"
                    detail += f'\n已独立复读，等待调度员 {c["planner"]} 扫码核实后{outcome}'
            elif r["cause"]:
                detail += " · " + {"internal": "内部暂停", "external": "外部等待",
                                  "lost": "设备失联"}.get(r["cause"], r["cause"])
            blocked = any(e["policy"] == "hold" and e["status"] == "expired" and e["target"] == r["step"]
                          for batch in r["members"] for e in lots[batch].get("constraints", []))
            if blocked:
                detail += "\n超过开工期限，等待调度员复核"
            app = r.get("application") or {}
            owned = set(app.get("commands", ()))
            if "finish-work" in owned:
                owned.add("report")
            # An enabled scan action does not replace earlier UID, fixture
            # or readback steps that the application doesn't perform.
            setup = state == 'accepted' and (
                (r.get('needs_uid') and 'bind-unit' not in owned) or
                (r.get('pending_inputs') and 'fit-input' not in owned) or r.get('pending_batches') or r.get('needs_program') or
                ('scan-material' not in owned and any(not m['scanned'] for m in materials)))
            show_app = not setup and (role == 'operator' or (role == 'edge' and app.get('role') == 'operator+edge'))
            if show_app:
                for action in app.get("actions", ()):
                    detail += "\n" + action["instruction"]
                for action in app.get("blocked", ()):
                    detail += "\n" + action["label"] + ' · 未满足：' + '、'.join(action['blocked_by'])
            offer = card("派工", f'#{token}  {r["step"]} · {PHASES[r["phase"]]}', detail)

            def add(label, verb, *args):
                if verb not in owned:
                    offer(label, verb, *args)

            if show_app:
                for action in app.get("actions", ()):
                    fields = [number(i["label"], 1) if i["type"] == "positive" else field(i["label"])
                              for i in action["inputs"]]
                    add(action["label"], "invoke-operation", token, action["id"], resource, *fields)
            if r.get("deadline"):
                cards[-1]["deadline"] = r["deadline"]
            if state == "dispatched":
                add("接单", "ack", token)
            elif state == "accepted":
                pending = [m for m in materials if not m["scanned"]]
                program = r.get("needs_program")
                if any(h["event"] == "divert" for h in step.get("hooks", [])):
                    add("转线外复核", "divert", token, resource, field("离线原因"), PROOF)
                if r.get("needs_uid") and "bind-unit" not in owned:
                    add("登记单件", "bind-unit", token, field(r["needs_uid"]), resource, PROOF)
                elif r.get("pending_inputs") and "fit-input" not in owned:
                    for slot in r["pending_inputs"]:
                        add(f'核验 {slot["sku"]} · {slot["station"]} / 位 {slot["slot"]}',
                            "fit-input", token, slot["slot"], field("扫描站位"), field("扫描来源批号"),
                            field("实物号"), resource, PROOF)
                elif r.get("pending_batches"):
                    for batch in r["pending_batches"]:
                        add(f'核验选配批料 {batch["sku"]} × {batch["qty"]}', "verify-batch", token,
                            field("扫描来源批号"), number("实点数量", 1, batch["qty"]), resource, PROOF)
                elif program and program.get("device_required"):
                    cards[-1]["detail"] += "\n等待设备回读批准程序和实际参数"
                elif program:
                    args = []
                    for p in program["settings"]:
                        args.extend([p["id"], number(p["id"]+" ("+p["unit"]+")", p["lower"], p["upper"]), p["unit"]])
                    add("核验设备回读", "prove-program", token, field("实际设备"), field("实际程序号"),
                        number("程序版次", 1), PROOF, *args)
                elif automatic and device.get("phase") != "queued":
                    cards[-1]["detail"] += "\n等待设备排队回执"
                elif not pending and not blocked:
                    add("确认开工", "begin-work", token)
                for m in pending:
                    add(f'扫码投料 · {m["lot"]} / {m["sku"]} / {m["source"]}', "scan-material", token,
                        m["lot"], field("扫描来源批号"), number("数量", m["qty"], m["qty"]), resource, PROOF)
            elif state == "paused":
                add("继续加工", "continue-work", token)
            elif state == "running":
                pending = [v for v in r.get("visits", []) if v["done"] < v["required"]]
                for v in ([] if automatic else pending):
                    add(f'{v["lot"]} · 登记单件（完成 {v["done"]}/{v["required"]}）', "record-unit",
                        token, v["lot"], field("单件号"), field("动作", {"begin": "开始", "next": "推进", "end": "完成"}), PROOF)
                if not automatic and r.get("awaiting_release"):
                    add("确认设备释放", "release-resource", token, r["machine"], PROOF)
                manual = [m for m in ops.get("staged", []) if m["token"] == token and m["policy"] == "manual"]
                if r["phase"] == "permitted":
                    cards[-1]["detail"] += "\n已许可，等待设备实际开工"
                    continue
                for m in manual:
                    add(f'确认实耗 · {m["sku"]} / {m["source"]}', "consume-input", token, m["lot"],
                        field("扫描来源批号"), number("实际数量", 1, m["qty"]), resource, PROOF)
                ready = not manual and not pending and (not r.get("awaiting_release") or r.get("independent"))
                if c:
                    if ready:
                        add("完成加工", "finish-work", token)
                    add("内部暂停", "suspend", token, "internal")
                    add("外部等待", "suspend", token, "external")
                if ready and not (c and c.get("standards")) and not step.get("specifications"):
                    if step["kind"] in ("inspect", "test"):
                        add("报工", "report", token, number("合格数"), number("返工数"), number("报废数"))
                    else:
                        add("合格报工", "report", token, number("合格数", 1, r["qty"]), 0, 0)
            elif state == "unknown":
                if cycle:
                    if (role == "planner" and resource == c["planner"] and
                            cycle.get("survey_ref") and cycle["review_mode"] == "onsite"):
                        add("现场核实在制", "confirm-wip", token, r["epoch"], resource, field("设备实物序号"),
                            field("在制工件号"), cycle["survey_ref"], PROOF)
                    continue
                if automatic:
                    if device.get("phase") == "complete":
                        add("确认已完成", "verify", token, "completed", resource, PROOF)
                    elif device.get("phase") == "ready" and device.get("witness_epoch") == r["epoch"]:
                        add("原位续作", "verify", token, "running", resource, PROOF)
                    else:
                        cards[-1]["detail"] += "\n等待本次设备复核，不能人工推断状态"
                    continue
                choices = {"completed": "已完成", "failed": "未完成"}
                if r["previous"] != "inspecting":
                    choices.update(running="正在加工")
                add("核实现场", "verify", token, field("现场状态", choices), resource, PROOF)
            elif state == "pending":
                for i in execution.get("incidents", []):
                    if i["token"] == token:
                        for p in i["options"]:
                            if p["feasible"]:
                                add(LABELS[p["action"]] + " · " + p["target"], "approve-recovery",
                                    token, p["action"], p["target"], resource, PROOF)
                if any(m["token"] == token for m in ops.get("staged", [])):
                    add("撤销未投料派工", "withdraw-dispatch", token, resource, PROOF)
                if r.get("settleable") and role == "planner" and resource == c["planner"]:
                    settle = card("派工", f'#{token}  余料退回与损耗', detail +
                                  f'\n请确认已停机并清点实物。共 {r["qty"]} 套，仅退回完整套料。'
                                  '未退回的套数全部计为损耗。提交后将撤销本次派工并挂起工单。')
                    settle("核销已投套料", "settle-kit", token, resource,
                           number(f'退回完整套数（0 – {r["qty"]}，0 表示全部损耗）', 0, r["qty"]),
                           field("停机与实物清点凭据编号"))
            if c and state not in ("unknown", "pending"):
                add("登记失联", "lost", token)
            if role == "inspector" and (state == "inspecting" or (not c and step.get("specifications"))):
                inspection(card, status, step, r, actor)

    if role in ("operator", "warehouse", "planner", "inspector", "leader"):
        for gap in ops.get("material_gaps", []):
            card("在制" if role == "leader" else "库存", "共享库存缺口 · " + gap["sku"],
                 f'待备 {gap["need"]} · 可用 {gap["available"]} · 缺 {gap["short"]} {gap["unit"]}，按实际领料占用')
        custody = {(r['wip'], r['token']): r for r in (ops.get('fulfillment') or {}).get('outside', [])}
        signatures = set()
        for w in lots.values():
            if w['phase'] == 'processed' and role in ('warehouse', 'planner'):
                protocol = steps[(w['recipe'], w['step'])]['control'].get('outsideProcess')
                if protocol:
                    entry = custody.get((w['id'], w['exit_token']))
                    supplier = protocol['supplier']
                    detail = f"{w['order']} / {w['step']} / {supplier} / {w['uid']}"
                    if not entry:
                        if role == 'warehouse':
                            card('库存', '待委外发运 · ' + w['id'], detail)(
                                '扫码发运', 'ship-outside', actor, PROOF, supplier, w['id'], w['exit_token'], field('复扫实物号'))
                        continue
                    state, shipment = entry['state'], entry['shipment']
                    if state == 'transit' and role == 'planner' and shipment not in signatures:
                        signatures.add(shipment)
                        codes = [r['uid'] for r in custody.values() if r['shipment'] == shipment]
                        card('在制', '待供应方签收 · ' + shipment, supplier + ' / ' + '、'.join(codes))(
                            '登记整行签收凭据', 'sign-outside', actor, field('供应方签收凭据'), shipment, supplier)
                    if state == 'supplier' and role == 'warehouse':
                        card('库存', '在外待回厂 · ' + shipment, detail)(
                            '实点回厂', 'receive-outside', actor, PROOF, shipment, supplier,
                            field('供应炉次'), field('报告凭据，未到填 -'), field('回厂实物号'))
                    if state == 'received' and role == 'planner':
                        card('在制', '回厂待补证明 · ' + entry['receipt'], detail + ' / ' + entry['heat'])(
                            '登记本件证明', 'document-outside', actor, PROOF, entry['receipt'], field('供应报告凭据'), entry['uid'])
                    if state != 'documented':
                        continue
            if role == "planner":
                for edge in w.get("constraints", []):
                    if edge["status"] == "expired" and edge["policy"] == "hold" and (
                            not control or resource == control["planner"]):
                        card("在制", w["id"] + " · 超期复核", edge["source"] + " → " + edge["target"])(
                            "确认放行", "clear-wait", w["id"], edge["source"], edge["target"], edge["proof"],
                            resource, REASON, PROOF)
                if w["phase"] == "processed" and control and resource == control["planner"]:
                    step = steps[(w['recipe'], w['step'])]
                    checked = 'check-output' in (step['control'].get('application') or {}).get('commands', [])
                    fields = [field('复扫在制条码'), number('实收件数', 1)] if checked else []
                    card("在制", w["id"] + " · 待转序", w["order"] + ' · ' + w["step"])(
                        "确认转序", "move-next", w["id"], w["exit_token"], resource, PROOF, *fields)
                if w["reason"] == "choice":
                    choices = {"run": "执行", "skip": "跳过"}
                    if w["rework_left"]:
                        choices["return"] = "退回返工"
                    card("在制", w["id"] + " · 选做决定", w["step"])(
                        "确认决定", "step-choice", w["id"], w["step"], w["choice"],
                        field("本次决定", choices), REASON, PROOF)
            if w["phase"] not in ("held", "waiting"):
                continue
            missing = "　".join(f'{m["sku"]} × {m["qty"]}' for m in w["missing"])
            kit = {"staged": "已备料", "consumed": "已实耗", "no": "缺料" if missing else "本批可备，未占用"}[w["issued"]]
            selection = w.get("selection")
            if selection and w["issued"] == "no" and not missing:
                kit = "待选配 · " + selection["id"]
            add = card("在制", w["id"] + " · " + kit, f'{w["order"]} · {w["step"]} × {w["qty"]} · {PHASES[w["phase"]]}' +
                       ("\n缺料 " + missing if missing else ""))
            if w["phase"] == "held":
                if w.get("rejection"):
                    if resource == control["planner"]:
                        add(f'首件拒收 #{w["rejection"]} · 整改后复检', "correct-first", w["id"], w["rejection"],
                            resource, field("整改记录"), PROOF)
                else:
                    add("整改复检", "correct", w["id"])
            elif selection:
                if selection["reference"]:
                    add("整套退回 · " + selection["reference"], "unselect-kit", w["id"], w["step"], actor, PROOF,
                        selection["reference"])
                elif w["reason"] == "selection":
                    fields = []
                    for part in selection["parts"]:
                        fields.extend([field(part + " 来源批号"), field(part + " 实测凭据")])
                    add("按实测选配", "select-kit", w["id"], w["step"], actor, PROOF, selection["revision"], *fields)
            elif w.get("kit_standard"):
                policy = w["kit_standard"]
                args = [w["id"], w["step"], actor, PROOF]
                if w["reason"] == "prepare":
                    add(f'按工序备料 → {policy["point"]}', "prepare-kit", *args)
                for b in ops["staged"]:
                    if b["lot"] != w["id"] or not b["ticket"]:
                        continue
                    prior = b["delivery"] or b["ticket"]
                    label = f'{b["sku"]} · {b["source"]} × {b["qty"]} · {prior}'
                    scan = [*args, prior, field("复扫来源批号"), number("实点数量", 1, b["qty"])]
                    add("逐批退料 · " + label, "return-input", *scan, REASON)
                    if not w["returning"]:
                        if not b["delivery"] and w["reason"] == "delivery":
                            add(f'送达 {policy["point"]} · {label}', "deliver-input", *scan, field("交接点条码"))
                        if policy["exchange"] == "same-sku":
                            add("同料换批 · " + label, "exchange-input", *scan, field("新来源批号"), REASON)
            elif w["issued"] == "staged":
                add("退料", "return", w["id"])
            elif w["issued"] == "no":
                if not w["missing"] and w["id"] not in status["recalls"] and not any(
                        j["id"] == w["order"] and j["phase"] == "held" for j in ops.get("jobs", [])):
                    add("备料", "issue", w["id"])
                for rule in model.get("substitutes", []):
                    original, replacement = rule["requiredSku"], rule["replacementSku"]
                    if rule["approverAsset"] != resource or not any(m["sku"] == original for m in w["missing"]):
                        continue
                    needed = next(b["qty"] for b in parts[w["sku"]]["bom"] if b["part"] == original) * w["qty"]
                    options = {b["lot"]: f'{b["lot"]} · 库存 {b["qty"]}' for b in status["stock"]
                               if b["sku"] == replacement and b["qty"] >= needed and not b["owner"]
                               and not b["held"] and not b.get("expired") and
                               b.get("bin", parts[replacement]["bin"]) == parts[replacement]["bin"]}
                    if options:
                        add(f'批准替代 · {original} → {replacement} × {needed}', "approve-substitute",
                            w["id"], original, field("替代料批号", options), resource, REASON)
                if w["qty"] > 1 and not w["remaining"]:
                    add("拆批", "split", w["id"], number("拆出数量", 1, w["qty"] - 1))

    if role == "warehouse":
        plain = [p['id'] for p in parts.values() if p['kind'] == 'buy' and not any(x['part'] == p['id'] for x in org.get('incomingPlans', []))]
        if plain:
            add = card("库存", "到料登记", "扫描或输入物料批号，核对到料数量。")
            inputs = [field("批号"), field("物料", plain), number("到料数量", 1)]
            add("登记到料", "receive", *inputs)
            add("登记限期到料", "receive", *inputs, {"label": "失效时刻", "datetime": True})
        for b in ops.get("physical_lots", []):
            lot = b["lot"]
            free = b["qty"] - sum(x["qty"] for x in b["owners"])
            reserved = "".join(f' · {x["job"]} 占用 {x["qty"]}' for x in b["owners"])
            add = card("库存", lot, f'{b["sku"]} · 整批 {b["qty"]} {b["unit"]} · {b["bin"]}\n未占用 {free}' +
                       reserved + (" · 过期" if b["expired"] else "") + (" · 隔离" if b["held"] else ""))
            count = next((c for c in ops["counts"] if c["lot"] == lot and c["phase"] == "pending"), None)
            if count:
                cards[-1]["detail"] += (f'\n账面 {count["book"]} → 实盘 {count["observed"]} · 差异 {count["delta"]} '
                                         f'{count["unit"]} · 确认后按实盘调整')
                add("复核盘差", "reconcile", lot, actor, REASON)
            if b["can_count"]:
                add("盘点", "count-stock", lot, b["bin"], number("实盘数量"), b["unit"], actor)
            if b["can_move"]:
                bins = [p["id"] for p in model["places"] if p["kind"] == "bin" and p["id"] != b["bin"]]
                if bins:
                    add(f'移库 · 整批 {b["qty"]} {b["unit"]}', "move-stock", lot, b["bin"],
                        field("目标库位", bins), actor, b["qty"])

    if role in ("maintenance", "inspector", "planner", "auditor", "supervisor"):
        plans = [p["id"] for p in org.get("services", []) if not any(
            r["plan"] == p["id"] and r["phase"] != "closed" for r in ops["repairs"])]
        if role == "maintenance" and plans:
            add = card("维修", "设备报修", "选择维修计划并填写故障依据。")
            add("报修", "open-repair", field("维修单号"), field("维修计划", plans),
                number("完修期限", 1, 8640000000000000) | {"datetime": True}, REASON)
        for repair in ops.get("repairs", []):
            key, phase = repair["id"], repair["phase"]
            actors = "、".join(repair["eligible"]) or ("已验收" if phase == "closed" else "等待停机核实或合资格人员")
            add = card("维修", key, f'{repair["physical"]} · {PHASES[phase]} · {repair["reason"]} · {actors}')
            if actor not in repair["eligible"]:
                continue
            if phase == "open":
                add("开修", "start-repair", key, actor)
            if phase == "working":
                add("完修", "finish-repair", key, actor, PROOF)
            if phase == "review":
                cards[-1]["detail"] += (f'\n维修人 {repair["technician"]} · 完修凭据 {repair["evidence"]}'
                                        '\n通过后恢复资源，退回后保持停机。')
                add("验收", "verify-repair", key, actor, field("验收", {"pass": "通过", "fail": "不通过"}), REASON)
    if role in ("maintenance", "planner", "auditor", "edge", "leader"):
        for a in ops.get("capabilities", []):
            key = a["resource"]
            if role == "edge" and key != resource:
                continue
            detail = f'{a["pool"]} · {a["place"]} · {PHASES.get(a["status"], a["status"])}'
            if a["equipment_state"]:
                detail += " · " + a["equipment_state"]
            if a["status"] == "offline" and a["repair_plan"]:
                ticket = next((t for t in ops["repairs"] if t["machine"] == key and t["phase"] != "closed"), None)
                detail += " · " + (ticket["id"] + " " + PHASES[ticket["phase"]] if ticket else "待报修 " + a["repair_plan"])
                detail += "，独立验收通过后复机"
            add = card("资源", key, detail)
            if a["status"] == "offline":
                if a["can_restore"]:
                    add("恢复资源", "restore", key)
            elif a["employee"]:
                add("登记缺勤", "absent", key)
            else:
                add("登记故障", "fault", key)
                add("保养", "maintenance", key)
    if execution and model.get('businessApps') and 'app-step' in allowed:
        document_tasks(card, execution, model, role, resource)
    if execution and execution.get('case_standard'):
        review_tasks(card, execution, role, resource)
    if role in ("operator", "inspector", "auditor") and execution:
        lineage(card, status, control, resource)
    fulfillment_tasks(card, status, model, actor, resource, role, field, number, PROOF, REASON)
    assurance_tasks(card, status, actor, role, field, number)
    visible = OPERATIONS["roles"].get(role, {}).get("areas")
    return dict(ok=True, revision=revision, server_ms=time.time_ns() // 1000000, seq=status["seq"], name=status["name"],
                manifest=active.get("manifest"),
                cards=[c for c in cards if (not visible or c["area"] in visible) and (
                    c["actions"] or role in ("auditor", "planner", "edge", "erp", "leader", "manager", "supervisor")
                    or c["section"] in ("派工", "库存", "召回", "单件", "维修"))])


def inspection(card, status, step, run, actor):
    token, qty = run["token"], run["qty"]
    c = step.get("control")
    source = status["execution"] if c else status["operations"]
    records = [m for m in source["measurements"] if m["token"] == token]
    for spec in (c["standards"] if c else step["specifications"]):
        key = spec["id"]
        latest = {m.get("piece", 0): m for m in records if m.get("characteristic", m.get("spec")) == key}
        detail = f'{spec["lower"]} – {spec["upper"]} {spec["unit"]} · {run["machine"]}'
        if c:
            detail += f' · 规范 v{spec["revision"]}'
        progress = run.get("inspection") or {}
        mode = progress.get("sampling", c["sampling"] if c else "batch")
        if progress.get("expanded_by"):
            pending = next((x["pieces"] for x in progress["remaining_checks"] if x["characteristic"] == key), [])
            detail += (f'\n{progress["rule"]} v{progress["revision"]} · 已升级全检 · '
                       + ("待检件号 " + "、".join(map(str, pending)) if pending else "本特性已覆盖"))
        if mode == "sample":
            detail += f' · 抽检 {min(qty, c["count"])} 件'
        elif mode == "all":
            detail += f' · 逐件检验 {qty} 件'
        for i, m in sorted(latest.items()):
            detail += f'\n{"第 " + str(i) + " 件 · " if i else ""}{m["value"]} {m["unit"]} · '
            detail += ("合格" if m["pass"] else f'超差 {m.get("failed", qty)} 件') + " " + m.get("reference", "")
        add = card("检验", f'#{token}  {key}', detail)
        if not c:
            if not latest:
                add("登记实测", "measure", token, key, actor, VALUE, spec["unit"])
            continue
        base = [token, key, spec["revision"], VALUE, spec["unit"], spec["gauge"], run["worker"],
                number("超差件数", 0, qty if mode == "batch" else 1), PROOF]
        if mode == "batch" and not latest:
            add("登记实测", "reading", *base, "-")
        elif mode != "batch" and len(latest) < qty:
            add("登记实测", "reading", *base, "-", number(f"件序号（1 – {qty}）", 1, qty) | {"leading": True})
        for i, m in sorted(latest.items()):
            add((f'第 {i} 件 · ' if i else "") + f'更正 {m["reference"]}', "reading",
                *base, m["reference"], *([i] if i else []))
    for t in status["tasks"]:
        if t["ticket"] == token:
            proof = [records[-1]["reference"]] if c else []
            add = card("检验", f'#{token}  检验处置', f'{t["target"]} × {qty} · 最新读数 {proof[0] if proof else len(records)}')
            for action in t["actions"]:
                add(LABELS[action], "signal", t["target"], token, action, run["worker"] if c else actor, REASON, *proof)


def document_tasks(card, execution, model, role, resource):
    units = {p['id']: p['unit'] for p in model['parts']}

    def control(f):
        if f['type'] in ('positive', 'integer'):
            return number(f['label'], 1 if f['type'] == 'positive' else -2147483648)
        return field(f['label'] + ' / ' + f['type'])

    def describe(cells):
        return ' · '.join(f'{f["label"]}：{f["value"]}' for f in cells)

    def evidence(p):
        if p['kind'] == 'receipt':
            return '\n'.join(f'#{r["seq"]} {r["time_ms"]} ms · 累计入库 / {r["part"]} · '
                             f'{r["lot"]} × {r["qty"]} {r["unit"]} → {r["bin"]}' for r in p['receipts'])
        if p['kind'] == 'consumption':
            return '\n'.join(f'#{r["seq"]} {r["time_ms"]} ms · {p["step"]} / {p["source"]} · '
                             f'{r["lot"]} × {r["qty"]} {r["unit"]} · {r["reference"]}' for r in p['receipts'])
        return f'#{p["seq"]} {p["source"]} · {p["action"]} / {p["actor"]}'

    def offer(t, doc=None):
        if t['role'] != role or resource not in t['actors'] or t['blocked']:
            return
        app = next(a for a in model['businessApps'] if a['id'] == t['application'])
        edge = next(e for e in app['edges'] if e['id'] == t['id'])
        if doc:
            page = doc['page']
            ticket, prior = doc['id'], doc['prior']
            related = [f'{r["source"]} v{r["revision"]} · {r["document"]} / {r["origin"]} → '
                       f'{r["terminal"]} #{r["seq"]} / {r["actor"]} / {r["reference"]}' for r in doc['related']]
            data = {'form': '\n'.join([describe(doc['header']), *related]), 'job': doc['job'],
                    'lines': '\n'.join(describe(line['cells']) for line in doc['lines']),
                    'history': '\n'.join(f'{h["actor"]} / {h["reference"]} · {h["label"]} · {h["note"]} '
                                         + describe([*h['entries'], *h['results']]) for h in doc['history']),
                    'proofs': '\n'.join(evidence(p) for h in [*doc['history'], t] for p in h['proofs'])}
            details = [f'{b["label"]}：{data[b["kind"]]}' for b in page['blocks'] if data.get(b['kind'])]
            extra = [control(f) for f in t['entries']]
        else:
            ticket, prior = field('单据号'), '-'
            page = next(p for p in app['pages'] if p['id'] == next(n['page'] for n in app['states'] if n['id'] == t['from']))
            fs = app['objects'][0]['fields']
            cols = [control(f) for f in fs if f['scope'] == 'line']
            extra = [field('工单号'), 1 if cols else 0, *[control(f) for f in fs if f['scope'] == 'header'], *cols]
            details = [f'{p["recipe"]} / {p["step"]} / {p["source"]} · ' +
                       ('逐批实耗，核实来源和数量（' + units[p['source']] + '）' if p['kind'] == 'consumption'
                        else '成品累计入库' if p['kind'] == 'receipt' else p['action']) for p in edge['links']]
            details.extend(f'{r["id"]} 须引用 {r["source"]} v{r["revision"]} · {r["origin"]} → {r["terminal"]}'
                           for r in app['relations'])
        add = card('业务单据', app['title'] + ' · ' + (ticket if doc else page['title']),
                   '\n'.join([t['from'] + ' → ' + t['to'] + ' · ' + t['skill'], *details]))
        args = [app['id'], app['revision'], ticket, prior, t['id'], resource, role, PROOF, field('办理说明'), *extra]
        action = add(t['label'], 'app-step', *args)
        if not doc and cols:
            action['lineWidth'] = len(cols)

    for t in execution['app_starts']:
        offer(t)
    for doc in execution['documents']:
        for t in doc['actions']:
            offer(t, doc)


def review_tasks(card, execution, role, resource):
    policy = execution['case_standard']
    pages = {p['stage']: p for p in policy['graph'] + policy['panels']}
    labels = dict(LABELS, release='放行', concede='限幅让步接收', approve='批准', reject='驳回')
    for c in execution['cases']:
        for t in c.get('tasks', []):
            if t['actor'] != resource or t['role'] != role:
                continue
            sn, stage = t['serial'], t['stage']
            panel = pages[stage]
            item = next((i for i in c['items'] if i['id'] == sn), {})
            data = {'impact': f'{c["source"]} · {c["reason"]} · {c.get("cause", "待调查")} · 涉及 {len(c["serials"])} 件',
                    'history': '；'.join(f'{e["actor"]} / {e["reference"]} · {e["reason"]}' for e in c['case_log']
                                        if sn == '-' or e['serial'] == sn),
                    'measurements': '；'.join(f'{v["id"]} {v["value"]} {v["unit"]}（{v["lower"]}–{v["upper"]}）'
                                              for v in item.get('readings', []))}
            if sn == '-':
                data['measurements'] = '；'.join(f'{i["id"]} · {labels.get(i["result"], "待处置")} '
                                                 + (i['scrap_case'] + ' / ' + i['scrap_reference'] if i.get('scrap_case') else '')
                                                 for i in c['items'])
            blocks = [data.pop(panel.get('lead', 'impact')), *data.values()]
            if t['proposal']:
                blocks.insert(0, ('已批准：' if stage == 'rework' else '待审方案：') + labels[t['proposal']])
            blocks.insert(0, f'主特性不得让步；{policy["feature"]} 让步限差 {policy["allowance"]} {policy["readings"][1]["unit"]}（0 禁止）')
            add = card('审理' if role != 'inspector' else '召回', f'{c["id"]} · {sn} · {panel["title"]}',
                       '\n'.join([panel['instruction'], *filter(None, blocks), '最新凭据 ' + c['prior']]))
            header = ['case-step', c['id'], sn, c['prior'], stage, resource, PROOF, t['revision'], t['repair']]
            if stage == 'measure':
                values = []
                for s in policy['readings']:
                    values += [s['id'], s['revision'], number(f'{s["id"]} 实测值 / {s["unit"]} · {s["gauge"]}', -2147483648), s['unit'], s['gauge']]
                add('记录本次实测', *header, *values)
            elif stage == 'review':
                for choice in t['choices']:
                    permit = [field('独立让步授权号')] if choice == 'approve' and t['proposal'] == 'concede' else []
                    add(labels[choice] + ' · ' + labels[t['proposal']], *header, choice, REASON, *permit)
            elif stage == 'propose':
                add('提交方案', *header, field('处置方案', {k: labels[k] for k in t['choices']}), REASON)
            else:
                add(panel['title'], *header, REASON)


def lineage(card, status, control, resource):
    execution = status["execution"]
    add = card("召回", "隔离与调查", "扫描来源批号或单件序列号，冻结受影响的在制品和成品。")
    add("发起隔离", "isolate", field("召回编号"), field("在制批号、实物号或序列号"), REASON)
    for c in execution["cases"]:
        if c["closed"] is not False or c.get('standard'):
            continue
        waiting = " · 待复检 " + "、".join(c["pending_checks"]) if c["pending_checks"] else ""
        add = card("召回", c["id"], f'{c["source"]} · {c["reason"]} · 涉及 {len(c["serials"])} 件' + waiting)
        if not c["investigation"]:
            add("登记调查", "investigate", c["id"], resource, PROOF)
        elif not waiting:
            add("结案", "close-case", c["id"], resource, PROOF)
    for u in execution["units"]:
        if u["scrapped"]:
            continue
        sn = u["id"]
        add = card("单件", sn, f'装配版本 {u["revision"]} · ' + ("隔离" if u["held"] else "在库") +
                   "\n" + "　".join(f'{p["slot"]} / {p["sku"]} / {p["lot"]}' + (" / " + p["uid"] if p.get("uid") else "") for p in u["parts"]))
        managed = execution.get('case_standard')
        stamp = next(([c['id'], c['prior'], t['revision']] for c in execution['cases'] for t in c.get('tasks', [])
                      if t['serial'] == sn and t['stage'] == 'rework' and t['actor'] == resource), [])
        rework = not managed or stamp
        for p in u["parts"]:
            if rework and not p.get("vacant"):
                add(f'拆除安装位 {p["slot"]}', "remove-part", sn, p["slot"], resource, PROOF, *stamp)
            if not p["reference"] and not p.get("vacant"):
                add(f'确认安装位 {p["slot"]}', "confirm-part", sn, p["slot"], field("扫描件批号"),
                    number("批内序号", 1), PROOF)
            if not rework:
                continue
            add(("补装" if p.get("vacant") else "更换") + f'安装位 {p["slot"]}', "replace-part", sn, p["slot"], field("备件批号"), resource, PROOF,
                *([field("核对站位"), field("备件实物号")] if p.get("uid") else []), *stamp)
        if managed:
            continue
        if u["held"]:
            add("报废单件", "scrap-unit", sn, resource, PROOF)
        ids = [c["id"] for c in execution["cases"] if not c["closed"] and c["investigation"] and sn in c["serials"]]
        if u["needs_check"]:
            ids.append("-")
        if ids and not any(p.get("vacant") for p in u["parts"]):
            s = control["recheck"]
            add(f'复检 · {s["id"]} ({s["unit"]})', "recheck", sn, field("召回编号（- 表示独立复检）", ids),
                s["id"], s["revision"], VALUE, s["unit"], s["gauge"], resource, PROOF)
