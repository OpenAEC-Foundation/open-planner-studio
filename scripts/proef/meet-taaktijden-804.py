import hashlib
import itertools
import json
import re
import statistics
import subprocess
import sys
from pathlib import Path


SCENARIOS = {
    1000: {"f5": 2, "duration": 2},
    10000: {"all-f5": 2, "duration": 2},
    30000: {"f5": 2, "duration": 2, "all-f5": 400},
}
import os
VARIANTS = tuple(os.environ.get("MEET_VARIANTEN", "base head ordinary").split())
if VARIANTS == ("base", "head", "ordinary"):
    ORDERS = list(itertools.permutations(VARIANTS))
    ORDERS = [ORDERS[i] for i in (0, 5, 2, 3, 1, 4)]
else:
    ORDERS = [VARIANTS, tuple(reversed(VARIANTS))]
STRUCTURE = {"add", "delete", "indent", "outdent", "move"}
RESOURCES = {"resource", "assignment"}
CALENDARS = {"calendar"}
PROJECT_SETTINGS = {"project-settings"}
CHOICES = [f"{size} {name}" for size, table in SCENARIOS.items()
           for name in ("alles", *table, "move", "add", "delete", "indent", "outdent", "relation", "resource", "assignment", "calendar",
                        "project-settings")]


def fixture_with_foreign_links(harness, fixture, size, requested):
    command = ["node", "scripts/run-ts.mjs", "scripts/measure-large-plans-data.ts", "--out", str(fixture),
               "--sizes", str(size), "--repeats", "1"]
    if size == 30000 and requested not in RESOURCES:
        command.append("--compact-taaktijden")
    if requested == "indent":
        command.append("--meet-inspringen")
    if requested in CALENDARS:
        command.append("--meet-kalender")
    subprocess.run(command, cwd=harness, check=True)
    metadata = fixture / "datasets.json"
    datasets = json.loads(metadata.read_text())
    dataset, = datasets["datasets"]
    path = fixture / dataset["file"]
    source = path.read_text()
    tasks = re.findall(r"^#(\d+)=IFCTASK\(", source, re.M)
    if len(tasks) != size:
        raise ValueError(f"{len(tasks)} taken in plaats van {size}")
    resource = re.search(r"^#(\d+)=IFC[A-Z]+RESOURCE\(", source, re.M)[1]
    next_id = max(map(int, re.findall(r"^#(\d+)=", source, re.M))) + 1
    links = tasks[::100]
    rows = "".join(
        f"#{i}=IFCRELASSIGNSTORESOURCE('{i:022d}',$,'Meting verwijzingsdoel',$,(#{task}),$,#{resource});\n"
        for i, task in enumerate(links, next_id)
    )
    at = source.rindex("ENDSEC;")
    path.write_text(source[:at] + rows + source[at:])
    dataset.update(fileBytes=path.stat().st_size, fileSha256=hashlib.sha256(path.read_bytes()).hexdigest(), foreignLinks=len(links))
    return metadata, datasets, dataset


def run(harness, build, fixture, out, variant, size):
    command = ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
               "--format", "ifc", "--model", "none", "--dataset-dir", str(fixture), "--dist", str(build / "dist"),
               "--skip", "interaction,f5,level,autosave,recovery,saveAs", "--step-timeout-s", "160", "--out", str(out)]
    if variant == "head":
        command += ["--flags", "ifcForeignContent,ifcx"]
    log = out.with_suffix(".log")
    with log.open("w") as stream:
        exit_code = subprocess.run(command, cwd=harness, stdout=stream, stderr=subprocess.STDOUT).returncode
    sample = json.loads(out.read_text())["results"][0]["runs"][0]["phases"].get("save", {}) if out.exists() else {}
    if exit_code or not sample.get("ok"):
        print(log.read_text(errors="replace")[-5000:], flush=True)
        raise RuntimeError(f"Meting mislukt in {out.name} (exit {exit_code})")
    return sample


