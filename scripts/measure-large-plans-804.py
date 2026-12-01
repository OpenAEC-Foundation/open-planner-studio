import hashlib
import json
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path


SCENARIOS = {
    "A": ("base", False, "ifc", "none"),
    "B": ("main", False, "ifc", "none"),
    "C": ("main", True, "ifc", "none"),
    "D": ("main", True, "ifcx", "none"),
    "E20": ("main", True, "ifc", "20"),
    "E150": ("main", True, "ifc", "150"),
    "F": ("main", True, "ifcx", "20"),
}
SIZES = [1000, 5000, 10000]
REPEATS = 3
STEPS = {
    "open": "Openen tot Gantt", "scroll": "Scrollen", "zoom": "Zoomen", "f5": "F5",
    "levelCalculate": "Nivelleren, berekenen", "levelApply": "Nivelleren, toepassen",
    "save": "Ctrl+S na bewerking", "fileAutoSave": "Automatisch opslaan, eerste schrijfrechtcontrole tot bestand gereed",
    "editSave": "Bewerking bevestigen met Enter tot Ctrl+S klaar",
    "editAutoSave": "Bewerking bevestigen met Enter tot Automatisch opslaan klaar",
    "saveAs": "Opslaan als na bewerking", "autosave": "Herstelkopie, worker tot IndexedDB-commit",
    "recoveryOffer": "Herladen tot herstelvraag", "recoveryRestore": "Herstellen tot Gantt",
    "copy": "Modelbytes lezen en schrijven",
}


def measure(head, builds, cache, scenario, size, rep):
    revision, enabled, fmt, model = SCENARIOS[scenario]
    path = cache / f"run-{rep}-{scenario}-{size}.json"
    command = ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
               "--format", fmt, "--model", model, "--dataset-dir", str(cache / f"{fmt}-{model}-{size}"),
               "--step-timeout-s", "95", "--dist", str(builds[revision] / "dist"), "--out", str(path)]
    if enabled:
        command += ["--flags", "ifcForeignContent,ifcx"]
    record = {"scenario": scenario, "size": size, "repeat": rep, "revision": revision, "flags": enabled,
              "format": fmt, "modelMB": model, "command": command}
    log = path.with_suffix(".log")
    start = time.monotonic()
    print(f"Ronde {rep}, {size} taken, {scenario}", flush=True)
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


def samples(records, scenario, size, step, field=None):
    times, tasks, errors = [], [], []
    if field is None:
        field = "frameMedianMs" if step in ("scroll", "zoom") else "ms"
    phase_key, task_field = step, "longestTaskMs"
    if step in ("editSave", "editAutoSave"):
        phase_key = "save" if step == "editSave" else "fileAutoSave"
        field, task_field = "editToFileMs", "editLongestTaskMs"
    for record in records:
        if record["scenario"] != scenario or record["size"] != size:
            continue
        results = record.get("result", {}).get("results", [])
        run = results[0]["runs"][0] if results else {}
        phases = run.get("phases", {})
        phase = phases.get(phase_key, {})
        if step == "open" and scenario == "F" and phase.get("ok"):
            if not all(isinstance(phase.get(k), (int, float)) for k in ("modelMs", "planMs", "ms")):
                errors.append("Openmeting mist de tijd van het losse model of de planning")
                continue
            if round(phase["modelMs"] + phase["planMs"], 1) != phase["ms"]:
                errors.append("Opentijd verschilt van de som van model en planning")
                continue
        if phase.get("ok") and isinstance(phase.get(field), (int, float)):
            times.append(phase[field])
            if task_field in phase:
                tasks.append(phase[task_field])
        else:
            reason = phase.get("error") or phase.get("problem") or phases.get("route", {}).get("error") or phases.get("open", {}).get("error")
            if not reason:
                lines = record.get("logTail", [])
                reason = record.get("error") or next((s for s in lines if "Error:" in s), "meetpunt niet bereikt")
            errors.append(str(reason).splitlines()[0][:190])
    return times, tasks, errors


def stats(values):
    return "—" if not values else f"{statistics.median(values):.1f} ({min(values):.1f}–{max(values):.1f})"


def ratio(times, reference):
    if len(times) != REPEATS or len(reference) != REPEATS or statistics.median(reference) <= 0:
        return None
    return statistics.median(times) / statistics.median(reference)


