"""Package recorded SDK comparisons and the offline viewer as one portable file."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "report"
SOURCE = REPORT / "portable"
CASES = ROOT / "cases"
EVIDENCE = ROOT / "evidence" / "weekend"


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def record(cli, adapter, temp):
    """Regenerate every interactive case using the two executable paths."""
    old = ROOT / "examples" / "legacy-policy"

    def run(expected, candidate, *args):
        result = subprocess.run(
            [cli, *args, "--baseline-adapter", adapter, "--candidate-adapter", candidate],
            cwd=temp, env=dict(os.environ, ZBENCH_SDK=str(adapter)), timeout=60,
            capture_output=True, text=True)
        require(result.returncode == expected, f"Unexpected result for {args}. {result.stderr}")
        return json.loads(result.stdout)

    def check(case, expected, candidate):
        doc = run(expected, candidate, "check", case)
        require(all(doc[k]["source"] == "sdk" for k in ("baseline", "candidate")), "Missing SDK")
        doc["mode"] = "recorded"
        return doc

    batch = run(1, old, "fuzz", "--seed", "42", "--start", "55", "--cases", "1")
    require(batch["verified_replays"] == batch["new_regressions"] == 1, "Replay failed")
    sample = temp / batch["artifacts"] / "fuzz-42-55"
    original = load(sample / "report.json")
    replay = load(sample / "replay.json")
    require(replay["case"] == original["reduction"]["case"] ==
            load(CASES / "fuzz-42-55/small.json"), "Unexpected reduction")
    require(len(original["case"]["notes"]) == 10 and replay["candidate"]["selected_ids"] == [4]
            and replay["baseline"]["fee_zat"] == 20000 and replay["candidate"]["fee_zat"] == 10000,
            "Recorded fee example changed")
    restricted = CASES / "zallet-755/restricted.json"
    control = CASES / "zallet-755/both.json"
    data = {
        "hidden": {
            "before": original, "replay": replay,
            "after": check(sample / "case.json", 0, adapter),
            "fixedReplay": check(sample / "small.json", 0, adapter),
        },
        "zallet": {"before": check(restricted, 1, old), "after": check(restricted, 0, adapter)},
        "control": {"before": check(control, 0, old), "after": check(control, 0, adapter)},
        "batch": {"before": load(EVIDENCE / "drop-setting.json"),
                  "after": load(EVIDENCE / "respect.json")},
    }
    for entry in ("hidden", "zallet", "control"):
        a, b = data[entry]["before"], data[entry]["after"]
        require(a["case"] == b["case"] and a["baseline"] == b["baseline"], "Unmatched pair")
    return data


def bundle(data):
    page = (SOURCE / "shell.html").read_text(encoding="utf-8")
    for key, path in (("STYLE", SOURCE / "style.css"), ("VALIDATOR", REPORT / "app.js"),
                      ("APP", SOURCE / "demo.js")):
        page = page.replace("@@" + key + "@@", path.read_text(encoding="utf-8").rstrip())
    # Closing script tags and HTML comments in imported strings are always data.
    return page.replace("@@DATA@@", json.dumps(data, sort_keys=True, separators=(",", ":"),
                                              allow_nan=False).replace("<", r"\u003c"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cli", type=Path)
    parser.add_argument("adapter", type=Path)
    parser.add_argument("--check", action="store_true", help="fail if the committed HTML is stale")
    args = parser.parse_args()
    target = REPORT / "ZBench.html"
    with tempfile.TemporaryDirectory() as tmp:
        data = record(args.cli.resolve(), args.adapter.resolve(), Path(tmp))
    page = bundle(data).encode("utf-8")
    if args.check:
        require(target.read_bytes() == page, "Stale ZBench.html. Run tools/build_demo.py without --check.")
        print("ok  portable demo matches the SDK recordings and viewer sources")
    else:
        target.write_bytes(page)
        print(f"Wrote {target.name} ({len(page):,} bytes)")


if __name__ == "__main__":
    main()
