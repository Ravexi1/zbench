"""Exercise the bounded reference CLI without Cargo or a network."""
from copy import deepcopy
from itertools import combinations
import subprocess
import sys
import unittest

from support import CASES, EXE, ROOT, Cli, load

DATA = CASES / "reference"
CASE = DATA / "case.json"


class Reference(Cli):
    def compare(self, code, report):
        return self.invoke(code, "reference", self.write("case", report["case"]),
                           self.write("report", report))

    def invalid(self, case, report):
        result = self.invoke(2, "reference", self.write("case", case),
                             self.write("report", report), report=False)
        self.assertTrue(result.stderr)
        self.assertEqual(result.stdout, "")

    def test_different_selections_can_be_valid(self):
        report = load(DATA / "after.json")
        report["case"]["allowed"].append("ironwood")
        report["candidate"]["effective_allowed"].append("ironwood")
        for selection in ([2, 1], [3, 2], [1, 3], [1, 2, 3]):
            plan = report["candidate"]
            plan["selected_ids"] = selection
            plan["change"][0]["zat"] = 60_000_000 * len(selection) - 100_020_000
            result = self.compare(0, report)
            self.assertEqual(result["verdict"], "pass")
            self.assertEqual(result["feasible_count"], 4)
            self.assertEqual([p["selected_ids"] for p in result["plans"] if p["minimal"]],
                             [[1, 2], [1, 3], [2, 3]])

    def test_recomputes_verdict_and_separates_policy_drift(self):
        r = load(DATA / "before.json")
        r.update(verdict="pass", analysis={}, findings=[], baseline=None)
        result = self.compare(1, r)
        self.assertEqual((result["reason"], result["forbidden_ids"]), ("FORBIDDEN_SOURCE", [1]))
        self.assertEqual(result["plans"], [dict(selected_ids=[2, 3], inputs_zat=120_000_000,
                                                fee_zat=20_000, change_zat=19_980_000, minimal=True)])
        r["candidate"]["selected_ids"] = [3, 2]
        result = self.compare(0, r)
        self.assertTrue(result["policy_drift"])
        self.assertFalse(result["forbidden_ids"])

    def test_strict_case_and_response_validation(self):
        original = load(DATA / "before.json")
        for field, bad in (("selected_ids", [1, 1]), ("selected_ids", [1, 999]),
                           ("selected_ids", [2, 1.0]), ("selected_ids", []),
                           ("fee_zat", 20_001), ("fee_zat", 20_000.0),
                           ("request_id", "wrong-b"), ("payment", dict(to_pool="ironwood", zat=5)),
                           ("effective_allowed", ["sapling", "sapling"])):
            with self.subTest(field=field, bad=bad):
                r = deepcopy(original)
                r["candidate"][field] = bad
                self.invalid(original["case"], r)
        swapped = deepcopy(original)
        swapped["case"]["notes"].reverse()
        self.invalid(original["case"], swapped)
        original["case"]["payment"]["zat"] = 100_000_000.0
        self.invalid(load(CASE), original)

    def test_outside_model_is_incomplete(self):
        for changes, reason in (({"status": "insufficient"}, "NO_CANDIDATE_PLAN"),
                                ({"sdk_version": "other"}, "UNSUPPORTED_SDK"),
                                ({"change": [dict(pool="sapling", zat=19_980_000)]}, "OUTSIDE_MODEL"),
                                ({"change": [dict(pool="ironwood", zat=19_979_999)],
                                  "fee_zat": 20_001}, "OUTSIDE_MODEL")):
            r = load(DATA / "after.json")
            r["candidate"].update(changes)
            result = self.compare(2, r)
            self.assertEqual((result["reason"], result["verdict"]), (reason, "incomplete"))

    def test_exact_and_minimum_change(self):
        for pool, fee in (("ironwood", 10_000), ("sapling", 20_000)):
            case = load(CASE)
            case["allowed"] = [pool]
            for delta in (-1, 0, 1, 4999, 5000):
                case["notes"] = [dict(id=4294967295, pool=pool, zat=100_000_000 + fee + delta)]
                result = self.invoke(0, "reference", self.write("case", case))
                self.assertEqual(result["feasible_count"], int(delta in (0, 5000)))
                if result["plans"]:
                    self.assertEqual(result["plans"][0]["change_zat"], delta)
        r = load(DATA / "after.json")
        r["case"]["notes"][1]["zat"] -= 19_980_000
        for change in ([], [dict(pool="ironwood", zat=0)]):
            r["candidate"]["change"] = change
            self.compare(0, r)
        r["candidate"]["change"] = [dict(pool="sapling", zat=0)]
        self.assertEqual(self.compare(2, r)["reason"], "OUTSIDE_MODEL")

    def test_enumeration_against_combinations(self):
        case = load(CASE)
        case["allowed"] = ["sapling", "ironwood"]
        case["notes"] = [dict(id=i, pool="ironwood" if i % 3 else "sapling", zat=n)
                         for i, n in enumerate([5_000, 28_001, 30_001, 25_000, 60_000,
                                                65_000, 115_000, 124_999], 1)]
        case["payment"]["zat"] = 100_000
        result = self.invoke(0, "reference", self.write("case", case))
        expected = {}
        for size in range(1, 9):
            for group in combinations(case["notes"], size):
                s = sum(x["pool"] == "sapling" for x in group)
                fee = 5000 * (max(2, size - s) + (0 if s == 0 else max(2, s)))
                change = sum(n["zat"] for n in group) - fee - 100_000
                if change == 0 or change >= 5000:
                    ids = frozenset(n["id"] for n in group)
                    expected[ids] = (fee, change, not any(sub < ids for sub in expected))
        self.assertEqual(len(expected), result["feasible_count"])
        self.assertEqual(expected, {frozenset(p["selected_ids"]): (p["fee_zat"], p["change_zat"],
                                                                   p["minimal"])
                                    for p in result["plans"]})
        case["notes"].reverse()
        self.assertEqual(self.invoke(0, "reference", self.write("reverse", case)), result)

    def test_limit_and_cli_contract(self):
        case = load(CASE)
        case["notes"] = [dict(id=i, pool="sapling", zat=200_000_000) for i in range(1, 11)]
        path = self.write("ten", case)
        self.invoke(0, "reference", path, "--out", "result", report=False)
        result = load(self.dir / "result")
        self.assertEqual((result["verdict"], result["feasible_count"]), ("enumerated", 1023))
        self.assertEqual(sum(p["minimal"] for p in result["plans"]), 10)
        case["notes"].append(dict(id=11, pool="ironwood", zat=5))
        self.assertIn("REFERENCE_LIMIT", self.invoke(2, "reference", self.write("large", case),
                                                     report=False).stderr)
        for args in ([], [CASE, CASE, CASE], [path, "--out", path], [path, "--candidate", "respect"]):
            self.invoke(2, "reference", *args, report=False)
        self.assertEqual(len(load(path)["notes"]), 10)

    def test_all_orders_and_regenerated_page(self):
        subprocess.run([sys.executable, ROOT / "tools/reference/render.py", "--cli", EXE, "--check"],
                       cwd=self.dir, check=True, timeout=30)


if __name__ == "__main__":
    unittest.main()