def render(data):
    records = data["runs"]
    lines = ["# Voor- en nameting #804", "", "Per stap staan mediaan (minimum–maximum) in ms, aantal geslaagde herhalingen en de grootste Long Task per herhaling. Een verhouding vereist drie geslaagde metingen aan beide kanten.", ""]
    rankings = {key: [] for key in SCENARIOS}
    for step, title in STEPS.items():
        lines += [f"## {title}", "", "| Scenario | Taken | Geslaagd | Tijd (ms) | Langste taak (ms) | × A | × zelfde formaat zonder model | × IFC | Extra modeltijd (ms) | Fout |",
                  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
        for name in SCENARIOS:
            if step == "copy" and SCENARIOS[name][3] == "none":
                continue
            for size in SIZES:
                times, tasks, errors = samples(records, name, size, step)
                refs = ["A", {"E20": "C", "E150": "C", "F": "D"}.get(name), {"D": "C", "F": "E20"}.get(name)]
                cells = []
                delta = "—"
                for ref in refs:
                    reference = samples(records, ref, size, step)[0] if ref else []
                    factor = ratio(times, reference)
                    if factor is not None and ref == refs[1]:
                        delta = f"{statistics.median(times) - statistics.median(reference):.1f}"
                    cells.append("—" if factor is None else f"{factor:.3f}")
                    if factor is not None and ref != name and step != "copy":
                        rankings[name].append((factor, step, size, ref))
                error = " / ".join(dict.fromkeys(errors)).replace("|", "&#124;")
                lines.append(f"| {name} | {size} | {len(times)}/{REPEATS} | {stats(times)} | {stats(tasks)} | " + " | ".join(cells) + f" | {delta} | {error} |")
        lines.append("")
        if step == "open":
            lines += ["### De twee bestandskeuzes in F", "",
                      "Elke tijd loopt van de bestandskeuze tot de eerste voltooide Gantt-tekening na het laden. "
                      "De totale opentijd in de tabel hierboven is per herhaling de som van beide tijden.", "",
                      "| Taken | Los IFCX-model (ms) | IFCX-planning (ms) |", "|---:|---:|---:|"]
            for size in SIZES:
                model = samples(records, "F", size, step, "modelMs")[0]
                plan = samples(records, "F", size, step, "planMs")[0]
                lines.append(f"| {size} | {stats(model)} | {stats(plan)} |")
            lines.append("")
    lines += ["## Drie grootste verhoudingen per scenario", "", "Per scenario en vergelijkingsbasis, met stap en aantal taken.", ""]
    for name, values in rankings.items():
        for ref in dict.fromkeys(["A"] + [entry[3] for entry in values]):
            ranked = sorted((v for v in values if v[3] == ref), reverse=True)[:3]
            entries = [f"{v:.3f}× {STEPS[step]} ({size})" for v, step, size, _ in ranked]
            lines.append(f"- {name} / {ref} — " + (", ".join(entries) if entries else "geen onafhankelijke volledige vergelijking"))
    return "\n".join(lines) + "\n"


def publish(path, text):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(text)
    temporary.replace(path)


def main():
    head, base, candidate, output, cache = (Path(arg).resolve() for arg in sys.argv[1:6])
    part = sys.argv[6]
    output.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    builds = {"base": base, "main": candidate}
    path = output / "meting.json"
    data = json.loads(path.read_text()) if path.exists() else {
        "runId": os.environ.get("GITHUB_RUN_ID"), "repeats": REPEATS, "revisions": {}, "runs": []}
    for name, checkout in {"harness": head, **builds}.items():
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=checkout, text=True).strip()
        data["revisions"][name] = {"sha": sha, "lockSha256": hashlib.sha256((checkout / "package-lock.json").read_bytes()).hexdigest()}
    scenarios = list(SCENARIOS)
    for rep in range(REPEATS):
        for size in SIZES:
            for name in scenarios[rep:] + scenarios[:rep]:
                first = rep == 0 and size == SIZES[0]
                batch = ("basis" if name == "A" else "varianten") if first else "overig"
                if batch != part:
                    continue
                data["runs"].append(measure(head, builds, cache, name, size, rep + 1))
                publish(path, json.dumps(data, ensure_ascii=False, indent=2))
                publish(output / "tabel.md", render(data))
    failures = [r for r in data["runs"] if r.get("exit") != 0]
    print(f"{len(data['runs'])} routes, {len(failures)} met fouten.")
    return int(part == "overig" and (bool(failures) or len(data["runs"]) != len(SCENARIOS) * len(SIZES) * REPEATS))


if __name__ == "__main__":
    sys.exit(main())
