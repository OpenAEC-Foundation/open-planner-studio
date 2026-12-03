import hashlib
import json
import os
import re
import statistics
import subprocess
from pathlib import Path


size = int(os.environ["TASKS"])
repeats = 10
fixture = Path(os.environ["RUNNER_TEMP"]) / "fixture"
evidence = Path("validator-meting")
evidence.mkdir()
subprocess.run(
    ["node", "scripts/run-ts.mjs", "scripts/measure-large-plans-data.ts",
     "--out", str(fixture), "--sizes", str(size), "--repeats", "1"],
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
source = harness.read_text()


def replace_once(text, before, after):
    assert text.count(before) == 1, before
    return text.replace(before, after)


anchor = "    if (s.fileHandle?.name !== ds.file"
source = replace_once(source, anchor, r"""    if (!s.ifcSource?.foreign) throw new Error('Bestand liep buiten de vreemde merge-route');
    const source = new TextDecoder().decode(s.ifcSource.bytes);
    const foreignLinks = (source.match(/^#\d+=IFCRELASSIGNSTORESOURCE\('[^']*',\$,'Meting verwijzingsdoel',/gm) ?? []).length;
    if (foreignLinks !== ds.foreignLinks) throw new Error('Vreemde verwijzingen ontbreken');
""" + anchor)
anchor = "    return { tasks: s.tasks.length, editedTask: marker"
source = replace_once(source, anchor, "    return { foreignLinks, tasks: s.tasks.length, editedTask: marker")
anchor = "      if (m.lastWrite?.file === fileName)"
source = replace_once(source, anchor, """      const failure = window.__OPS__?.store.getState().ui.notifications.find(n => n.messageKey === 'notifications.ifcSaveWorkerFailed');
      if (failure) return { error: failure.detail ?? failure.messageKey };
""" + anchor)
anchor = "    if (!result.button) return result;"
harness.write_text(replace_once(source, anchor, "    if (result.error) throw new Error(result.error);\n" + anchor))

revisions = ("main", "head")
commits = {r: subprocess.check_output(["git", "-C", "../" + r, "rev-parse", "HEAD"], text=True).strip() for r in revisions}
phases = {"save": "Ctrl+S", "saveAs": "Opslaan als"}
pairs = []
for number in range(1, repeats + 1):
    order = revisions if number % 2 else tuple(reversed(revisions))
    pair = {"number": number, "order": order, "samples": {}}
    pairs.append(pair)
    for revision in order:
        out = evidence / f"{number}-{revision}.json"
        command = [
            "node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
            "--format", "ifc", "--model", "none", "--flags", "ifcForeignContent,ifcx",
            "--dataset-dir", str(fixture), "--dist", f"../{revision}/dist",
            "--skip", "interaction,f5,level,autosave,recovery", "--step-timeout-s", "300", "--out", str(out),
        ]
        print(f"{size} taken, paar {number}/{repeats}, {revision} {commits[revision]}", flush=True)
        with out.with_suffix(".log").open("w") as log:
            exit_code = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT).returncode
        data = json.loads(out.read_text()) if out.exists() else {}
        run = data.get("results", [{}])[0].get("runs", [{}])[0]
        results = run.get("phases", {})
        values = {k: results.get(k, {}).get("ms") if results.get(k, {}).get("ok") and exit_code == 0 else None for k in phases}
        pair["samples"][revision] = {"exit": exit_code, **values}
        print(values, flush=True)
        (evidence / "revisions-and-pairs.json").write_text(json.dumps({"size": size, "commits": commits, "pairs": pairs}, indent=2))
        if exit_code or None in values.values():
            lines = out.with_suffix(".log").read_text().splitlines()
            print("\n".join(line for line in lines if "MISLUKT" in line or "Error:" in line), flush=True)
            print(run.get("errors", []), flush=True)
            raise SystemExit(1)

summary = [
    "| Handeling | Main mediaan (ms) | Head mediaan (ms) | Verhouding medianen | Mediaan gepaarde verhoudingen |",
    "| --- | ---: | ---: | ---: | ---: |",
]
valid = True
for phase, label in phases.items():
    main, head = ([p["samples"][r][phase] for p in pairs] for r in revisions)
    main_median, head_median = statistics.median(main), statistics.median(head)
    ratio = head_median / main_median
    paired = statistics.median(h / m for m, h in zip(main, head, strict=True))
    valid &= max(ratio, paired) <= 1.02
    summary.append(f"| {label} | {main_median:.1f} | {head_median:.1f} | {ratio:.4f} | {paired:.4f} |")
with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as out:
    out.write("\n".join(summary) + "\n")
print("\n".join(summary), flush=True)
raise SystemExit(0 if valid else 1)
