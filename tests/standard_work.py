"""Shared catalog, independent Studio releases and authenticated station work."""
from copy import deepcopy
from hashlib import sha256
from itertools import count
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from gateway import ACCOUNTS, SECRETS, actions, child, command, create, gateway, request


class Site:
    def __init__(self, port, name, title=None):
        self.port = port
        self.key = create(port, Path('examples/business'), name + '.scm', name + '-trial.scm', title)
        self.path = '/api/projects/' + self.key + '/'
        self.catalog = self.api('standards')
        self.workspace = self.api('workspace')
        self.model = self.workspace['model']
        self.pin = self.model['recipes'][0]['steps'][0]['stationStandards'][0]
        assert all(b['approved'] for b in self.catalog['bindings'])
        assert 'apply-standard' not in self.workspace['source']
        assert self.api('compile', dict(model=self.model)) == self.api('compile', dict(source=self.workspace['source']))

    def api(self, endpoint, body=None, reject=None):
        code, value = request(self.port, self.path + endpoint, body)
        if reject:
            assert code == 400 and reject in value['error'], (endpoint, code, value.get('error'))
        else:
            assert code == 200 and value['ok'], (endpoint, code, value.get('error'))
        return value

    def status(self):
        return self.api('live', dict(revision=1, query='status'))

    def order(self):
        self.api('live', dict(revision=1, id='erp', command=['order', 'TEST', 'RING', 4, 10, 4102444800000]))
        return self.status()['runs'][0]['token']

    def job(self):
        return self.api('live', dict(revision=1, query='job-response', job='TEST'))['job']

    def terminal(self, folder, machine, worker, inspector, planner=None):
        folder.mkdir(exist_ok=True)
        accounts = {a: dict(ACCOUNTS[a], resource=r, token_sha256=sha256(SECRETS[a].encode()).hexdigest())
                    for a, r in [('E1', worker), ('E2', inspector), ('M', machine)]}
        if planner:
            accounts['lead'] = dict(ACCOUNTS['lead'], resource=planner, token_sha256=sha256(SECRETS['lead'].encode()).hexdigest())
        for a in ('author', 'reviewer', 'E4'):
            accounts[a] = dict(ACCOUNTS[a], token_sha256=sha256(SECRETS[a].encode()).hexdigest())
        (folder / 'users.json').write_text(json.dumps(accounts))
        link = SimpleNamespace(studio=self.port, server_port=self.port)
        return gateway(folder, link, self.key, folder / 'gateway.db', direct=True)


def design(site):
    preview = dict(expected=0, recipe='车削-A', step='车削', site=site.pin, scenario=site.workspace['scenario'])
    for change, message in [(dict(expected=1), '草稿已更新'), (dict(site=dict(site.pin, digest='wrong')), '目录版本'),
                            (dict(site=dict(site.pin, id='../local.scm')), '未知标准'),
                            (dict(localRules=[dict(id='旁路')]), '必须绑定本站动作')]:
        site.api('standards', dict(preview, **change), message)
    bad = deepcopy(site.model)
    next(r for r in bad['rules'] if r['id'] == '最后一个批次')['tests'][0]['value'] = '0'
    site.api('compile', dict(model=bad), '指纹')
    bad = deepcopy(site.pin)
    bad['panels'][0]['captions'][0]['id'] = 'worker'
    site.api('standards', dict(preview, site=bad), '未绑定')
    bad = deepcopy(site.pin)
    bad['panels'][0]['guard'] = '抽样发现不合格'
    site.api('standards', dict(preview, site=bad), '不可见')
    bad = deepcopy(site.pin)
    bad['panels'][0]['guard'] = '限三件'
    rule = dict(id='限三件', mode='all', tests=[dict(fact='qty', compare='<=', value='3')], dependencies=[])
    site.api('standards', dict(preview, site=bad, localRules=[rule]), '未满足业务规则')
    edge = dict(action=site.model['actions'][0], transition=site.model['applications'][0]['transitions'][0])
    target = dict(preview, application='齐套投料台', role='operator')
    site.api('standards/compose', dict(target, **edge), 'missing field')
    forged = dict(target, changes=[edge])
    site.api('standards/compose', forged, '不能覆盖标准')
    site.api('standards/compose', dict(forged, application='本地替代'), '不能覆盖标准')
    assert site.api('standards') == site.catalog and site.status()['seq'] == 0


