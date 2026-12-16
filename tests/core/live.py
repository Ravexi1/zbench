"""T1–T5 with the actual Rust executable. No synthetic adapter responses."""
from pathlib import Path
import sys
import unittest

from support import CASES, Cli, lines, load

ADAPTER = Path(sys.argv.pop(1)).resolve()


class Sdk(Cli):
    def check(self, expected, case, *args):
        return self.invoke(expected, "check", case, "--adapter", ADAPTER, *args)

    def test_t1_t2_live_and_capture(self):
        case = CASES / "pool-001.json"
        fixed = self.check(0, case, "--candidate", "respect")
        self.assertEqual([fixed[k]["status"] for k in ("baseline", "candidate")],
                         ["insufficient", "insufficient"])
        live = self.check(1, case, "--save-pair", "pair")
        self.assertEqual(live["mode"], "live")
        self.assert_finding(live, "FORBIDDEN_SOURCE")
        for idx, key in enumerate(["baseline", "candidate"]):
            self.assertEqual(live[key], lines("responses")[idx])
        r = self.invoke(1, "inspect", case, "pair/before.json", "pair/after.json")
        self.assertEqual(r, dict(live, mode="recorded"))

    def test_t3_t4_permitted_plans(self):
        for name in ["both", "funded"]:
            r = self.check(0, CASES / (name + ".json"), "--candidate", "respect")
            self.assertEqual(r["findings"], [])
            for side in ["baseline", "candidate"]:
                plan = r[side]
                self.assertEqual((plan["source"], plan["status"]), ("sdk", "planned"))
                net = r["analysis"][side]["net_zat"]
                self.assertEqual(sum(net.values()), plan["fee_zat"])
                self.assertEqual(3 in plan["selected_ids"], name == "both")

    def test_t5_reduce_replay_and_fix(self):
        self.invoke(1, "check", CASES / "noisy.json", "--adapter", ADAPTER, "--reduce",
                    "--small", "out/small.json", "--out", "out/report.json", report=False)
        r = load(self.dir / "out/report.json")
        self.assertEqual([n["id"] for n in r["case"]["notes"]], [4, 5, 6, 7, 1, 2, 3])
        reduced = r["reduction"]
        small = self.dir / "out/small.json"
        self.assertEqual(load(small), reduced["case"])
        self.assertEqual(load(small)["notes"], load(CASES / "pool-001.json")["notes"])
        self.assertEqual((reduced["attempts"], reduced["stop"]), (10, "fixed_point"))
        replay = self.check(1, small)
        for result in [r, reduced, replay]:
            f = self.assert_finding(result, "FORBIDDEN_SOURCE")
            self.assertEqual((f["pool"], f["note_ids"]), ("sapling", [3]))
        self.assertEqual(replay["analysis"], reduced["analysis"])
        self.check(0, small, "--candidate", "respect")
        for i in range(3):
            smaller = load(small)
            smaller["notes"].pop(i)
            self.check(0, self.write("smaller", smaller))

    def test_t8_baseline_is_checked_independently(self):
        r = self.check(1, CASES / "pool-001.json", "--baseline", "drop-setting")
        self.assert_finding(r, "FORBIDDEN_SOURCE", "baseline")
        self.assert_finding(r, "FORBIDDEN_SOURCE", "candidate")
        self.assertFalse(r["analysis"]["new_regression"])

    def test_t9_parallel_output_matches_in_input_order(self):
        names = ["noisy", "both", "pool-001", "funded"]
        r = self.invoke(1, "bench", *[CASES / (name + ".json") for name in names],
                        "--adapter", ADAPTER, "--jobs", "4", "--repeat", "2")
        self.assertTrue(r["identical"])
        self.assertEqual([row["case_id"] for row in r["results"]],
                         ["noise-first", "both", "pool-001", "funded"] * 2)
        self.assertEqual([row["parallel"] for row in r["results"]], ["fail", "pass"] * 4)
        for mode, jobs in [("sequential", 1), ("parallel", 4)]:
            self.assertEqual(r[mode]["jobs"], jobs)
            for timer in ["wall_us", "adapter_sum_us", "core_sum_us"]:
                self.assertGreater(r[mode][timer], 0)


if __name__ == "__main__":
    unittest.main()
