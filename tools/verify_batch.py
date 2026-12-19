"""Replay both 10k-case runs against the committed summaries. No network required."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
cli, sdk = (Path(arg).resolve() for arg in sys.argv[1:])
with tempfile.TemporaryDirectory() as tmp:
    # Identical builds isolate the effect of changing only the caller configuration.
    copy = shutil.copy2(sdk, Path(tmp) / "candidate")
    for profile, code in [("drop-setting", 1), ("respect", 0)]:
        proc = subprocess.run([cli, "fuzz", "--seed", "42", "--threads", "8", "--cases", "10000",
                               "--baseline-adapter", sdk, "--candidate-adapter", copy,
                               "--candidate", profile], cwd=tmp, stdout=subprocess.PIPE)
        if proc.returncode != code:
            raise SystemExit(f"{profile} exited {proc.returncode}, expected {code}")
        actual = json.loads(proc.stdout)
        del actual["artifacts"]
        expected = (root / "evidence/weekend" / (profile + ".json")).read_text(encoding="utf-8")
        if actual != json.loads(expected):
            raise SystemExit(f"{profile} differs from committed evidence")
        print(f"ok  {profile} matches every counter and representative case")
