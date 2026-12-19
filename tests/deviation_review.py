"""P19–22: inspection deviations, independent review and linked corrective notes."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

from semantic_http import studio


# Use the same manufacturing model and source lot as the physical work.
# Review here closes paperwork; it never releases stock or acts as a measurement.
APPS = '''
  (business-app "NC" 1 "偏差复核"
    (app-object "CHECK" "巡检复核单"
      (app-field "lot" "批次" "header" "stock")
      (app-field "defects" "不合格数" "header" "integer")
      (app-field "shift" "班次" "header" "text"))
    (app-state "填报" "initial" "复核") (app-state "待复核" "work" "复核")
    (app-state "待处置" "work" "复核") (app-state "已关闭" "approved" "复核")
    (app-task "登记" "warehouse" "仓管" "WH-SU" "assigned")
    (app-task "复核" "inspector" "质检" "QA-SU" "independent")
    (app-task "处置" "planner" "班长" "L-SU" "independent")
    (app-edge "提交" "提交" "填报" "待复核" "登记" "normal" "any"
      (app-test "value" "shift" "=" "白") (app-test "value" "shift" "=" "晚"))
    (app-edge "确认" "无偏差" "待复核" "已关闭" "复核" "normal" "all"
      (app-test "value" "defects" "=" "0"))
    (app-edge "转异常" "转异常" "待复核" "待处置" "复核" "exception" "all"
      (app-test "value" "defects" ">" "0") (app-test "value" "defects" "<=" "4"))
    (app-edge "关闭" "确认处置" "待处置" "已关闭" "处置" "normal" "all")
    (app-page "复核" "核对偏差" "stack" (app-block "form" "批次")
      (app-block "history" "履历") (app-block "actions" "操作")))
  (business-app "FIX" 1 "整改记录"
    (app-object "NOTE" "整改记录" (app-field "check" "复核单" "header" "document")
      (app-field "measure" "措施" "header" "text"))
    (app-state "登记" "initial" "整改") (app-state "已记" "closed" "整改")
    (app-task "记录" "planner" "班长" "L-SU" "assigned")
    (app-edge "补记" "登记措施" "登记" "已记" "记录" "normal" "all")
    (app-page "整改" "整改" "stack" (app-block "form" "措施") (app-block "actions" "登记"))
    (app-relation "check" "NC" 1 "提交" "关闭"))'''
TRIAL = '''
  (at 500 "new" (app-step "NC" 1 "N1" "-" "提交" "WH-SU" "warehouse" "N1-A" "巡检" "SU-01" 0 "SU-A" 1 "白"))
  (at 501 "review" (app-step "NC" 1 "N1" "N1-A" "转异常" "QA-SU" "inspector" "N1-B" "核对异常"))
  (at 502 "close" (app-step "NC" 1 "N1" "N1-B" "关闭" "L-SU" "planner" "N1-C" "确认处置"))
  (at 503 "fix" (app-step "FIX" 1 "D" "-" "补记" "L-SU" "planner" "D1" "登记" "SU-01" 0 "N1" "更新标识"))
  (at 504 "new2" (app-step "NC" 1 "N2" "-" "提交" "WH-SU" "warehouse" "N2-A" "巡检" "SU-01" 0 "SU-A" 0 "晚"))
  (at 505 "pass" (app-step "NC" 1 "N2" "N2-A" "确认" "QA-SU" "inspector" "N2-B" "无异常"))'''
ORDER = ['order', 'LINE', 'RING', 4, 10, 4102444800000]
OPEN = ['app-step', 'NC', 1, 'N1', '-', '提交', 'WH-SU', 'warehouse', 'A', '巡检', 'LINE', 0, 'SU-A', 1, '白']
REVIEW = ['app-step', 'NC', 1, 'N1', 'A', '转异常', 'QA-SU', 'inspector', 'B', '一件异常']
CLOSE = ['app-step', 'NC', 1, 'N1', 'B', '关闭', 'L-SU', 'planner', 'C', '确认处置']
NOTE = ['app-step', 'FIX', 1, 'D', '-', '补记', 'L-SU', 'planner', 'D1', '登记', 'LINE', 0, 'N1', '更新标识']


def install(api):
    def extend(name, forms):
        source = Path('examples/business', name + '.scm').read_text().rstrip()
        assert source.endswith(')')
        return source[:-1] + forms + ')'
    case = dict(id='main', title='巡检偏差', scenario=extend('suzhou-trial', TRIAL))
    return '/' + api('', dict(name='巡检复核', source=extend('suzhou', APPS), cases=[case], selected='main'))['id']


def exercise(directory):
    with studio(directory, None) as api:
        key = install(api)
        w = api(key + '/workspace')
        assert [c['id'] for c in w['appCoverage']] == ['NC', 'FIX']
        assert all(c['pass'] for c in w['appCoverage']) and w['status']['verification']['documents'] == 6
        for patch in [lambda a: a['objects'][0]['fields'].append(a['objects'][0]['fields'][0]),
                      lambda a: a['states'].append(dict(id='孤岛', kind='work', page='复核')),
                      lambda a: a['edges'][0].update(to='填报'),
                      lambda a: a['edges'][1]['tests'][0].update(compare='eval'),
                      lambda a: a['edges'][1]['tests'][0].update(value='0.1'),
                      lambda a: a['edges'][1]['tests'][0].update(field='lot', compare='>')]:
            model = deepcopy(w['model'])
            patch(model['businessApps'][0])
            api(key + '/compile', dict(model=model), reject=True)
        for patch in [dict(source='不存在'), dict(revision=2), dict(terminal='转异常')]:
            model = deepcopy(w['model'])
            model['businessApps'][1]['relations'][0].update(patch)
            api(key + '/compile', dict(model=model), reject=True)
        # Pin the actual job at R1. A later document is filed in the R2
        # window; querying its job must not relabel the order as R2.
        path = key + '/live'
        api(path, dict(id='missing', revision=1, command=OPEN), reject=True)
        api(path, dict(id='order', revision=1, command=ORDER))
        source = api(key + '/compile', dict(model=dict(w['model'], version=2)))['source']
        change = dict(expected=1, author='工艺', note='保留在制', wip='pin', source=source, scenario=w['scenario'])
        gate = api(key + '/qualify', change)
        assert gate['pass'] and gate['approval']
        assert api(key + '/publish', dict(change, gate=gate['id'], reviewer='主管'))['revision'] == 2
        print('P19: typed guards, references, reachability and pinned job passed')

    def send(req, cmd, reject=False):
        return api(path, dict(id=req, revision=2, command=cmd), reject)

    def job():
        return api(path, dict(query='job-response', job='LINE', revision=2))['job']

    with studio(directory, None) as api:
        before = job()
        for i, values in enumerate([['BAD', 1, '白'], ['SU-A', '1', '白'], ['SU-A', 1, '夜'],
                                    ['SU-A', -1, '白'], ['SU-A', 5, '白'], ['SU-A', 1], ['SU-A', 1, '白', '多余']]):
            send('invalid-' + str(i), OPEN[:12] + values, True)
        assert job() == before
        send('open', OPEN)
        record, = job()['documents']
        assert job()['release'] == 1 and record['job'] == 'LINE'
        assert [a['id'] for a in record['actions'] if not a['blocked']] == ['转异常']
        for i, bad in enumerate([OPEN, NOTE, REVIEW[:2] + [2] + REVIEW[3:], REVIEW[:5] + ['确认'] + REVIEW[6:],
                                 REVIEW[:6] + ['WH-SU'] + REVIEW[7:], REVIEW[:7] + ['warehouse'] + REVIEW[8:], REVIEW[:-1] + ['']]):
            send('denied-' + str(i), bad, True)
        assert job()['documents'] == [record]
        send('review', REVIEW)
    with studio(directory, None) as api:
        send('stale', REVIEW, True)
        send('close', CLOSE)
        send('wrong', NOTE[:-2] + ['N0', '纠正'], True)
        send('fix', NOTE)
        docs = {d['id']: d for d in job()['documents']}
        assert [h['reference'] for h in docs['N1']['history']] == ['A', 'B', 'C']
        assert docs['N1']['closed'] and docs['D']['related'][0]['reference'] == 'C'
        assert api(path, dict(query='result'))['verification']['documents'] == 4
        print('P20–21: exception, independent approval, linked correction and restart passed')
        copy = '/' + api('', dict(copy=key[1:], name='独立车间'))['id']
        assert api(copy + '/active')['model']['businessApps'] == w['model']['businessApps']
        assert not api(copy + '/live', dict(query='status'))['seq'] and not api(copy + '/runs')['runs']
        smt = api('/smt/workspace')
        case = smt['project']['cases'][0]
        imported = '/' + api('', dict(name='移交产线', source=smt['source'], cases=[case],
                                        selected=case['id'], asset='smt'))['id']
        proposal = dict(expected=1, author='工艺', note='验收', source=smt['source'], scenario=case['scenario'])
        qa = api(imported + '/qualify', proposal)
        assert qa['pass'] and qa['approval'] and len(qa['results']) == 13
        print('P22: isolated copy and full reference acceptance after single-scene import passed')


if __name__ == '__main__':
    with TemporaryDirectory() as folder:
        exercise(folder)
