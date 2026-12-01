import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBrowserStubs, installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { readAhead, readBeforeScan, readFitsScan, readIfcBytesDetailed, SCAN_WORKER_START_WAIT_MS, type ReadBeforeScan } from '@/services/ifc/foreign/ifcBytesRoute';
import { readerOptions, scanForeign, type ForeignScanResult } from '@/services/ifc/foreign/foreignScan';
import { runForeignScan, warmScanWorkerWhileChoosing, withScanWorker, type ForeignScanWorker } from '@/services/ifc/foreign/foreignScanRunner';
import { createForeignScanHandler, type ForeignScanWorkerRequest, type ForeignScanWorkerResponse } from '@/services/ifc/foreign/foreignScanHandler';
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

const events: string[] = [];
interface ScriptedWorker extends ForeignScanWorker { requests: number; terminated: boolean }
function scriptedWorker(runsAfterMs: number | null): ScriptedWorker {
  const worker = {
    onmessage: null, onerror: null, onmessageerror: null, requests: 0, terminated: false,
    terminate: () => { worker.terminated = true; },
    postMessage: (request: ForeignScanWorkerRequest) => {
      worker.requests++;
      if (runsAfterMs === null) return;
      setTimeout(() => handle(request), runsAfterMs);
    },
  } as unknown as ScriptedWorker;
  const handle = createForeignScanHandler(response => {
    if ('started' in response) events.push('worker draait');
    const listener = worker.onmessage as ((event: MessageEvent<unknown>) => void) | null;
    listener?.({ data: response } as MessageEvent<unknown>);
  });
  return worker;
}
const RealDecoder = globalThis.TextDecoder;
globalThis.TextDecoder = class extends RealDecoder {
  override decode(...args: Parameters<TextDecoder['decode']>) { events.push('hoofdthread decodeert'); return super.decode(...args); }
} as typeof TextDecoder;
const smallIfc = new Uint8Array(readFileSync(join(repo, 'public/examples/03-kantoorgebouw-zuidas.ifc')));

const warm = scriptedWorker(0);
const releaseTaken = warmScanWorkerWhileChoosing(() => warm);
const warmScan = await runForeignScan(smallIfc);
releaseTaken();
check('een scan neemt de alvast gestarte Worker over', warm.requests === 1 && warmScan.ok, `${warm.requests} verzoeken`);
const unused = scriptedWorker(0);
warmScanWorkerWhileChoosing(() => unused)();
const afterUnused = await runForeignScan(smallIfc, { createWorker: () => null });
check('een niet gebruikte alvast gestarte Worker stopt bij het vrijgeven en wordt niet meer genomen',
  unused.terminated && unused.requests === 0 && afterUnused.ok);
const broken = scriptedWorker(0);
warmScanWorkerWhileChoosing(() => broken);
broken.onerror?.call(broken as unknown as Worker, { preventDefault: () => {} } as ErrorEvent);
const afterBroken = await runForeignScan(smallIfc);
check('een alvast gestarte Worker die niet laadt, stopt en wordt niet genomen', broken.terminated && broken.requests === 0 && afterBroken.ok);

events.length = 0;
await readIfcBytesDetailed(smallIfc, {}, { createWorker: () => scriptedWorker(15) });
const started = events.indexOf('worker draait'), decoded = events.indexOf('hoofdthread decodeert');
check('de route leest pas als de Worker draait', started >= 0 && started < decoded, events.slice(0, 3).join(', '));
events.length = 0;
const neverStarts = scriptedWorker(null);
const waitedFrom = Date.now();
const withoutStart = readIfcBytesDetailed(smallIfc, {}, { createWorker: () => neverStarts, startTimeoutMs: 60_000 });
let stuck: ReturnType<typeof setTimeout> | undefined;
const notStarted = await Promise.race([
  withoutStart.then(() => 'klaar'),
  new Promise<string>(resolve => { stuck = setTimeout(() => resolve('na 5 s nog niet gelezen'), 5_000); }),
  new Promise<string>(resolve => {
    const look = setInterval(() => {
      if (!events.includes('hoofdthread decodeert')) return;
      clearInterval(look);
      resolve(`gelezen na ${Date.now() - waitedFrom} ms`);
    }, 5);
  }),
]);
const waitedMs = Date.now() - waitedFrom;
clearTimeout(stuck);
neverStarts.onerror?.call(neverStarts as unknown as Worker, { preventDefault: () => {}, message: 'stop' } as ErrorEvent);
const readWithoutStart = await withoutStart;
check('zonder start rekent de route de scan daarna zelf en opent het bestand', !readWithoutStart.fallback && !!readWithoutStart.result.ifcSource);
check(`zonder start leest de route na hoogstens ${SCAN_WORKER_START_WAIT_MS} ms wachten toch`,
  notStarted.startsWith('gelezen') && waitedMs >= SCAN_WORKER_START_WAIT_MS - 5 && waitedMs < SCAN_WORKER_START_WAIT_MS + 2_000, `${notStarted}, ${waitedMs} ms`);
globalThis.TextDecoder = RealDecoder;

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

const { createAppStoreContext } = await import('@/state/appStoreFactory');
const g = globalThis as unknown as { window: { showOpenFilePicker?: () => Promise<unknown> }; Worker?: unknown };
const created: ScriptedWorker[] = [];
g.Worker = function ScriptedWorkerConstructor() {
  const worker = scriptedWorker(0);
  created.push(worker);
  events.push('Worker gemaakt');
  return worker;
};
const pickedFile = new File([example], '03-kantoorgebouw-zuidas.ifc');
const handle = { kind: 'file', name: pickedFile.name, getFile: async () => pickedFile };
events.length = 0;
g.window.showOpenFilePicker = async () => { events.push('bestand gekozen'); return [handle]; };
const app = createAppStoreContext();
app.store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
await app.store.getState().openFile({});
check('Openen met de schakelaar start de Worker vóór de bestandskeuze en de scan gebruikt hem',
  events.indexOf('Worker gemaakt') === 0 && events.indexOf('bestand gekozen') === 1 && created.length === 1 && created[0].requests === 1
    && !!app.store.getState().ifcSource && app.store.getState().tasks.length > 0, `${events.slice(0, 3).join(', ')}; ${created.length} Workers`);
created.length = 0;
g.window.showOpenFilePicker = async () => { throw new DOMException('geannuleerd', 'AbortError'); };
await app.store.getState().openFile({});
check('een geannuleerde bestandskeuze stopt de alvast gestarte Worker', created.length === 1 && created[0].terminated && created[0].requests === 0);
created.length = 0;
const withoutFlag = createAppStoreContext();
await withoutFlag.store.getState().openFile({});
check('zonder de schakelaar start Openen geen Worker', created.length === 0);
delete g.Worker;
delete g.window.showOpenFilePicker;

console.log(`Lezen vóór de scan: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
