import hashlib
import json
import os
import re
import statistics
import subprocess
from pathlib import Path


size = int(os.environ["TASKS"])
fixture = Path(os.environ["MERGE_FIXTURE"])
evidence = Path(os.environ["MERGE_EVIDENCE"])
evidence.mkdir(parents=True, exist_ok=True)


def patch(path, anchor, replacement):
    p = Path(path)
    text = p.read_text()
    if text.count(anchor) != 1:
        raise ValueError(f"{path}: expected one anchor {anchor!r}")
    p.write_text(text.replace(anchor, replacement, 1))


generator = "scripts/measure-large-plans-data.ts"
if size == 30000:
    patch(generator, "  const data = generateBenchmarkProject(size, { seed: SEED });",
          """  const generated = generateBenchmarkProject(size, { seed: SEED });
  const data = {
    ...generated,
    sequences: generated.sequences.filter((_, index) => index % 4 === 0),
    assignments: [],
    tasks: generated.tasks.map(task => ({ ...task, resourceIds: [] })),
  };""")
subprocess.run(
    ["node", "scripts/run-ts.mjs", generator, "--out", str(fixture), "--sizes", str(size), "--repeats", "1"],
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
links = "".join(
    f"#{first+i}=IFCRELASSIGNSTORESOURCE('{first+i:022d}',$,'Meting verwijzingsdoel',$,(#{task}),$,#{resource});\n"
    for i, task in enumerate(ids[::100])
)
at = text.rindex("ENDSEC;")
path.write_text(text[:at] + links + text[at:])
dataset["fileBytes"] = path.stat().st_size
dataset["fileSha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
dataset["foreignLinks"] = len(ids[::100])

harness = "scripts/measure-large-plans-file.mjs"
anchor = "    if (s.fileHandle?.name !== ds.file"
patch(harness, anchor, r"""    if (ds.requireForeign) {
      if (!s.ifcSource?.foreign) throw new Error('Bestand liep buiten de vreemde merge-route');
      const source = new TextDecoder().decode(s.ifcSource.bytes);
      if ((source.match(/^#\d+=IFCRELASSIGNSTORESOURCE\('[^']*',\$,'Meting verwijzingsdoel',/gm) ?? []).length !== ds.foreignLinks) {
        throw new Error('Vreemde verwijzingen ontbreken in de bronbytes');
      }
    } else if (s.ifcSource?.foreign) throw new Error('Onverwachte vreemde merge-route');
""" + anchor)
patch(harness, "getFileHandle('kopie-' + file, { create: true })",
      "getFileHandle(state().writeTarget ?? ('kopie-' + file), { create: true })")
patch(harness, "lastWrite: null, downloadAt: null, permissionTimes:", "lastWrite: null, writeTarget: target, downloadAt: null, permissionTimes:")
anchor = "      if (m.lastWrite?.file === fileName)"
patch(harness, anchor, """      const failure = window.__OPS__?.store.getState().ui.notifications.find(n => n.messageKey === 'notifications.ifcSaveWorkerFailed');
      if (failure) return { error: failure.detail ?? failure.messageKey };
""" + anchor)
patch(harness, "    if (!result.button) return result;", "    if (result.error) throw new Error(result.error);\n    if (!result.button) return result;")
anchor = "      if (key) {\n"
patch(harness, anchor, """      if (phase === 'export') {
        await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
        await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
        const card = page.locator('.backstage-export-card').filter({ has: page.getByRole('heading', { name: 'IFC', exact: true }) });
        await card.click();
        start = await page.evaluate(() => window.__nm.input.pointerdown);
      } else if (key) {
""")
patch(harness, "target, phase === 'saveAs');", "target, phase === 'saveAs' || phase === 'export');")
anchor = "  let recoveryTaskId;\n"
patch(harness, anchor, """  await attempt('export', () => measureWrite('export', 'Meting-Export', null, 'export-' + dataset.file));
""" + anchor)

builds = {"main": "candidate", "parent": "parent", "head": "harness",
          "main-off": "candidate", "head-off": "harness"}
variants = tuple(builds)
orders = [
    variants,
    variants[::-1],
    ("parent", "head-off", "main", "head", "main-off"),
]
commits = {
    v: subprocess.check_output(["git", "-C", "../" + builds[v], "rev-parse", "HEAD"], text=True).strip() for v in variants
}
actions = ("open", "save", "saveAs", "export")
rows = []
for repeat, order in enumerate(orders, 1):
    for variant in order:
        dataset["requireForeign"] = variant in ("main", "parent", "head")
        metadata.write_text(json.dumps(datasets))
        flags = [] if variant.endswith("-off") else ["--flags", "ifcForeignContent,ifcx"]
        out = evidence / f"{repeat}-{variant}.json"
        command = [
            "node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1",
            "--format", "ifc", "--model", "none", *flags, "--dataset-dir", str(fixture),
            "--dist", f"../{builds[variant]}/dist", "--skip", "interaction,f5,level,autosave,recovery",
            "--step-timeout-s", "160", "--out", str(out),
        ]
        print(f"{size} taken, ronde {repeat}, {variant} {commits[variant]}", flush=True)
        with out.with_suffix(".log").open("w") as log:
            status = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT).returncode
        data = json.loads(out.read_text()) if out.exists() else {}
        run = data.get("results", [{}])[0].get("runs", [{}])[0]
        phases = run.get("phases", {})
        values = {a: phases.get(a, {}).get("ms") if phases.get(a, {}).get("ok") else None for a in actions}
        rows.append({"variant": variant, "repeat": repeat, "exit": status, **values})
        print(values, flush=True)
        if status or None in values.values():
            lines = out.with_suffix(".log").read_text().splitlines()
            print("\n".join(line for line in lines if "MISLUKT" in line or "Error:" in line), flush=True)
            print("\n".join(run.get("errors", [])), flush=True)
        (evidence / "samples.json").write_text(json.dumps({"size": size, "commits": commits, "samples": rows}, indent=2))

complete = all(row["exit"] == 0 and all(row[action] is not None for action in actions) for row in rows)
summary = [
    f"## {size} taken",
    "",
    "| Handeling | Main ms | #1549 ms | Head ms | Main uit ms | Head uit ms | Head / main | Head / #1549 | Uit head / main |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
]
for action in actions:
    times = {v: [r[action] for r in rows if r["variant"] == v and r[action] is not None] for v in variants}
    medians = {v: statistics.median(values) for v, values in times.items() if len(values) == len(orders)}
    fields = [f"{medians[v]:.1f}" if v in medians else f"{len(times[v])}/{len(orders)}" for v in variants]
    for head, base in (("head", "main"), ("head", "parent"), ("head-off", "main-off")):
        fields.append(f"{medians[head] / medians[base]:.4f}" if head in medians and base in medians else "—")
    summary.append("| " + " | ".join([action, *fields]) + " |")
output = "\n".join(summary) + "\n"
(evidence / "tabel.md").write_text(output)
print(output, flush=True)
raise SystemExit(0 if complete else 1)