def rollout(site, name, folder, resources):
    target, = [p for p in site.catalog['packages'] if p['supersedes'] == site.pin['id']]
    trial = Path('examples/business/' + name + '-v2-trial.scm').read_text()
    request = {'expected': 0, 'from': site.pin, 'to': target, 'scenario': trial}
    site.api('standards/upgrade', dict(request, expected=1), '草稿已更新')
    site.api('standards/upgrade', dict(request, to=dict(target, digest='incorrect')), '目录版本')
    site.api('standards/upgrade', dict(request, to=site.pin), '批准的升级路径')
    site.api('standards/upgrade', dict(request, scenario=site.workspace['scenario']), '参数不完整')
    site.api('standards/upgrade', dict(request, scenario=trial.replace('"@B1" 4', '"@B1" 1')), '实点件数')
    site.api('standards/upgrade', dict(request, scenario='(scenario)'), '覆盖全部升级工序')
    preview = site.api('standards/upgrade', request)
    assert site.api('standards') == site.catalog
    assert preview['model']['version'] == 2 and preview['upgrades'][0]['pass']
    assert [(x['actor'], x['qty']) for x in preview['upgrades'][0]['observations']] == (
        [('OP-SU', 4)] if name == 'suzhou' else [('CNC-88', 4), ('CNC-88', 4)])
    pin = preview['model']['recipes'][0]['steps'][0]['stationStandards'][0]
    assert pin == dict(site.pin, id=target['id'], digest=target['digest'])
    proposal = dict(expected=1, author='author', source=preview['source'], scenario=trial, note='核对整批在制')
    site.api('publish', proposal, '标准升级必须')
    failed = site.api('qualify', dict(proposal, scenario='(scenario)'))
    assert not failed['pass'] and not failed['upgrades'][0]['pass']
    with site.terminal(folder, *resources) as call:
        proof = call('author', '/qualify', proposal)
        assert proof['approval'] and proof['pass'] and proof['upgrades'] == preview['upgrades']
        signed = dict(proposal, reviewer='reviewer', gate=proof['id'])
        site.api('publish', dict(signed, reviewer='author'), '复核人与申请人须不同')
        site.api('publish', dict(signed, scenario=trial+' '), '验收已失效')
        call('author', '/publish', signed, 403)
        call('reviewer', '/publish', dict(signed, note='其他工序'), 403)
        report = call('reviewer', '/publish', signed)
        assert report['revision'] == 2
        assert report['releases'][0]['evidence']['qualification']['upgrades'] == proof['upgrades']
    site.api('rollback', dict(expected=2, target=1, note='回退旧投料'), '不可移除')
    assert site.api('standards') == site.catalog
    active = site.api('standards/active')
    assert active['revision'] == 2
    assert active['bindings'][0] == dict(site.catalog['bindings'][0], id=pin['id'], digest=pin['digest'],
        panels=active['bindings'][0]['panels'])
    for old, new in zip(site.catalog['bindings'][0]['panels'], active['bindings'][0]['panels'], strict=True):
        for key in ('guards', 'conditions', 'captions'):
            assert old[key] == new[key]
        if any(p['id'] == old['id'] for p in pin['panels']):
            assert old == new
    return pin['digest']


def run_across_releases(site, folder, revision):
    def live(**data):
        return site.api('live', dict(revision=revision, **data))

    job = 'OLD' if revision == 1 else 'NEW'
    live(id=job, command=['order', job, 'RING', 4, 10, 4102444800000])
    with site.terminal(folder, 'LATHE-01', 'OP-SU', 'QA-SU') as call:
        ids = count()

        def send(user, *args, expected=200):
            return call(user, '/commands', dict(id=f'{job}-{next(ids)}', revision=revision, command=args), expected)

        run, = live(query='status')['runs']
        k = run['token']
        send('E1', 'ack', k)
        offer, = [a for a in actions(call, 'E1') if a[0] == 'invoke-operation']
        assert len(offer) == (7 if revision == 1 else 10) and offer[4]['label'] == '钢坯箱标'
        scan = [*offer[:4], 'SU-A', 4, job+'-SCAN']
        if revision == 2:
            before = live(query='status')['seq']
            send('E1', *scan, expected=409)
            send('E1', *scan, '@B1', 3, 'COUNT', expected=409)
            assert live(query='status')['seq'] == before
            scan.extend([run['members'][0], 4, 'COUNT'])
        send('E1', *scan)
        send('E1', 'finish-work', k)
        k = live(query='status')['runs'][0]['token']
        send('E2', 'finish-work', k)
        for i in [1, 2]:
            call('E2', '/commands', dict(id=job+'-Q'+str(i), revision=revision,
                 command=['reading', k, '内径', 1, 10000, 'um', 'G-01', 'QA-SU', 0, job+str(i), '-', i]))
        send('E2', 'quality', k, 'QA-SU', 'accept', '合格', job+'2')
    response = live(query='job-response', job=job)['job']
    first = response['resource_actuals'][0]
    assert response['good'] == 4 and first['release'] == revision and first['actions'][0]['revision'] == revision
    assert first['station_standard']['id'] == f'material/scan-start-v{revision}'
    assert len(first.get('wip_checks', [])) == revision - 1
    return response


