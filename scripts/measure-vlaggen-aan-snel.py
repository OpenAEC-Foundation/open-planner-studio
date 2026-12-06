import hashlib
import itertools
import json
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path


SIZES = [int(size) for size in os.environ.get("SIZES", "1000,5000,10000,20000").split(",") if size.strip()]
REPEATS = int(os.environ.get("REPEATS", "3"))
FLAGS = os.environ.get("FLAGS", "").strip()
SKIP = os.environ.get("SKIP", "").strip() or "f5,level,recovery"
FIXTURE = os.environ.get("FIXTURE", "").strip()
MERGE_SHA = {1000: "baa214123737ed3ff92990f6205612d6f1189c8cfb8486729992e481dd63e0dd",
             10000: "3cf6297976619bb6db37f431b41fdb8e6ad75f0ec10afd7fa663de1cebfc25df",
             30000: "928082e8f8cf1b852908bbec052a78f51f47e78c9f036c95c6886aca0f88bb24"}
STEPS = {"open": "Openen tot Gantt", "scroll": "Scrollen", "zoom": "Zoomen",
         "edit": "Langste taak binnen 2 s na hernoemen",
         "save": "Eerste bewerking + Ctrl+S na openen, na het einde van de basis (automatisch opslaan uit)",
         "saveRepeat": "Herhaalde bewerking + Ctrl+S",
         "saveAs": "Opslaan als na bewerking", "fileAutoSave": "Automatisch opslaan naar eigen bestand",
         "autosave": "Automatisch opslaan voor herstel",
         "export1": "Exporteren → IFC, eerste keer", "export2": "Exporteren → IFC, tweede keer",
         "seedB": "Tweede groot tabblad B geopend: de basis op de achtergrond (tijd = openen tot laatste brok; langste taak van openen tot 1 s na het laatste brok)",
         "tabB1": "Tabblad B: eerste bewerking + Ctrl+S na openen, na het einde van de basis",
         "tabA": "Daarna tabblad A: bewerking + Ctrl+S",
         "tabB2": "Daarna weer tabblad B: bewerking + Ctrl+S",
         "tabC1": "Derde groot tabblad C: eerste bewerking + Ctrl+S na openen, na één brok van de basis (gedwongen: daarna houdt de meting de basis vast)",
         "tabD1": "Vierde groot tabblad D: eerste bewerking + Ctrl+S na openen, vóór het eerste brok (gedwongen: de meting houdt de hele basis vast)"}
PATCH = Path(__file__).resolve().with_name("measure-vlaggen-aan-snel-bewerken.patch")


def patch_harness(head):
    check = subprocess.run(["git", "apply", "--check", str(PATCH)], cwd=head, capture_output=True, text=True)
    if check.returncode == 0:
        subprocess.run(["git", "apply", str(PATCH)], cwd=head, check=True)
        print("Harness: meting na hernoemen toegevoegd", flush=True)
        return
    reverse = subprocess.run(["git", "apply", "--reverse", "--check", str(PATCH)], cwd=head, capture_output=True, text=True)
    if reverse.returncode != 0:
        raise SystemExit("Harness: patch past niet: " + check.stderr.strip())


