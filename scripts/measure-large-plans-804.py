import os
import subprocess
import sys
from pathlib import Path


def main():
    harness, _historical, _main, evidence, cache = (Path(arg).resolve() for arg in sys.argv[1:6])
    part = sys.argv[6]
    if part == "overig":
        return
    size = {"basis": 1000, "varianten": 10000}[part]
    parent = harness.with_name("parent")
    if part == "basis":
        subprocess.run(["git", "worktree", "add", "--detach", str(parent), "8d535b8b1bc326d83386955564119d7a7cdf72cb"], cwd=harness, check=True)
        for checkout in (harness, parent):
            if checkout == parent:
                subprocess.run(["npm", "ci"], cwd=checkout, check=True)
            subprocess.run(["npx", "--no-install", "vite", "build"], cwd=checkout,
                           env={**os.environ, "VITE_OPS_BENCH_BRIDGE": "1"}, check=True)
    env = {**os.environ, "TASKS": str(size), "MERGE_FIXTURE": str(cache / f"bron-{size}"),
           "MERGE_EVIDENCE": str(evidence / str(size))}
    paths = [harness / "scripts" / name for name in ("measure-large-plans-data.ts", "measure-large-plans-file.mjs")]
    original = {path: path.read_bytes() for path in paths}
    try:
        subprocess.run([sys.executable, "scripts/proef/compare-merge-intent.py"], cwd=harness, env=env, check=True)
    finally:
        for path, content in original.items():
            path.write_bytes(content)
    tables = sorted(evidence.glob("*/tabel.md"))
    (evidence / "tabel.md").write_text("\n".join(table.read_text() for table in tables))


if __name__ == "__main__":
    main()