def transfer_work(site, folder):
    site.api('live', dict(revision=1, id='NB', command=['order', 'TEST', 'SPOOL', 1, 10, 4102444800000]))
    with site.terminal(folder, 'T1', 'OP', 'QA', 'LEAD') as call:
        def token():
            return site.status()['runs'][0]['token']

        def choice(user, verb):
            found, = [a for a in actions(call, user) if a[0] == verb]
            return found

        command(call, 'E1', 'ack', token())
        assert not any(a[0] == 'invoke-operation' for a in actions(call, 'E1'))
        assert choice('E1', 'bind-unit')[1] == token()
        command(call, 'E1', 'bind-unit', token(), 'V27', 'OP', 'TAG')
        command(call, 'E1', *choice('E1', 'invoke-operation')[:4], 'BAR-70', 1, 'SCAN', 'V27', 1, 'IN')
        command(call, 'E1', 'finish-work', token())
        command(call, 'E1', 'ack', token())
        ops = [a for a in actions(call, 'E1') if a[0] == 'invoke-operation']
        assert {a[2] for a in ops} == {'异常转复核', '确认在制开工'}
        command(call, 'E1', 'invoke-operation', token(), '异常转复核', 'OP', '毛刺', 'DIV')
        command(call, 'E1', *choice('E1', 'workflow-step')[:4], '修整', 'FIX')
        decision = choice('E2', 'workflow-step')
        assert set(decision[4]['options']) == {'hold', 'release'}
        command(call, 'E2', *decision[:4], 'hold', 'WAIT')
        assert not site.status()['runs']
        command(call, 'E2', *decision[:4], 'release', 'OK', expected=409)
        assert choice('E2', 'workflow-step')[-1] == 'WAIT'
        command(call, 'E2', *decision[:4], 'release', 'OK', 'WAIT')
        command(call, 'E1', 'ack', token())
        command(call, 'E1', 'invoke-operation', token(), '确认在制开工', 'OP', 'V27', 1, 'POLISH')
        command(call, 'E1', 'finish-work', token())
        command(call, 'E1', 'ack', token())
        command(call, 'E1', 'begin-work', token())
        command(call, 'E1', *choice('E1', 'invoke-operation')[:4], 'V27', 1, 'OUT')
        move = choice('lead', 'move-next')
        assert len(move) == 7 and move[-2]['label'] == '复扫在制条码'
        before = site.status()['seq']
        command(call, 'E1', *move[:4], 'RCV', 'V27', 1, expected=403)
        command(call, 'lead', *move[:4], 'RCV', expected=409)
        command(call, 'lead', *move[:4], 'RCV', '@B1', 1, expected=409)
        command(call, 'lead', *move[:4], 'RCV', 'V27', 2, expected=409)
        assert before == site.status()['seq']
        command(call, 'lead', *move[:4], 'RCV', 'V27', 1)
        command(call, 'E2', 'finish-work', token())
        command(call, 'E2', 'reading', token(), '外径', 1, 8001, 'um', 'G1', 'QA', 0, 'R', '-')
        command(call, 'E2', 'quality', token(), 'QA', 'accept', '合格', 'R')
    job = site.job()
    assert job['good'] == 1
    assert [x['result'] for x in job['workflows'][0]['history']] == ['修整', 'hold', 'release']
    assert [x.get('reference') for x in job['resource_actuals'][3]['wip_checks']] == ['OUT', None, 'RCV']
    return job


def first_rejected(site, folder):
    assert len(site.catalog['protocols']) == 3 and len(site.catalog['protocolBindings']) == 3
    trial = dict(expected=0, recipe='A', step='精车', id='material/line-kit-v1', point='精车线', exchange='same-sku',
                 scenario=site.workspace['scenario'])
    site.api('standards/protocol', dict(trial, expected=1), '草稿已更新')
    site.api('standards/protocol', dict(trial, point='油站'), '配送要求')
    site.api('standards/protocol', dict(trial, exchange='forbidden'), '禁止换批')
    site.api('standards/protocol', dict(trial, step='首件'), '协议与工序类型不符')
    assert {m['delivery']['reference'] for m in site.api('standards/protocol', trial)['evidence']} == {'D1', 'D4', 'D5'}
    first = site.api('standards/protocol', dict(trial, id='quality/first-article-v1', step='首件'))
    assert [r['outcome'] for r in first['evidence']] == ['reported']
    assert site.api('standards') == site.catalog and not site.status()['seq']
    site.api('live', dict(revision=1, id='WX', command=['order', 'TEST', 'BUSH', 5, 10, 4102444800000]))
    with site.terminal(folder, 'C1', 'OP', 'QA', 'LEAD') as call:
        pick = ['prepare-kit', '@B1', '精车', 'E4', 'P']
        assert not site.status()['runs']
        assert [a[:4] for a in actions(call, 'E4') if a[0] == 'prepare-kit'] == [pick[:4]]
        seq = site.status()['seq']
        command(call, 'E4', 'issue', '@B1', expected=409)
        command(call, 'E1', *pick, expected=403)
        command(call, 'E4', *pick[:3], 'E1', 'P', expected=403)
        command(call, 'E4', 'prepare-kit', '@B2', '精车', 'E4', 'P', expected=409)
        assert site.status()['seq'] == seq
        command(call, 'E4', *pick)
        assert not site.status()['runs'] and not site.job()['material_actuals']
        assert {'deliver-input', 'exchange-input', 'return-input'} <= {a[0] for a in actions(call, 'E4')}
        deliver = ['deliver-input', '@B1', '精车', 'E4', 'D', 'P', 'BIN-A']
        command(call, 'E4', 'return', '@B1', expected=409)
        command(call, 'E4', *deliver, 1, '油站', expected=409)
        command(call, 'E4', *deliver, 2, '精车线', expected=409)
        command(call, 'E4', *deliver, 1, '精车线')
        k = site.status()['runs'][0]['token']
        command(call, 'E1', 'ack', k)
        command(call, 'E1', 'invoke-operation', k, '齐套投料开工', 'OP', 'BIN-A', 1, 'IN', '@B1', 1, 'W')
        command(call, 'E1', 'finish-work', k)
        k = site.status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        command(call, 'E2', 'reading', k, '内径', 1, 10023, 'um', 'G1', 'QA', 1, 'R1', '-', 1)
        command(call, 'E2', 'quality', k, 'QA', 'reject', '超差', 'R1')
        assert not site.status()['runs']
        assert not any(a[0] in ('issue', 'prepare-kit') for a in actions(call, 'E4'))
        return k