def table(rows, scenarios, repeats, size):
    lines = [f"## {size} taken", "",
             "| Handeling | Grens | Head ms | Gewoon ms | Basis ms | Head / gewoon | Head / basis |",
             "| --- | --- | ---: | ---: | ---: | ---: | ---: |"]
    for scenario in scenarios:
        for field in ("ms", "editToFileMs"):
            results = {variant: [rows[rep, scenario, variant][field] for rep in range(1, repeats + 1)]
                       for variant in ("head", "ordinary", "base") if variant in VARIANTS}
            medians = [f"{statistics.median(results[v]):.1f}" if v in results else "-" for v in ("head", "ordinary", "base")]
            ratios = [f"{statistics.median(a / b for a, b in zip(results['head'], results[other], strict=True)):.4f}"
                      if other in results else "-" for other in ("ordinary", "base")]
            lines += ["| " + " | ".join([scenario, field, *medians, *ratios]) + " |"]
    lines += ["", "### Fasen in de worker (mediaan ms per label, verschil met het vorige label)", ""]
    for scenario in scenarios:
        for variant in ("head", "ordinary"):
            if variant not in VARIANTS:
                continue
            deltas = {}
            for rep in range(1, repeats + 1):
                for worker in rows[rep, scenario, variant].get("stages", []):
                    for label, delta, _ in worker:
                        deltas.setdefault(label, []).append(delta)
            cells = [f"{label} {statistics.median(values):.1f}" for label, values in deltas.items()]
            lines.append(f"- {scenario} {variant}: " + (" | ".join(cells) or "geen fasen"))
    return "\n".join(lines) + "\n"


def scenarios_for(size, requested):
    if f"{size} {requested}" not in CHOICES:
        raise SystemExit(f"Taaktijdmeting '{size} {requested}' bestaat niet; kies uit: {', '.join(CHOICES)}")
    table = SCENARIOS[int(size)]
    return {requested: 0} if requested in STRUCTURE | RESOURCES | CALENDARS | PROJECT_SETTINGS | {"relation"} else dict(table) if requested == "alles" else {requested: table[requested]}


def main():
    if sys.argv[1] == "--keuze":
        print("Taaktijdmeting:", scenarios_for(sys.argv[2], sys.argv[3]))
        return
    harness, base, candidate, evidence, fixture = (Path(arg).resolve() for arg in sys.argv[1:6])
    size, requested = int(sys.argv[6]), sys.argv[7]
    scenarios = scenarios_for(sys.argv[6], requested)
    evidence.mkdir(parents=True, exist_ok=True)
    metadata, datasets, dataset = fixture_with_foreign_links(harness, fixture, size, requested)
    builds = {key: build for key, build in {"base": base, "head": candidate, "ordinary": candidate}.items() if key in VARIANTS}
    commits = {key: subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=build, text=True).strip()
               for key, build in builds.items()}
    repeats = int(os.environ.get("MEET_HERHALINGEN") or (3 if size == 30000 else 15))
    rows = {}
    entries = []
    for rep in range(1, repeats + 1):
        order = list(scenarios)
        for scenario in order if rep % 2 else reversed(order):
            if scenario in STRUCTURE:
                dataset["taskStructureScenario"] = scenario
            elif scenario == "relation":
                dataset["relationScenario"] = scenario
            elif scenario in RESOURCES:
                dataset["resourceScenario"] = scenario
            elif scenario in CALENDARS:
                dataset["calendarScenario"] = scenario
            elif scenario in PROJECT_SETTINGS:
                dataset["projectSettingsScenario"] = scenario
            else:
                dataset.update(taskTimeScenario=scenario, durationIncrease=scenarios[scenario])
            for variant in ORDERS[(rep - 1) % len(ORDERS)]:
                proof = ("requireTaskStructureProof" if scenario in STRUCTURE else "requireRelationProof" if scenario == "relation"
                         else "requireResourcesProof" if scenario in RESOURCES else "requireCalendarsProof" if scenario in CALENDARS
                         else "requireProjectSettingsProof" if scenario in PROJECT_SETTINGS
                         else "requireTaskTimeProof")
                dataset[proof] = variant == "head"
                metadata.write_text(json.dumps(datasets))
                print(f"{size} taken, ronde {rep}, {scenario}, {variant} {commits[variant]}", flush=True)
                out = evidence / f"{rep}-{scenario}-{variant}.json"
                sample = run(harness, builds[variant], fixture, out, variant, size)
                rows[rep, scenario, variant] = sample
                entry = {"repeat": rep, "scenario": scenario, "variant": variant, "exit": 0, **sample}
                entries.append(entry)
                print("MEETRUWE " + json.dumps(entry, separators=(",", ":")), flush=True)
                (evidence / "samples.json").write_text(json.dumps({"size": size, "commits": commits,
                    "scenarios": list(scenarios), "samples": entries}, indent=2))
    (evidence / "tabel.md").write_text(table(rows, scenarios, repeats, size))


if __name__ == "__main__":
    main()
