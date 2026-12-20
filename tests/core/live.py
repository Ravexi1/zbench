"""End-to-end comparisons with the actual Rust executable."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from support import CASES, EXE, ROOT, Cli, lines, load

ADAPTER = Path(sys.argv.pop(1)).resolve()


class Builds(Cli):
    def setUp(self):
        super().setUp()
        env = patch.dict(os.environ, ZBENCH_SDK=str(ADAPTER))
        env.start()
        self.addCleanup(env.stop)
        self.legacy = ROOT / "examples/legacy-policy"
        self.pair = ("--baseline-adapter", ADAPTER, "--candidate-adapter", self.legacy)

    def test_same_profiles_distinct_builds_capture_and_reverse(self):
        restricted = CASES / "zallet-755/restricted.json"
        result = self.invoke(1, "check", restricted, *self.pair, "--save-pair", "trace")
        self.assertEqual(result["baseline"]["status"], "insufficient")
        self.assertTrue(result["analysis"]["new_regression"])
        self.assertEqual(self.assert_finding(result, "FORBIDDEN_SOURCE")["note_ids"], [2])
        for name in ("before", "after"):
            req = load(self.dir / "trace" / (name + ".json"))["request"]
            self.assertEqual((req["case"], req["profile"]), (load(restricted), "respect"))
        inspected = self.invoke(1, "inspect", restricted, "trace/before.json", "trace/after.json")
        self.assertEqual(inspected, dict(result, mode="recorded"))
        reverse = self.invoke(1, "check", restricted, "--baseline-adapter", self.legacy,
                              "--candidate-adapter", ADAPTER)
        self.assert_finding(reverse, "FORBIDDEN_SOURCE", "baseline")
        self.assertFalse(reverse["analysis"]["new_regression"])
        self.assertEqual(reverse["candidate"]["status"], "insufficient")

    def test_missing_build_never_falls_back_and_profile_override_is_explicit(self):
        path = CASES / "pool-001.json"
        for side in ("baseline", "candidate"):
            pair = list(self.pair)
            pair[1 if side == "baseline" else 3] = self.dir / "missing"
            r = self.invoke(2, "check", path, *pair)
            self.assert_finding(r, "ADAPTER_START", side)
            self.assertEqual(r["verdict"], "incomplete")
        same = ("--baseline-adapter", ADAPTER, "--candidate-adapter", ADAPTER)
        self.invoke(0, "check", path, *same)
        r = self.invoke(1, "check", path, *same, "--candidate", "drop-setting")
        self.assert_finding(r, "FORBIDDEN_SOURCE")

    def test_parallel_comparison_and_replay(self):
        issues = self.invoke(1, "fuzz", "--start", "55", "--cases", "1", *self.pair)
        self.assertEqual((issues["new_regressions"], issues["verified_replays"]), (1, 1))
        folder = self.dir / issues["artifacts"] / "fuzz-42-55"
        self.assertEqual(load(folder / "small.json"), load(CASES / "fuzz-42-55/small.json"))
        for report in ("report.json", "replay.json"):
            r = load(folder / report)
            self.assertEqual(r["candidate"]["profile"], "respect")
            self.assertEqual(self.assert_finding(r, "FORBIDDEN_SOURCE")["note_ids"], [4])
        batch = self.invoke(1, "bench", CASES / "zallet-755/restricted.json",
                            CASES / "zallet-755/both.json", *self.pair, "--repeat", "2")
        self.assertTrue(batch["identical"])
        self.assertEqual([r["parallel"] for r in batch["results"]], ["fail", "pass"] * 2)

    def test_bounded_reference_matrix(self):
        for profile, code, reasons in (("respect", 0, {}),
                                       ("drop-setting", 1, {"forbidden_source": 4, "policy": 3})):
            dest = self.dir / profile
            proc = subprocess.run([sys.executable, ROOT / "tools/reference/matrix.py", "--cli", EXE,
                                   "--adapter", ADAPTER, "--out", dest, "--profile", profile],
                                  capture_output=True, text=True, timeout=230)
            self.assertEqual(proc.returncode, code, (proc.stderr, proc.stdout))
            self.assertEqual(json.loads(proc.stdout),
                             dict(tested=341, planned=146 - sum(reasons.values()), insufficient=195,
                                  differences=sum(reasons.values()), reasons=reasons))
            self.assertEqual(len(list((dest / "cases").glob("*.json"))), 341)
            self.assertEqual(len((dest / "differences.jsonl").read_text().splitlines()),
                             sum(reasons.values()))

    def test_consumer_gate(self):
        for code, build in ((0, ADAPTER), (1, self.legacy), (2, self.dir / "absent")):
            dest = self.dir / str(code)
            proc = subprocess.run(["bash", ROOT / "examples/github-actions/check.sh",
                                   EXE, ADAPTER, build, dest], cwd=self.dir,
                                  capture_output=True, timeout=30)
            self.assertEqual(proc.returncode, code, proc.stderr)
            first = load(dest / "restricted.json")
            self.assertEqual(first["verdict"], ("pass", "fail", "incomplete")[code])
            if not code:
                self.assertEqual(load(dest / "batch.json")["passed"], 100)


class Sdk(Cli):
    def check(self, expected, case, *args):
        return self.invoke(expected, "check", case, "--adapter", ADAPTER, *args)

    def test_fuzz_repeats_across_worker_counts_and_rechecks_the_fix(self):
        def batch(code, threads, *args):
            result = self.invoke(code, "fuzz", "--adapter", ADAPTER, "--cases", "10",
                                 "--seed", "42", "--threads", str(threads), *args)
            directory = self.dir / result.pop("artifacts")
            self.assertEqual(result.pop("threads"), threads)
            rows = (directory / "issues.jsonl").read_text().splitlines()
            return result, directory, [json.loads(line) for line in rows]

        first, directory, rows = batch(1, 1)
        again, other, parallel = batch(1, 4)
        self.assertNotEqual(directory, other)
        self.assertEqual(first, again)
        self.assertEqual(rows, parallel)
        self.assertEqual([r["index"] for r in rows], [0, 1, 5, 8, 9])
        self.assertEqual(first["policy_violations"], len(rows))
        self.assertEqual(first["verified_replays"], 3)
        self.assertEqual(first["smallest"]["notes"], 1)
        self.assertEqual(first["incomplete"], 0)
        for sample in first["examples"]:
            folder = directory / sample["id"]
            full, small = load(folder / "report.json"), load(folder / "small.json")
            self.assertEqual(small, full["reduction"]["case"])
            self.assertEqual(load(folder / "case.json"), full["case"])
            self.assertEqual(load(folder / "replay.json")["case"], small)
            self.assertEqual(load(folder / "replay.json")["mode"], "recorded")
            self.assert_finding(full["reduction"], "FORBIDDEN_SOURCE")

        exhaustive, folder, all_rows = batch(1, 4, "--reduce-all")
        self.assertEqual(exhaustive["verified_replays"], len(all_rows))
        self.assertEqual(exhaustive["distinct_signatures"], 3)
        self.assertEqual([e["index"] for e in exhaustive["examples"]], [0, 1, 5])
        self.assertEqual(exhaustive["examples"], first["examples"])
        self.assertEqual(len(list(folder.glob("*/small.json"))), len(all_rows))
        fixed, _, issues = batch(0, 4, "--candidate", "respect")
        self.assertEqual(issues, [])
        self.assertEqual((fixed["passed"], fixed["policy_violations"]), (10, 0))

    def test_single_input_fee_and_dust_boundaries(self):
        c = load(CASES / "pool-001.json")
        for pool, fee in (("ironwood", 10000), ("sapling", 20000)):
            c["allowed"] = [pool]
            for change in (-1, 0, 1, 4999, 5000):
                with self.subTest(pool=pool, change=change):
                    value = c["payment"]["zat"] + fee + change
                    c["notes"] = [dict(id=1, pool=pool, zat=value)]
                    report = self.check(0, self.write("case", c), "--candidate", "respect")
                    for side in ("baseline", "candidate"):
                        response, metrics = report[side], report["analysis"][side]
                        if change in (0, 5000):
                            self.assertEqual(response["status"], "planned")
                            self.assertEqual(response["fee_zat"], fee)
                            self.assertEqual(metrics["fee_check"], "unverified")
                        else:
                            self.assertEqual(response["status"], "insufficient")
                            self.assertEqual(metrics["policy_fee_zat"], fee)
                            self.assertEqual(metrics["refusal_check"],
                                             "fee_shortfall" if change < 0 else "dust_change")
                            self.assertEqual(metrics["shortfall_zat"],
                                             -change if change < 0 else 5000 - change)

    def test_dust_refusal_survives_reduction_and_replay(self):
        args = ("fuzz", "--seed", "15", "--start", "207", "--cases", "1", "--adapter", ADAPTER)
        fixed = self.invoke(0, *args, "--candidate", "respect")
        self.assertEqual((fixed["passed"], fixed["incomplete"]), (1, 0))
        failed = self.invoke(1, *args, "--candidate", "drop-setting")
        self.assertEqual((failed["new_regressions"], failed["verified_replays"]), (1, 1))
        folder = self.dir / failed["artifacts"] / "fuzz-15-207"
        full = load(folder / "report.json")
        for report in (full, full["reduction"], load(folder / "replay.json")):
            m = report["analysis"]["baseline"]
            self.assertEqual((m["refusal_check"], m["policy_fee_zat"], m["shortfall_zat"]),
                             ("dust_change", 20000, 1970))
            self.assertEqual(self.assert_finding(report, "FORBIDDEN_SOURCE")["note_ids"], [2])
        self.check(0, folder / "small.json", "--candidate", "respect")

    def test_fuzz_saved_two_plan_regression(self):
        self.invoke(1, "fuzz", "--cases", "1", "--start", "55", "--seed", "42",
                    "--adapter", ADAPTER, "--out", "summary.json", report=False)
        result = load(self.dir / "summary.json")
        self.assertEqual(result["new_regressions"], 1)
        directory = self.dir / result["artifacts"] / "fuzz-42-55"
        sample = CASES / "fuzz-42-55"
        for name in ["report.json", "small.json", "replay.json"]:
            self.assertEqual(load(directory / name), load(sample / name))
        rerun = self.check(1, sample / "small.json")
        self.assertEqual(rerun["baseline"]["status"], "planned")
        self.assertEqual(rerun["candidate"]["status"], "planned")
        self.assertEqual(self.assert_finding(rerun, "FORBIDDEN_SOURCE")["note_ids"], [4])
        self.check(0, sample / "small.json", "--candidate", "respect")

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