def finish_kitting(site, folder, old):
    with site.terminal(folder, 'C1', 'OP', 'QA', 'LEAD') as call:
        def token():
            return site.status()['runs'][0]['token']

        def warehouse(verb, lot, step, *values, expected=200):
            command(call, 'E4', verb, lot, step, 'E4', *values, expected=expected)

        def dose(lot, src, qty, tag):
            warehouse('prepare-kit', lot, '防锈', 'PK'+tag)
            warehouse('deliver-input', lot, '防锈', 'DL'+tag, 'PK'+tag, src, qty, '油站')
            k = token()
            command(call, 'E1', 'ack', k)
            command(call, 'E1', 'begin-work', k)
            command(call, 'E1', 'invoke-operation', k, '分次实耗', 'OP', src, qty, 'U'+tag)
            command(call, 'E1', 'invoke-operation', k, '核清完工', 'OP')

        fix, = [a for a in actions(call, 'lead') if a[0] == 'correct-first']
        assert fix[:4] == ['correct-first', '@B1', old, 'LEAD']
        seq = site.status()['seq']
        command(call, 'E1', 'correct', '@B1', expected=409)
        command(call, 'E2', *fix[:4], '修整', 'FIX', expected=403)
        command(call, 'lead', 'correct-first', '@B1', old+1, 'LEAD', '修整', 'FIX', expected=409)
        warehouse('prepare-kit', '@B2', '精车', 'NEXT', expected=409)
        assert site.status()['seq'] == seq
        command(call, 'lead', *fix[:4], '修整', 'FIX')
        k = token()
        assert k != old
        command(call, 'E2', 'finish-work', k)
        command(call, 'E2', 'quality', k, 'QA', 'accept', '复检', 'R1', expected=409)
        warehouse('prepare-kit', '@B2', '精车', 'NEXT', expected=409)
        command(call, 'E2', 'reading', k, '内径', 1, 9999, 'um', 'G1', 'QA', 0, 'R2', '-', 1)
        command(call, 'E2', 'quality', k, 'QA', 'accept', '复检', 'R2')
        dose('@B1', 'OIL-A', 3, '1')
        b = ('@B2', '精车')
        warehouse('prepare-kit', *b, 'NEXT')
        warehouse('deliver-input', *b, 'ARR', 'NEXT', 'BIN-A', 1, '精车线')
        warehouse('return-input', *b, 'BACK', 'ARR', 'BIN-A', 1, '退箱')
        assert site.status()['wip'][0]['returning'] and not site.status()['runs']
        warehouse('deliver-input', *b, 'D2', 'NEXT', 'BIN-B', 3, '精车线', expected=409)
        warehouse('return-input', *b, 'BACK2', 'NEXT', 'BIN-B', 3, '退清')
        warehouse('prepare-kit', *b, 'NEW')
        warehouse('exchange-input', *b, 'EX', 'NEXT', 'BIN-A', 1, 'BIN-C', '旧票', expected=409)
        warehouse('exchange-input', *b, 'EX', 'NEW', 'BIN-A', 1, 'BIN-C', '换料箱')
        warehouse('deliver-input', *b, 'D2', 'NEW', 'BIN-B', 3, '精车线')
        assert not site.status()['runs']
        warehouse('deliver-input', *b, 'D3', 'EX', 'BIN-C', 1, '精车线')
        k = token()
        command(call, 'E1', 'ack', k)
        command(call, 'E1', 'invoke-operation', k, '核对来源批', 'OP', 'BIN-B', 3, 'X', '@B2', 4, 'N1')
        command(call, 'E1', 'invoke-operation', k, '齐套投料开工', 'OP', 'BIN-C', 1, 'Y', '@B2', 4, 'N2')
        command(call, 'E1', 'finish-work', k)
        dose('@B2', 'OIL-A', 12, '2')
    job = site.job()
    assert job['good'] == 5 and len(job['kit_movements']) == 17
    assert job['resource_actuals'][1]['correction']['reference'] == 'FIX'
    assert [m['delivery']['reference'] for m in job['material_actuals'] if m['action'] == 'consumed'] == ['D', 'DL1', 'D3', 'D2', 'DL2']
    assert all(m['employee'] == 'E4' and m['release'] == 1 for m in job['kit_movements'])
    return job


def protocol_governance(site):
    # The original route still completes the trial. An unused alternate
    # route must not quietly remove either gate for the same product.
    def publish(model, trial, reject=None):
        source = site.api('compile', dict(model=dict(model, version=2)))['source']
        return site.api('publish', dict(source=source, expected=1, scenario=trial, note='跨派工标准复核'), reject)

    for index, field in ((0, 'kitStandards'), (1, 'firstStandards')):
        model = deepcopy(site.model)
        route = deepcopy(model['recipes'][0])
        route['id'] = '备用工艺'
        route['steps'][index][field] = []
        route['steps'][1]['capacity'] = 4
        model['recipes'].append(route)
        publish(model, site.workspace['scenario'], '不得移除或放宽已发布配送或首件标准')
    tighter = deepcopy(site.model)
    tighter['recipes'][0]['steps'][2]['kitStandards'][0]['exchange'] = 'forbidden'
    trial = '\n'.join(line for line in Path('examples/business/kitting-trial.scm').read_text().splitlines()
                      if '"change"' not in line).replace('"EX2"', '"P5"').replace('"OIL-B"', '"OIL-A"')
    assert publish(tighter, trial)['revision'] == 2
    site.api('rollback', dict(expected=2, target=1, note='恢复换批'), '不得移除或放宽已发布配送或首件标准')
    assert site.api('standards/active')['protocolBindings'][2]['exchange'] == 'forbidden'
    assert site.api('standards') == site.catalog


