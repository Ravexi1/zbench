"""Print the locked Linux adapter dependency inventory as tab-separated data."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
metadata = json.loads(subprocess.check_output(
    ["cargo", "metadata", "--locked", "--offline", "--format-version", "1",
     "--filter-platform", "x86_64-unknown-linux-gnu"],
    cwd=root / "adapters/zcash"))
print("crate", "version", "declared_license", "source", sep="\t")
for item in sorted(metadata["packages"], key=lambda p: (p["name"], p["version"])):
    if item["id"] == metadata["resolve"]["root"]:
        continue
    name, version = item["name"], item["version"]
    print(name, version, item["license"] or "See crate license file",
          f"https://crates.io/crates/{name}/{version}", sep="\t")
