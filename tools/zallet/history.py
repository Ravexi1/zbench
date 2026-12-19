"""Locate the first fixed revision in a disposable bare Git repository."""
import os
import subprocess


def git(repo, *args):
    return subprocess.check_output(
        ["git", "-C", repo, *args], text=True, env=dict(os.environ, LC_ALL="C")
    ).strip()


def bisect(repo, start, end, test, *, first_parent=False):
    """Use Git's candidate selection. Any unexpected test result aborts the search."""
    if git(repo, "rev-parse", "--is-bare-repository") != "true":
        raise ValueError("Use a disposable bare clone")
    scope = ["--first-parent"] if first_parent else []
    count = int(git(repo, "rev-list", "--count", *scope, f"{start}..{end}"))
    if not count or git(repo, "merge-base", start, end) != start:
        raise ValueError("Expected a nonempty range with an ancestor as the lower bound")
    if first_parent and start not in git(repo, "rev-list", "--first-parent", end).splitlines():
        raise ValueError("Lower bound is outside the first-parent chain")

    probes = []

    def probe(revision):
        result = test(revision)
        if result not in ("broken", "fixed"):
            raise ValueError(f"Inconclusive test at {revision}")
        probes.append({"commit": revision, "result": result})
        return result

    if probe(start) != "broken" or probe(end) != "fixed":
        raise ValueError("The two endpoints must reproduce the failure and its fix")
    broken, fixed = [start], end
    git(repo, "bisect", "start", "--no-checkout", "--term-old=broken", "--term-new=fixed",
        *scope, end, start, "--")
    try:
        # Count the unexcluded revisions without parsing Git's human-readable output.
        while int(git(repo, "rev-list", "--count", *scope, fixed, "--not", *broken)) != 1:
            rev = git(repo, "rev-parse", "BISECT_HEAD")
            if rev in (fixed, *broken) or len(probes) > count + 1:
                raise ValueError("Git did not narrow the range")
            result = probe(rev)
            git(repo, "bisect", result, rev)
            if result == "broken":
                broken.append(rev)
            else:
                fixed = rev

        parent = git(repo, "rev-parse", fixed + "^1")
        if git(repo, "rev-parse", "refs/bisect/fixed") != fixed:
            raise ValueError("Bisect result differs from the remaining revision")
        if probe(parent) != "broken" or probe(fixed) != "fixed":
            raise ValueError("Could not confirm the transition")
        return {"candidates": count, "first_fixed": fixed, "parent": parent,
                "midpoints": len(probes) - 4, "probes": probes}
    finally:
        git(repo, "bisect", "reset")