def review_design(site):
    pin = site.catalog['caseStandard']
    graph = site.catalog['caseGraph']
    assert [n['role'] for n in graph] == ['inspector'] * 3 + ['planner', 'operator', 'planner']
    assert [edge['to'] for edge in graph[3]['routes']] == ['propose', 'rework', 'close']
    trial = dict(expected=0, policy=pin, scenario=site.workspace['scenario'])
    for change, error in [(dict(expected=1), '草稿已更新'), (dict(scenario='(scenario)'), '试制必须'),
                          (dict(policy=dict(pin, worker='QA')), '相互独立'),
                          (dict(policy=dict(pin, id='unapproved')), '已批准'),
                          (dict(policy=dict(pin, allowance=51)), '放宽让步界限'),
                          (dict(policy=dict(pin, allowance=29)), '实测或处置不允许')]:
        site.api('standards/review', dict(trial, **change), error)
    changed = deepcopy(pin)
    changed['panels'][0]['title'] = '成品独立复核'
    proof = site.api('standards/review', dict(trial, policy=changed))
    assert set(proof['coverage']) == {n['stage'] for n in graph} and len(proof['coverage']) == 15
    assert proof['model']['executions'][0]['caseStandards'] == [changed]
    assert site.api('standards') == site.catalog and site.status()['seq'] == 0
    # A review with clean measurements exercises every node except rework.
    clean = trial['scenario'].split('(at 52 ')[0] + '''
    (at 52 "read" (case-step "Q1" "SN-000001" "ROOT" "measure" "QA" "M" 1 "-" "内径" 1 10000 "um" "G" "色差" 1 980 "mDE" "D"))
    (at 53 "prop" (case-step "Q1" "SN-000001" "M" "propose" "QA" "P" 1 "-" "release" "复测合格"))
    (at 54 "ok" (case-step "Q1" "SN-000001" "P" "review" "MRB" "A" 1 "-" "approve" "同意放行"))
    (at 55 "end" (case-step "Q1" "-" "A" "close" "MRB" "FINAL" 0 "-" "结案")))'''
    clean = clean.replace('"BOX-A" "终检量具', '"SN-000001" "终检量具')
    assert len(site.api('standards/review', dict(trial, scenario=clean))['coverage']) == 5
    changed['panels'][1]['title'] = '返修与复验'
    site.api('standards/review', dict(trial, scenario=clean, policy=changed), '未覆盖修改的岗位页面')
    # Changes to the approved limit are enforced for direct publication and rollback too.
    for standard in ([], [dict(pin, allowance=51)], [dict(pin, allowance=30)]):
        model = deepcopy(site.model)
        model['executions'][0]['caseStandards'] = standard
        source = site.api('compile', dict(model=dict(model, version=2)))['source']
        scene = trial['scenario'] if standard else trial['scenario'].split('(at 50 ')[0] + ')'
        site.api('publish', dict(expected=1, source=source, scenario=scene, note='收紧色差上限'),
                 None if standard and standard[0]['allowance'] == 30 else '不得撤销已发布的独立审理')
    site.api('rollback', dict(expected=2, target=1, note='恢复旧限差'), '放宽让步界限')
    assert site.api('standards/active')['caseStandard']['allowance'] == 30
    assert site.api('standards') == site.catalog


def review_task(call, who, stage):
    found = [cmd for cmd in actions(call, who) if cmd[0] == 'case-step']
    assert found and all(cmd[4] == stage for cmd in found), found
    return found[0]


def no_concessions(site):
    model = deepcopy(site.model)
    model['executions'][0]['caseStandards'][0]['allowance'] = 0
    source = site.api('compile', dict(model=dict(model, version=2)))['source']
    scene = (site.workspace['scenario'].replace('1030 "mDE"', '1000 "mDE"')
             .replace('"concede" "仅色差超标 30"', '"release" "二次实测合格"')
             .replace('"客户接受该件色差" "CUST-42"', '"复核通过"'))
    return dict(expected=1, source=source, scenario=scene, note='新案件不再允许色差让步')


