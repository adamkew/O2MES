"""Run the actual writer offline with independent, synthetic site decisions."""
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
# An independently authored QA decision. No input is read from the proposal.
APPROVED = f'''(approved "EX-7" "engineering" "quality" "approval-record-7" "controlled trial" 1700000000
 (scope "示例集团" "本地厂" "法兰 · 作业应用与抽检升级" "FLANGE" "终检" "A" "B" "抽检升级策略" 1)
 (standard "孔径" "-" 1 "um" 9980 10020 "Q" (inspection-file "DRAW-A" 2 "{'a'*64}"))
 (specification "孔径" "-" 3 "um" 9990 10010 "Q" (inspection-file "QC-B" 4 "{'b'*64}")))'''


class Approvals(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix='o2-inspection-')
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        (self.root / 'ledger').mkdir()
        (self.root / 'inspection-test-root').touch()
        for name in ('mes', 'metamodels', 'assets', 'examples'):
            shutil.copytree(ROOT / name, self.root / name)
        (self.root / 'expected-record').write_text(APPROVED)

    def check(self, action, entry, *, damaged=False):
        (self.root / 'metamodels/inspection-approvals.scm').write_text(f'(inspection-approvals-v1 {entry})\n')
        p = subprocess.run([ROOT / 'scripts/swish', ROOT / 'tests/inspection-approvals.ss', action],
                           cwd=self.root, text=True, capture_output=True, timeout=60)
        if damaged:
            self.assertNotEqual(p.returncode, 0)
            self.assertIn('检验替代依据不一致', p.stderr)
        else:
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertIn(action + ' ok', p.stdout)

    def test_approved_reopen_revoke_and_detect_forged_evidence(self):
        self.check('deny', '')
        self.check('approve', APPROVED)
        self.check('revoked', '')
        with sqlite3.connect(self.root / 'ledger/releases.db') as db:
            corrupt = "UPDATE releases SET evidence=replace(evidence,'EX-7','EX-8') WHERE revision=2"
            with self.assertRaisesRegex(sqlite3.IntegrityError, 'immutable release'):
                db.execute(corrupt)
            # Damage this test's temporary catalog independently of the sealed journal.
            db.execute('DROP TRIGGER immutable_update')
            db.execute(corrupt)
            self.assertEqual(db.total_changes, 1)
        self.check('revoked', '', damaged=True)

    def test_equal_limits_still_need_a_specific_approval(self):
        (self.root / 'equal-limits').touch()
        equal = APPROVED.replace('9990 10010', '9980 10020')
        (self.root / 'expected-record').write_text(equal)
        self.check('deny', APPROVED)
        self.check('approve', equal)

    def test_rollback_rechecks_even_a_previously_approved_version(self):
        self.check('approve', APPROVED)
        self.check('extend', APPROVED)
        self.check('rollback', '')

    def test_scope_and_direction_are_exact(self):
        for old, new in [('"A" "B"', '"B" "A"'), ('"抽检升级策略" 1', '"抽检升级策略" 2'),
                         ('示例集团', '另一集团'), ('法兰 · 作业应用与抽检升级', '异厂'),
                         ('"DRAW-A" 2', '"DRAW-A" 3'), ('"孔径" "-" 1', '"孔径" "-" 2')]:
            with self.subTest(scope=old):
                self.check('deny', APPROVED.replace(old, new))
        # Two separate decisions A→C and C→B confer no A→B permission.
        intermediate = APPROVED[APPROVED.index('(specification '):-1].replace('QC-B', 'QC-C')
        first = APPROVED[:APPROVED.index('(specification ')].replace('"B"', '"C"') + intermediate + ')'
        second = (APPROVED[:APPROVED.index('(standard ')].replace('"A"', '"C"').replace('EX-7', 'EX-8')
                  + intermediate + ' ' + APPROVED[APPROVED.index('(specification '):])
        self.check('deny', first + ' ' + second)
        self.check('deny', APPROVED + ') (inspection-approvals-v1')

    def test_invalid_catalog_cannot_authorize_by_partial_match(self):
        # A malformed row invalidates the entire snapshot, even with an exact hit.
        for old, new in [('9990', '9979'), ('10010', '10021'), ('"um" 9990', '"mm" 9990'),
                         ('specification "孔径"', 'specification "其它"'), ('"quality"', '"engineering"'),
                         ('1700000000', '4102444800'), ('EX-7', 'EX-7')]:
            with self.subTest(old=old):
                extra = APPROVED.replace(old, new).replace('"B"', '"C"').replace('EX-7', 'EX-8')
                self.check('deny', APPROVED + (' ' + extra if old != 'EX-7' else ' ' + APPROVED))


if __name__ == '__main__':
    unittest.main()
