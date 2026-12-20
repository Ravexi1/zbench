"""Replay equal-value test notes against two historical Zallet policy functions.

From the root of a built ZBench checkout,
run python3 tools/reference/equal_plans.py --repo /path/to/zallet --out out/equal-plans.json
Use a complete Zallet clone, a fresh output filename and cached Cargo dependencies.
Uses the original ZBench build helpers and their approved source digests.
No wallet or node is started. The sender, amounts and notes are synthetic.
"""
import argparse
from itertools import permutations
import json
import os
from pathlib import Path
import sys
import tempfile

def require(ok, why):
    if not ok:
        raise ValueError(why)

def key(plan):
    return (plan["status"], plan["payment"], plan["fee_zat"],
            plan["change"], len(plan["selected_ids"]))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    require(not args.out.exists(), "Choose a fresh output path.")
    root = Path.cwd()
    sys.path.insert(0, str(root / "tools/zallet"))
    import replay
    cli = root / "build/zbench"
    cargo = Path(os.environ.get("CARGO_TARGET_DIR") or root / "adapters/zcash/target").resolve()
    ref = cargo / "release/zbench-zcash-adapter"
    require(cli.is_file() and ref.is_file(), "Build both modules first.")
    versions = {"before": "102151d7febb0354e0fbed4c85e66fb7cdccd4f0",
                "after": "09ba1889368188bae553a306784dfe088ea53506"}
    # The recorded fixture identifies the original capture build. Replays use
    # the local binary to check byte-for-byte agreement with that capture.
    data = {"zbench": "21708482d20f08ab1df7a754b3bd27a3805cd638",
            "scope": "Zallet spend_policy_for with synthetic notes and the same Zcash SDK 0.25.0",
            "revisions": versions, "source_sha256": {}, "rows": []}
    notes = {1:"ironwood",2:"sapling",3:"sapling"}
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        adapters = {}
        for label,rev in versions.items():
            sha, body = replay.policy(args.repo.resolve(), rev)
            data["source_sha256"][label] = sha
            adapters[label] = replay.compile_policy(tmp,sha,body)
        case_path = tmp / "case.json"
        for order in permutations(notes):
            order_id = "".join(map(str,order))
            for sender in ["sapling", "both"]:
                allowed = ["sapling"] if sender == "sapling" else ["sapling","ironwood"]
                case = dict(allowed=allowed,context="nu63-main-3500000",
                         id=f"equal-{order_id}-{sender}",
                         notes=[dict(id=i,pool=notes[i],zat=60_000_000) for i in order],
                         payment=dict(to_pool="ironwood",zat=100_000_000),v=1)
                replay.save(case_path, case)
                pair = {"order": order_id, "sender": sender}
                for label,adapter in adapters.items():
                    r = replay.check(cli,ref,adapter,case_path,sender)
                    plan = r["candidate"]
                    ids = plan["selected_ids"]
                    require(len(ids)==len(set(ids))==2 and set(ids)<=set(notes), "Invalid note selection")
                    require(plan["status"]=="planned" and plan["payment"]==case["payment"], "Unexpected payment")
                    require(plan["fee_zat"]==20_000 and plan["change"]==[dict(pool="ironwood",zat=19_980_000)], "Fee or change changed")
                    bad = [i for i in ids if notes[i] not in allowed]
                    require(r["verdict"]==("fail" if bad else "pass"), "Rule disagrees with report")
                    require(r["analysis"]["candidate"]["forbidden_zat"]==60_000_000*len(bad), "Wrong forbidden sum")
                    pair[label] = r
                require(key(pair["before"]["candidate"])==key(pair["after"]["candidate"]), "Different summary")
                print(order_id,sender,*(f"{k} {pair[k]['candidate']['selected_ids']} {pair[k]['verdict']}" for k in adapters))
                data["rows"].append(pair)
        for row in data["rows"]:
            if row["sender"]=="both":
                old=next(v for v in data["rows"] if v["sender"]=="sapling" and v["order"]==row["order"])
                require(row["before"]["candidate"]["selected_ids"]==old["before"]["candidate"]["selected_ids"], "Old inputs changed in control")
    args.out.parent.mkdir(parents=True,exist_ok=True)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(data,f,indent=2,sort_keys=True)
        f.write("\n")

if __name__=="__main__":
    main()
