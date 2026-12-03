import hashlib
import itertools
import json
import os
import re
import statistics
import subprocess
from pathlib import Path


def replace_once(text, before, after):
    assert text.count(before) == 1, before
    return text.replace(before, after)


def profile_references(revision, fixture_file, output):
    root = Path("..", revision).resolve()
    if revision == "previous":
        (root / "node_modules").symlink_to(Path("node_modules").resolve(), target_is_directory=True)
    validator = root / "src/services/ifc/foreign/mergeValidation.ts"
    scanner = root / "src/services/ifc/foreign/stepScanner.ts"
    probe = root / "scripts/proef/meet-validator-kern-tijdelijk.ts"
    original_validator, original_scanner = validator.read_text(), scanner.read_text()
    start = "  if (problems.length === 0 && sourceBytes !== bytes) {"
    shared = "      const problem = targets.checkSharedGuids(options.planning);"
    end = "  }\n  for (const problem of changeListProblems("
    instrumented = replace_once(original_validator, start, start + """
    const probe = (globalThis as any).validatorDoelProbe;
    const started = performance.now();
    probe.active = true;""")
    instrumented = replace_once(instrumented, shared, """
      probe.rowMs = performance.now() - started;
      const sharedStarted = performance.now();
""" + shared + """
      probe.sharedMs = performance.now() - sharedStarted;""")
    instrumented = replace_once(instrumented, end, """
    probe.active = false;
    probe.totalMs = performance.now() - started;
""" + end)
    if revision == "previous":
        marker = "    if (utf8) return this.#utf8.decode(b.subarray(p, end));"
        instrumented_scanner = replace_once(original_scanner, marker, """    if (utf8) {
      const probe = (globalThis as any).validatorDoelProbe;
      if (probe.active) probe.tokens++;
      return this.#utf8.decode(b.subarray(p, end));
    }""")
    else:
        marker = "    const token = parsedToken ?? this.#utf8.decode(this.#bytes.subarray(start, end));"
        instrumented_scanner = replace_once(original_scanner, marker, """    const probe = (globalThis as any).validatorDoelProbe;
    if (probe.active && parsedToken === undefined) probe.tokens++;
""" + marker)
    probe.write_text("""import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanForeignStep } from '../../src/services/ifc/foreign/oldOwnHeader';
import { classify } from '../../src/services/ifc/foreign/classify';
import { validateMergeOutput } from '../../src/services/ifc/foreign/mergeValidation';

const bytes = new Uint8Array(readFileSync(process.argv[2]));
const samples = [];
for (let i = 0; i < 7; i++) {
  const source = scanForeignStep(bytes), classification = classify(source);
  const timing = { active: false, tokens: 0, rowMs: 0, sharedMs: 0, totalMs: 0 };
  (globalThis as any).validatorDoelProbe = timing;
  const validated = validateMergeOutput(source, classification, bytes, bytes.slice());
  assert.deepEqual(validated.problems, []);
  assert(timing.tokens > 0 && timing.sharedMs > 0);
  samples.push({ ...timing, sourceEntities: source.entityCount, outputEntities: validated.index.entityCount });
}
console.log(JSON.stringify(samples.slice(2)));
""")
    try:
        validator.write_text(instrumented)
        scanner.write_text(instrumented_scanner)
        run = subprocess.run(
            ["node", "scripts/run-ts.mjs", str(probe.relative_to(root)), str(fixture_file.resolve())],
            cwd=root, check=True, stdout=subprocess.PIPE, text=True,
        )
        samples = json.loads(run.stdout.strip().splitlines()[-1])
        commit = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
        output.write_text(json.dumps({"commit": commit, "samples": samples}, indent=2))
        medians = {k: statistics.median(sample[k] for sample in samples) for k in ("tokens", "rowMs", "sharedMs", "totalMs")}
        print(f"Validator {revision} {commit}: {medians}", flush=True)
    finally:
        validator.write_text(original_validator)
        scanner.write_text(original_scanner)
        probe.unlink()


size = int(os.environ["TASKS"])
fixture = Path(os.environ["RUNNER_TEMP"]) / "fixture"
evidence = Path("validator-meting")
evidence.mkdir()
generator = Path("scripts/measure-large-plans-data.ts")
subprocess.run(
    ["node", "scripts/run-ts.mjs", str(generator), "--out", str(fixture), "--sizes", str(size), "--repeats", "1"],
    check=True,
)

