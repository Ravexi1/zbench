"""Check the recorded C8 results offline, without running a wallet or node."""
import csv
from decimal import Decimal
import json
from pathlib import Path
import unittest


DATA = Path(__file__).resolve().parents[2] / "evidence/wallet-qa"
COIN = 100_000_000
FUNDS = {"sapling": 75_624_505_000, "orchard": 0, "ironwood": 13_749_880_000}
BOTH = ["sapling", "orchard"]


class WalletEvidence(unittest.TestCase):
    def test_outcomes(self):
        # Keys are (amount, source receivers). Values are the spent pools
        # before and after the patch. An empty tuple means a refusal.
        mixed = ("ironwood", "sapling")
        cases = {
            ("short", "orchard"): (mixed, ()),
            ("short", "sapling"): (mixed, ()),
            ("short", "sapling,orchard"): (mixed, mixed),
            ("funded", "orchard"): (("ironwood",), ("ironwood",)),
            ("funded", "sapling"): (("ironwood",), ("sapling",)),
        }
        expected = {(wallet, case, source): pools
                    for (case, source), pair in cases.items()
                    for wallet, pools in zip(("before", "after"), pair)}
        for line in (DATA / "results.jsonl").read_text().splitlines():
            row = json.loads(line)
            payment = row["payment"]
            key = (row["wallet"], row["case"], ",".join(payment["source"]))
            self.assertIn(key, expected, f"Duplicate or unknown case: {key}")
            pools = expected.pop(key)
            self.assertEqual(row["spendable_zat"], FUNDS)
            amount = COIN if row["case"] == "funded" else COIN + max(FUNDS.values())
            self.assertEqual(row["amount_zat"], amount)
            if not pools:
                self.assertEqual(payment["result"], "refused")
                receiver = payment["source"][0]
                available = FUNDS["ironwood" if receiver == "orchard" else "sapling"]
                fee = 10_000 if receiver == "orchard" else 20_000
                self.assertEqual(payment["error"], "Failed to propose transaction: "
                                 f"Insufficient balance (have {available}, need {amount + fee} including fee)")
                payment = row["then"]
                self.assertEqual(payment["source"], BOTH)
                pools = mixed
            else:
                self.assertNotIn("then", row)
            self.assertEqual(payment["result"], "sent")
            self.assertEqual(payment["spent"], [[pool, FUNDS[pool]] for pool in pools])
            node = payment["node"]
            self.assertEqual(node["sapling_spends"], int("sapling" in pools))
            self.assertEqual(node["orchard_balance_zat"], 0)
            self.assertEqual(node["sapling_balance_zat"], FUNDS["sapling"] if "sapling" in pools else 0)
            self.assertGreater(payment["fee_zat"], 0)
            self.assertEqual(sum(node[p + "_balance_zat"] for p in FUNDS), payment["fee_zat"])
            if key[1:] == ("short", "orchard"):
                self.check_rpc(row, payment)
        self.assertFalse(expected, f"Missing cases: {list(expected)}")

    def check_rpc(self, row, payment):
        raw = json.loads((DATA / "raw" / (row["wallet"] + "-short-orchard.json")).read_text())
        if "then" in row:
            self.assertEqual(raw.pop(0)["z_sendmany error"]["message"], row["payment"]["error"])
        transaction, bundles = raw
        view = transaction["z_viewtransaction"]
        self.assertEqual(view["status"], "mined")
        self.assertGreaterEqual(view["confirmations"], 1)
        self.assertEqual(sorted([s["pool"], s["valueZat"]] for s in view["spends"]), payment["spent"])
        self.assertEqual(Decimal(view["fee"]) * COIN, payment["fee_zat"])
        self.assertIn(row["amount_zat"], [o["valueZat"] for o in view["outputs"]])
        self.assertEqual(sum(s["valueZat"] for s in view["spends"]),
                         sum(o["valueZat"] for o in view["outputs"]) + payment["fee_zat"])
        self.assertEqual(bundles["node bundles"], payment["node"])

    def test_official(self):
        with (DATA / "official.tsv").open() as file:
            rows = list(csv.reader(file, delimiter="\t"))
        self.assertEqual([(w, v, code) for w, v, code, _ in rows], [
            ("before", "before-193", "0"), ("before", "after-193", "0"),
            ("after", "before-193", "1"), ("after", "after-193", "0"),
        ])
        self.assertIn("Insufficient balance (have 6874910000, need 83224490000 including fee)", rows[2][3])

    def test_unit_controls(self):
        before, after, control = (DATA / "unit.txt").read_text().split("## ")[1:]
        self.assertIn("test result: ok. 4 passed; 0 failed", before)
        self.assertIn("test result: ok. 6 passed; 0 failed", after)
        self.assertIn("test result: FAILED. 4 passed; 2 failed", control)
        self.assertEqual([line for line in control.splitlines() if line.endswith("... FAILED")], [
            "tests::sapling_source_spends_only_the_sapling_pool ... FAILED",
            "tests::unified_source_spends_only_its_receivers_pools ... FAILED",
        ])


if __name__ == "__main__":
    unittest.main()
