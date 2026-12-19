"""Measure hidden input choices in the ZBench seed-42 teaching dataset.

Run from a built ZBench root with python3 tools/reference/count_plans.py for the full comparison.
The optional --log flag counts a previously generated drop-setting issues.jsonl.
It never starts a wallet. A full comparison uses the pinned local SDK adapter.
"""
from collections import Counter
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
import tempfile


def check(ok, explanation):
    if not ok:
        raise ValueError(explanation)


def summarize(log, expected):
    totals, families, ids = Counter(), Counter(), set()
    with open(log, encoding="utf-8") as rows:
        for line in rows:
            item = json.loads(line)
            report = item["report"]
            case = report["case"]
            a, b = report["baseline"], report["candidate"]
            k = int(item["index"])
            check(0 <= k < expected["tested"] and k not in ids, "Unexpected issue index")
            ids.add(k)
            check(case["id"] == f"fuzz-42-{k}", "Different case")
            check(report["verdict"] == "fail" and report["analysis"]["new_regression"], "Unexpected verdict")
            check(a["profile"] == "respect" and b["profile"] == "drop-setting", "Wrong profiles")
            check(b["status"] == "planned" and b["payment"] == case["payment"], "Candidate missing")
            notes = {v["id"]: v for v in case["notes"]}
            allowed = set(case["allowed"])
            check(len(notes) == len(case["notes"]), "Duplicate note")
            for p in (a, b):
                check(p["sdk_version"] == "0.25.0" and p["source"] == "sdk", "Wrong SDK")
                if p["status"] == "planned":
                    selected = p["selected_ids"]
                    check(len(selected) == len(set(selected)) > 0, "Invalid input count")
                    spent = sum(notes[i]["zat"] for i in selected)
                    change = sum(c["zat"] for c in p["change"])
                    check(spent == p["payment"]["zat"] + p["fee_zat"] + change, "Balance mismatch")
            check(any(notes[i]["pool"] not in allowed for i in b["selected_ids"]), "No violation")
            check(all(notes[i]["pool"] in allowed for i in a.get("selected_ids", [])), "Baseline violation")
            totals["violations"] += 1
            if a["status"] == "insufficient":
                totals["refusal_vs_plan"] += 1
            else:
                check(a["status"] == "planned" and a["payment"] == b["payment"], "Different payment")
                families[item["family"]] += 1
                totals["both_planned"] += 1
                if a["fee_zat"] == b["fee_zat"]:
                    totals["same_fee"] += 1
                    if len(a["selected_ids"]) == len(b["selected_ids"]):
                        totals["same_fee_and_input_count"] += 1
                        if a["change"] == b["change"]:
                            totals["same_fee_input_count_and_change"] += 1
                elif b["fee_zat"] < a["fee_zat"]:
                    totals["candidate_cheaper"] += 1
                else:
                    totals["candidate_dearer"] += 1
    totals.setdefault("same_fee_input_count_and_change", 0)
    check(len(ids) == expected["failed"] == expected["policy_violations"], "Incomplete log")
    check(expected["incomplete"] == 0 and expected["tested"] == 10_000, "Wrong reference")
    check(totals["candidate_cheaper"] + totals["candidate_dearer"] + totals["same_fee"]
          == totals["both_planned"], "Fee groups overlap")
    return dict(seed=42, tested=expected["tested"], **totals, both_planned_by_family=dict(families))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--log", type=Path, help="Use an existing drop-setting issues.jsonl and skip execution")
    args = parser.parse_args()
    root = Path.cwd()
    read = lambda p: json.loads(p.read_text(encoding="utf-8"))
    expected = {k: read(root / "evidence/weekend" / (k + ".json")) for k in ("drop-setting", "respect")}
    if args.log:
        result = summarize(args.log, expected["drop-setting"])
    else:
        cli = root / "build/zbench"
        target = Path(os.environ.get("CARGO_TARGET_DIR") or root / "adapters/zcash/target").resolve()
        sdk = target / "release/zbench-zcash-adapter"
        with tempfile.TemporaryDirectory() as d:
            second = shutil.copy2(sdk, Path(d) / "candidate")
            for profile, code in (("drop-setting", 1), ("respect", 0)):
                run = subprocess.run([cli, "fuzz", "--seed", "42", "--threads", "8", "--cases", "10000",
                                      "--baseline-adapter", sdk, "--candidate-adapter", second,
                                      "--candidate", profile], cwd=d, stdout=subprocess.PIPE)
                check(run.returncode == code, f"Unexpected exit code for {profile}")
                summary = json.loads(run.stdout)
                log = Path(d) / summary.pop("artifacts") / "issues.jsonl"
                check(summary == expected[profile], "Counters differ from the pinned ZBench release")
                if profile == "drop-setting":
                    result = summarize(log, summary)
                else:
                    check(log.stat().st_size == 0, "Unexpected control issue")
                    result["control"] = dict(tested=summary["tested"], violations=summary["policy_violations"],
                                             incomplete=summary["incomplete"])
    print(json.dumps(result, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