metadata = fixture / "datasets.json"
datasets = json.loads(metadata.read_text())
dataset, = datasets["datasets"]
path = fixture / dataset["file"]
text = path.read_text()
ids = [int(x) for x in re.findall(r"^#(\d+)=IFCTASK\(", text, re.M)]
resource = re.search(r"^#(\d+)=IFC[A-Z]+RESOURCE\(", text, re.M)[1]
assert len(ids) == size
first = max(int(x) for x in re.findall(r"^#(\d+)=", text, re.M)) + 1
foreign = "".join(
    f"#{first+i}=IFCRELASSIGNSTORESOURCE('{first+i:022d}',$,'Meting verwijzingsdoel',$,(#{task}),$,#{resource});\n"
    for i, task in enumerate(ids[::100])
)
at = text.rindex("ENDSEC;")
path.write_text(text[:at] + foreign + text[at:])
dataset["fileBytes"] = path.stat().st_size
dataset["fileSha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
dataset["foreignLinks"] = len(ids[::100])
metadata.write_text(json.dumps(datasets))

harness = Path("scripts/measure-large-plans-file.mjs")
original = harness.read_text()
anchor = "    if (s.fileHandle?.name !== ds.file"
assert original.count(anchor) == 1
with_proof = original.replace(anchor, r"""    if (ds.requireForeign) {
      if (!s.ifcSource?.foreign) throw new Error('Bestand liep buiten de vreemde merge-route');
      const source = new TextDecoder().decode(s.ifcSource.bytes);
      if ((source.match(/^#\d+=IFCRELASSIGNSTORESOURCE\('[^']*',\$,'Meting verwijzingsdoel',/gm) ?? []).length !== ds.foreignLinks) {
        throw new Error('Vreemde verwijzingen ontbreken in de bronbytes');
      }
    }
""" + anchor)
anchor = "      if (m.lastWrite?.file === fileName)"
assert with_proof.count(anchor) == 1
harness.write_text(with_proof.replace(anchor, """      const failure = window.__OPS__?.store.getState().ui.notifications.find(n => n.messageKey === 'notifications.ifcSaveWorkerFailed');
      if (failure) return { error: failure.detail ?? failure.messageKey };
""" + anchor).replace(
    "    if (!result.button) return result;",
    "    if (result.error) throw new Error(result.error);\n    if (!result.button) return result;",
))

revisions = ("base", "main", "head")
commits = {r: subprocess.check_output(["git", "-C", "../" + r, "rev-parse", "HEAD"], text=True).strip() for r in revisions}
measurements = []
permutations = list(itertools.permutations(revisions))
orders = [permutations[i] for i in [0, 3, 4, 1, 2, 5]]
repeats = len(orders)
for repeat, order in enumerate(orders, 1):
    for revision in order:
        dataset["requireForeign"] = revision != "base"
        metadata.write_text(json.dumps(datasets))
        out = evidence / f"{repeat}-{revision}.json"
        command = [
            "node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
            "--format", "ifc", "--model", "none", "--flags", "ifcForeignContent,ifcx",
            "--dataset-dir", str(fixture), "--dist", f"../{revision}/dist",
            "--skip", "interaction,f5,level,autosave,recovery", "--step-timeout-s", "300", "--out", str(out),
        ]
        print(f"{size} taken, ronde {repeat}/{repeats}, {revision} {commits[revision]}", flush=True)
        with out.with_suffix(".log").open("w") as log:
            exit_code = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT).returncode
        data = json.loads(out.read_text()) if out.exists() else {}
        phases = data.get("results", [{}])[0].get("runs", [{}])[0].get("phases", {})
        values = {k: phases.get(k, {}).get("ms") if phases.get(k, {}).get("ok") and exit_code == 0 else None for k in ("save", "saveAs")}
        measurements.append({"revision": revision, "repeat": repeat, "exit": exit_code, **values})
        print(values, flush=True)
        (evidence / "revisions-and-samples.json").write_text(json.dumps({"size": size, "commits": commits, "samples": measurements}, indent=2))
        if exit_code or None in values.values():
            lines = out.with_suffix(".log").read_text().splitlines()
            print("\n".join(line for line in lines if "MISLUKT" in line or "Error:" in line), flush=True)
            for error in data.get("results", [{}])[0].get("runs", [{}])[0].get("errors", []):
                print(error, flush=True)
            raise SystemExit(1)

if size == 10000:
    for revision in ("previous", "head"):
        profile_references(revision, path, evidence / f"validator-werk-{revision}.json")

summary = [
    "| Handeling | Base mediaan (ms) | Main mediaan (ms) | Head mediaan (ms) | Head / main |",
    "| --- | ---: | ---: | ---: | ---: |",
]
valid = True
for phase in ("save", "saveAs"):
    samples = [[m[phase] for m in measurements if m["revision"] == revision and m[phase] is not None] for revision in revisions]
    if any(len(s) != repeats for s in samples):
        summary.append(f"| {phase} | {len(samples[0])}/{repeats} | {len(samples[1])}/{repeats} | {len(samples[2])}/{repeats} | onvolledig |")
        valid = False
        continue
    base, main, head = map(statistics.median, samples)
    ratio = head / main
    valid &= ratio <= 1.02
    summary.append(f"| {phase} | {base:.1f} | {main:.1f} | {head:.1f} | {ratio:.4f} |")
with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as out:
    out.write("\n".join(summary) + "\n")
print("\n".join(summary), flush=True)
raise SystemExit(0 if valid else 1)
