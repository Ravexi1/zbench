"""A1, A2 and adapter fault tests. These work without Rust or a network."""
from copy import deepcopy
import json
import unittest

from support import CASES, ROOT, Cli, lines, load


class Format(Cli):
    def test_inputs(self):
        for name, count, allowed in [
            ("pool-001", 3, 90000000), ("both", 3, 110000000),
            ("funded", 2, 110000000), ("noisy", 7, 94000000)
        ]:
            result = self.invoke(0, "validate", CASES / (name + ".json"))
            self.assertEqual((result["notes"], result["allowed_zat"]), (count, allowed))
        requests = lines("requests")
        for name, i in [("pool-001", 0), ("funded", 8), ("noisy", 4)]:
            self.assertEqual(load(CASES / (name + ".json")), requests[i]["case"])

    def test_integer_limits_and_size(self):
        c = load(CASES / "pool-001.json")
        c["notes"] = [dict(id=i, pool="sapling", zat=1) for i in range(1, 65)]
        c["notes"][-1].update(id=2**32 - 1, zat=2100000000000000 - 63)
        self.assertEqual(self.invoke(0, "validate", self.write("ok", c))["balance_zat"],
                         2100000000000000)
        c["notes"][-1]["zat"] += 1
        self.invoke(2, "validate", self.write("sum", c), report=False)
        c["notes"][-1]["zat"] = 1
        c["notes"].append(dict(id=65, pool="ironwood", zat=1))
        self.invoke(2, "validate", self.write("size", c), report=False)

    def test_invalid_cases(self):
        for path, value in [
            (["v"], 2), (["v"], 1.0), (["context"], "unknown"), (["id"], " "),
            (["notes"], []), (["notes", 1, "id"], 1), (["notes", 1, "id"], 0),
            (["notes", 1, "id"], 2**32), (["notes", 0, "pool"], "orchard"),
            (["allowed"], []), (["allowed"], ["sapling", "sapling"]),
            (["payment", "to_pool"], "sapling"), (["payment", "memo"], "unsupported"),
            *[ (["payment", "zat"], v) for v in (0, -1, 1.2, 1.0, 2**64, "5", True) ],
            *[ (["notes", 0, "zat"], v) for v in (0, -1, 1.5, 2**63, None) ],
        ]:
            with self.subTest(path=path, value=value):
                c = load(CASES / "pool-001.json")
                obj = c
                for k in path[:-1]:
                    obj = obj[k]
                obj[path[-1]] = value
                self.invoke(2, "validate", self.write("bad", c), report=False)

    def test_no_silent_json_coercion(self):
        raw = json.dumps(load(CASES / "pool-001.json"))
        for bad in [raw.replace('"v": 1', '"v": 2, "v": 1'),
                    raw.replace('"zat": 55000000', r'"z\u0061t": 1,"zat": 55000000'),
                    raw + "\0", raw + raw, raw[:-2], "[" * 10000, " " * (1 << 20) + raw]:
            self.invoke(2, "validate", self.write("case", bad), report=False)


