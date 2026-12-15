"""Drive the compiled v1 CLI without any third-party Python packages."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
EXE = Path(sys.argv.pop(1)).resolve()
CASES = ROOT / "cases"


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def lines(name):
    path = ROOT / "evidence" / "c1" / (name + ".jsonl")
    return [json.loads(row) for row in path.read_text(encoding="utf-8").splitlines()]


class Cli(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def write(self, name, value):
        path = self.dir / name
        path.write_text(value if isinstance(value, str) else json.dumps(value), encoding="utf-8")
        return path

    def invoke(self, code, *args, report=True):
        proc = subprocess.run([EXE, *args], cwd=self.dir, capture_output=True,
                              timeout=20, text=True, encoding="utf-8")
        self.assertEqual(proc.returncode, code, (args, proc.stderr, proc.stdout[:500]))
        return json.loads(proc.stdout) if report else proc

    def assert_finding(self, report, code, side="candidate"):
        found = [f for f in report["findings"] if f["code"] == code and f["side"] == side]
        self.assertEqual(len(found), 1, report)
        return found[0]
