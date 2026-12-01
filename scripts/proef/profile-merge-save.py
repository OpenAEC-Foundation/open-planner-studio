import hashlib
import json
import os
import re
import subprocess
from pathlib import Path


size = int(os.environ["TASKS"])
fixture = Path(os.environ["RUNNER_TEMP"]) / "fixture"
evidence = Path("profile-evidence").resolve()
evidence.mkdir()


def insert(file, anchor, value, after=False):
    p = Path(file)
    text = p.read_text()
    if text.count(anchor) != 1:
        raise ValueError(f"{file}: expected one anchor {anchor!r}")
    p.write_text(text.replace(anchor, (anchor + value) if after else (value + anchor), 1))


def stage(file, name, begin, end, include_end=False):
    line = " " * (len(begin) - len(begin.lstrip()))
    insert(file, begin, f"{line}const profile_{name} = performance.now();\n")
    insert(file, end, f"{line}performance.measure('OPS:{name}', {{ start: profile_{name}, end: performance.now() }});\n", include_end)


subprocess.run(
    ["node", "scripts/run-ts.mjs", "scripts/measure-large-plans-data.ts", "--out", str(fixture), "--sizes", str(size), "--repeats", "1"],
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
metadata.write_text(json.dumps(datasets))

merge = "src/services/ifc/foreign/mergeWriter.ts"
stage(merge, "source_scan", "  const index = scanForeignStep(source.bytes);\n  const cls = classify(index);\n",
      "  if (source.opened && sameWrittenPlanning(input, source.opened)) {\n")
stage(merge, "source_equivalence", "  if (source.opened && sameWrittenPlanning(input, source.opened)) {\n",
      "  const writtenAt = new Date();\n")
stage(merge, "source_read", "  const scan = foreignScanFrom(index, cls, source.bytes);\n",
      "  const pristine = await pristineFromScan(scan, source.bytes, (source.opened ?? input).project);\n", True)
stage(merge, "writer_O0", "  const built0 = buildLines(pristine, ",
      "  const departures = departuresOf(index, inD, { stepIds:")
stage(merge, "writer_O1", "  let built = buildLines(form.input, ", "  for (const a of pending) caseAt")
stage(merge, "writer_tokens", "    const written = writeIfcMergeLines(withOrphanRowGuids(input, rowGuid), formPlan, writtenAt);\n",
      "    const lines = written.lines.map(parseLine);\n", True)
stage(merge, "loss_check", "  const { edits, output: checkedLines } = lossCheck(", "  const chosen = built.chosen.filter")
stage(merge, "canonical_groups", "  const read = trees(pristineLines ?? linesFor(pristine));\n", "  const unchanged = (g: string)")
stage(merge, "renumber", "    preserved = preserveAuxiliaryIdentities(lossInput, block, checkedLines?.pairing);\n",
      "    preserved = preserveAuxiliaryIdentities(lossInput, block, checkedLines?.pairing);\n", True)
stage(merge, "serialization", "    const assembled = concatParts(assemble(", "    await precomputeSha256(assembled);\n", True)
stage(merge, "merge_validation", "    actual = validateMergeOutput(index, cls, source.bytes, bytes, ",
      "    if (actual.problems.length)")
stage(merge, "output_read", "    outputScan = foreignScanFrom(actual.index, actual.classification, bytes);\n",
      "    wanted = openMergePlanning(input, 'domein');\n", True)
stage(merge, "reopened_canon", "  if (planningCanon(wanted) !== planningCanon(shown)) {\n", "  const slotProblem =")
stage(merge, "own_output", "  const problem = own ? ownOutputProblem(", "  if (problem) throw new MergeNeedsPhase2Error([{ kind: 'eigen-uitvoer'")
stage(merge, "metadata", "    const writerLines = new Set(outLines.map(", "    return { bytes: actual.bytes, sha256: next.sha256,")

worker = "src/services/ifc/saveWorker/ifcSave.worker.ts"
insert(worker, "  const { response, transfer } = await handleIfcSaveRequest(request);\n", "  performance.mark('OPS:worker_received');\n")
insert(worker, "    post(response, transfer);\n", "    performance.mark('OPS:worker_reply');\n")
transport = "src/services/workerTransport.ts"
insert(transport, "  const onMessage = ({ data }: MessageEvent<TResponse>) => {\n",
       "    if ('result' in data) performance.mark('OPS:main_reply');\n", True)

harness = Path("scripts/measure-large-plans-file.mjs")
insert(harness, "import { statSync } from 'node:fs';\n", """import { appendFileSync, writeFileSync } from 'node:fs';

async function traceSave(page, run) {
  const cdp = await page.context().browser().newBrowserCDPSession();
  const completed = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: { includedCategories: ['blink.user_timing', 'devtools.timeline', 'disabled-by-default-v8.cpu_profiler'] },
  });
  try {
    return await run();
  } finally {
    await cdp.send('Tracing.end');
    const { stream } = await completed;
    const path = process.env.OPS_PROFILE_TRACE;
    writeFileSync(path, '');
    for (;;) {
      const { data, base64Encoded, eof } = await cdp.send('IO.read', { handle: stream });
      appendFileSync(path, base64Encoded ? Buffer.from(data, 'base64') : data);
      if (eof) break;
    }
    await cdp.send('IO.close', { handle: stream });
    await cdp.detach();
  }
}
""", True)
insert(harness, "    if (s.fileHandle?.name !== ds.file", r"""    if (!s.ifcSource?.foreign) throw new Error('Bestand liep buiten de vreemde merge-route');
    const source = new TextDecoder().decode(s.ifcSource.bytes);
    if ((source.match(/^#\d+=IFCRELASSIGNSTORESOURCE\('[^']*',\$,'Meting verwijzingsdoel',/gm) ?? []).length !== ds.foreignLinks) {
      throw new Error('Vreemde verwijzingen ontbreken in de bronbytes');
    }
""")
insert(harness, "    const stream = await original.apply(this, args);\n", "    performance.mark('OPS:file_begin');\n")
insert(harness, "      await close();\n", "      performance.mark('OPS:file_end');\n", True)
insert(harness, "    return post.call(this, message, ...args);\n",
       "    if (message?.job?.kind === 'merge') performance.mark('OPS:main_send');\n")
original = harness.read_text()
start = original.index("      let start = edit;")
end = original.index("      const route = completion.route;", start)
harness.write_text(original[:start] + """      let start = edit;
      const write = async () => {
        if (key) {
          await page.keyboard.press(key);
          start = await page.evaluate(() => window.__nm.input.keydown);
        }
        return completedWrite(page, timeout, target, phase === 'saveAs');
      };
      const completion = phase === 'save' ? await traceSave(page, write) : await write();
""" + original[end:])

subprocess.run(["npx", "--no-install", "vite", "build", "--minify", "false"], check=True)
env = {**os.environ, "OPS_PROFILE_TRACE": str(evidence / "save.trace.json")}
subprocess.run(
    ["node", "scripts/measure-large-plans.mjs", "--sizes", str(size), "--repeats", "1", "--format", "ifc",
     "--model", "none", "--flags", "ifcForeignContent,ifcx", "--dataset-dir", str(fixture), "--dist", "dist",
     "--skip", "interaction,f5,level,autosave,recovery,saveAs", "--step-timeout-s", "160", "--out", str(evidence / "save.json")],
    env=env, check=True,
)