def submit_review(site, folder):
    site.api('live', dict(revision=1, id='order', command=['order', 'TEST', 'BUSH', 1, 10, 4102444800000]))
    sn = 'SN-000001'
    with site.terminal(folder, 'C', 'OP', 'QA', 'MRB') as call:
        k = site.status()['runs'][0]['token']
        command(call, 'E1', 'ack', k)
        command(call, 'E1', 'invoke-operation', k, '齐套投料开工', 'OP', 'BOX-A', 1, 'BOX')
        command(call, 'E1', 'finish-work', k)
        k = site.status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        command(call, 'E2', 'reading', k, '内径', 1, 10001, 'um', 'G', 'QA', 0, 'END', '-', 1)
        command(call, 'E2', 'quality', k, 'QA', 'accept', '终检合格', 'END')
        command(call, 'E2', 'isolate', 'Q', sn, '抽查色差')
        assert site.job()['deliverable_qty'] == 0
        cmd = review_task(call, 'E2', 'investigate')
        assert cmd[:6] == ['case-step', 'Q', '-', '-', 'investigate', 'QA']
        for user in ('E1', 'lead', 'E4'):
            assert not any(a[0] == 'case-step' for a in actions(call, user))
        command(call, 'E2', 'investigate', 'Q', 'QA', 'SIDE', expected=409)
        command(call, 'E2', *cmd[:6], 'ROOT', 0, '-', '核查批次差异')
        cmd = review_task(call, 'E2', 'measure')
        assert cmd[9:11] == ['内径', 1] and cmd[14:16] == ['色差', 1]
        command(call, 'E2', *cmd[:6], 'MEAS', 1, '-', '内径', 1, 10000, 'um', 'G', '色差', 1, 1030, 'mDE', 'D')
        cmd = review_task(call, 'E2', 'propose')
        assert set(cmd[9]['options']) == {'concede', 'scrap', 'rework'}
        command(call, 'E2', *cmd[:6], 'PROP', 1, '-', 'concede', '仅色差超差')
        approved = review_task(call, 'lead', 'review')
        assert approved[9] == 'approve' and approved[-1]['label'] == '独立让步授权号'
        assert '独立审理' in json.dumps(call('lead', '/work'), ensure_ascii=False)
        old = [*approved[:6], 'A', 1, '-', 'approve', '客户同意', 'CUST']
        seq = site.status()['seq']
        command(call, 'E2', *old, expected=403)
        command(call, 'E2', *old[:5], 'QA', *old[6:], expected=403)
        command(call, 'E1', *old[:5], 'OP', *old[6:], expected=403)
        command(call, 'lead', *old[:-1], expected=409)
        command(call, 'lead', *old[:-1], 'MEAS', expected=409)
        command(call, 'E2', 'scrap-unit', sn, 'QA', 'SIDE', expected=409)
        assert site.status()['seq'] == seq
        command(call, 'lead', *old[:6], 'BACK', 1, '-', 'reject', '请核实客户许可')
        cmd = review_task(call, 'E2', 'propose')
        command(call, 'E2', *cmd[:6], 'P2', 1, '-', 'concede', '客户已确认')
        site.api('publish', no_concessions(site), '无法切版')
        return old, site.status()['seq']


def finish_review(site, folder, old, seq):
    with site.terminal(folder, 'C', 'OP', 'QA', 'MRB') as call:
        assert review_task(call, 'lead', 'review')[3] == 'P2'
        command(call, 'lead', *old, expected=409)
        assert site.status()['seq'] == seq
        new = [*old[:3], 'P2', *old[4:]]
        payload = dict(id='approve-deviation', revision=1, command=new)
        call('lead', '/commands', payload)
        seq = site.status()['seq']
        call('lead', '/commands', payload)
        assert site.status()['seq'] == seq and site.job()['deliverable_qty'] == 0
        close = review_task(call, 'lead', 'close')
        command(call, 'E2', 'close-case', 'Q', 'QA', 'DONE', expected=409)
        command(call, 'lead', *close[:6], 'DONE', 0, '-', '已核清')
        job = site.job()
        case, = job['quality_cases']
        assert job['deliverable_qty'] == 1 and case['release'] == 'DONE' and not case['tasks']
        assert case['items'][0]['result'] == 'concede' and not case['items'][0]['readings'][1]['pass']
        assert [e['reference'] for e in case['case_log']] == ['ROOT', 'MEAS', 'PROP', 'BACK', 'P2', 'A', 'DONE']
        assert case['case_log'][-2]['permit'] == 'CUST'
        assert case['case_log'][-2]['certificate'] == 'C3'
        # A later case requires physical repair of the same unit. All three
        # stations see their own actions, with the exact approval + revision.
        sn = 'SN-000001'
        command(call, 'E2', 'isolate', 'NEXT', sn, '内径复核')
        command(call, 'E2', 'case-step', 'NEXT', '-', '-', 'investigate', 'QA', 'ROOT2', 0, '-', '换件试验')
        command(call, 'E2', 'case-step', 'NEXT', sn, 'ROOT2', 'measure', 'QA', 'M2', 1, '-',
                '内径', 1, 9970, 'um', 'G', '色差', 1, 980, 'mDE', 'D')
        assert 'concede' not in review_task(call, 'E2', 'propose')[9]['options']
        command(call, 'E2', 'case-step', 'NEXT', sn, 'M2', 'propose', 'QA', 'PROP2', 1, '-', 'rework', '更换不合格件')
        assert not any(a[0] == 'replace-part' for a in actions(call, 'E1'))
        command(call, 'lead', 'case-step', 'NEXT', sn, 'PROP2', 'review', 'MRB', 'OK', 1, '-', 'approve', '按申请换件')
        cmd = review_task(call, 'E1', 'rework')
        change, = [a for a in actions(call, 'E1') if a[0] == 'replace-part']
        assert change[-3:] == ['NEXT', 'OK', 1]
        command(call, 'E1', 'replace-part', sn, 1, 'BOX-B', 'OP', 'SWAP', expected=409)
        command(call, 'E1', 'replace-part', sn, 1, 'BOX-B', 'OP', 'SWAP', *change[-3:])
        command(call, 'E1', *cmd[:6], 'FIX', 1, '-', '过期返工完成', expected=409)
        cmd = review_task(call, 'E1', 'rework')
        assert cmd[7] == 2
        command(call, 'E1', *cmd[:6], 'FIX', 2, '-', '更换完成')
        cmd = review_task(call, 'E2', 'measure')
        assert cmd[7:9] == [2, 'FIX']
        command(call, 'E2', *cmd[:6], 'M3', 2, 'FIX', '内径', 1, 10001, 'um', 'G', '色差', 1, 950, 'mDE', 'D')
        command(call, 'E2', 'case-step', 'NEXT', sn, 'M3', 'propose', 'QA', 'PROP3', 2, 'FIX', 'release', '换件复测合格')
        command(call, 'lead', 'case-step', 'NEXT', sn, 'PROP3', 'review', 'MRB', 'OK2', 2, 'FIX', 'approve', '同意放行')
        command(call, 'lead', 'case-step', 'NEXT', '-', 'OK2', 'close', 'MRB', 'DONE2', 0, '-', '处置核清')
        job = site.job()
        first, second = job['quality_cases']
        assert first['items'][0]['revision'] == 1 and first['items'][0]['result'] == 'concede'
        assert second['items'][0]['revision'] == 2 and second['items'][0]['result'] == 'release'
        assert job['deliverable_qty'] == 1
        return job


