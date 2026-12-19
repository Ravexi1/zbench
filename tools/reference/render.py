"""Build or verify the offline page from the C++ model and recorded proposals."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from verify import verify

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "cases/reference"
PAGE = ROOT / "docs/ZBench-Replay.html"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def evaluate(cli, rows):
    solutions = {}
    with tempfile.TemporaryDirectory() as scratch:
        case = Path(scratch) / "case.json"
        report = Path(scratch) / "report.json"
        for row in rows:
            payload = row["before"]["case"]
            case.write_text(json.dumps(payload), encoding="utf-8")
            model = json.loads(subprocess.check_output([cli, "reference", case], timeout=10))
            existing = solutions.setdefault(row["sender"], model["plans"])
            if existing != model["plans"]:
                raise ValueError("Feasible sets changed with note order")
            for side in ("before", "after"):
                raw = row[side]
                report.write_text(json.dumps(raw), encoding="utf-8")
                proc = subprocess.run([cli, "reference", case, report], stdout=subprocess.PIPE,
                                      timeout=10)
                expected = raw["verdict"]
                if proc.returncode != {"pass": 0, "fail": 1}[expected]:
                    raise ValueError(f"Unexpected reference result for {payload['id']} {side}")
                checked = json.loads(proc.stdout)
                if checked["verdict"] != expected or checked["plans"] != existing:
                    raise ValueError("Model and recording disagree")
    return solutions


def render(cli):
    verify(DATA / "plans.json")
    run = read(DATA / "plans.json")
    start = run["rows"][0]
    for name, source in (("case", start["before"]["case"]),
                         ("before", start["before"]), ("after", start["after"])):
        if source != read(DATA / (name + ".json")):
            raise ValueError(f"Stale {name}.json")
    bundle = dict(run=run, batch=read(DATA / "counts.json"), solutions=evaluate(cli, run["rows"]))
    template = Path(__file__).with_name("replay.html.in").read_text(encoding="utf-8")
    if template.count("__REPORTS__") != 1:
        raise ValueError("Expected one data slot in the template")
    content = json.dumps(bundle, separators=(",", ":")).replace("<", "\\u003c")
    return template.replace("__REPORTS__", content).encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli", type=Path, default=ROOT / "build/zbench")
    parser.add_argument("--check", action="store_true", help="Check the page without writing it")
    args = parser.parse_args()
    result = render(args.cli.resolve())
    if args.check:
        if result != PAGE.read_bytes():
            raise SystemExit("Stale replay. Run python3 tools/reference/render.py")
        print("Page and reference sets match all 24 reports.")
    else:
        PAGE.write_bytes(result)
