"""Cross-release invariants on the real Studio writer and disk journal."""
import json
import os
import secrets
import sys
from contextlib import closing
from types import SimpleNamespace
from itertools import count
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from semantic_http import studio

sys.path.extend(['adapters', 'scripts'])
from ledger import connect, initialize
from relay import Relay
from pilot import project_job


class Site:
    def __init__(self, api, name, source, scenario):
        self.api, self.rev, self.ids = api, 1, count()
        self.key = api('', dict(name=name, source=source, selected='main', cases=[
            dict(id='main', title='试制', scenario=scenario)]))['id']

    def call(self, path, reject=None, **data):
        out = self.api(f'/{self.key}/{path}', data, bool(reject))
        if reject:
            assert reject in out['error'], out
        return out

    def send(self, *cmd, reject=None, device=False):
        auth = {'deviceKey': os.environ['O2MES_DEVICE_KEY']} if device else {}
        return self.call('live', reject, revision=self.rev, id=f'cmd-{next(self.ids)}', command=cmd, **auth)

    def status(self):
        return self.call('live', query='result', revision=self.rev)

    def token(self, step):
        return next(r['token'] for r in self.status()['runs'] if r['step'] == step)

    def upgrade(self, model, scenario, reject=None):
        args = dict(expected=self.rev, author='工艺', note='复核设备和实绩', source=model, scenario=scenario)
        gate = self.call('qualify', **args)
        assert gate['pass'], gate
        out = self.call('publish', reject, **args, gate=gate['id'], reviewer='主管')
        if not reject:
            self.rev += 1
            assert self.rev == out['revision']
        self.status()  # A refusal must not change the active revision.


def devices(api):
    model = Path('examples/factory/electronics-line.scm').read_text()
    trial = Path('examples/factory/electronics-trial.scm').read_text()
    site = Site(api, '设备扩容', model, trial)
    original = ('BELT', 'B-1', 'ICT', 'T-1', 'LIFT', 'R-1')
    site.send('bind-devices-v1', *original, device=True)
    site.send('schedule-job', 'ERP', 'J', 'CTRL', '片', 1, 10, 0, 4102444800000, '电测-A')
    site.send('cancel-job', 'J', '无需继续')
    extra = model.replace('电测线" 1', '电测线" 2').replace('(asset "BELT"',
        '(asset "BELT2" "移载" "电测车间" "全天") (asset "BELT"').replace('(physical "B"',
        '(physical "B2" "BELT2" "B-2") (physical "B"')
    site.upgrade(extra, trial, '设备绑定')
    # Register in a spare pool, confirm the physical serial, then activate.
    staged = extra.replace('(pool "移载"', '(pool "备用" "machine") (pool "移载"').replace(
        '"BELT2" "移载"', '"BELT2" "备用"')
    site.upgrade(staged, trial)
    seq = site.status()['seq']
    cmd = ('rebind-devices', seq, 'ADD', '现场复核')
    site.send(*cmd, *original, 'BELT2', 'bad', device=True, reject='设备实物序号')
    site.send(*cmd, *original[2:], device=True, reject='覆盖')
    site.send(*cmd, *original, 'BELT2', 'B-2', reject='expected query')
    change = dict(id='commission', revision=site.rev, command=(*cmd, *original, 'BELT2', 'B-2'))
    site.call('live', '适配器身份', **change, deviceKey='wrong')
    change['deviceKey'] = os.environ['O2MES_DEVICE_KEY']
    first = site.call('live', **change)
    retry = site.call('live', **change)
    assert retry['duplicate'] and first['last'] == retry['last'] == seq + 1
    site.send(*cmd, *original, device=True, reject='序号')
    site.send('rebind-devices', first['last'], 'REMOVE', '撤下备用', *original, device=True)
    assert len(site.status()['device_bindings']) == 3
    site.send('rebind-devices', site.status()['seq'], 'REINSTALL', '复验备用', *original, 'BELT2', 'B-2', device=True)
    route = staged[staged.index('(recipe '):staged.index('(operations ')]
    alternate = route.replace('电测-A', '电测-B').replace('(require "移载")', '(require "备用")')
    active = staged.replace('电测线" 2', '电测线" 3').replace('(operations ', alternate + '(operations ')
    site.upgrade(active, trial.replace('电测-A', '电测-B'))
    site.send('schedule-job', 'ERP', 'NEXT', 'CTRL', '片', 1, 10, 0, 4102444800000, '电测-B')
    site.send('release-job', 'NEXT')
    assert site.status()['runs'][0]['machine'] == 'BELT2'
    site.send('rebind-devices', site.status()['seq'], 'DROP', '占用中', *original, device=True, reject='结清')
    return site