def governance(site):
    def publish(model, version, reject=None):
        source = site.api('compile', dict(model=dict(model, version=version)))['source']
        return site.api('publish', dict(source=source, expected=version - 1, scenario=site.workspace['scenario'],
                                        note='工位差异验收'), reject)

    alternate = deepcopy(site.model)
    route = deepcopy(alternate['recipes'][0])
    route['id'] = '备用工艺'
    route['steps'][0]['stationStandards'] = []
    route['steps'][0]['applicationBindings'] = []
    alternate['recipes'].append(route)
    publish(alternate, 2, '不可移除')
    unpin = deepcopy(site.model)
    unpin['recipes'][0]['steps'][1]['stationStandards'] = []
    publish(unpin, 2, '不能放宽')
    # A changed button is local; widening the operator-only contract isn't.
    current = deepcopy(site.model)
    current['recipes'][0]['steps'][0]['stationStandards'][0]['panels'][0]['label'] = '双核对后开工'
    assert publish(current, 2)['revision'] == 2
    assert site.api('standards/active')['bindings'][0]['panels'][1]['label'] == '双核对后开工'
    assert site.api('standards') == site.catalog
    wider = deepcopy(current)
    wider['recipes'][0]['steps'][0]['stationStandards'][0]['access'] = 'inherit'
    publish(wider, 3, '扩大执行权限')
    assert site.api('active')['revision'] == 2


def rollback(site):
    tightened = deepcopy(site.model)
    tightened['recipes'][0]['steps'][0]['stationStandards'][0]['access'] = 'operator'
    source = site.api('compile', dict(model=dict(tightened, version=2)))['source']
    scenario = site.workspace['scenario'].replace('"CNC-88"', '"OP-SZ"')
    site.api('publish', dict(source=source, expected=1, scenario=scenario, note='限定操作员'))
    site.api('rollback', dict(expected=2, target=1, note='撤销限制'), '扩大执行权限')
    assert site.api('standards/active')['bindings'][0]['access'] == 'operator'
    assert site.api('standards')['bindings'][0]['access'] == 'operator+edge'


def suzhou(site, folder):
    token = site.order()
    with site.terminal(folder, 'LATHE-01', 'OP-SU', 'QA-SU') as call:
        command(call, 'E1', 'ack', token)
        action, = [a for a in actions(call, 'E1') if a[0] == 'invoke-operation']
        assert action[2] == '齐套投料开工' and action[4]['label'] == '钢坯箱标'
        assert not any(a[0] == 'invoke-operation' for a in actions(call, 'M'))
        command(call, 'M', *action[:3], 'LATHE-01', 'SU-A', 4, 'SU', expected=409)
        command(call, 'E1', *action[:4], 'SU-A', 4, 'SU')
        actual = site.job()['resource_actuals'][0]
        assert actual['actions'][0]['guards'] == ['首件批不超过四件']
        assert actual['input_confirmations'][0]['actor'] == 'OP-SU'
        assert actual['station_standard']['digest'] == site.pin['digest']


def first_box(site, folder):
    token = site.order()
    with site.terminal(folder, 'CNC-88', 'OP-SZ', 'QA-SZ') as call:
        command(call, 'E1', 'ack', token)
        action, = [a for a in actions(call, 'M') if a[0] == 'invoke-operation']
        assert action[:4] == ['invoke-operation', token, '核对来源批', 'CNC-88']
        before = site.status()['seq']
        command(call, 'M', *action[:2], '齐套投料开工', 'CNC-88', 'SZ-A', 1, 'A', expected=409)
        command(call, 'M', *action[:4], 'SZ-A', 3, 'A', expected=409)
        command(call, 'E1', 'begin-work', token, expected=409)
        assert site.status()['seq'] == before
        cmd = dict(id='first-box', revision=1, command=[*action[:4], 'SZ-A', 1, 'A'])
        call('M', '/commands', cmd)
        job = site.job()
        assert not job['material_actuals']
        proof, = job['resource_actuals'][0]['input_confirmations']
        assert (proof['source'], proof['actor'], proof['worker']) == ('SZ-A', 'CNC-88', 'OP-SZ')
        assert site.status()['runs'][0]['state'] == 'accepted'
        return cmd, site.status()['seq']


