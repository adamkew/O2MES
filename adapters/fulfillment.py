"""Role tasks for the model-bound manufacturing closure protocol."""


def fulfillment_tasks(card, status, model, actor, resource, role, field, number, proof, reason):
    ops = status.get('operations') or {}
    flow = ops.get('fulfillment')
    if not flow or role == 'manager':
        return
    org = model['operations'][0]
    plans = {x['part']: x for x in org['incomingPlans']}
    lots = {x['id']: x for x in status['wip']}

    def qualified(skill):
        return any(c.get('employee') == actor and any(q['skill'] == skill and q['active']
                   for q in c.get('qualifications', [])) for c in ops['capabilities'])

    if role == 'warehouse':
        for sku in plans:
            add = card('库存', '待检来料 · ' + sku, '到货后先检验，独立放行后才能备料。')
            fields = [field('内部批号'), sku, number('实收数量', 1), 0, field('供应商'), field('供应商原批'), actor, proof]
            add('登记待检来料', 'receive-material', *fields)
            fields[3] = {'label': '有效截止时间', 'datetime': True}
            add('登记限期来料', 'receive-material', *fields)
    for item in flow['incoming']:
        plan = plans[item['part']]
        if item['state'] == 'pending':
            if qualified(plan['inspector']):
                add = card('检验', '来料实测 · ' + item['id'], f"{item['part']} · {item['samples']} 件抽样 · 当前凭据 {item['prior']}")
                for sample in range(1, item['samples'] + 1):
                    for check in plan['checks']:
                        if any(m['sample'] == sample and m['feature'] == check['id'] for m in item['readings']):
                            continue
                        add(f"样本 {sample} · {check['id']} ({check['unit']})", 'inspect-material', item['id'], sample,
                            check['id'], number('实测值', -2147483648), check['unit'], check['gauge'], actor, proof)
            if qualified(plan['approver']) and actor != item['employee'] and all(actor != m['employee'] for m in item['readings']):
                add = card('流程', '来料独立处置 · ' + item['id'], '\n'.join(
                    f"样本 {m['sample']} {m['feature']} = {m['value']} {m['unit']} · {'合格' if m['pass'] else '超差'}" for m in item['readings']) or '尚无实测')
                if len(item['readings']) == item['samples'] * len(plan['checks']) and all(m['pass'] for m in item['readings']):
                    add('独立放行', 'release-material', item['id'], item['prior'], 'release', actor, proof, reason)
                add('拒收', 'release-material', item['id'], item['prior'], 'reject', actor, proof, reason)
        elif item['state'] == 'rejected' and role == 'warehouse':
            card('库存', '拒收退供 · ' + item['id'], f"剩余 {item['qty'] - item['returned']}")(
                '实点退供', 'return-material', item['id'], number('实退数量', 1, item['qty'] - item['returned']), actor, proof, reason)

    jobs = {x['id']: x for x in ops['jobs']}
    if qualified(flow['standard']['planner']):
        for item in flow['jobs']:
            job = jobs[item['id']]
            if job['phase'] == 'scheduled':
                add = card('计划', '工单准入 · ' + item['id'], '；'.join(item['admission_gaps']) or '物料及工程配置符合准入条件')
                if not item['admission_gaps'] and not item['admitted']:
                    add('批准当前配置', 'authorize-job', item['id'], actor, proof)
            elif job['phase'] not in ('completed', 'short_closed', 'cancelled'):
                add = card('工单', '入库与对账 · ' + item['id'], '；'.join(item['reconciliation_gaps']) or '账实已核清，等待关闭')
                if not item['reconciliation_gaps']:
                    add('对账关闭', 'reconcile-job', item['id'], actor, proof, reason)
        for lot in lots.values():
            if lot['reason'] != 'rework-review':
                continue
            add = card('工单', '返工用料复核 · ' + lot['id'], lot['order'] + ' / ' + lot['step'])
            add('本次无需追加', 'authorize-rework', lot['id'], '-', 0, actor, proof, reason)
            for policy in org['reworkMaterials']:
                if policy['recipe'] != lot['recipe'] or policy['step'] != lot['step']:
                    continue
                sources = {b['lot']: f"{b['lot']} · 可用 {b['qty']}" for b in status['stock'] if b['sku'] == policy['part']
                           and b['quality'] == 'released' and not b['held'] and not b.get('expired') and not b['owner'] and b['qty'] > 0}
                if sources:
                    add('批准追加 · ' + policy['part'], 'authorize-rework', lot['id'], field('来源批', sources),
                        number('本次追加数量', 1, policy['maximum'] * lot['qty']), actor, proof, reason)
    for item in flow['rework']:
        run = next((r for r in status['runs'] if item['wip'] in r['members']), None)
        if item['state'] not in ('reserved', 'delivered'):
            continue
        add = card('库存' if role == 'warehouse' else '派工', '返工追加 · ' + item['id'],
                   f"{item['job']} / {item['wip']} / {item['step']} · {item['source']} · 批准 {item['qty']}，已耗 {item['consumed']}")
        if role == 'warehouse':
            if item['state'] == 'reserved':
                add('实点配送', 'deliver-rework', item['id'], number('实点数量', 1), actor, proof, item['prior'])
            if not run or (run['state'] == 'paused' and not run['device_controlled']):
                add('核清退回余料', 'return-rework', item['id'], number('实退数量', 1), actor, proof, item['prior'], reason)
        if role == 'operator' and run and run['state'] == 'running' and run['worker'] == resource and item['state'] == 'delivered':
            add('登记实际消耗', 'consume-rework', item['id'], run['token'], number('本次实耗', 1, item['qty'] - item['consumed']), resource, proof)
    if role == 'warehouse':
        parts = {x['id']: x for x in model['parts']}
        for lot in lots.values():
            if lot['phase'] != 'awaiting-stock':
                continue
            ids = lot['material_ids'] or ([lot['uid']] if lot['uid'] else [])
            add = card('库存', '实点入库 · ' + lot['id'], f"{lot['order']} · 待接收 {lot['qty']} · 目标库位 {parts[lot['sku']]['bin']} · 检验凭据 {'、'.join(lot['quality_references'])}")
            add('逐件扫码接收' if ids else '按批实点接收', 'receive-output', lot['id'],
                1 if ids else number('实收数量', 1, lot['qty']), field('实物库位'), actor, proof, field('扫描实物号' if ids else '扫描生产批号'))
        for b in flow['balances']:
            card('库存', '来源对账 · ' + b['lot'], f"到货 {b['received']} + 盘差 {b['adjusted']} = 在库 {b['onhand']} + 备料 {b['staged']} + 实耗 {b['consumed']} + 退供 {b['returned']}；差额 {b['difference']}")
