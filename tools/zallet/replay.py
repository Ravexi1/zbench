#!/usr/bin/env python3
"""Reproduce the published Zallet #756 policy change on synthetic fixtures."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from history import bisect, git

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = ROOT / "adapters/zcash"
CASES = ROOT / "cases"
REPORTS = ROOT / "evidence/zallet-755/reports"
UPSTREAM = "https://github.com/zcash/zallet.git"
PATH = "zallet-core/src/components/json_rpc/payments.rs"
START = "a7d1bde31f146a303eb773e7285e48cbcd38d04f"
END = "f904040613d6b2c3f24ab58cfef1b555bf68e918"
APPROVED = {
    "fec96e0655cdb49c2c495033704b224d421e2cf2034ecc6efb00f088daeab180",
    "a9b7d029818cbbc326ff138360435b5a243798b620383deadb5c090b4204c86d",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, obj):
    path.write_text(json.dumps(obj, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def policy(repo, rev):
    source = subprocess.check_output(["git", "-C", repo, "show", f"{rev}:{PATH}"])
    blocks = re.findall(rb"^pub\(super\) fn spend_policy_for\(source: &Address\) -> SpendPolicy \{.*?^\}\n",
                        source, re.MULTILINE | re.DOTALL)
    require(len(blocks) == 1, f"Expected one policy function at {rev}")
    digest = hashlib.sha256(blocks[0]).hexdigest()
    require(digest in APPROVED, f"Unreviewed function at {rev}")
    return digest, blocks[0]


def compile_policy(tmp, digest, block):
    # Keep the SDK, adapter contract and lockfile identical across both builds.
    name = "zbench-policy-" + digest[:12]
    dest = tmp / name
    shutil.copytree(SOURCE / "src", dest / "src")
    for filename in ["Cargo.lock", "rust-toolchain.toml"]:
        shutil.copyfile(SOURCE / filename, dest / filename)
    module = dest / "src/plan"
    shutil.copyfile(HERE / "policy.rs", module / "policy.rs")
    (module / "spend_policy_for.rs").write_bytes(block)
    manifest = (SOURCE / "Cargo.toml").read_text().split("[[test]]")[0]
    (dest / "Cargo.toml").write_text(manifest + f'[[bin]]\nname = "{name}"\npath = "src/main.rs"\n')
    target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "build/zallet-probes")).resolve()
    subprocess.run(["cargo", "build", "--release", "--locked", "--offline",
                    "--target-dir", target, "--features", "zallet-replay", "--bin", name],
                   cwd=dest, check=True)
    return Path(shutil.copy2(target / "release" / name, dest / name))


def check(cli, reference, candidate, case, sender, reduce_to=None):
    command = [cli, "check", case, "--baseline-adapter", reference, "--candidate-adapter", candidate]
    if reduce_to is not None:
        command += ["--small", reduce_to]
    proc = subprocess.run(command, env=dict(os.environ, ZBENCH_TEST_SENDER=sender),
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    require(proc.returncode in (0, 1), f"Incomplete check ({proc.returncode}): {proc.stderr[:250]}")
    report = json.loads(proc.stdout)
    require(report["mode"] == "live" and report["case"] == read(case), "Unexpected input or mode")
    require(all(report[s]["profile"] == "respect" and report[s]["source"] == "sdk"
                for s in ("baseline", "candidate")), "Expected two SDK replies")
    require((proc.returncode, report["verdict"], report["analysis"]["new_regression"])
            in ((0, "pass", False), (1, "fail", True)), "Unexpected comparison")
    report["mode"] = "recorded"
    return report


def classify(report):
    # Match the full planned transaction, selected IDs and findings, not just a status.
    if report == read(REPORTS / "small-before.json"):
        return "broken"
    if report == read(REPORTS / "small-after.json"):
        return "fixed"
    raise ValueError("Unrecognized two-note result")


def replay_cases(tmp, out, cli, reference, before, after):
    ten = tmp / "ten.json"
    save(ten, read(CASES / "fuzz-42-55/report.json")["case"])
    reduced = tmp / "reduced.json"
    (out / "reports").mkdir()
    for label, adapter in [("before", before), ("after", after)]:
        for case, sender, fixture in [
            ("ten", "sapling", ten),
            ("small", "sapling", reduced),
            ("restricted", "orchard", CASES / "zallet-755/restricted.json"),
            ("both", "both", CASES / "zallet-755/both.json"),
            ("funded", "orchard", CASES / "funded.json"),
        ]:
            shrink = case == "ten" and label == "before"
            result = check(cli, reference, adapter, fixture, sender, reduced if shrink else None)
            if shrink:
                require(read(reduced) == read(CASES / "fuzz-42-55/small.json"), "Reduction changed")
            name = f"{case}-{label}.json"
            require(result == read(REPORTS / name), "Report mismatch in " + name)
            save(out / "reports" / name, result)
            print(name, result["verdict"], result["candidate"]["status"], flush=True)
    shutil.copyfile(reduced, out / "reduced.json")


def run(args, tmp):
    repo = tmp / "history.git"
    source = str(args.repo.resolve()) if args.repo else UPSTREAM
    subprocess.run(["git", "clone", "--bare", "--quiet", "--no-hardlinks", "--", source, repo],
                   check=True)
    require(git(repo, "rev-parse", "--is-shallow-repository") == "false", "Use a complete clone")
    binaries = {}

    def adapter(rev):
        digest, block = policy(repo, rev)
        if digest not in binaries:
            binaries[digest] = compile_policy(tmp, digest, block)
        return binaries[digest]

    def probe(rev):
        return classify(check(args.cli, args.adapter, adapter(rev),
                              CASES / "fuzz-42-55/small.json", "sapling"))

    trace = {"repo": UPSTREAM, "path": PATH, "range_start": START, "range_end": END,
             "case": "cases/fuzz-42-55/small.json", "scope": "spend_policy_for on SDK 0.25.0"}
    for key in ("graph", "first_parent"):
        result = bisect(repo, START, END, probe, first_parent=(key == "first_parent"))
        trace[key] = result
        print(key, result["first_fixed"], f"({result['midpoints']} midpoints)", flush=True)

    graph = trace["graph"]
    merge = trace["first_parent"]["first_fixed"]
    require(graph["first_fixed"] in git(repo, "show", "-s", "--format=%P", merge).split()[1:],
            "Expected the source change as a merge parent")
    require(graph["parent"] == trace["first_parent"]["parent"], "Unexpected base")
    trace["function_sha256"] = {k: policy(repo, v)[0] for k, v in [
        ("parent", graph["parent"]), ("patch", graph["first_fixed"]), ("merge", merge)]}
    if args.verify_all:
        # Independently run the same check on every candidate. Only then compare
        # the measured partition to the descendants of the commit Git found.
        observations = {rev: probe(rev) for rev in git(repo, "rev-list", f"{START}..{END}").splitlines()}
        fixed = graph["first_fixed"]
        descendants = {fixed} | set(git(repo, "rev-list", "--ancestry-path", f"{fixed}..{END}").splitlines())
        require({rev for rev, result in observations.items() if result == "fixed"} == descendants,
                "The history contains another transition")
        trace["sweep"] = {"broken": len(observations) - len(descendants), "fixed": len(descendants),
                          "observations": observations}
        print(f"Verified all {len(observations)} candidates", flush=True)

    out = tmp / "results"
    out.mkdir()
    replay_cases(tmp, out, args.cli, args.adapter, adapter(graph["parent"]), adapter(merge))
    save(out / "trace.json", trace)
    shutil.copytree(out, args.out)
    print(f"All ten SDK reports matched. Results in {args.out}")


def main():
    target = Path(os.environ.get("CARGO_TARGET_DIR", SOURCE / "target"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, help="existing complete Zallet clone for offline use")
    parser.add_argument("--cli", type=Path, default=ROOT / "build/zbench")
    parser.add_argument("--adapter", type=Path, default=target / "release/zbench-zcash-adapter")
    parser.add_argument("--out", type=Path, default=ROOT / "out/zallet", help="new results directory")
    parser.add_argument("--verify-all", action="store_true", help="also check every revision in the range")
    args = parser.parse_args()
    try:
        require(args.cli.is_file() and args.adapter.is_file(), "Build the CLI and SDK adapter first")
        require(not args.out.exists(), "Specify a new output directory")
        with tempfile.TemporaryDirectory() as tmp:
            run(args, Path(tmp).resolve())
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
        print(f"Incomplete replay: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
