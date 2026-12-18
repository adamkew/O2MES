"""One released source, visual codec, real authenticated terminal, and job response."""
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from gateway import ACCOUNTS, SECRETS, actions, child, command, create, gateway, request


def release_floor(port):
    # Start with an unprotected site, adopt a group rule, then strengthen to
    # unconditional all. No live receipts: all windows have the same boundary.
    source = Path('examples/business/flange.scm').read_text()
    scenario = '\n'.join(line for line in Path('examples/business/escalation.scm').read_text().splitlines()
                         if '(feedback ' not in line)
    original = source.replace('(quality-rule "抽检升级策略")', '')
    code, project = request(port, '/api/projects', dict(name='策略升级', source=original, selected='main',
                            cases=[dict(id='main', title='合格入库', scenario=scenario)]))
    assert code == 200 and project['ok'], project
    prefix = '/api/projects/' + project['id'] + '/'

    def publish(v, text):
        text = text.replace('抽检升级" 1', f'抽检升级" {v}')
        return request(port, prefix + 'publish', dict(expected=v-1, source=text, scenario=scenario, note='调整策略'))

    for v, text in [(2, source), (3, original.replace('"sample" 3', '"all" 10'))]:
        code, result = publish(v, text)
        assert code == 200 and result['revision'] == v, result
    for code, result in (publish(4, original), request(port, prefix + 'rollback', dict(expected=3, target=1, note='回滚'))):
        assert code == 400 and '不能放宽' in result['error'], result
        assert request(port, prefix + 'active')[1]['revision'] == 3
    print('Release windows: mandatory → full; weaker publication and pre-policy rollback denied')


def exercise(folder, port):
    project = create(port, Path('examples/business'), 'flange.scm', 'escalation.scm')
    root = '/api/projects/' + project + '/'

    def api(endpoint, body=None):
        status, result = request(port, root + endpoint, body)
        assert status == 200 and result['ok'], result
        return result

    def live(*cmd):
        return api('live', dict(revision=1, id='b-' + str(cmd[0]) + str(cmd[1]), command=cmd))

    def status():
        return api('live', dict(revision=1, query='status'))

    workspace = api('workspace')
    compiled = api('compile', dict(model=workspace['model']))
    assert compiled == api('compile', dict(source=compiled['source']))
    assert 'use-library' not in compiled['source'] and 'define-operation' in compiled['source']
    assert compiled['ir'][0]['control']['application']['transitions'][0]['label'] == '扫码上料并开工'
    live('order', 'F-01', 'FLANGE', 10, 10, 4102444800000)
    k = status()['runs'][0]['token']
    people = {a: dict(ACCOUNTS[a], token_sha256=sha256(SECRETS[a].encode()).hexdigest())
              for a in ('E1', 'E2', 'M', 'assembly')}
    people['E2']['resource'] = 'I'
    (folder / 'users.json').write_text(json.dumps(people))
    link = SimpleNamespace(studio=port, server_port=port)
    with gateway(folder, link, project, folder / 'relay.db', direct=True) as call:
        command(call, 'E1', 'ack', k)
        options = actions(call, 'E1')
        assert not any(a[0] in ('scan-material', 'begin-work') for a in options)
        action, = [a for a in options if a[0] == 'invoke-operation']
        assert [x['label'] for x in action[4:]] == ['扫描毛坯批号', '扫码确认数量', '上料凭据']
        assert action[:4] == ['invoke-operation', k, '上料开工', 'P']
        assert not any(a[0] == 'invoke-operation' for a in actions(call, 'M'))
        cmd = [*action[:4], 'RAW-01', 10, 'S1']
        command(call, 'assembly', *cmd, expected=403)
        command(call, 'M', *cmd[:3], 'M', *cmd[4:], expected=409)
        command(call, 'E1', 'scan-material', k, '@B1', 'RAW-01', 10, 'P', 'S1', expected=409)
        before = status()
        command(call, 'E1', *cmd[:5], 9, 'S1', expected=409)
        assert status()['seq'] == before['seq']
        command(call, 'E1', *cmd)
        command(call, 'E1', 'finish-work', k)
        command(call, 'E1', 'finish-work', status()['runs'][0]['token'])
        k = status()['runs'][0]['token']
        command(call, 'E2', 'finish-work', k)
        for i in range(1, 11):
            command(call, 'E2', 'reading', k, '孔径', 1, 10021 if i == 2 else 10000,
                    'um', 'Q', 'I', int(i == 2), 'R' + str(i), '-', i)
            if i == 3:
                run, = status()['runs']
                assert run['inspection']['remaining'] == 7
                assert '已升级全检' in json.dumps(call('E2', '/work'), ensure_ascii=False)
                assert not any(a[0] == 'signal' for a in actions(call, 'E2'))
        command(call, 'E2', 'quality', k, 'I', 'rework', '超差', 'R10')
        job = api('live', dict(revision=1, query='job-response', job='F-01'))['job']
        assert job['good'] == 9 and job['decisions'][0]['rejected'] == [2]
        action, = job['resource_actuals'][0]['actions']
        assert action['event'] == '毛坯已上料'
        assert action['requirements'] == ['允许投料'] and action['guards'] == ['本厂小批']
        assert job['resource_actuals'][2]['escalation']['reference'] == 'R2'
        print('Business DSL: source ↔ Studio, authenticated action, automatic escalation, 9 accepted + 1 rework')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, child('./bin/studio', '0', '0', tmp) as port:
        exercise(Path(tmp), port)
        release_floor(port)