SU = Path('examples/business/suzhou.scm').read_text().strip()
TRIAL = Path('examples/business/suzhou-trial.scm').read_text().strip()
STANDARD = '(app-link "standard" "material/scan-start-v1" "车削-A" "车削" "齐套投料开工" 1)'
RECEIPT = '(app-link "receipt" "RING" "-" "-" "received" 1)'
ARC = f'''
  (business-app "ARC" 1 "工单归档"
    (app-object "ARC" "工单归档" (app-field "na" "备注" "header" "text"))
    (app-state "开单" "initial" "归档页") (app-state "待审批" "work" "归档页") (app-state "完成" "approved" "归档页")
    (app-task "申请" "planner" "班长" "L-SU" "assigned")
    (app-task "签署" "inspector" "质检" "QA-SU" "independent")
    (app-edge "提交" "提交" "开单" "待审批" "申请" "normal" "all")
    (app-edge "归档" "归档" "待审批" "完成" "签署" "normal" "all"
         {STANDARD} {RECEIPT})
    (app-page "归档页" "签署" "stack" (app-block "form" "表头") (app-block "proofs" "实绩")
      (app-block "history" "办理") (app-block "actions" "提交"))))'''
SCRIPT = TRIAL[:-1] + '''
 (at 500 "open" (app-step "ARC" 1 "D1" "-" "提交" "L-SU" "planner" "open" "申请" "SU-01" 0 "ok"))
 (at 501 "close" (app-step "ARC" 1 "D1" "open" "归档" "QA-SU" "inspector" "close" "同意")))'''
OPEN = ('app-step', 'ARC', 1, 'D', '-', '提交', 'L-SU', 'planner', 'O', '申请', 'J', 0, 'ok')
SIGN = ('app-step', 'ARC', 1, 'D', 'O', '归档', 'QA-SU', 'inspector', 'A', '同意')
ORDER = ('order', 'J', 'RING', 4, 10, 4102444800000)


def produce(site):
    site.send(*ORDER)
    k = site.token('车削')
    site.send('ack', k)
    site.send('invoke-operation', k, '齐套投料开工', 'OP-SU', 'SU-A', 4, 'SCAN')
    site.send('finish-work', k)
    k = site.token('内径检测')
    site.send('finish-work', k)
    for i in [1, 2]:
        site.send('reading', k, '内径', 1, 10000, 'um', 'G-01', 'QA-SU', 0, 'G'+str(i), '-', i)
    site.send('quality', k, 'QA-SU', 'accept', '合格', 'G2')


def independent(api):
    model = SU.replace('(dose "BLANK"', '(occupancy "independent") (dose "BLANK"')
    site = Site(api, '独立释放', model, TRIAL)
    produce(site)
    r = site.status()
    pending, = r['pending_releases']
    assert not r['operations']['settled'] and r['activity']['occupied'] == 1
    site.upgrade(SU.replace('车间" 1', '车间" 2'), TRIAL, '待释放设备')
    return site, pending


