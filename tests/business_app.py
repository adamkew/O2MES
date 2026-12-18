"""Model-only manufacturing documents through real Studio / SQLite and role gateway."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from gateway import actions, child, command
from standard_work import Site


def design(site):
    app, = site.catalog['businessApps']
    scenario = site.workspace['scenario']
    request = dict(expected=0, base=1, application=app, scenario=scenario)
    run = site.api('standards/application', request)
    assert run['coverage']['pass'] and len(run['coverage']['edges']) == 5
    assert run['status']['verification']['documents'] == 5
    assert {p['kind'] for p in site.catalog['components']} == {'standard', 'operation', 'case', 'consumption', 'receipt'}
    site.api('standards/application', dict(request, expected=2), '草稿已更新')
    site.api('standards/application', dict(request, base=False), '目标应用')
    site.api('standards/application', dict(request, application=dict(app, title='改名')), '同版改写')
    skip = '\n'.join(line for line in scenario.splitlines() if not any(f'(at {i} ' in line for i in range(33, 36)))
    skip = skip.replace('"D3" "核对"', '"D1" "核对"')
    site.api('standards/application', dict(request, scenario=skip), '漏测')
    site.api('standards/application', dict(request, scenario=scenario.replace('"SN-000002" 2', '"SN-000001" 2')), '重复登记')
    site.api('standards/application', dict(request, scenario=scenario.replace('"NC" "甲班"', '"BAD" "甲班"')), '引用不存在')
    site.api('standards/application', dict(request, scenario=scenario.replace('"SN-000002" 2', '"SN-000002" 0')), '字段类型错误')
    for problem in ('actor', 'unbound', 'hidden', 'approval', 'bad-link', 'deadlock'):
        invalid = deepcopy(app)
        invalid['revision'] = 2
        if problem == 'actor':
            invalid['tasks'][0]['actor'] = 'QA'
            reason = '合格办理人'
        elif problem == 'unbound':
            invalid['states'].append(dict(id='多余状态', kind='work', page='核对'))
            reason = '不可达'
        elif problem == 'hidden':
            invalid['pages'][1]['blocks'] = [b for b in invalid['pages'][1]['blocks'] if b['kind'] != 'history']
            reason = '独立审批必须展示履历'
        elif problem == 'approval':
            invalid['tasks'][-1]['mode'] = 'assigned'
            reason = '绕过独立审批'
        elif problem == 'bad-link':
            invalid['edges'][0]['links'][0]['revision'] = 4
            reason = '制造依赖'
        else:
            invalid['edges'][3]['tests'][0]['value'] = '4'
            reason = '无法到达终态'
        site.api('standards/application', dict(request, application=invalid,
                 scenario=scenario.replace('"DOSSIER" 1', '"DOSSIER" 2')), reason)
    assert site.api('standards') == site.catalog and site.status()['seq'] == 0
    new = dict(app, revision=2, title='随工档案交接')
    trial = site.api('standards/application', dict(request, application=new,
                     scenario=scenario.replace('"DOSSIER" 1', '"DOSSIER" 2')))
    source = site.api('compile', dict(model=dict(trial['model'], version=2)))['source']
    proposal = dict(expected=1, source=source, scenario=trial['scenario'], author='author', note='交接台更名')
    site.api('publish', proposal, '独立复核')
    gate = site.api('qualify', dict(proposal, scenario=skip.replace('"DOSSIER" 1', '"DOSSIER" 2')))
    assert not gate['pass'] and gate['appCoverage'][0]['missing'] == ['退回', '补记']
    return proposal


def open_document(site, folder):
    site.api('live', dict(revision=1, id='order', command=['order', 'TEST', 'BUSH', 2, 10, 4102444800000]))
    with site.terminal(folder, 'C', 'OP', 'QA', 'MRB') as call:
        assert not [a for a in actions(call, 'E1') if a[0] == 'app-step']  # occupied
        for title, inputs in [('齐套投料开工', ['BOX-A', 2, 'LOAD']), ('核数打标', ['@B1', 2, 'MARK'])]:
            k = site.status()['runs'][0]['token']
            command(call, 'E1', 'ack', k)
            command(call, 'E1', 'invoke-operation', k, title, 'OP', *inputs)
            command(call, 'E1', 'finish-work', k)
        k = site.status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        for i in (1, 2):
            command(call, 'E2', 'reading', k, '内径', 1, 10000, 'um', 'G', 'QA', 0, 'R'+str(i), '-', i)
        command(call, 'E2', 'quality', k, 'QA', 'accept', '终检合格', 'R2')
        command(call, 'E2', 'isolate', 'Q', 'SN-000001', '抽查色差')
        command(call, 'E2', 'case-step', 'Q', '-', '-', 'investigate', 'QA', 'ROOT', 0, '-', '核实色差')
        create, = [a for a in actions(call, 'E1') if a[0] == 'app-step']
        assert create[12]['label'] == '质量案号 / case' and create[15]['min'] == 1
        assert not any(a[0] == 'app-step' for a in actions(call, 'E2'))
        args = [*create[:3], 'F', *create[4:8], 'D1', '交出', 'TEST', 2, 'Q', '甲班', 'SN-000001', 1, 'SN-000002', 2]
        seq = site.status()['seq']
        command(call, 'E2', *args, expected=403)
        command(call, 'E1', *args[:7], 'planner', *args[8:], expected=403)
        command(call, 'E1', *args[:-1], expected=409)
        command(call, 'E1', *args[:8], 'LOAD', *args[9:], expected=409)
        assert site.status()['seq'] == seq
        request = dict(id='unique', revision=1, command=args)
        call('E1', '/commands', request)
        call('E1', '/commands', request)
        assert site.status()['seq'] == seq + 1
        check, back = sorted((a for a in actions(call, 'E2') if a[0] == 'app-step'), key=lambda a:a[5])
        assert back[5] == '退回' and check[5] == '核对'
        command(call, 'E2', *back[:8], 'D2', '缺少校准说明')
        return [*check[:8], 'OLD', '旧表单']


def finish(site, folder, stale, proposal):
    with site.terminal(folder, 'C', 'OP', 'QA', 'MRB') as call:
        def submit(user, action, reference):
            t, = [a for a in actions(call, user) if a[0] == 'app-step' and a[5] == action]
            command(call, user, *t[:8], reference, action+'办理')
        submit('E1', '补记', 'D3')
        seq = site.status()['seq']
        command(call, 'E2', *stale, expected=409)
        assert site.status()['seq'] == seq
        submit('E2', '核对', 'D4')
        pending = site.job()['documents'][0]
        assert '实绩' in pending['actions'][0]['blocked']
        assert not any(a[0] == 'app-step' for a in actions(call, 'lead'))
        command(call, 'lead', 'app-step', 'DOSSIER', 1, 'F', 'D4', '归档', 'MRB', 'planner', 'D5', '未结案', expected=409)
        command(call, 'E2', 'case-step', 'Q', 'SN-000001', 'ROOT', 'measure', 'QA', 'M', 1, '-',
                '内径', 1, 10000, 'um', 'G', '色差', 1, 880, 'mDE', 'D')
        command(call, 'E2', 'case-step', 'Q', 'SN-000001', 'M', 'propose', 'QA', 'P', 1, '-', 'release', '符合')
        command(call, 'lead', 'case-step', 'Q', 'SN-000001', 'P', 'review', 'MRB', 'A', 1, '-', 'approve', '允许')
        command(call, 'lead', 'case-step', 'Q', '-', 'A', 'close', 'MRB', 'DONE', 0, '-', '核清')
        assert not site.status()['operations']['settled'] and site.job()['deliverable_qty'] == 2
        gate = call('author', '/qualify', proposal)
        assert gate['pass'] and gate['approval'] and gate['appCoverage'][0]['revision'] == 2
        signed = dict(proposal, reviewer='reviewer', gate=gate['id'])
        site.api('publish', signed, '未结单据')
        site.api('publish', dict(signed, reviewer='author'), '复核人与申请人须不同')
        submit('lead', '归档', 'D5')
        job = site.job()
        doc, = job['documents']
        assert doc['closed'] and doc['revision'] == 1 and doc['state'] == '已归档'
        assert [h['reference'] for h in doc['history']] == ['D1','D2','D3','D4','D5']
        assert [p['kind'] for h in doc['history'] for p in h['proofs']] == ['standard','operation','case']
        assert doc['history'][-1]['proofs'][0]['reference'] == 'DONE'
        assert call('reviewer', '/publish', signed)['revision'] == 2
        assert site.api('standards/active')['businessApps'][0]['revision'] == 2
        return job


def reconcile_usage(site, folder):
    app, investigation = site.model['businessApps']
    request = dict(expected=0, base=1, application=app, scenario=site.workspace['scenario'])
    reviewed = site.api('standards/application', dict(request, application=investigation))
    assert [e['count'] for e in reviewed['coverage']['edges']] == [1, 2, 1, 1]
    assert all(c['pass'] for c in reviewed['appCoverage']) and len(reviewed['appCoverage']) == 2
    site.api('standards/application', dict(request, application=investigation,
             scenario=request['scenario'].replace('"OIL-1" "瓶甲"', '"BAR-1" "瓶甲"')), '来源单')
    trial = site.api('standards/application', request)
    assert [e['count'] for e in trial['coverage']['edges']] == [1, 1, 2]
    site.api('standards/application', dict(request, scenario=request['scenario'].replace('"SZ-A" 1 "SZ-B" 3', '"SZ-A" 3 "SZ-B" 1')), '逐批实耗')
    k = site.order()
    with site.terminal(folder, 'CNC-88', 'OP-SZ', 'QA-SZ', 'L-SZ') as call:
        def ticket(action, doc, ref, *lines):
            t, = [a for a in actions(call, 'lead') if a[0] == 'app-step' and a[5] == action]
            return [*t[:3], doc, *t[4:8], ref, '清点核对', 'TEST', len(lines)//2, *lines]
        def sign(ref):
            task, = [a for a in actions(call, 'E2') if a[0] == 'app-step']
            command(call, 'E2', *task[:8], ref, '确认该次用量')
        tasks = str(call('lead', '/work'))
        assert '核实来源和数量（件）' in tasks and '核实来源和数量（ml）' in tasks
        bar = ticket('棒料', 'BAR-1', 'B1', 'SZ-A', 1, 'SZ-B', 3)
        oil = ticket('油料', 'OIL-1', 'D1', 'OIL-X', 12)
        command(call, 'E1', 'ack', k)
        command(call, 'M', 'invoke-operation', k, '核对来源批', 'CNC-88', 'SZ-A', 1, 'SCAN1')
        seq = site.status()['seq']
        command(call, 'lead', *bar, expected=409)
        assert not site.job()['material_actuals'] and site.status()['seq'] == seq
        command(call, 'M', 'invoke-operation', k, '齐套投料开工', 'CNC-88', 'SZ-B', 3, 'SCAN2')
        command(call, 'lead', *bar[:-4], 'SZ-A', 3, 'SZ-B', 1, expected=409)
        command(call, 'lead', *bar)
        sign('B2')
        command(call, 'E1', 'finish-work', k)
        k = site.status()['runs'][0]['token']
        command(call, 'E1', 'ack', k)
        command(call, 'E1', 'begin-work', k)
        command(call, 'E1', 'invoke-operation', k, '分次实耗', 'OP-SZ', 'OIL-X', 4, 'FLOW-1')
        seq = site.status()['seq']
        command(call, 'lead', *oil, expected=409)
        assert site.status()['seq'] == seq
        command(call, 'E1', 'invoke-operation', k, '分次实耗', 'OP-SZ', 'OIL-X', 8, 'FLOW-2')
        command(call, 'lead', *oil)
        rendered = str(call('E2', '/work'))
        assert 'FLOW-1' in rendered and 'FLOW-2' in rendered and 'OIL-X × 8 ml' in rendered
        sign('D2')
        job = site.job()
        rows = [u for d in job['documents'] for u in d['history'][0]['proofs'][0]['receipts']]
        assert len(rows) == len(job['material_actuals']) == 4
        for u, actual in zip(rows, job['material_actuals'], strict=True):
            assert all(u[key] == actual[key] for key in u)
        print('Two source lots and split-dose reconciliation: scans alone, wrong source totals and incomplete consumption refused')
        command(call, 'E1', 'invoke-operation', k, '核清完工', 'OP-SZ')
        start = ['app-step', 'VAR', 1, 'V', '-', '发起', 'L-SZ', 'planner', 'V1', '两瓶', 'TEST', 2, 'OIL-1', '瓶甲', 8, '瓶乙', 7]
        command(call, 'lead', *start[:12], 'BAR-1', *start[13:], expected=409)
        command(call, 'lead', *start[:-1], 2, expected=409)
        command(call, 'lead', *start)
        count, = [a for a in actions(call, 'E1') if a[0] == 'app-step']
        assert count[10]['label'] == '实点余量（ml）' and count[11]['label'] == '计量器具编号 / text'
        assert '应余量（ml）：3' in str(call('E1', '/work'))
        seq = site.status()['seq']
        for args in ([], [2], [2, 'A', 0], [-1, 'A'], [3, 71], ['3', 'A']):
            command(call, 'E1', *count[:8], 'V2', '清点', *args, expected=409)
        command(call, 'lead', *count[:8], 'V2', '冒领', 2, 'A', expected=403)
        assert site.status()['seq'] == seq
        command(call, 'E1', *count[:8], 'V2', '清点', 2, 'A')
        approval = ['app-step', 'VAR', 1, 'V', 'V2', '签结', 'QA-SZ', 'inspector', 'V5', '同意']
        command(call, 'E2', *approval, expected=409)
        back, = [a for a in actions(call, 'lead') if a[0] == 'app-step' and a[5] == '复点']
        command(call, 'lead', *back[:8], 'V3', '退回', 3, 'B', expected=409)
        command(call, 'lead', *back[:8], 'V3', '退回')
        return count[:8], approval


def finish_variance(site, folder, saved):
    count, approval = saved
    with site.terminal(folder, 'CNC-88', 'OP-SZ', 'QA-SZ', 'L-SZ') as call:
        command(call, 'E1', *count, 'V4', '旧表单', 3, 'B', expected=409)
        count[4] = 'V3'
        command(call, 'E1', *count, 'V4', '复点', 3, 'B')
        approval[4] = 'V4'
        command(call, 'E2', *approval, expected=409)  # zero variance is not a receipt
        k = site.status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        for i in (1, 2):
            command(call, 'E2', 'reading', k, '孔径', 1, 10000, 'um', 'Q-88', 'QA-SZ', 0, 'Q'+str(i), '-', i)
        command(call, 'E2', 'quality', k, 'QA-SZ', 'accept', '抽检合格', 'Q2')
        rendered = str(call('E2', '/work'))
        assert all(v in rendered for v in ('OIL-1', '未解释差额（ml）：1', '未解释差额（ml）：0', '累计入库 / RING', '成品架'))
        command(call, 'E2', *approval)
        job = site.job()
        doc, = [d for d in job['documents'] if d['id'] == 'V']
        assert doc['closed'] and doc['related'][0]['reference'] == 'D2'
        assert [h['entries'][0]['value'] for h in doc['history'] if h['entries']] == [2, 3]
        receipt, = doc['history'][-1]['proofs'][0]['receipts']
        assert receipt['qty'] == job['good'] == 4 and job['material_actuals'][-1]['seq'] == receipt['seq']
        print('Pinned source, role-only answers, rejection, recount after restart and independent receipt check passed')
        return job


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        folder = Path(tmp) / 'terminal'
        with child('./bin/studio','0','0',tmp) as port:
            variance = Site(port, 'variance')
            vfolder = Path(tmp) / 'usage-terminal'
            saved = reconcile_usage(variance, vfolder)
            site = Site(port, 'dossier')
            proposal = design(site)
            old = open_document(site, folder)
        with child('./bin/studio','0','0',tmp) as port:
            site.port = port
            variance.port = port
            vjob = finish_variance(variance, vfolder, saved)
            before = finish(site, folder, old, proposal)
        with child('./bin/studio','0','0',tmp) as port:
            site.port = port
            variance.port = port
            assert vjob == variance.job()
            assert variance.api('live', dict(revision=1, query='result'))['verification']['documents'] == 9
            assert before == site.api('live', dict(revision=2, query='job-response', job='TEST'))['job']
            assert site.api('live', dict(revision=2, query='result'))['verification']['documents'] == 5
            print('Document application: authenticated tasks, two restarts, stale forms, closure dependency, governed v2 and historical v1 passed')
