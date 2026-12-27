import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import digest, environment, execute, inventory, safe_source, snapshot
from check import SKILLS, check


class IsolationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="o2mes-harness-test-")
        self.addCleanup(self.temp.cleanup)
        self.parent = Path(self.temp.name)
        self.root = self.parent / "source"
        self.root.mkdir()
        (self.root / "code.py").write_text("current dirty source\n")

    def git(self, command, **kwargs):
        return b"code.py\0" if "ls-files" in command else b"frozen-commit\n"

    def test_snapshot_preserves_dirty_source_and_excludes_untracked_data(self):
        (self.root / "draft.md").write_text("user draft")
        data = self.root / ".runtime/studio-v24"
        data.mkdir(parents=True)
        (data / "live.db").write_bytes(b"preserved")
        with patch("common.subprocess.check_output", side_effect=self.git):
            folder, manifest = snapshot(self.root, parent=self.parent)
        self.assertEqual((folder / "checkout/code.py").read_text(), "current dirty source\n")
        self.assertFalse((folder / "checkout/draft.md").exists())
        self.assertFalse((folder / "checkout/.runtime").exists())
        self.assertEqual((data / "live.db").read_bytes(), b"preserved")
        self.assertEqual(manifest["files"], inventory(self.root, manifest["files"]))

    def test_only_explicit_untracked_source_is_included(self):
        (self.root / "new.py").write_text("new source")
        with patch("common.subprocess.check_output", side_effect=self.git):
            folder, _ = snapshot(self.root, includes=["new.py"], parent=self.parent)
        self.assertEqual((folder / "checkout/new.py").read_text(), "new source")

    def test_data_and_traversal_are_rejected(self):
        for name in [".", "../escape", "/tmp/out", ".runtime/studio-v24", "data.db", ".env", "auth.json", "node_modules"]:
            with self.subTest(name=name):
                self.assertFalse(safe_source(name))
                with patch("common.subprocess.check_output", side_effect=self.git), self.assertRaises(ValueError):
                    snapshot(self.root, includes=[name], parent=self.parent)

    def test_artifacts_cannot_be_inside_source(self):
        with self.assertRaises(ValueError):
            snapshot(self.root, parent=self.root)

    def test_source_symlink_cannot_copy_outside_checkout(self):
        outside = self.parent / "outside"
        outside.write_text("private")
        (self.root / "code.py").unlink()
        (self.root / "code.py").symlink_to(outside)
        with patch("common.subprocess.check_output", side_effect=self.git), self.assertRaises(ValueError):
            snapshot(self.root, parent=self.parent)

    def test_dependencies_are_copies_and_cannot_be_runtime_stores(self):
        with self.assertRaises(ValueError):
            snapshot(self.root, dependencies=[".runtime/studio-v24"], parent=self.parent)
        dep = self.root / "node_modules"
        dep.mkdir()
        (dep / "test.js").write_text("original dependency")
        with patch("common.subprocess.check_output", side_effect=self.git):
            folder, _ = snapshot(self.root, dependencies=["node_modules"], parent=self.parent)
        (folder / "checkout/node_modules/test.js").write_text("changed copy")
        self.assertEqual((dep / "test.js").read_text(), "original dependency")

    def test_external_dependency_symlink_is_rejected(self):
        dep = self.root / "node_modules"
        dep.mkdir()
        (dep / "escape").symlink_to(self.parent / "outside")
        with patch("common.subprocess.check_output", side_effect=self.git), self.assertRaises(ValueError):
            snapshot(self.root, dependencies=["node_modules"], parent=self.parent)

    def test_source_symlink_to_untracked_or_absolute_source_is_rejected(self):
        (self.root / "draft.txt").write_text("user draft")
        (self.root / "code.py").unlink()
        for target in ["draft.txt", str(self.root / "draft.txt")]:
            (self.root / "code.py").symlink_to(target)
            with patch("common.subprocess.check_output", side_effect=self.git), self.assertRaises(ValueError):
                snapshot(self.root, parent=self.parent)
            (self.root / "code.py").unlink()

    def test_environment_drops_live_data_and_runtime_overrides(self):
        with patch.dict("os.environ", {"STUDIO_DATA": "/existing", "SWISH_BIN": "/wrong", "SECRET_TOKEN": "x"}):
            env = environment(self.parent)
        for key in ["STUDIO_DATA", "SWISH_BIN", "SECRET_TOKEN"]:
            self.assertNotIn(key, env)

    def test_command_failure_and_timeout_are_not_passes(self):
        failed = execute([sys.executable, "-c", "raise SystemExit(7)"], self.root,
                         self.parent / "failed.log", environment(self.parent))
        self.assertEqual((failed["status"], failed["exit"]), ("failed", 7))
        timed = execute([sys.executable, "-c", "import time; time.sleep(10)"], self.root,
                        self.parent / "timeout.log", environment(self.parent), timeout=0.1)
        self.assertEqual(timed["status"], "timeout")
        self.assertIsNone(timed["exit"])


class KnowledgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="o2mes-knowledge-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "web").mkdir()
        (self.root / "docs/decisions/architecture").mkdir(parents=True)
        (self.root / "docs/decisions/README.md").write_text("# decisions\n")
        (self.root / "PROJECT-STATUS.md").write_text("Current status\n")
        links = []
        for name in SKILLS:
            path = self.root / f".pi/skills/{name}/SKILL.md"
            path.parent.mkdir(parents=True)
            path.write_text(f"---\nname: {name}\ndescription: Specific task\n---\n")
            links.append(f"[{name}](.pi/skills/{name}/SKILL.md)")
        (self.root / "AGENTS.md").write_text("\n".join(links))

    def test_known_good_knowledge_and_fixture_import_negative(self):
        self.assertTrue(check(self.root)["passed"])
        (self.root / "web/bad.js").write_text("import {factory} from '../examples/demo.js'\n")
        self.assertFalse(check(self.root)["passed"])

    def test_broken_skill_link_and_metadata_are_reported(self):
        path = self.root / ".pi/skills/mes-domain/SKILL.md"
        path.write_text("---\nname: wrong-name\ndescription: test\n---\n[missing](missing.md)")
        errors = check(self.root)["errors"]
        self.assertTrue(any("metadata" in e for e in errors))
        self.assertTrue(any("broken" in e for e in errors))

    def test_superseded_decision_cannot_be_indexed_as_active(self):
        (self.root / "docs/decisions/architecture/ADR-001.md").write_text("状态：已替代。\n")
        index = self.root / "docs/decisions/README.md"
        index.write_text("## 生效的架构决策\n[ADR-001](architecture/ADR-001.md)\n")
        self.assertFalse(check(self.root)["passed"])
        index.write_text("## 已替代的决策\n[ADR-001](architecture/ADR-001.md)\n")
        self.assertTrue(check(self.root)["passed"])


class EvaluationTests(unittest.TestCase):
    def test_pi_tool_permissions(self):
        subprocess.run(["node", "--test", str(Path(__file__).with_name("pi-boundary.test.mjs"))],
                       check=True, capture_output=True, timeout=20)

    def test_changed_acceptance_and_extra_source_cannot_pass(self):
        spec = importlib.util.spec_from_file_location("o2mes_eval", Path(__file__).resolve().parents[1] / "eval.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory(prefix="o2mes-grader-test-") as name:
            folder = Path(name)
            checkout = folder / "checkout"
            checkout.mkdir()
            (checkout / "code.js").write_text("original")
            (checkout / "test.js").write_text("assertion")
            expected = inventory(checkout, ["code.js", "test.js"])
            state = {"expected": expected, "allowed": ["code.js"]}
            (checkout / "code.js").write_text("a repair")
            self.assertEqual(module.scope_changes(folder, state), [])
            (checkout / "test.js").write_text("weakened assertion")
            (checkout / "extra.js").write_text("unrequested implementation")
            self.assertEqual(module.scope_changes(folder, state), ["extra.js", "test.js"])


if __name__ == "__main__":
    unittest.main()
