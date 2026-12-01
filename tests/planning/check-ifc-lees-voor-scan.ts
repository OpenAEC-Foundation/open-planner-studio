import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBrowserStubs, installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { readAhead, readBeforeScan, readFitsScan, readIfcBytesDetailed, type ReadBeforeScan } from '@/services/ifc/foreign/ifcBytesRoute';
import { readerOptions, scanForeign, type ForeignScanResult } from '@/services/ifc/foreign/foreignScan';
import { withScanWorker, type ForeignScanWorker } from '@/services/ifc/foreign/foreignScanRunner';
import type { ForeignScanWorkerResponse } from '@/services/ifc/foreign/foreignScanHandler';
import { readIFCWithXerReconstruction } from '@/services/ifc/ifcReadWithXer';
import { ReaderScanFactsUnknown } from '@/services/ifc/ifcReader';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed++; console.log(`OK  ${name}`); } else { failed++; console.error(`XX  ${name}${detail ? `: ${detail}` : ''}`); }
}

function starvedStartWorker(): ForeignScanWorker {
  const worker: ForeignScanWorker = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate: () => {},
    postMessage: (request: { id: number }) => {
      const send = (data: ForeignScanWorkerResponse | { started: true }) => {
        const listener = worker.onmessage as ((event: MessageEvent<unknown>) => void) | null;
        listener?.({ data } as MessageEvent<unknown>);
      };
      setTimeout(() => send({ started: true }), 25);
      setTimeout(() => send({ id: request.id, step: 'no-model' } as unknown as ForeignScanWorkerResponse), 40);
      const until = Date.now() + 400;
      while (Date.now() < until) continue;
    },
  } as ForeignScanWorker;
  return worker;
}

const route = await withScanWorker({ createWorker: starvedStartWorker, startTimeoutMs: 20 },
  async session => { await session.step(null); return 'worker'; }, () => 'terugval');
check('een start die binnenkomt na 400 ms bezette hoofdthread, bij een starttijd van 20 ms, houdt de Worker', route === 'worker', route);

installBrowserStubs();
const reseed = installDeterminism();

function ifcFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? ifcFiles(path) : name.toLowerCase().endsWith('.ifc') ? [path] : [];
  });
}

const idStem = new RegExp(`${Date.now().toString(36)}[a-z0-9]{4}\\d+`, 'g');
function comparable(value: unknown): string {
  const seen = new Map<string, number>();
  return JSON.stringify(value).replace(idStem, id => {
    if (!seen.has(id)) seen.set(id, seen.size);
    return `id#${seen.get(id)}`;
  });
}
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(x => b.has(x));
const inOrder = (map: Map<string, string[]> | undefined) => comparable([...(map ?? new Map()).entries()]);