def merge_fixture(generator, cache, size):
    import re
    target = cache / f"ifc-none-{size}"
    if (target / "datasets.json").exists():
        return
    script = generator / "scripts" / "measure-large-plans-data.ts"
    original = script.read_text()
    if size == 30000:
        anchor = "  const data = generateBenchmarkProject(size, { seed: SEED });"
        if original.count(anchor) != 1:
            raise SystemExit("Generator: anker voor de compacte 30k-fixture ontbreekt")
        script.write_text(original.replace(anchor, """  const generated = generateBenchmarkProject(size, { seed: SEED });
  const data = {
    ...generated,
    sequences: generated.sequences.filter((_, index) => index % 4 === 0),
    assignments: [],
    tasks: generated.tasks.map(task => ({ ...task, resourceIds: [] })),
  };""", 1))
    try:
        subprocess.run(["node", "scripts/run-ts.mjs", "scripts/measure-large-plans-data.ts", "--out", str(target),
                        "--sizes", str(size), "--repeats", "1"], cwd=generator, check=True)
    finally:
        script.write_text(original)
    meta = target / "datasets.json"
    datasets = json.loads(meta.read_text())
    dataset, = datasets["datasets"]
    path = target / dataset["file"]
    text = path.read_text()
    ids = [int(x) for x in re.findall(r"^#(\d+)=IFCTASK\(", text, re.M)]
    resource = re.search(r"^#(\d+)=IFC[A-Z]+RESOURCE\(", text, re.M)[1]
    first = max(int(x) for x in re.findall(r"^#(\d+)=", text, re.M)) + 1
    links = "".join(
        f"#{first+i}=IFCRELASSIGNSTORESOURCE('{first+i:022d}',$,'Meting verwijzingsdoel',$,(#{task}),$,#{resource});\n"
        for i, task in enumerate(ids[::100]))
    at = text.rindex("ENDSEC;")
    path.write_text(text[:at] + links + text[at:])
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    dataset["fileBytes"] = path.stat().st_size
    dataset["fileSha256"] = digest
    dataset["foreignLinks"] = len(ids[::100])
    meta.write_text(json.dumps(datasets))
    print(f"Merge-fixture {size}: {dataset['fileBytes']} bytes, sha256 {digest}", flush=True)
    if digest != MERGE_SHA.get(size):
        raise SystemExit(f"Merge-fixture {size} wijkt af van Sol: {digest}")


def measure(head, label, build, cache, size, rep):
    path = cache / f"run-{rep}-{label}-{size}.json"
    command = ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
               "--format", "ifc", "--model", "none", "--dataset-dir", str(cache / f"ifc-none-{size}"),
               "--skip", SKIP, "--step-timeout-s", "300" if size >= 20000 else "95", "--dist", str(build / "dist"), "--out", str(path)]
    flags = "" if label.endswith("-uit") else FLAGS
    if flags:
        command += ["--flags", flags]
    record = {"label": label, "size": size, "repeat": rep, "format": "ifc",
              "flags": flags.split(",") if flags else [], "command": command}
    log = path.with_suffix(".log")
    env = dict(os.environ)
    if "profiel" in SKIP.split(","):
        profiles = Path(sys.argv[2]).resolve() / "profielen"
        profiles.mkdir(parents=True, exist_ok=True)
        env["OPS_PROFILE_OUT"] = str(profiles / f"{label}-{size}-{rep}.cpuprofile")
    if "dekking" in SKIP.split(","):
        coverage = Path(sys.argv[2]).resolve() / "dekking"
        coverage.mkdir(parents=True, exist_ok=True)
        env["OPS_COVERAGE_OUT"] = str(coverage / f"{label}-{size}-{rep}.json")
    if "stadia" in SKIP.split(","):
        env["OPS_STAGE_MARKS"] = "1"
    if "opslagprofiel" in SKIP.split(","):
        env["OPS_PROFILE_SAVE"] = "1"
    if "heap" in SKIP.split(","):
        env["OPS_HEAP_SNAPSHOT"] = "1"
    if "trace" in SKIP.split(","):
        traces = Path(sys.argv[2]).resolve() / "profielen"
        traces.mkdir(parents=True, exist_ok=True)
        env["OPS_TRACE_OUT"] = str(traces / f"{label}-{size}-{rep}.trace.json")
    start = time.monotonic()
    print(f"Ronde {rep}, {size} taken, {label}", flush=True)
    try:
        with log.open("w") as output:
            result = subprocess.run(["timeout", "--kill-after=5", "900" if size >= 20000 else "275", *command], cwd=head, stdout=output, stderr=subprocess.STDOUT, env=env)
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
    times, tasks, errors, seeds = [], [], [], []
    field = "frameMedianMs" if step in ("scroll", "zoom") else "ms"
    for record in records:
        if record["label"] != label or record["size"] != size:
            continue
        results = record.get("result", {}).get("results", [])
        run = results[0]["runs"][0] if results else {}
        phase = run.get("phases", {}).get(step, {})
        if phase.get("ok") and isinstance(phase.get(field), (int, float)):
            times.append(phase[field])
            if "longestTaskMs" in phase:
                tasks.append(phase["longestTaskMs"])
            if isinstance(phase.get("seed"), dict):
                seeds.append(phase["seed"])
        else:
            reason = phase.get("error") or phase.get("problem") or run.get("phases", {}).get("route", {}).get("error") or run.get("phases", {}).get("open", {}).get("error")
            if not reason:
                reason = record.get("error") or next((s for s in record.get("logTail", []) if "Error:" in s), "meetpunt niet bereikt")
            errors.append(str(reason).splitlines()[0][:190])
    return times, tasks, errors, seeds


