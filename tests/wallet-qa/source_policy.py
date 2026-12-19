#!/usr/bin/env python3
"""Asks a running Zallet wallet for one payment and records which notes it spent.

Runs inside https://github.com/zcash/integration-tests, see run.sh. The harness
starts a new regtest chain, so every run begins with the same synthetic money:
one shielded coinbase batch in Ironwood and one in Sapling. The script records
what happened and does not decide whether it is right.
"""

import json
import time
from decimal import Decimal

from test_framework.authproxy import JSONRPCException
from test_framework.util import (
    COIN,
    Pool,
    PrivacyPolicy,
    account_spendable_zat,
    assert_equal,
    assert_true,
    shield_coinbase,
    wait_and_assert_operationid_status,
)
from test_framework.util_ironwood import IronwoodTestFramework

SHIELDED = (Pool.SAPLING, Pool.ORCHARD, Pool.IRONWOOD)


class SourcePolicyTest(IronwoodTestFramework):
    def add_options(self, parser):
        parser.add_option("--source", help="receivers of the source address: orchard, sapling or sapling,orchard")
        parser.add_option("--amount", help="short: more than either pool holds. funded: 1 ZEC")
        parser.add_option("--wallet", help="name of the wallet build, copied to the record")
        parser.add_option("--record", help="file that receives one line of JSON without random values")
        parser.add_option("--raw", help="file that receives the RPC answers")

    def address(self, receivers):
        account = self.wallets[0].z_listaccounts()[0]["account_uuid"]
        return self.wallets[0].z_getaddressforaccount(account, receivers)["address"]

    def funds(self):
        wallet = self.wallets[0]
        account = wallet.z_listaccounts()[0]["account_uuid"]
        return {pool.value: account_spendable_zat(wallet, account, pool) for pool in SHIELDED}

    def pay(self, receivers, amount_zat):
        node, wallet = self.nodes[0], self.wallets[0]
        unspent = {
            (note["pool"], note["txid"], note["outindex"]): note["valueZat"]
            for note in wallet.z_listunspent(1)
        }
        record = {"source": receivers}
        request = [{"address": self.address(["orchard"]), "amount": Decimal(amount_zat) / COIN}]
        try:
            # The same privacy policy as in the official test. It permits the
            # wallet to move value between pools, so it cannot cause a refusal.
            operation = wallet.z_sendmany(
                self.address(receivers), request, 1, None, PrivacyPolicy.ALLOW_REVEALED_AMOUNTS)
        except JSONRPCException as error:
            self.raw.append({"z_sendmany error": error.error})
            return record | {"result": "refused", "error": error.error["message"]}

        txid = wait_and_assert_operationid_status(wallet, operation)
        node.generate(1)
        # wait_for_tx_scanned from the harness also accepts an unmined payment.
        deadline = time.time() + 120
        while (view := wallet.z_viewtransaction(txid))["status"] != "mined":
            assert_true(time.time() < deadline, "the payment was not mined")
            time.sleep(1)
        mined = node.getrawtransaction(txid, 1)
        assert_true(mined["confirmations"] >= 1, "the node does not have the payment in a block")
        for output in view["outputs"]:
            output.pop("memo", None)  # 512 bytes of padding each
        self.raw.append({"z_viewtransaction": view})

        spent = []
        for spend in view["spends"]:
            index = spend.get("outputPrev", spend.get("actionPrev"))
            value = unspent[spend["pool"], spend["txidPrev"], index]
            assert_equal(value, spend["valueZat"])
            spent.append([spend["pool"], value])
        # The node's own view of the mined transaction. A positive balance is
        # value that left the pool. Shielded amounts per note are not visible to it.
        bundles = {
            "sapling_spends": len(mined["vShieldedSpend"]),
            "sapling_balance_zat": mined.get("valueBalanceZat", 0),
        }
        for pool in ("orchard", "ironwood"):
            bundles[pool + "_balance_zat"] = mined.get(pool, {}).get("valueBalanceZat", 0)
        self.raw.append({"node bundles": bundles})
        return record | {
            "result": "sent",
            "spent": sorted(spent),
            "fee_zat": int(view["fee"] * COIN),
            "node": bundles,
        }

    def run_test(self):
        node, wallet, miner = self.nodes[0], self.wallets[0], self.miner_addresses[0]
        self.raw = []
        self.sync_all()
        account = wallet.z_listaccounts()[0]["account_uuid"]
        expected = {"orchard": 0}
        _, expected["ironwood"] = shield_coinbase(
            node, wallet, miner, self.address(["orchard"]), account, Pool.IRONWOOD)
        _, expected["sapling"] = shield_coinbase(
            node, wallet, miner, self.address(["sapling"]), account, Pool.SAPLING)
        # Both pools are spendable now, so a refusal cannot be a late scan.
        funds = self.funds()
        assert_equal(expected, funds)

        amount = COIN
        if self.options.amount == "short":
            amount += max(funds.values())
            assert_true(amount < sum(funds.values()), "both pools together must cover the payment")

        record = {"wallet": self.options.wallet, "case": self.options.amount,
                  "amount_zat": amount, "spendable_zat": funds}
        payment = self.pay(self.options.source.split(","), amount)
        record["payment"] = payment
        if payment["result"] == "refused":
            # The same wallet, notes and amount. Only the source address differs.
            assert_equal(funds, self.funds())
            record["then"] = self.pay(["sapling", "orchard"], amount)

        with open(self.options.record, "a", encoding="utf-8") as file:
            file.write(json.dumps(record) + "\n")
        with open(self.options.raw, "w", encoding="utf-8") as file:
            json.dump(self.raw, file, indent=2, default=str)
            file.write("\n")


if __name__ == "__main__":
    SourcePolicyTest().main()
