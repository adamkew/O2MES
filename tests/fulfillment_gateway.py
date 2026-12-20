"""P0: native Studio, authenticated roles, durable gateway and local ERP receipt.

Only loopback HTTP and fresh temporary SQLite files; no Docker or browser.
"""
from contextlib import contextmanager
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace

from gateway import SECRETS, actions, child, command, create, eventually, gateway, request


@contextmanager
def erp_sink():
    accepted = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            key = body['key']
            if key in accepted:
                assert accepted[key] == body
            accepted[key] = body
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(dict(ok=True, key=key)).encode())

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server.server_port, accepted
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def exercise(folder, port, erp, accepted):
    project = create(port, Path('examples/business'), 'closed-loop.scm', 'closed-loop-trial.scm')
    path = '/api/projects/' + project + '/'

    def api(endpoint, body=None):
        code, value = request(port, path + endpoint, body)
        assert code == 200 and value['ok'], (endpoint, code, value)
        return value

    workspace = api('workspace')
    assert workspace['status']['fulfilled']
    assert api('compile', dict(model=workspace['model'])) == api('compile', dict(source=workspace['source']))
    assert workspace['model']['operations'][0]['fulfillmentStandards'][0]['id'] == 'manufacturing/closed-loop-v1'
    roles = {'E1': ('operator', 'OP'), 'E2': ('inspector', 'QA'), 'E3': ('planner', 'LEAD'),
             'E4': ('warehouse', 'WH'), 'ERP': ('erp', None), 'audit': ('auditor', None)}
    users = {a: dict(role=role, token_sha256=sha256(SECRETS[a].encode()).hexdigest(),
                     **({'resource': resource} if resource else {})) for a, (role, resource) in roles.items()}
    (folder / 'users.json').write_text(json.dumps(users))
    link = SimpleNamespace(studio=port, server_port=erp)
    db = folder / 'gateway.db'
    with gateway(folder, link, project, db, direct=True) as call:
        def state():
            return call('E3', '/status')

        def run(lot):
            return next(r for r in state()['runs'] if lot in r['members'])

        def options(actor):
            return {a[0] for a in actions(call, actor)}

        def denied(actor, *cmd, status=409):
            before = state()['seq']
            command(call, actor, *cmd, expected=status)
            assert state()['seq'] == before

        def kit(lot, step, source, qty, tag):
            assert 'prepare-kit' in options('E4')
            command(call, 'E4', 'prepare-kit', lot, step, 'E4', tag + '-P')
            command(call, 'E4', 'deliver-input', lot, step, 'E4', tag + '-D', tag + '-P', source, qty, '加工线')

        def start(lot):
            r = run(lot)
            if r['state'] == 'dispatched':
                command(call, 'E1', 'ack', r['token'])
            if r['state'] in ('dispatched', 'accepted'):
                command(call, 'E1', 'begin-work', r['token'])
            return r['token']

        def machine(lot, uid, tag):
            kit(lot, '加工', 'RAW-A', 1, tag)
            token = run(lot)['token']
            command(call, 'E1', 'ack', token)
            denied('E1', 'begin-work', token)
            command(call, 'E1', 'bind-unit', token, uid, 'OP', tag + '-ID')
            denied('E1', 'prove-program', token, 'C1', 'WRONG', 1, tag + '-BAD', 'speed', 100, 'pct')
            command(call, 'E1', 'prove-program', token, 'C1', 'CUT', 1, tag + '-PG', 'speed', 100, 'pct')
            command(call, 'E1', 'scan-material', token, lot, 'RAW-A', 1, 'OP', tag + '-SCAN')
            command(call, 'E1', 'begin-work', token)
            command(call, 'E1', 'finish-work', token)

        def coat(lot, tag):
            kit(lot, '涂覆', 'OIL-A', 3, tag)
            token = start(lot)
            command(call, 'E1', 'consume-input', token, lot, 'OIL-A', 3, 'OP', tag + '-USE')
            command(call, 'E1', 'finish-work', token)

        def quality(lot, value, tag):
            token = run(lot)['token']
            command(call, 'E2', 'finish-work', token)
            command(call, 'E2', 'reading', token, '涂层', 1, value, 'um', 'G1', 'QA', int(value < 90), tag, '-', 1)
            command(call, 'E2', 'quality', token, 'QA', 'rework' if value < 90 else 'accept', '逐件实测', tag)

        assert state()['seq'] == 0
        assert 'receive-material' in options('E4') and 'receive' not in options('E4')
        order = dict(id='erp-job', revision=1, schedule='ERP', job='J', sku='BUSH', unit='件',
                     quantity=2, priority=10, release_ms=0, due_ms=4102444800000, recipe='A')
        call('ERP', '/erp', order)
        assert call('ERP', '/erp', order)['duplicate']
        denied('E3', 'release-job', 'J')
        denied('E3', 'authorize-job', 'J', 'E3', 'EARLY')
        denied('E4', 'receive-material', 'FORGED', 'RAW', 2, 0, 'SUP', 'X', 'E3', 'FORGED', status=403)

        for sku, qty, specs in [('RAW', 2, [('直径', 10020, 'um', 'G1'), ('外观', 1, '项', '-')]),
                                 ('OIL', 12, [('粘度', 25, 'cSt', '-')])]:
            lot = sku + '-A'
            command(call, 'E4', 'receive-material', lot, sku, qty, 0, 'SUP', 'SUP-' + sku, 'E4', 'IN-' + sku)
            denied('E3', 'release-material', lot, 'IN-' + sku, 'release', 'E3', 'EMPTY-' + sku, '缺少实测')
            assert 'inspect-material' in options('E2')
            for index, (feature, value, unit, gauge) in enumerate(specs):
                ref = 'IQC-' + sku + str(index)
                command(call, 'E2', 'inspect-material', lot, 1, feature, value, unit, gauge, 'E2', ref)
            assert 'release-material' in options('E3')
            denied('E2', 'release-material', lot, ref, 'release', 'E3', 'SPOOF', '冒用批准人', status=403)
            command(call, 'E3', 'release-material', lot, ref, 'release', 'E3', 'REL-' + sku, '抽样合格')
        assert 'authorize-job' in options('E3')
        command(call, 'E3', 'authorize-job', 'J', 'E3', 'ADMIT')
        assert 'release-job' in options('E3')
        command(call, 'E3', 'release-job', 'J')
        assert 'short-close-job' not in options('E3')
        machine('@B1', 'UNIT-1', 'M1')
        coat('@B1', 'C1')
        quality('@B1', 80, 'FAIL')
        assert 'authorize-rework' in options('E3')
        command(call, 'E3', 'authorize-rework', '@B1', 'OIL-A', 1, 'E3', 'RW', '补涂')
        assert 'deliver-rework' in options('E4')
        command(call, 'E4', 'deliver-rework', 'RW', 1, 'E4', 'RW-D', 'RW')
        token = start('@B1')
        assert 'consume-rework' in options('E1')
        denied('E1', 'finish-work', token)
        denied('E1', 'consume-rework', 'RW', token, 1, 'QA', 'SPOOF', status=403)
        payload = dict(id='rw-exactly-once', revision=1, command=['consume-rework', 'RW', token, 1, 'OP', 'RW-U'])
        call('E1', '/commands', payload)
        assert call('E1', '/commands', payload)['duplicate']
        denied('E1', 'consume-rework', 'RW', token, 1, 'OP', 'TWICE')
        command(call, 'E1', 'finish-work', token)
        quality('@B1', 100, 'PASS')
        assert state()['orders'][0]['good'] == 0
        assert 'receive-output' in options('E4')
        denied('E4', 'receive-output', '@B1', 1, '成品', 'E4', 'WRONG', 'WRONG-UNIT')
        command(call, 'E4', 'receive-output', '@B1', 1, '成品', 'E4', 'WH1', 'UNIT-1')
        denied('E3', 'reconcile-job', 'J', 'E3', 'EARLY-CLOSE', '尚差一件')
        machine('@B2', 'UNIT-2', 'M2')
        coat('@B2', 'C2')
        quality('@B2', 100, 'PASS2')
        command(call, 'E4', 'receive-output', '@B2', 1, '成品', 'E4', 'WH2', 'UNIT-2')
        call('E3', '/sync', {})
        assert not accepted and not state()['fulfilled']
        assert 'reconcile-job' in options('E3')
        command(call, 'E3', 'reconcile-job', 'J', 'E3', 'CLOSE', '实物和来源账核清')
        call('E3', '/sync', {})
        eventually(lambda: accepted)
        eventually(lambda: call('E3', '/metrics')['outbox'].get('sent') == 1)
        assert state()['fulfilled'] and len(accepted) == 1, (state()['fulfilled'], len(accepted), call('E3', '/metrics'))
        payload = next(iter(accepted.values()))
        assert payload['job']['phase'] == 'completed' and payload['job']['good'] == 2
        actuals = payload['job']['material_actuals']
        assert sum(m['qty'] for m in actuals if m['action'] == 'consumed' and m['part'] == 'OIL') == 7
        assert payload['job']['fulfillment']['reconciliations'][0]['reference'] == 'CLOSE'
        assert len(payload['job']['fulfillment']['incoming']) == 2
        assert len(payload['job']['fulfillment']['receipts']) == 2
        assert {ref for r in payload['job']['fulfillment']['receipts'] for ref in r['quality_references']} == {'PASS', 'PASS2'}
        final = api('live', dict(revision=1, query='result'))
        assert final['ok'] and final['fulfilled']
        assert all(b['difference'] == 0 for b in final['operations']['fulfillment']['balances'])
        assert len(final['execution']['units'][0]['process_inputs']) == 1
        report = Path('test-results/p0')
        report.mkdir(parents=True, exist_ok=True)
        (report / 'gateway-result.json').write_text(json.dumps(final, ensure_ascii=False))
        before = state()['seq']
    # Durable inbox deduplication survives a gateway process restart.
    with gateway(folder, link, project, db, direct=True) as call:
        assert call('E1', '/commands', dict(id='rw-exactly-once', revision=1,
                    command=['consume-rework', 'RW', token, 1, 'OP', 'RW-U']))['duplicate']
        assert call('E3', '/status')['seq'] == before
        call('E3', '/sync', {})
        assert len(accepted) == 1
    return project, final


if __name__ == '__main__':
    with TemporaryDirectory(prefix='o2mes-p0-') as temp, erp_sink() as (erp, accepted):
        folder = Path(temp)
        with child('./bin/studio', '0', '0', temp) as studio:
            project, final = exercise(folder, studio, erp, accepted)
        # Native engine restore must reproduce the same committed evidence.
        with child('./bin/studio', '0', '0', temp) as studio:
            code, restored = request(studio, '/api/projects/' + project + '/live', dict(revision=1, query='result'))
            assert code == 200 and restored['ok'] and restored['fulfilled'], restored
            assert restored['events'] == final['events']
            assert restored['operations']['fulfillment'] == final['operations']['fulfillment']
            assert restored['execution']['units'] == final['execution']['units']
    print('P0 gateway: IQC → admission → kits → rework consumption → counted receipts → reconciliation → ERP; roles, retry and restart passed')
