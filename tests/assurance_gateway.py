"""P1 native Studio, authenticated task contracts and enterprise governance.

Run after factory-assurance.ms. All data and listeners are local and temporary.
"""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import time

from gateway import SECRETS, actions, child, command, create, eventually, gateway, request
from fulfillment_gateway import erp_sink
from draft_client import save_draft


def run(folder, port, erp, accepted):
    project = create(port, Path('examples/business'), 'assurance.scm', 'assurance-trial.scm')

    def api(endpoint, body=None, *, key=project, error=None):
        code, value = request(port, '/api/projects/' + key + '/' + endpoint, body)
        if error:
            assert code == 400 and error in value['error'], (endpoint, code, value)
        else:
            assert code == 200 and value['ok'], (endpoint, code, value)
        return value

    w = api('workspace')
    assert w['status']['fulfilled']
    assert w['model']['operations'][0]['assuranceStandards']
    roles = {'E1': ('operator', 'OP'), 'E2': ('inspector', 'QA'), 'E3': ('planner', 'LEAD'),
             'E4': ('warehouse', 'WH'), 'ERP': ('erp', None), 'audit': ('auditor', None)}
    users = {a: dict(role=role, token_sha256=sha256(SECRETS[a].encode()).hexdigest(),
                    **({'resource': resource} if resource else {})) for a, (role, resource) in roles.items()}
    (folder / 'users.json').write_text(json.dumps(users))
    source = json.loads(Path('test-results/p1/native-commands.json').read_text())['commands']
    link = SimpleNamespace(studio=port, server_port=erp)
    with gateway(folder, link, project, folder / 'gateway.db', direct=True) as call:
        state = lambda: call('E3', '/status')
        before = state()['seq']
        command(call, 'E4', 'open-quality', 'WRONG', 'job', 'J', '权限核验', 'E4', 'BAD', expected=403)
        assert state()['seq'] == before
        now = int(time.time() * 1000)
        employee = {'open-quality': 5, 'investigate-quality': 5, 'review-quality': 4, 'verify-quality': 4,
                    'open-capa': 7, 'plan-capa-task': 8, 'review-capa': 4, 'complete-capa-task': 4,
                    'verify-capa': 4, 'open-calibration': 3, 'record-calibration': 9, 'review-calibration': 4,
                    'receive-material': 7, 'inspect-material': 7, 'release-material': 4,
                    'prepare-kit': 3, 'deliver-input': 3, 'authorize-job': 2, 'receive-output': 4, 'reconcile-job': 2}
        token_actions = {'ack', 'bind-unit', 'prove-program', 'scan-material', 'ack-instruction', 'begin-work',
                         'finish-work', 'consume-input', 'reading', 'quality'}
        for original in source:
            cmd = list(original)
            verb = cmd[0]
            if verb == 'receive-output':
                command(call, 'E2', 'open-quality', 'LATE', 'job', 'J', '入库前复核', 'E2', 'LATE-OPEN')
                command(call, 'E2', 'investigate-quality', 'LATE', 'LATE-OPEN', '重新实测核查', 'release', 'E2', 'LATE-INV')
                command(call, 'E3', 'review-quality', 'LATE', 'LATE-INV', 'approve', 'E3', 'LATE-APP', '批准复检')
                task = next(a for a in actions(call, 'E2') if a[0] == 'execute-quality')
                assert task[:5] == ['execute-quality', 'LATE', 'LATE-APP', '@B1', 'E2'], task
                command(call, 'E2', *task[:5], 'LATE-EXEC')
                token = state()['runs'][0]['token']
                command(call, 'E2', 'finish-work', token)
                command(call, 'E2', 'reading', token, '涂层', 1, 100, 'um', 'G1', 'QA', 0, 'LATE-M', '-', 1)
                command(call, 'E2', 'quality', token, 'QA', 'accept', '复检合格', 'LATE-M')
                command(call, 'E3', 'verify-quality', 'LATE', 'LATE-EXEC', 'LATE-M', 'E3', 'LATE-CLOSE', '核对实际复检')
            if verb == 'record-calibration': cmd[8] = now + 86400000 * 365
            if verb == 'open-capa': cmd[4], cmd[5] = now + 3600000, 1
            if verb == 'plan-capa-task': cmd[6] = now + 3000000
            if verb == 'schedule-job': cmd[8] = now + 3600000
            actor = cmd[employee[verb]] if verb in employee else 'ERP' if verb == 'schedule-job' else 'E3'
            if verb in token_actions:
                run = state()['runs'][0]
                cmd[1] = run['token']
                actor = 'E2' if run['worker'] == 'QA' else 'E1'
            if verb in employee and verb in {'open-quality', 'investigate-quality', 'review-quality', 'verify-quality',
                                              'open-capa', 'plan-capa-task', 'review-capa', 'complete-capa-task',
                                              'verify-capa', 'open-calibration', 'record-calibration', 'review-calibration'}:
                assert any(a[0] == verb for a in actions(call, actor)), (actor, verb)
            if verb == 'ack-instruction':
                assert any(a[:6] == cmd[:6] for a in actions(call, actor)), (actor, cmd)
            command(call, actor, *cmd)
        final = state()
        p = final['operations']['assurance']
        assert p['capas'][0]['phase'] == 'closed' and p['issues'][0]['phase'] == 'closed'
        assert len(p['instruction_receipts']) == 2 and len(p['charts'][0]['points']) == 2
        assert final['operations']['jobs'][0]['phase'] == 'completed'
        call('E3', '/sync', {})
        eventually(lambda: any(x['kind'] == 'actual' for x in accepted.values()))
        original = next(x for x in accepted.values() if x['kind'] == 'actual')
        command(call, 'E2', 'open-quality', 'STOCK', 'job', 'J', '库内异常', 'E2', 'STOCK-OPEN')
        assert state()['operations']['jobs'][0]['deliverable_qty'] == 0
        call('E3', '/sync', {})
        eventually(lambda: any(x['kind'] == 'adjustment' and x['job']['deliverable_qty'] == 0 for x in accepted.values()))
        command(call, 'E2', 'investigate-quality', 'STOCK', 'STOCK-OPEN', '检查库内件', 'release', 'E2', 'STOCK-INV')
        command(call, 'E3', 'review-quality', 'STOCK', 'STOCK-INV', 'approve', 'E3', 'STOCK-APP', '批准库内复检')
        command(call, 'E2', 'isolate', 'CASE', 'SN-000001', '库内复检')
        command(call, 'E2', 'investigate', 'CASE', 'QA', 'CASE-INV')
        command(call, 'E2', 'recheck', 'SN-000001', 'CASE', '涂层', 1, 100, 'um', 'G1', 'QA', 'CASE-M')
        command(call, 'E2', 'close-case', 'CASE', 'QA', 'CASE-CLOSE')
        assert state()['operations']['jobs'][0]['deliverable_qty'] == 0
        command(call, 'E3', 'verify-quality', 'STOCK', 'STOCK-APP', 'CASE-CLOSE', 'E3', 'STOCK-CLOSE', '实测证据已核对')
        call('E3', '/sync', {})
        eventually(lambda: any(x['kind'] == 'adjustment' and x['job']['deliverable_qty'] == 1 for x in accepted.values()))
        assert accepted[original['key']] == original and original['job']['good'] == 1
        final = state()
    with gateway(folder, link, project, folder / 'gateway.db', direct=True) as call:
        assert call('E3', '/status')['seq'] == final['seq']

    # Engineering qualification binds the full model and reviewer identity.
    revised = deepcopy(w['model'])
    revised['version'] += 1
    candidate = api('compile', dict(model=revised))
    save_draft(api, 'draft', dict(expected=w['project']['generation'], source=candidate['source'], scenario=w['scenario'], selected=w['selected']))
    w = api('workspace')
    release = dict(source=w['source'], scenario=w['scenario'], expected=1, note='P1 标准资格验证', author='E1')
    qa = api('qualify', release)
    assert qa['pass'] and qa['approval']
    api('publish', release, error='独立复核')
    api('publish', dict(release, gate=qa['id'], reviewer='E1'), error='岗位资格')
    published = api('publish', dict(release, gate=qa['id'], reviewer='E3'))
    assert published['revision'] == 2
    changes = api('engineering-changes')['changes']
    assert changes[0]['phase'] == 'applied' and changes[0]['applied_revision'] == 2

    # Approved enterprise body is identical after typed site mapping.
    bindings = [dict(kind=kind, logical=x['id'], local=x['id'])
                for kind, collection in [('asset', 'assets'), ('pool', 'pools'), ('place', 'places')]
                for x in w['model'][collection]]
    draft = api('enterprise-standards', dict(action='propose', id='VALVE-STANDARD', revision=1, employee='E1',
                reference='STD-PROPOSE', reason='形成企业标准', gate=qa['id'], bindings=bindings, sites=['宁波厂', '苏州厂']))['standard']
    assert draft['phase'] == 'draft'
    api('enterprise-standards', dict(action='revise', id='VALVE-STANDARD', revision=1, employee='E1',
        reference='STD-REVISED', prior='STD-PROPOSE', reason='补充采用范围与审理依据', sites=['宁波厂', '苏州厂'],
        gate=qa['id'], bindings=bindings))
    api('enterprise-standards', dict(action='approve', id='VALVE-STANDARD', revision=1, employee='E3',
        reference='STALE-APPROVAL', prior='STD-PROPOSE', reason='旧草案复核'), error='最新凭据')
    approved = api('enterprise-standards', dict(action='approve', id='VALVE-STANDARD', revision=1, employee='E3',
                   reference='STD-APPROVED', prior='STD-REVISED', reason='资格验证通过'))['standard']
    assert approved['phase'] == 'approved'
    peer_model = deepcopy(w['model'])
    peer_model['name'] = '苏州 · 制造运营保障'
    peer_model['operations'][0]['id'] = '苏州厂'
    peer_model['operations'][0]['standardAdoptions'] = [dict(id='VALVE-STANDARD', revision=1, bindings=bindings)]
    compiled = api('compile', dict(model=peer_model))
    code, peer = request(port, '/api/projects', dict(name='苏州标准采用', source=compiled['source'],
                         cases=[dict(id='main', title='标准流程验收', scenario=w['scenario'])], selected='main'))
    assert code == 200 and peer['ok'], peer
    peer = peer['id']
    assert api('releases', key=peer)['revision'] == 0  # No unqualified automatic R1.
    peer_release = dict(source=compiled['source'], scenario=w['scenario'], expected=0, note='本站采用企业标准', author='E1')
    gate = api('qualify', peer_release, key=peer)
    assert gate['enterprise_standards'][0]['id'] == 'VALVE-STANDARD'
    api('publish', dict(peer_release, gate=gate['id'], reviewer='E3'), key=peer)
    assert api('engineering-changes', key=peer)['adoptions'][0]['site'] == '苏州厂'
    assert api('enterprise-standards')['adoptions'][0]['site'] == '苏州厂'
    bad = deepcopy(peer_model)
    bad['operations'][0]['spcPlans'][0].update(lower=94, upper=106)
    weakened = api('compile', dict(model=bad))
    api('qualify', dict(peer_release, source=weakened['source'], expected=1), key=peer, error='受控业务定义')
    api('enterprise-standards', dict(action='withdraw', id='VALVE-STANDARD', revision=1, employee='E3',
                reference='STD-WITHDRAW', prior='STD-APPROVED', reason='以新版替代'))
    api('qualify', dict(peer_release, expected=1), key=peer, error='撤回')
    report = dict(ok=True, project=project, peer=peer, gateway_seq=final['seq'], capa='closed',
                  instruction_receipts=2, engineering_revision=2, adopted_revision=1,
                  checked=['role-tasks', 'actor-binding', 'native-evidence', 'gateway-restart',
                           'late-wip-reinspection', 'stock-hold-erp-adjustments', 'engineering-review',
                           'enterprise-adoption', 'weakening-rejected', 'withdrawal-blocks-release'])
    Path('test-results/p1/gateway-result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    return project, final['seq'], peer


def main():
    with TemporaryDirectory(prefix='o2mes-p1-') as root, erp_sink() as (erp, accepted):
        folder = Path(root)
        with child('./bin/studio', '0', '0', str(folder / 'studio')) as port:
            project, seq, peer = run(folder, port, erp, accepted)
        with child('./bin/studio', '0', '0', str(folder / 'studio')) as port:
            code, value = request(port, '/api/projects/' + peer + '/engineering-changes')
            assert code == 200 and value['adoptions'][0]['applied_revision'] == 1, value
        print('P1 native gateway, engineering and enterprise standard verification passed')


if __name__ == '__main__':
    main()