def seed_text(seeds):
    if not seeds:
        return "—"
    since = [s["msSinceLastPost"] for s in seeds if isinstance(s.get("msSinceLastPost"), (int, float))]
    held = sum(1 for s in seeds if s.get("held", 0) > 0)
    posts = statistics.median(s.get("posts", 0) for s in seeds)
    return f"{posts:.0f} posts, laatste {stats(since)} ms ervoor, vastgehouden {held}/{len(seeds)}"


def stats(values):
    return "—" if not values else f"{statistics.median(values):.1f} ({min(values):.1f}–{max(values):.1f})"


def render(data):
    records = data["runs"]
    labels = data["labels"]
    base = labels[0]
    lines = ["# Scenario B (IFC, geen model, schakelaars " + (FLAGS or "uit") + ")", "",
             "Per stap mediaan (minimum–maximum) in ms over de herhalingen en de verhouding met de basis (eerste revisie) van dezelfde run.", ""]
    for step, title in STEPS.items():
        lines += [f"## {title}", "",
                  "| Revisie | Taken | Geslaagd | Tijd (ms) | Langste taak (ms) | × basis | Basis vóór Ctrl+S | Fout |",
                  "|---|---:|---:|---:|---:|---:|---|---|"]
        for label in labels:
            for size in SIZES:
                times, tasks, errors, seeds = samples(records, label, size, step)
                ref = samples(records, base, size, step)[0]
                factor = None
                if len(times) == REPEATS and len(ref) == REPEATS and statistics.median(ref) > 0:
                    factor = statistics.median(times) / statistics.median(ref)
                error = " / ".join(dict.fromkeys(errors)).replace("|", "&#124;")
                lines.append(f"| {label} | {size} | {len(times)}/{REPEATS} | {stats(times)} | {stats(tasks)} | "
                             + ("—" if factor is None else f"{factor:.3f}") + f" | {seed_text(seeds)} | {error} |")
        lines.append("")
    return "\n".join(lines) + "\n"


def main():
    head, output, cache = (Path(arg).resolve() for arg in sys.argv[1:4])
    builds = []
    for arg in sys.argv[4:]:
        label, _, path = arg.partition("=")
        builds.append((label, Path(path).resolve()))
    patch_harness(head)
    output.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    if "trace" in SKIP.split(",") or "dekking" in SKIP.split(","):
        for label, build in builds:
            maps = sorted((build / "dist" / "assets").glob("*.js.map"))
            if "dekking" in SKIP.split(","):
                maps += sorted((build / "dist" / "assets").glob("*.js"))
            if maps:
                target = output / "kaarten" / label
                target.mkdir(parents=True, exist_ok=True)
                for source in maps:
                    (target / source.name).write_bytes(source.read_bytes())
    if FIXTURE == "merge":
        generator = Path(os.environ["MERGE_GENERATOR"]).resolve()
        for size in SIZES:
            merge_fixture(generator, cache, size)
    path = output / "meting.json"
    data = json.loads(path.read_text()) if path.exists() else {
        "runId": os.environ.get("GITHUB_RUN_ID"), "repeats": REPEATS, "labels": [label for label, _ in builds],
        "revisions": {}, "runs": []}
    for label, build in builds:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=build, text=True).strip()
        data["revisions"][label] = {"sha": sha, "path": str(build),
                                    "lockSha256": hashlib.sha256((build / "package-lock.json").read_bytes()).hexdigest()}
    for rep in range(REPEATS):
        orders = [list(o) for o in itertools.permutations(builds)] if len(builds) <= 3 else [builds, builds[::-1]]
        order = orders[rep % len(orders)]
        for size in SIZES:
            for label, build in order:
                data["runs"].append(measure(head, label, build, cache, size, rep + 1))
                path.write_text(json.dumps(data, ensure_ascii=False, indent=2))
                (output / "tabel.md").write_text(render(data))
    failures = [r for r in data["runs"] if r.get("exit") != 0]
    print(f"{len(data['runs'])} routes, {len(failures)} met fouten.")
    return int(bool(failures) or len(data["runs"]) != len(builds) * len(SIZES) * REPEATS)


if __name__ == "__main__":
    sys.exit(main())