class Inspect(Cli):
    def setUp(self):
        super().setUp()
        requests, responses = lines("requests"), lines("responses")
        self.a, self.b, *_, self.funded = [
            dict(request=req, response=res) for req, res in zip(requests, responses)
        ]

    def compare(self, code, before, after, case="pool-001"):
        return self.invoke(code, "inspect", CASES / (case + ".json"),
                           self.write("a", before), self.write("b", after))

    def test_t2_original_intent_and_signed_net(self):
        r = self.compare(1, self.a, self.b)
        self.assertEqual(r, load(CASES / "recorded" / "report.json"))
        self.assertEqual(self.a, load(CASES / "recorded" / "before.json"))
        self.assertEqual(self.b, load(CASES / "recorded" / "after.json"))
        self.assertEqual(r["mode"], "recorded")
        self.assertTrue(r["analysis"]["new_regression"])
        f = self.assert_finding(r, "FORBIDDEN_SOURCE")
        self.assertEqual((f["note_ids"], f["amount_zat"], f["pool"]), ([3], 20000000, "sapling"))
        self.assert_finding(r, "POLICY_DRIFT")
        plan = r["analysis"]["candidate"]
        self.assertEqual(plan["net_zat"], dict(ironwood=-19980000, sapling=20000000))
        self.assertEqual(sum(plan["net_zat"].values()), r["candidate"]["fee_zat"])
        self.assertEqual(plan["fee_check"], "unverified")

    def test_t6_bad_plan_is_incomplete_and_not_interpreted(self):
        for patch, code in [
            (dict(selected_ids=[3, 1, 1, 2]), "DUPLICATE_ID"),
            (dict(selected_ids=[3, 4]), "UNKNOWN_ID"),
            (dict(selected_ids=[]), "MISSING_INPUTS"),
            (dict(fee_zat=20001), "BALANCE_MISMATCH"),
            (dict(fee_zat=-1), "INVALID_DATA"),
            (dict(payment=dict(to_pool="sapling", zat=100000000)), "PAYMENT_MISMATCH"),
            (dict(change=[dict(pool="sapling", zat=2100000000000000)]), "INVALID_DATA"),
            (dict(change=[dict(pool="ironwood", zat=0.1)]), "INVALID_DATA"),
        ]:
            with self.subTest(patch=patch):
                bad = deepcopy(self.b)
                bad["response"].update(patch)
                r = self.compare(2, self.a, bad)
                self.assertEqual(r["verdict"], "incomplete")
                self.assert_finding(r, code)
                self.assertEqual(r["candidate"]["status"], "error")
                self.assertNotIn("FORBIDDEN_SOURCE", str(r))

    def test_t7_envelope_and_case_binding(self):
        for patch in [dict(request_id="wrong"), dict(profile="respect"), dict(v=2),
                      dict(source=None), dict(status="other"), dict(sdk_version="")]:
            bad = deepcopy(self.b)
            bad["response"].update(patch)
            self.compare(2, self.a, bad)
        self.b["request"]["case"]["notes"].reverse()
        self.assert_finding(self.compare(2, self.a, self.b), "CASE_MISMATCH")
        self.compare(2, self.a, self.b["response"])

    def test_t8_existing_failure_is_not_a_regression(self):
        for candidate in [self.a, self.b]:
            r = self.compare(1, self.b, candidate)
            self.assertFalse(r["analysis"]["new_regression"])
            self.assert_finding(r, "FORBIDDEN_SOURCE", "baseline")
            if candidate is self.b:
                self.assert_finding(r, "FORBIDDEN_SOURCE")
        broken = deepcopy(self.a)
        broken["response"]["profile"] = "invalid"
        r = self.compare(2, broken, self.b)
        self.assertFalse(r["analysis"]["new_regression"])
        self.assert_finding(r, "FORBIDDEN_SOURCE")

    def test_drift_is_a_warning_even_without_a_forbidden_spend(self):
        changed = deepcopy(self.funded)
        changed["response"]["effective_allowed"].append("sapling")
        r = self.compare(0, self.funded, changed, "funded")
        self.assert_finding(r, "POLICY_DRIFT")
        self.assertEqual(r["verdict"], "pass")

    def test_t3_unexpected_and_ambiguous_refusals(self):
        failed = deepcopy(self.funded)
        failed["response"] = dict(self.a["response"], request_id="funded-a")
        self.assert_finding(self.compare(1, self.funded, failed, "funded"), "UNEXPECTED_REFUSAL")
        ambiguous = deepcopy(self.a)
        ambiguous["request"]["case"] = load(CASES / "both.json")
        ambiguous["response"]["effective_allowed"].append("sapling")
        self.assert_finding(self.compare(2, ambiguous, ambiguous, "both"), "AMBIGUOUS_REFUSAL")

    def test_fixture_never_looks_live(self):
        fixture = load(ROOT / "report" / "fixture-report.json")
        self.a["response"] = fixture["baseline"]
        self.compare(2, self.a, self.b)
        self.b["response"] = fixture["candidate"]
        r = self.compare(1, self.a, self.b)
        self.assertEqual(r["mode"], "fixture")
        self.assert_finding(r, "FORBIDDEN_SOURCE")


