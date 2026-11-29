import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path


SIZES = [1000, 10000]
REPEATS = 3
SKIP = "f5,level,autosave,saveAs,recovery"
STEPS = {"open": "Openen tot Gantt", "scroll": "Scrollen", "zoom": "Zoomen", "save": "Ctrl+S na bewerking"}
EXPECTED_PAINTS = {"scroll": 30, "zoom": 16}


def measure(head, label, build, cache, size, rep):
    path = cache / f"run-{rep}-{label}-{size}.json"
    command = ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
               "--format", "ifc", "--model", "none", "--dataset-dir", str(cache / f"ifc-none-{size}"),
               "--skip", SKIP, "--step-timeout-s", "95", "--dist", str(build / "dist"), "--out", str(path)]
    record = {"label": label, "size": size, "repeat": rep, "format": "ifc", "flags": [], "command": command}
    log = path.with_suffix(".log")
    start = time.monotonic()
    print(f"Ronde {rep}, {size} taken, {label}", flush=True)
    try:
        with log.open("w") as output:
            result = subprocess.run(["timeout", "--kill-after=5", "275", *command], cwd=head, stdout=output, stderr=subprocess.STDOUT)
        record["exit"] = result.returncode
        if result.returncode in (124, 137):
            record["error"] = f"Route afgebroken (exit {result.returncode}, tijdgrens 275 s)"
    except OSError as error:
        record["error"] = str(error)
    record["elapsedSeconds"] = round(time.monotonic() - start, 2)
    if path.exists():
        try:
            record["result"] = json.loads(path.read_text())
        except json.JSONDecodeError as error:
            record["error"] = "Onvolledig meetbestand: " + str(error)
    if record.get("exit") != 0 or "result" not in record:
        tail = log.read_text(errors="replace").splitlines()
        diagnostics = [line for line in tail if any(key in line for key in ("Error:", "afgebroken:", "MISLUKT", "time-out"))]
        record["logTail"] = [line[:800] for line in diagnostics[:15] + tail[-6:]]
        print("\n".join(record["logTail"]), flush=True)
    return record


def samples(records, label, size, step):
    times, tasks, errors, missed = [], [], [], []
    expected = EXPECTED_PAINTS.get(step)
    field = "frameMedianMs" if expected else "ms"
    for record in records:
        if record["label"] != label or record["size"] != size:
            continue
        results = record.get("result", {}).get("results", [])
        runs = results[0].get("runs", []) if results else []
        run = runs[0] if runs else {}
        phase = run.get("phases", {}).get(step, {})
        if expected:
            missed.append(str(phase.get("noPaint", "?")))
            if phase.get("ok") and (phase.get("steps") != expected or phase.get("noPaint") != 0):
                errors.append(f"{phase.get('steps', '?')}/{expected} tekeningen geregistreerd, {missed[-1]} gemist")
                continue
        value = phase.get(field)
        if phase.get("ok") and type(value) in (int, float) and math.isfinite(value) and value >= 0:
            times.append(value)
            if "longestTaskMs" in phase:
                tasks.append(phase["longestTaskMs"])
        else:
            reason = phase.get("error") or phase.get("problem") or run.get("phases", {}).get("route", {}).get("error") or run.get("phases", {}).get("open", {}).get("error")
            if not reason:
                reason = record.get("error") or next((s for s in record.get("logTail", []) if "Error:" in s), "meetpunt niet bereikt")
            errors.append(str(reason).splitlines()[0][:190])
    return times, tasks, errors, missed


def stats(values):
    return "—" if not values else f"{statistics.median(values):.1f} ({min(values):.1f}–{max(values):.1f})"


def render(data):
    records = data["runs"]
    labels = data["labels"]
    base = labels[0]
    lines = ["# Bisect scenario B (schakelaars uit, IFC, geen model)", "",
             f"Per stap mediaan (minimum–maximum) in ms. Een scrollherhaling vereist alle {EXPECTED_PAINTS['scroll']} tekeningen "
             f"en een zoomherhaling alle {EXPECTED_PAINTS['zoom']}. Een verhouding vereist {REPEATS} volledige herhalingen voor zowel de revisie als de basis.", ""]
    for step, title in STEPS.items():
        lines += [f"## {title}", "",
                  "| Revisie | Taken | Geslaagd | Gemiste tekeningen per herhaling | Tijd (ms) | Langste taak (ms) | × basis | Fout |",
                  "|---|---:|---:|---|---:|---:|---:|---|"]
        for label in labels:
            for size in SIZES:
                times, tasks, errors, missed = samples(records, label, size, step)
                ref = samples(records, base, size, step)[0]
                factor = None
                if len(times) == REPEATS and len(ref) == REPEATS and statistics.median(ref) > 0:
                    factor = statistics.median(times) / statistics.median(ref)
                error = " / ".join(dict.fromkeys(errors)).replace("|", "&#124;")
                lines.append(f"| {label} | {size} | {len(times)}/{REPEATS} | {', '.join(missed) or '—'} | {stats(times)} | {stats(tasks)} | "
                             + ("—" if factor is None else f"{factor:.3f}") + f" | {error} |")
        lines.append("")
    return "\n".join(lines) + "\n"


def main():
    head, output, cache = (Path(arg).resolve() for arg in sys.argv[1:4])
    builds = []
    for arg in sys.argv[4:]:
        label, _, path = arg.partition("=")
        builds.append((label, Path(path).resolve()))
    output.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    path = output / "meting.json"
    data = json.loads(path.read_text()) if path.exists() else {
        "runId": os.environ.get("GITHUB_RUN_ID"), "repeats": REPEATS, "labels": [label for label, _ in builds],
        "revisions": {}, "runs": []}
    for label, build in builds:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=build, text=True).strip()
        data["revisions"][label] = {"sha": sha, "path": str(build),
                                    "lockSha256": hashlib.sha256((build / "package-lock.json").read_bytes()).hexdigest()}
    for rep in range(REPEATS):
        order = builds[rep:] + builds[:rep]
        for size in SIZES:
            for label, build in order:
                data["runs"].append(measure(head, label, build, cache, size, rep + 1))
                path.write_text(json.dumps(data, ensure_ascii=False, indent=2))
                (output / "tabel.md").write_text(render(data))
    failures = [r for r in data["runs"] if r.get("exit") != 0]
    incomplete = sum(len(samples(data["runs"], label, size, step)[0]) != REPEATS
                     for label, _ in builds for size in SIZES for step in STEPS)
    print(f"{len(data['runs'])} routes, {len(failures)} met fouten, {incomplete} onvolledige meetreeksen.")
    return int(bool(failures or incomplete) or len(data["runs"]) != len(builds) * len(SIZES) * REPEATS)


if __name__ == "__main__":
    sys.exit(main())
