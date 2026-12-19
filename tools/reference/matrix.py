"""Export bounded selection cases and compare with a real JSONL SDK adapter."""

import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]


def boundaries():
    # Each note is worth more than the entire fee plus the test offset.
    # Every plan in this family must use all the notes. This gives a
    # meaningful negative control for refusal, even for a greedy selector.
    for size in range(1, 11):
        for sapling in range(size + 1):
            ironwood = size - sapling
            fee = 5000 * (max(2, ironwood) + (max(2, sapling) if sapling else 0))
            notes = [dict(id=i + 1, pool="sapling" if i < sapling else "ironwood", zat=30_000_000)
                     for i in range(size)]
            for offset in (-1, 0, 1, 4999, 5000):
                yield dict(v=1, id=f"boundary-s{sapling}-i{ironwood}-d{offset}",
                           context="nu63-main-3500000", allowed=["ironwood", "sapling"],
                           payment=dict(to_pool="ironwood", zat=size * 30_000_000 - fee - offset),
                           notes=notes)


def write_lines(path, records):
    path.write_text("".join(json.dumps(r, sort_keys=True) + "\n" for r in records), encoding="utf-8")


def generate(cli, folder, profile):
    dest = folder / "cases"
    dest.mkdir(parents=True)
    requests, models = [], []

    def record(case):
        path = dest / (case["id"] + ".json")
        with path.open("x", encoding="utf-8") as f:
            json.dump(case, f, indent=2)
            f.write("\n")
        model = json.loads(subprocess.check_output([cli, "reference", path], timeout=15))
        requests.append(dict(v=1, request_id=case["id"] + "-b", profile=profile, case=case))
        models.append(model)
        return model

    for case in boundaries():
        record(case)
    rows = json.loads((ROOT / "cases/reference/plans.json").read_text(encoding="utf-8"))["rows"]
    for row in rows:
        case = row["before"]["case"]
        model = record(case)
        if row["order"] == "123":
            # Offer each minimal solution in isolation. The original input order
            # is preserved and the SDK still decides whether to spend the notes.
            for plan in model["plans"]:
                if plan["minimal"]:
                    ids = plan["selected_ids"]
                    keep = [n for n in case["notes"] if n["id"] in ids]
                    name = case["id"] + "-only-" + "-".join(map(str, ids))
                    record(dict(case, id=name, notes=keep))
    write_lines(folder / "requests.jsonl", requests)
    write_lines(folder / "expected.jsonl", models)
    return requests, models


def difference(request, model, actual):
    case = request["case"]
    if (not isinstance(actual, dict) or type(actual.get("v")) is not int
            or any(actual.get(k) != request[k] for k in ("v", "request_id", "profile"))):
        return "envelope"
    if actual.get("source") != "sdk" or actual.get("sdk_version") != "0.25.0":
        return "unsupported_sdk"
    effective = actual.get("effective_allowed")
    if not isinstance(effective, list) or not all(isinstance(x, str) for x in effective):
        return "policy"
    drift = sorted(effective) != model["allowed"]
    if not model["plans"]:
        if actual.get("status") == "insufficient" and actual.get("reason") == "insufficient_funds":
            return "policy" if drift else None
        return "expected_refusal"
    if actual.get("status") != "planned":
        return "expected_plan"
    if actual.get("payment") != case["payment"] or type(actual["payment"]["zat"]) is not int:
        return "payment"
    ids = actual.get("selected_ids")
    if not isinstance(ids, list) or not all(type(i) is int for i in ids):
        return "selection"
    notes = {n["id"]: n["pool"] for n in case["notes"]}
    if len(set(ids)) != len(ids) or not set(ids) <= notes.keys():
        return "selection"
    if any(notes[i] not in case["allowed"] for i in ids):
        return "forbidden_source"
    for plan in model["plans"]:
        if sorted(ids) != plan["selected_ids"]:
            continue
        change = plan["change_zat"]
        # The pinned adapter may expose a zero-valued Ironwood output.
        outputs = [dict(pool="ironwood", zat=change)]
        actual_change = actual.get("change")
        change_ok = ((actual_change == outputs and type(actual_change[0]["zat"]) is int)
                     or (change == 0 and actual_change == []))
        if (type(actual.get("fee_zat")) is not int or actual["fee_zat"] != plan["fee_zat"]
                or not change_ok):
            return "fee_or_change"
        return "policy" if drift else None
    return "selection"


def compare(adapter, folder, requests, models):
    # Feed the adapter directly. This path never calls the v1 report checker.
    proc = subprocess.run([adapter], input=(folder / "requests.jsonl").read_bytes(),
                          stdout=subprocess.PIPE, check=True, timeout=180)
    (folder / "responses.jsonl").write_bytes(proc.stdout)
    responses = [json.loads(line) for line in proc.stdout.splitlines()]
    if len(responses) != len(requests):
        raise ValueError(f"Expected {len(requests)} responses, received {len(responses)}")
    differences = []
    stats = Counter()
    for request, model, actual in zip(requests, models, responses):
        reason = difference(request, model, actual)
        if reason:
            differences.append(dict(reason=reason, request=request, model=model, actual=actual))
        else:
            stats[actual["status"]] += 1
    write_lines(folder / "differences.jsonl", differences)
    return dict(tested=len(requests), planned=stats["planned"], insufficient=stats["insufficient"],
                differences=len(differences), reasons=dict(Counter(d["reason"] for d in differences)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli", type=Path, default=ROOT / "build/zbench")
    parser.add_argument("--adapter", type=Path, help="Optional SDK adapter to compare")
    parser.add_argument("--profile", choices=("respect", "drop-setting"), default="respect")
    parser.add_argument("--out", required=True, type=Path, help="New directory, never overwritten")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    requests, models = generate(args.cli.resolve(), args.out, args.profile)
    if args.adapter:
        summary = compare(args.adapter.resolve(), args.out, requests, models)
        print(json.dumps(summary, sort_keys=True))
        return int(bool(summary["differences"]))
    print(json.dumps(dict(exported=len(requests))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