class Transport(Cli):
    def test_fuzz_range_and_command_boundaries(self):
        for args in [
            ["--cases", "0"], ["--cases", "1000001"], ["--threads", "0"], ["--threads", "33"],
            ["--seed", "-1"], ["--seed", "4294967296"], ["--seed", "1", "--seed", "1"],
            ["--start", "4294967295", "--cases", "2"], ["--cases", "3.5"],
            ["--jobs", "3"], ["--reduce"], ["unexpected.json"]
        ]:
            with self.subTest(args=args):
                self.invoke(2, "fuzz", *args, report=False)
        self.assertFalse((self.dir / "out").exists())
        self.invoke(2, "check", CASES / "noisy.json", "--threads", "4", report=False)

    def test_fuzz_missing_adapter_stops_after_probe(self):
        result = self.invoke(2, "fuzz", "--cases", "10000", "--seed", "0",
                             "--adapter", "missing", "--artifacts", "runs")
        self.assertEqual((result["tested"], result["incomplete"], result["failed"]), (1, 1, 0))
        self.assertTrue(result["stopped_early"])
        self.assertIsNone(result["smallest"])
        folder = self.dir / result["artifacts"]
        self.assertEqual(load(folder / "summary.json"), result)
        issue = load(folder / "issues.jsonl")
        self.assertEqual(issue["index"], 0)
        self.assert_finding(issue["report"], "ADAPTER_START")
        self.assertFalse(list(folder.glob("*/small.json")))

    def test_fuzz_broken_protocol_stops_after_probe(self):
        path = self.dir / "broken"
        for command, code in [("printf '{'", "INVALID_FRAME"), ("echo '{'", "INVALID_DATA"),
                              ("echo '{}'", "INVALID_RESPONSE")]:
            with self.subTest(command=command):
                path.write_text("#!/bin/sh\ncat >/dev/null\n" + command + "\n")
                path.chmod(0o700)
                result = self.invoke(2, "fuzz", "--cases", "3", "--adapter", path)
                self.assertEqual(result["tested"], 1)
                self.assertTrue(result["stopped_early"])
                self.assertEqual(result["finding_counts"], {code: 1})

    def test_t7_adapter_failures(self):
        path = self.dir / "adapter file"
        for command, code in [
            (None, "ADAPTER_START"), ("exit 7", "ADAPTER_EXIT"),
            ("sleep 2", "ADAPTER_TIMEOUT"), ("printf '{'", "INVALID_FRAME"),
            ("echo '{'", "INVALID_DATA"), ("echo '{}'; echo '{}'", "INVALID_FRAME"),
            ("echo '{}'; exit 9", "ADAPTER_EXIT"), ("echo '{}'; sleep 2", "ADAPTER_TIMEOUT"),
        ]:
            with self.subTest(command=command):
                if command:
                    path.write_text("#!/bin/sh\ncat >/dev/null\n" + command + "\n")
                    path.chmod(0o700)
                r = self.invoke(2, "check", CASES / "pool-001.json", "--adapter", path,
                                "--timeout-ms", "150", "--reduce")
                self.assert_finding(r, code)
                self.assertIsNone(r["candidate"]["source"])
                self.assertEqual(r["candidate"]["profile"], "drop-setting")
                self.assertIsNone(r["reduction"])

    def test_bad_cli_and_output_collisions(self):
        case = self.write("case", load(CASES / "noisy.json"))
        for args in [["--out", case], ["--out", "x", "--small", "./x"],
                     ["--baseline", "other"], ["--timeout-ms", "25ms"], ["--timeout-ms", "0"]]:
            self.invoke(2, "check", case, *args, report=False)
        self.assertEqual(load(case), load(CASES / "noisy.json"))
        self.invoke(2, "inspect", case, "a", "b", "--reduce", report=False)


if __name__ == "__main__":
    unittest.main()