function firstDifference(a: unknown, b: unknown, path = ''): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return '';
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const found = firstDifference((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
      if (found) return found;
    }
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 120)} ≠ ${JSON.stringify(b)?.slice(0, 120)}`;
}

async function referenceRead(text: string, scan: ForeignScanResult) {
  const stepIdsOut: Record<string, string> = {};
  const unusedAssignmentKeysOut = new Map<string, string[]>();
  reseed(0x804);
  const result = await readIFCWithXerReconstruction(text, {}, { ...readerOptions(scan), stepIdsOut, unusedAssignmentKeysOut });
  return { result, stepIdsOut, unusedAssignmentKeysOut };
}

async function early(bytes: Uint8Array): Promise<{ text: string; early: ReadBeforeScan | undefined }> {
  const ahead = readAhead(bytes);
  reseed(0x804);
  return { text: ahead.text, early: await readBeforeScan(ahead, {}, {}) };
}

const files = [join(repo, 'public/examples'), join(repo, 'tests')].flatMap(ifcFiles).sort();
let proven = 0, unknown = 0, notScanned = 0;
const mismatches: string[] = [];
for (const path of files) {
  const name = path.slice(repo.length + 1);
  const bytes = new Uint8Array(readFileSync(path));
  const scan = scanForeign(bytes);
  if (!scan.ok) { notScanned++; continue; }
  const { text, early: read } = await early(bytes);
  if (!read) { unknown++; continue; }
  const fromScan = readerOptions(scan);
  if (!sameSet(read.facts.planningTaskStepIds, fromScan.planningTaskStepIds)) mismatches.push(`${name}: planningstaken`);
  if (!sameSet(read.facts.literalStepIds, fromScan.literalStepIds)) mismatches.push(`${name}: letterlijke tekst`);
  if (scan.counts.V === 0) {
    const reference = await referenceRead(text, scan);
    if (comparable(read.result) !== comparable(reference.result)) mismatches.push(`${name}: lezing ${firstDifference(JSON.parse(comparable(read.result)), JSON.parse(comparable(reference.result)))}`);
    if (comparable([read.result, read.stepIdsOut]) !== comparable([reference.result, reference.stepIdsOut])) mismatches.push(`${name}: STEP-ids`);
    if (scan.counts.C + scan.counts.A > 0 && inOrder(read.unusedAssignmentKeysOut) !== inOrder(reference.unusedAssignmentKeysOut)) {
      mismatches.push(`${name}: ongebruikte sleutels`);
    }
    if (!readFitsScan(read, scan, text)) mismatches.push(`${name}: past niet bij de scan`);
  }
  proven++;
}
console.log(`..  ${files.length} IFC-bestanden: ${proven} afgeleid, ${unknown} zonder vooruit lezen, ${notScanned} niet gescand`);
check(`de afgeleide feiten en de lezing vóór de scan zijn gelijk aan die met de scan (${proven} bestanden)`,
  mismatches.length === 0 && proven >= 60, mismatches.join(' | ') || `${proven} bewezen`);

const example = new Uint8Array(readFileSync(join(repo, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
const exampleText = new TextDecoder().decode(example);
const encode = (text: string) => new TextEncoder().encode(text);
const fallbacks: [string, Uint8Array][] = [
  ['een gebouwmodel (grammatica gestopt)', new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/model-ifc4.ifc')))],
  ['een eigen bestand plus model', new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')))],
  ['een mislukte grammatica', encode(exampleText.replace('DATA;', 'DATA;\n#1=IFCX(\'open;'))],
  ['projectgegevens in de instellingen', new Uint8Array(readFileSync(join(repo, 'tests/planning/fixtures/projectnaam-in-settings/03-kantoorgebouw-zuidas.ifc')))],
  ['een eigen applicatie 0.1', encode(exampleText.replace("IFCAPPLICATION(#4,'0.2',", "IFCAPPLICATION(#4,'0.1',"))],
];
for (const [label, bytes] of fallbacks) {
  const { early: read } = await early(bytes);
  check(`geen lezing vóór de scan bij ${label}`, read === undefined);
}
const ownOld = exampleText.replace("IFCAPPLICATION(#4,'0.2',", "IFCAPPLICATION(#4,'0.1',");
const ownOldFacts = await readIFCWithXerReconstruction(ownOld, {}, { scanFactsOut: {} }).then(() => 'gelezen', (error: unknown) => error);
check('de lezer leidt de letterlijke tekst van een eigen 0.1-bestand niet zelf af, ook zonder grammatica',
  ownOldFacts instanceof ReaderScanFactsUnknown, String(ownOldFacts));
const projectData = new TextDecoder().decode(readFileSync(join(repo, 'tests/planning/fixtures/projectnaam-in-settings/03-kantoorgebouw-zuidas.ifc')));
const projectDataFacts = await readIFCWithXerReconstruction(projectData, {}, { scanFactsOut: {} }).then(() => 'gelezen', (error: unknown) => error);
check('de lezer leidt de planningstaken niet zelf af met projectgegevens in de instellingen',
  projectDataFacts instanceof ReaderScanFactsUnknown, String(projectDataFacts));
const budget = readAhead(example);
budget.grammar.releaseInstances();
check('geen lezing vóór de scan zonder vastgelegde instanties (budget op)', await readBeforeScan(budget, {}, {}) === undefined);

const exampleScan = scanForeign(example);
const { early: exampleRead } = await early(example);
if (!exampleScan.ok || !exampleRead) check('het voorbeeld wordt vooruit gelezen', false);
else {
  check('het voorbeeld past bij zijn scan', readFitsScan(exampleRead, exampleScan, exampleText));
  check('een scan met V-delen past niet', !readFitsScan(exampleRead, { ...exampleScan, counts: { ...exampleScan.counts, V: 1 } }, exampleText));
  const fewer = { ...exampleScan, selection: { ...exampleScan.selection, tasks: exampleScan.selection.tasks.slice(1) } };
  check('een scan met een andere selectie van taken past niet', !readFitsScan(exampleRead, fewer, exampleText));
  const literal = new Uint8Array(exampleScan.literal.length).fill(1);
  const other = { ...exampleScan, literal };
  check('andere letterlijke tekst past wel zonder backslash in de tekst', readFitsScan(exampleRead, other, exampleText) === !exampleText.includes('\\'));
  check('andere letterlijke tekst past niet met een backslash in de tekst', !readFitsScan(exampleRead, other, `${exampleText}\\`));
  reseed(0x804);
  const viaRoute = await readIfcBytesDetailed(example, {}, { createWorker: () => null });
  const reference = await referenceRead(exampleText, exampleScan);
  const { ifcSource, ...routeResult } = viaRoute.result;
  check('de route leest vooruit en geeft de lezing met de feiten van de scan', !viaRoute.fallback && !!ifcSource
    && comparable(routeResult) === comparable(reference.result));
}

console.log(`Lezen vóór de scan: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
