"""Meting: mag de vlag `ifcx` aan (met `ifcForeignContent` uit) tegen de basis ed2f919c5?

Alleen voor de meetbranch meet/ifcx-aan-vs-base. Draait `scripts/measure-large-plans.mjs` (bestandsroute) per
scenario, per grootte, om en om, en print per route één regel `RIJ {json}` in de joblog met alle fasetijden en de
piek van het RSS-geheugen van de hele procesboom (node + Chromium).

Gebruik: meet-ifcx-aan-vs-base.py <harness> <base> <candidate> <uit> <cache> <groep> <grootte> <herhalingen>
"""
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

# naam: (revisie, vlaggen, formaat, model-MB)
GROUPS = {
    "regel": {"A": ("base", "", "ifc", "none"), "C": ("main", "ifcx", "ifc", "none"), "D": ("main", "ifcx", "ifcx", "none")},
    # Herhaling van de cellen rond de 10 ms-lijn, met B (main, vlaggen uit) om de oorzaak aan de vlag of aan main toe te wijzen.
    "herhaal": {"A": ("base", "", "ifc", "none"), "B": ("main", "", "ifc", "none"), "C": ("main", "ifcx", "ifc", "none"), "D": ("main", "ifcx", "ifcx", "none")},
    "opstart": {"A": ("base", "", "ifc", "none"), "B": ("main", "", "ifc", "none")},
    "herhaalD": {"A": ("base", "", "ifc", "none"), "D": ("main", "ifcx", "ifcx", "none")},
    "model": {"F0.1": ("main", "ifcx", "ifcx", "0.1"), "F20": ("main", "ifcx", "ifcx", "20"), "F100": ("main", "ifcx", "ifcx", "100")},
}
PAGE = os.sysconf("SC_PAGE_SIZE")


def tree_rss(root):
    children = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            stat = Path(f"/proc/{entry}/stat").read_text()
            ppid = int(stat.rsplit(")", 1)[1].split()[1])
            children.setdefault(ppid, []).append(int(entry))
        except (OSError, ValueError, IndexError):
            pass
    total, todo = 0, [root]
    while todo:
        pid = todo.pop()
        try:
            total += int(Path(f"/proc/{pid}/statm").read_text().split()[1]) * PAGE
        except (OSError, ValueError, IndexError):
            pass
        todo += children.get(pid, [])
    return total


def measure(head, builds, cache, out, scenarios, name, size, rep, route_timeout, step_timeout):
    revision, flags, fmt, model = scenarios[name]
    path = out / f"run-{rep}-{name}-{size}.json"
    command = ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
               "--format", fmt, "--model", model, "--dataset-dir", str(cache / f"{fmt}-{model}-{size}"),
               "--skip", "interaction,level", "--step-timeout-s", str(step_timeout),
               "--dist", str(builds[revision] / "dist"), "--out", str(path)]
    if flags:
        command += ["--flags", flags]
    record = {"scenario": name, "size": size, "rep": rep, "revision": revision, "flags": flags, "format": fmt, "modelMB": model}
    log = path.with_suffix(".log")
    peak = [0]
    start = time.monotonic()
    with log.open("w") as output:
        proc = subprocess.Popen(["timeout", "--kill-after=5", str(route_timeout), *command], cwd=head, stdout=output, stderr=subprocess.STDOUT,
                                env={**os.environ, "OPS_MEET_SCENARIO": name, "OPS_MEET_CPU_PROFILE_DIR": str(out.resolve())})
        stop = threading.Event()

        def sample():
            while not stop.is_set():
                peak[0] = max(peak[0], tree_rss(proc.pid))
                stop.wait(0.2)
        sampler = threading.Thread(target=sample, daemon=True)
        sampler.start()
        record["exit"] = proc.wait()
        stop.set()
        sampler.join()
    record["seconds"] = round(time.monotonic() - start, 1)
    record["peakRssMB"] = round(peak[0] / 2**20)
    phases = {}
    if path.exists():
        try:
            run = json.loads(path.read_text())["results"][0]["runs"][0]
            for key, phase in run.get("phases", {}).items():
                keep = {k: (round(v, 1) if isinstance(v, float) else v) for k, v in phase.items()
                        if k in ("ok", "ms", "storeMs", "paintMs", "planMs", "modelMs", "editMs", "editStoreMs", "editToFileMs",
                                 "longestTaskMs", "editLongestTaskMs", "bytes", "route", "error", "idbTransactionMs",
                                 "editToCommitMs", "ifcChars", "domMs", "bootToWelcomeMs", "fcpMs", "shellMs", "ganttMs", "demoMs", "exampleFetchMs", "exampleTextMs",
                                 "steps", "trace", "clock")}
                phases[key] = keep
            record["notes"] = run.get("notes", [])[:5]
        except (json.JSONDecodeError, KeyError, IndexError) as error:
            record["error"] = "onvolledig meetbestand: " + str(error)
    record["phases"] = phases
    if record["exit"] != 0 or not phases:
        tail = log.read_text(errors="replace").splitlines()
        record["logTail"] = [line[:400] for line in tail[-12:]]
    print("RIJ " + json.dumps(record, ensure_ascii=False), flush=True)
    return record


def main():
    head, base, candidate, out, cache = (Path(arg).resolve() for arg in sys.argv[1:6])
    group, size, repeats = sys.argv[6], int(sys.argv[7]), int(sys.argv[8])
    out.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    builds = {"base": base, "main": candidate}
    for label, checkout in {"harness": head, **builds}.items():
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=checkout, text=True).strip()
        print(f"REVISIE {label} {sha}", flush=True)
    scenarios = GROUPS[group]
    names = list(scenarios)
    route_timeout = 900 if group == "model" else 420
    step_timeout = 300 if group == "model" else 120
    records = []
    for rep in range(1, repeats + 1):
        # Om en om: elke ronde schuift de volgorde één plaats op (A C D, C D A, D A C, ...).
        shift = (rep - 1) % len(names)
        for name in names[shift:] + names[:shift]:
            records.append(measure(head, builds, cache, out, scenarios, name, size, rep, route_timeout, step_timeout))
    (out / f"rijen-{group}-{size}.json").write_text(json.dumps(records, ensure_ascii=False, indent=1))
    failed = [r for r in records if r["exit"] != 0]
    print(f"{len(records)} routes, {len(failed)} met exit ≠ 0", flush=True)


if __name__ == "__main__":
    main()