def finish(site, folder, cmd, seq):
    with site.terminal(folder, 'CNC-88', 'OP-SZ', 'QA-SZ') as call:
        call('M', '/commands', cmd)
        assert site.status()['seq'] == seq
        action, = [a for a in actions(call, 'M') if a[0] == 'invoke-operation']
        assert action[2] == '齐套投料开工' and action[4]['label'] == '料架批号'
        command(call, 'M', *action[:4], 'SZ-A', 1, 'B', expected=409)
        command(call, 'M', *action[:4], 'SZ-B', 3, 'B')
        raw = site.job()['material_actuals']
        assert [(m['lot'], m['qty'], m['reference']) for m in raw] == [('SZ-A', 1, 'A'), ('SZ-B', 3, 'B')]
        assert raw[0]['confirmation']['seq'] <= seq < raw[1]['confirmation']['seq'] < raw[0]['seq']
        assert all(m['confirmation']['actor'] == 'CNC-88' and m['time_ms'] == raw[1]['confirmation']['time_ms'] for m in raw)
        command(call, 'E1', 'finish-work', action[1])
        k = site.status()['runs'][0]['token']
        command(call, 'E1', 'ack', k)
        command(call, 'E1', 'begin-work', k)
        dose, = [a for a in actions(call, 'E1') if a[0] == 'invoke-operation']
        assert dose[2] == '分次实耗' and dose[5]['label'] == '本次注油量（ml）'
        command(call, 'E1', *dose[:4], 'OIL-X', 4, 'D1')
        assert '待实耗 · OIL × 8' in json.dumps(call('E1', '/work'), ensure_ascii=False)
        before = site.status()['seq']
        for op in (['invoke-operation', k, '核清完工', 'OP-SZ'], ['finish-work', k], ['report', k, 4, 0, 0],
                   [*dose[:4], 'OIL-X', 12, 'D2'], [*dose[:4], 'OIL-X', 8, 'D1']):
            command(call, 'E1', *op, expected=409)
        assert site.status()['seq'] == before
        command(call, 'E1', *dose[:4], 'OIL-X', 8, 'D2')
        done, = [a for a in actions(call, 'E1') if a[0] == 'invoke-operation']
        assert done[2] == '核清完工'
        command(call, 'E1', *done)
        k = site.status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        for i in [1, 2]:
            command(call, 'E2', 'reading', k, '孔径', 1, 10000, 'um', 'Q-88', 'QA-SZ', 0, 'R'+str(i), '-', i)
        command(call, 'E2', 'quality', k, 'QA-SZ', 'accept', '抽检合格', 'R2')
        job = site.job()
        assert job['good'] == 4
        assert [r['station_standard']['digest'] for r in job['resource_actuals']] == [b['digest'] for b in site.catalog['bindings']]
        assert [(a['qty'], a['reference']) for a in job['material_actuals'] if a['part'] == 'OIL'] == [(4, 'D1'), (8, 'D2')]
        return job


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        path = Path(tmp)
        with child('./bin/studio', '0', '0', tmp) as port:
            su, sz = Site(port, 'suzhou'), Site(port, 'shenzhen')
            assert len(su.catalog['packages']) == 8
            assert su.pin['digest'] == sz.pin['digest'] and su.pin['access'] != sz.pin['access']
            design(su)
            governance(Site(port, 'suzhou', '苏州发布窗口验收'))
            rollback(Site(port, 'shenzhen', '深圳权限回滚验收'))
            first = Site(port, 'suzhou', '苏州分批升级')
            second = Site(port, 'shenzhen', '深圳分批升级')
            old = run_across_releases(first, path / 'old', 1)
            target = rollout(first, 'suzhou', path / 'upgrade-su', ('LATHE-01', 'OP-SU', 'QA-SU'))
            assert second.api('standards/active')['revision'] == 1 and second.api('standards') == second.catalog
            new = run_across_releases(first, path / 'new', 2)
            assert rollout(second, 'shenzhen', path / 'upgrade-sz', ('CNC-88', 'OP-SZ', 'QA-SZ')) == target
            nb = Site(port, 'transfer')
            transferred = transfer_work(nb, path / 'nb')
            protocol_governance(Site(port, 'kitting', '无锡跨派工标准复核'))
            wx = Site(port, 'kitting')
            rejected = first_rejected(wx, path / 'wx')
            review_design(Site(port, 'review', '常州审理演进验收'))
            cz = Site(port, 'review')
            review = submit_review(cz, path / 'cz')
            suzhou(su, path / 'su')
            cmd, seq = first_box(sz, path / 'sz')
        with child('./bin/studio', '0', '0', tmp) as sz.port:
            job = finish(sz, path / 'sz', cmd, seq)
            wx.port = cz.port = sz.port
            reviewed = finish_review(cz, path / 'cz', *review)
            assert cz.api('publish', no_concessions(cz))['revision'] == 2
            assert cz.api('standards/active')['caseStandard']['allowance'] == 0
            kitted = finish_kitting(wx, path / 'wx', rejected)
        with child('./bin/studio', '0', '0', tmp) as sz.port:
            assert sz.job() == job
            first.port = second.port = nb.port = wx.port = cz.port = sz.port
            assert cz.api('live', dict(revision=2, query='job-response', job='TEST'))['job'] == reviewed
            history = cz.api('live', dict(revision=2, query='result'))
            assert history['verification']['reviews'] == 16
            assert history['execution']['cases'][0]['allowance'] == 50 and history['execution']['case_standard']['allowance'] == 0
            assert wx.job() == kitted
            assert nb.job() == transferred
            assert second.api('standards/active')['revision'] == 2
            for expected in (old, new):
                assert first.api('live', dict(revision=2, query='job-response', job=expected['id']))['job'] == expected
        print('Five sites: scans, dose, upgrades, diversion, handoff, kitting, first article and independent quality review passed')