def documents(api, omitted):
    name = {STANDARD: '入库', RECEIPT: '作业', None: '组合'}[omitted]
    site = Site(api, '历史取证-'+name, SU, TRIAL)
    produce(site)
    old = site.status()['operations']['jobs'][0]
    app = ARC.replace(omitted, '') if omitted else ARC
    site.upgrade((SU[:-1]+app).replace('车间" 1', '车间" 2'), SCRIPT)
    site.send(*OPEN)
    site.send(*SIGN)
    doc, = site.status()['execution']['documents']
    proofs = doc['history'][1]['proofs']
    assert doc['closed'] and len(proofs) == (1 if omitted else 2)
    if omitted != STANDARD:
        assert proofs[0]['kind'] == 'standard' and proofs[0]['seq'] == old['resource_actuals'][0]['actions'][0]['seq']
    if omitted != RECEIPT:
        assert proofs[-1]['kind'] == 'receipt' and proofs[-1]['receipts'][0]['seq'] == old['material_actuals'][-1]['seq']
    return site


def termination(api):
    short = ('short-close-job', 'J', '客户取消')
    for mode in ['before', 'after', 'exception']:
        arc = ARC
        if mode == 'exception':
            arc = arc.replace('(app-task "申请"', '(app-state "已作废" "closed" "归档页") (app-task "申请"').replace(
                '(app-page ', '(app-edge "作废" "核准作废" "待审批" "已作废" "签署" "exception" "all") (app-page ')
        site = Site(api, '短结-'+mode, SU[:-1]+arc, SCRIPT)
        site.send('move-stock', 'SU-A', '线边', '成品', 'S4', 12)
        site.send(*ORDER)
        if mode == 'after':
            site.send(*short)
            site.send(*OPEN, reject='无法到达终态')
            assert not site.status()['execution']['documents']
        else:
            site.send(*OPEN)
            if mode == 'before':
                before = site.status()
                site.send(*short, reject='未结单据')
                assert site.status() == before
            else:
                site.send(*short)
                site.send(*SIGN, reject='被阻止')
                site.send('app-step', 'ARC', 1, 'D', 'O', '作废', 'L-SU', 'planner', 'VOID', '取消', reject='岗位')
                site.send('app-step', 'ARC', 1, 'D', 'O', '作废', 'QA-SU', 'inspector', 'VOID', '已确认客户取消')
                r = site.status()
                doc, = r['execution']['documents']
                assert doc['closed'] and doc['state'] == '已作废' and r['operations']['settled']
                assert doc['history'][-1]['kind'] == 'exception' and not r['operations']['jobs'][0]['material_actuals']


def collect(site, folder, job):
    # Start collecting late, exactly as after a disconnected ERP comes back.
    relay = Relay(SimpleNamespace(studio='http://127.0.0.1:1', project=site.key, secret=None, erp=None), {})
    relay.live = SimpleNamespace(post=lambda body: site.call('live', **body))
    path = Path(folder) / (site.key + '-relay.db')
    initialize(path, site.key)
    with closing(connect(path)) as db:
        with db:
            db.execute('INSERT OR IGNORE INTO outbox(job,created) VALUES(?,1)', (job,))
        relay.collect(db, 16)
        return [json.loads(row[0]) for row in db.execute('SELECT payload FROM outbox ORDER BY seq')]


