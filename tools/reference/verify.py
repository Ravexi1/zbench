"""Independently check the recorded example without ZBench, Cargo or a network."""
from collections import Counter
from itertools import permutations
import json
from pathlib import Path
import sys


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def verify(file):
    data = json.loads(file.read_text(encoding="utf-8"))
    require(data["revisions"] == {
        "before": "102151d7febb0354e0fbed4c85e66fb7cdccd4f0",
        "after": "09ba1889368188bae553a306784dfe088ea53506",
    }, "Wrong revision labels")
    orders = {"".join(o) for o in permutations("123")}
    need = {(o, scope) for o in orders for scope in ("sapling", "both")}
    violations, selections = Counter(), {}
    for row in data["rows"]:
        order, scope = row["order"], row["sender"]
        require((order, scope) in need, "Unknown or duplicate experiment")
        need.remove((order, scope))
        permitted = {"sapling"} if scope == "sapling" else {"sapling", "ironwood"}
        for rev in ("before", "after"):
            record = row[rev]
            case = record["case"]
            require(case["notes"] == [
                {"id": int(i), "pool": "ironwood" if i=="1" else "sapling", "zat": 60_000_000}
                for i in order], "Unexpected notes or order")
            require(case["payment"] == {"to_pool":"ironwood","zat":100_000_000}
                    and set(case["allowed"]) == permitted, "Wrong payment or rule")
            for side in ("baseline", "candidate"):
                plan = record[side]
                ids = tuple(plan["selected_ids"])
                require(len(ids)==len(set(ids))==2 and set(ids)<={1,2,3}, "Unexpected inputs")
                require(plan["source"] == "sdk" and plan["profile"] == "respect" and
                        plan["sdk_version"] == "0.25.0", "Adapter metadata changed")
                require(plan["status"] == "planned" and plan["payment"] == case["payment"]
                        and plan["fee_zat"] == 20_000
                        and plan["change"] == [{"pool":"ironwood","zat":19_980_000}],
                        "Summary fields changed")
                selected = [note for note in case["notes"] if note["id"] in ids]
                require(sum(v["zat"] for v in selected) == plan["fee_zat"] + plan["payment"]["zat"]
                        + sum(v["zat"] for v in plan["change"]), "Balance mismatch")
                bad = sum(n["zat"] for n in selected if n["pool"] not in permitted)
                require(record["analysis"][side]["forbidden_zat"]==bad, "Wrong forbidden amount")
                if side == "baseline":
                    require(bad==0, "Invalid reference")
                    continue
                require(record["verdict"] == ("fail" if bad else "pass"), "Wrong recorded verdict")
                require(record["analysis"]["new_regression"] is bool(bad), "Wrong regression flag")
                violations[scope, rev] += int(bad>0)
                selections[order, scope, rev] = ids
    require(not need, "Missing experiments")
    for order in sorted(orders):
        before = selections[order, "sapling", "before"]
        require(before==selections[order,"both","before"], "Control changed the old selection")
        require((1 in before) == (order[-1] != "1"), "Order effect differs from the recorded observation")
        print(order, "Sapling only", before, "->", selections[order,"sapling","after"])
    for scope, expected in (("sapling", (4,0)), ("both",(0,0))):
        result = tuple(violations[scope,rev] for rev in ("before","after"))
        require(result == expected, "Unexpected totals")
        print(scope, "forbidden selections", result[0], "of 6 ->", result[1], "of 6")
    print("PASS. 24 comparisons verified from recorded notes. No live wallet was used.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parents[2] / "cases/reference/plans.json")
