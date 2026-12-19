"""Local tests for Git's search and the SDK report gate. No Zallet checkout needed."""
import copy
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/zallet"))
from history import bisect, git
from replay import REPORTS, check, classify, policy, read


class HistoryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name)
        git(self.repo, "init", "-q", "--bare", "-b", "main")
        git(self.repo, "config", "user.name", "Fixture")
        git(self.repo, "config", "user.email", "fixture@example.invalid")
        self.tree = subprocess.check_output(
            ["git", "-C", self.repo, "mktree"], input="", text=True).strip()
        self.history = []
        for i in range(9):
            parents = ["-p", self.history[-1]] if i else []
            self.history.append(self.commit(str(i), *parents))
        git(self.repo, "update-ref", "refs/heads/main", self.history[-1])

    def commit(self, message, *parents):
        return git(self.repo, "commit-tree", self.tree, "-m", message, *parents)

    def test_all_boundaries(self):
        for index in range(1, len(self.history)):
            with self.subTest(index=index):
                def probe(rev):
                    return "fixed" if self.history.index(rev) >= index else "broken"
                result = bisect(self.repo, self.history[0], self.history[-1], probe)
                self.assertEqual(result["first_fixed"], self.history[index])
                self.assertEqual(result["parent"], self.history[index - 1])
                self.assertLessEqual(result["midpoints"], 3)
                self.assertFalse(git(self.repo, "for-each-ref", "refs/bisect/"))

    def test_side_branch(self):
        patch = self.commit("side", "-p", self.history[5])
        merge = self.commit("merge", "-p", self.history[-1], "-p", patch)

        def probe(rev):
            return "fixed" if rev in {patch, merge} else "broken"
        for main, expected in [(False, patch), (True, merge)]:
            result = bisect(self.repo, self.history[0], merge, probe, first_parent=main)
            self.assertEqual(result["first_fixed"], expected)

    def test_incomplete(self):
        start, end = self.history[0], self.history[-1]
        outcomes = {start: "broken", end: "fixed"}
        with self.assertRaisesRegex(ValueError, "Inconclusive"):
            bisect(self.repo, start, end, outcomes.get)
        self.assertFalse(git(self.repo, "for-each-ref", "refs/bisect/"))
        with self.assertRaisesRegex(ValueError, "endpoints"):
            bisect(self.repo, start, end, lambda rev: "fixed")

    def test_unapproved_source(self):
        from unittest.mock import patch
        body = b"pub(super) fn spend_policy_for(source: &Address) -> SpendPolicy {\n}\n"
        with patch("subprocess.check_output", return_value=body), self.assertRaisesRegex(
                ValueError, "Unreviewed"):
            policy(self.repo, self.history[0])


class ReportsTest(unittest.TestCase):
    def test_only_matching_reports_count(self):
        for label, result in [("before", "broken"), ("after", "fixed")]:
            sample = read(REPORTS / f"small-{label}.json")
            self.assertEqual(classify(sample), result)
            changed = copy.deepcopy(sample)
            changed["candidate"]["selected_ids"] = []
            with self.assertRaises(ValueError):
                classify(changed)

    def test_incomplete_cli(self):
        with self.assertRaisesRegex(ValueError, "Incomplete check"):
            with tempfile.TemporaryDirectory() as tmp:
                cli = Path(tmp) / "fixture"
                cli.write_text("#!/bin/sh\nexit 2\n")
                cli.chmod(0o700)
                check(cli, "base", "candidate", "does-not-exist", "sapling")


if __name__ == "__main__":
    unittest.main()