def makeup(api, folder):
    source = Path('examples/business/review.scm').read_text().replace('(stock "BOX-A" "RAW" 3)', '(stock "BOX-A" "RAW" 2)')
    script = '''(scenario (at 0 "fixture" (samples "内径" 10000 "um")) (at 1 "order" (order "CZ" "BUSH" 2 10 86400000))
      (at 2 "start" (for-run "CZ" "车削" "invoke-operation" "齐套投料开工" "OP" "BOX-A" 2 "BOX")))'''
    site = Site(api, '补产对账', source, script)
    send = site.send

    def finish(ref, partial):
        k = site.token('车削')
        send('ack', k)
        send('invoke-operation', k, '齐套投料开工', 'OP', 'BOX-B' if partial else 'BOX-A', 2, ref+'scan')
        if partial:
            send('report', k, 1, 0, 0)
        else:
            send('finish-work', k)
        k = site.token('终检')
        send('finish-work', k)
        for i in range(1, 2 if partial else 3):
            send('reading', k, '内径', 1, 10000, 'um', 'G', 'QA', 0, ref+str(i), '-', i)
        send('quality', k, 'QA', 'accept', '合格', ref+str(i))

    send('schedule-job', 'ERP', 'CZ', 'BUSH', '件', 2, 10, 0, 4102444800000, 'A')
    send('release-job', 'CZ')
    finish('J', False)
    original = site.call('live', query='job-response', job='CZ')
    send('isolate', 'Q', 'BOX-A', '召回')
    send('case-step', 'Q', '-', '-', 'investigate', 'QA', 'ROOT', 0, '-', '测量误差')
    prev = 'ROOT'
    for i in ['1', '2']:
        sn = 'SN-00000'+i
        send('case-step', 'Q', sn, prev, 'measure', 'QA', 'M'+i, 1, '-', '内径', 1, 10070, 'um', 'G', '色差', 1, 1200, 'mDE', 'D')
        send('case-step', 'Q', sn, 'M'+i, 'propose', 'QA', 'P'+i, 1, '-', 'scrap', '超差')
        send('case-step', 'Q', sn, 'P'+i, 'review', 'MRB', 'A'+i, 1, '-', 'approve', '核准')
        prev = 'A'+i
    send('case-step', 'Q', '-', prev, 'close', 'MRB', 'DONE', 0, '-', '处置完成')
    actual = collect(site, folder, 'CZ')[0]
    assert actual['seq'] == original['seq'] and actual['job'] == original['job']
    for invalid in (0, original['seq']-1, site.status()['seq']+1):
        site.call('live', '事务边界', query='job-response', job='CZ', at=invalid)
    assert site.call('live', query='job-response', job='CZ', at=original['seq']) == original
    send('makeup-job', 'CZ', 'MORE', 2, '补产')
    changes = collect(site, folder, 'CZ')
    assert changes[-1]['delta']['makeup_available_qty'] == -2
    finish('K', True)
    raw = site.call('live', query='job-response', job='CZ')
    project_job(dict(raw, project=site.key), False)
    partial = collect(site, folder, 'CZ')
    assert partial[:-1] == changes and partial[-1]['delta']['makeup_qty'] == 1
    assert partial[-1]['delta']['uncovered_qty'] == -1
    assert [p['seq'] for p in partial] == [c['seq'] for c in raw['job']['corrections']]
    return site, partial


def main():
    with TemporaryDirectory() as folder, patch.dict(os.environ, O2MES_DEVICE_KEY=secrets.token_hex(24)):
        with studio(folder, None) as api:
            line = devices(api)
            lathe, pending = independent(api)
            termination(api)
            histories = [documents(api, omitted) for omitted in (STANDARD, RECEIPT, None)]
            cz, messages = makeup(api, folder)
        with studio(folder, None) as api:
            line.api = cz.api = lathe.api = api
            assert lathe.status()['pending_releases'] == [pending]
            lathe.send('release-resource', pending['token'], pending['machine'], 'RELEASE')
            assert lathe.status()['operations']['settled'] and not lathe.status()['pending_releases']
            lathe.upgrade(SU.replace('车间" 1', '车间" 2'), TRIAL)
            assert collect(cz, folder, 'CZ') == messages
            for history in histories:
                history.api = api
                packet, = collect(history, folder, 'J')
                assert packet['revision'] == 1 and not packet['job'].get('documents')
                assert history.status()['verification']['documents'] == 2
            state = line.status()
            assert len(state['device_bindings']) == 4 and state['runs'][0]['device_controlled']
    print('Commissioning, independent release, cross-version proofs, short close, makeup and as-of ERP replay passed.')


if __name__ == '__main__':
    main()
