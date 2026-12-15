import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBrowserStubs, installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { retainedPerItem } from './heapVasthouden';
import { IfcForeignOpenError, readAhead, readBeforeScan, readFitsScan, readIfcBytesDetailed, SCAN_WORKER_START_WAIT_MS, type ReadBeforeScan } from '@/services/ifc/foreign/ifcBytesRoute';
import { isDeepStrictEqual } from 'node:util';
import { readerOptions, scanForeign, scanForeignToOpenLiterally, type ForeignScanResult } from '@/services/ifc/foreign/foreignScan';
import { lexedStepTextCoding, likelyStepTextCoding, textCodingLexPasses } from '@/services/ifc/stepTextCoding';
import type { IfcSourceSettlement, PendingIfcSource } from '@/services/importTypes';
import { withScanWorker, type ForeignScanWorker } from '@/services/ifc/foreign/foreignScanRunner';
import { createForeignScanHandler, type ForeignScanWorkerRequest, type ForeignScanWorkerResponse } from '@/services/ifc/foreign/foreignScanHandler';
import { readIFCWithXerReconstruction } from '@/services/ifc/ifcReadWithXer';
import { ReaderScanFactsUnknown, type StepIdsOut } from '@/services/ifc/ifcReader';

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

function countingWorker(requests: string[]): () => ForeignScanWorker {
  return () => {
    const worker = {
      onmessage: null, onerror: null, onmessageerror: null,
      terminate: () => {},
      postMessage: (request: ForeignScanWorkerRequest) => {
        if ('bytes' in request) requests.push(request.literal ? 'letterlijk' : 'gewoon');
        const answer = (response: ForeignScanWorkerResponse) => setTimeout(() => {
          (worker.onmessage as ((event: MessageEvent<unknown>) => void) | null)?.({ data: response } as MessageEvent<unknown>);
        }, 0);
        createForeignScanHandler(answer)(structuredClone(request));
      },
    } as ForeignScanWorker;
    return worker;
  };
}

const route = await withScanWorker({ createWorker: starvedStartWorker, startTimeoutMs: 20 },
  async session => { await session.step(null); return 'worker'; }, () => 'terugval');
check('een start die binnenkomt na 400 ms bezette hoofdthread, bij een starttijd van 20 ms, houdt de Worker', route === 'worker', route);

const events: string[] = [];
interface ScriptedWorker extends ForeignScanWorker { requests: number }
function scriptedWorker(runsAfterMs: number | null): ScriptedWorker {
  const worker = {
    onmessage: null, onerror: null, onmessageerror: null, requests: 0,
    terminate: () => {},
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
  const stepIdsOut: StepIdsOut = {};
  const unusedAssignmentKeysOut = new Map<string, string[]>();
  reseed(0x804);
  const result = await readIFCWithXerReconstruction(text, {}, { ...readerOptions(scan), stepIdsOut, unusedAssignmentKeysOut });
  return { result, stepIds: stepIdsOut.read?.(), unusedAssignmentKeysOut };
}

async function early(bytes: Uint8Array): Promise<{ text: string; early: ReadBeforeScan | undefined }> {
  const ahead = readAhead(bytes);
  reseed(0x804);
  return { text: ahead.text, early: await readBeforeScan(ahead, {}, {}) };
}

async function deferredAgainstWaiting(bytes: Uint8Array): Promise<string> {
  reseed(0x804);
  const waiting = await readIfcBytesDetailed(bytes, {}, { createWorker: () => null }).catch((error: unknown) => error);
  reseed(0x804);
  const deferred = await readIfcBytesDetailed(bytes, {}, { createWorker: () => null, deferScan: true });
  const { pendingIfcSource, ...shown } = deferred.result;
  if (!pendingIfcSource && lexedStepTextCoding(bytes) === 'ops-0.1') {
    literalWaits++;
    if (!('result' in (waiting as object))) return `de wachtende route faalt: ${String(waiting)}`;
    const { ifcSource: waitedSource, ...waited } = (waiting as Awaited<ReturnType<typeof readIfcBytesDetailed>>).result;
    const { ifcSource: shownSource, ...opened } = shown;
    if (comparable(opened) !== comparable(waited)) return `andere lezing ${firstDifference(JSON.parse(comparable(opened)), JSON.parse(comparable(waited)))}`;
    return isDeepStrictEqual(shownSource, waitedSource) ? '' : 'andere bron dan de wachtende route';
  }
  if (!pendingIfcSource) return 'opent niet vóór de scan';
  if (deferred.result.ifcSource) return 'heeft al een bron vóór de scan';
  reseed(0x804);
  const settled = await pendingIfcSource.settle();
  if (waiting instanceof IfcForeignOpenError) return settled.kind === 'refused' && settled.error instanceof IfcForeignOpenError ? '' : 'de wachtende route weigert, de uitgestelde niet';
  if (!('result' in (waiting as object))) return `de wachtende route faalt: ${String(waiting)}`;
  const { ifcSource, ...read } = (waiting as Awaited<ReturnType<typeof readIfcBytesDetailed>>).result;
  if (settled.kind === 'reread') {
    rereads++;
    const { ifcSource: reread, ...again } = settled.result;
    if (comparable(again) !== comparable(read)) return `andere herlezing ${firstDifference(JSON.parse(comparable(again)), JSON.parse(comparable(read)))}`;
    return isDeepStrictEqual(reread, ifcSource) ? '' : 'andere bron na de herlezing';
  }
  if (comparable(shown) !== comparable(read)) return `andere lezing ${firstDifference(JSON.parse(comparable(shown)), JSON.parse(comparable(read)))}`;
  if (settled.kind !== 'ready') return `uitgesteld geweigerd: ${String(settled.error)}`;
  return isDeepStrictEqual(settled.source ?? undefined, ifcSource) ? '' : 'andere bron na de scan';
}
let rereads = 0;
let literalWaits = 0;

const deferralMismatches: string[] = [];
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
  const facts = read.facts();
  if (!sameSet(facts.planningTaskStepIds, fromScan.planningTaskStepIds)) mismatches.push(`${name}: planningstaken`);
  if (scan.counts.V === 0) {
    const reference = await referenceRead(text, scan);
    if (comparable(read.result) !== comparable(reference.result)) mismatches.push(`${name}: lezing ${firstDifference(JSON.parse(comparable(read.result)), JSON.parse(comparable(reference.result)))}`);
    if (comparable([read.result, read.stepIds()]) !== comparable([reference.result, reference.stepIds])) mismatches.push(`${name}: STEP-ids`);
    if (scan.counts.C + scan.counts.A > 0 && inOrder(read.unusedAssignmentKeysOut) !== inOrder(reference.unusedAssignmentKeysOut)) {
      mismatches.push(`${name}: ongebruikte sleutels`);
    }
    if (!readFitsScan(read, scan)) mismatches.push(`${name}: past niet bij de scan`);
  }
  const deferral = await deferredAgainstWaiting(bytes);
  if (deferral) deferralMismatches.push(`${name}: ${deferral}`);
  proven++;
}
console.log(`..  ${files.length} IFC-bestanden: ${proven} afgeleid, ${unknown} zonder vooruit lezen, ${notScanned} niet gescand, ${rereads} na de scan opnieuw gelezen`);
check(`de afgeleide feiten en de lezing vóór de scan zijn gelijk aan die met de scan (${proven} bestanden)`,
  mismatches.length === 0 && proven >= 60, mismatches.join(' | ') || `${proven} bewezen`);
check(`openen zonder op de scan te wachten geeft dezelfde lezing en na de scan dezelfde bron of weigering (${proven} bestanden)`,
  deferralMismatches.length === 0 && proven >= 60, deferralMismatches.join(' | '));
check(`een 0.1-bestand leest vooruit en wacht bij uitgesteld openen toch op de scan, met de lezing en bron van de wachtende route (${literalWaits} bestanden)`,
  deferralMismatches.length === 0 && literalWaits >= 10, `${literalWaits} bestanden`);

const example = new Uint8Array(readFileSync(join(repo, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
const exampleText = new TextDecoder().decode(example);
const encode = (text: string) => new TextEncoder().encode(text);
{
  const loose = encode(exampleText.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `#90001=IFCPROPERTYSINGLEVALUE('Author',$,IFCLABEL('Alternate author'),$);
#90002=IFCPROPERTYSET('0Losse0instellingen0000',$,'OPS_ProjectSettings',$,(#90001));
ENDSEC;
END-ISO-10303-21;
`));
  rereads = 0;
  const difference = await deferredAgainstWaiting(loose);
  reseed(0x804);
  const waiting = await readIfcBytesDetailed(loose, {}, { createWorker: () => null });
  check('een losse OPS_ProjectSettings die de scan weglaat: na de scan dezelfde lezing en bron als de wachtende route',
    difference === '' && rereads === 1 && waiting.result.project.author !== 'Alternate author', `${difference}, ${rereads} herlezingen, ${waiting.result.project.author}`);
}
const fallbacks: [string, Uint8Array][] = [
  ['een gebouwmodel (grammatica gestopt)', new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/model-ifc4.ifc')))],
  ['een eigen bestand plus model', new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')))],
  ['een mislukte grammatica', encode(exampleText.replace('DATA;', 'DATA;\n#1=IFCX(\'open;'))],
  ['projectgegevens in de instellingen', new Uint8Array(readFileSync(join(repo, 'tests/planning/fixtures/projectnaam-in-settings/03-kantoorgebouw-zuidas.ifc')))],
  ['een gemengd 0.1-bestand', encode(exampleText.replace("IFCAPPLICATION(#4,'0.2',", "IFCAPPLICATION(#4,'0.1',")
    .replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, "#90003=IFCAPPLICATION(#4,'2026','Revit','REVIT');\nENDSEC;\nEND-ISO-10303-21;\n"))],
];
for (const [label, bytes] of fallbacks) {
  const { early: read } = await early(bytes);
  check(`geen lezing vóór de scan bij ${label}`, read === undefined);
}
const ownOld = exampleText.replace("IFCAPPLICATION(#4,'0.2',", "IFCAPPLICATION(#4,'0.1',")
  .replace("'Set up site'", "'Pad C:\\map\\bestand'");
{
  const bytes = encode(ownOld);
  const factsOut: { value?: () => { planningTaskStepIds: ReadonlySet<string> } } = {};
  await readIFCWithXerReconstruction(ownOld, {}, { scanFactsOut: factsOut });
  const literalScan = scanForeignToOpenLiterally(bytes);
  check('de lezer leidt de planningstaken van een eigen 0.1-bestand zelf af, gelijk aan de letterlijke scan',
    lexedStepTextCoding(bytes) === 'ops-0.1' && literalScan.ok && !!factsOut.value
      && sameSet(factsOut.value().planningTaskStepIds, readerOptions(literalScan).planningTaskStepIds));
  const { early: ownEarly } = await early(bytes);
  check('een eigen 0.1-bestand leest vooruit', ownEarly !== undefined);
  for (const [label, file] of [['puur', bytes], ['gemengd', fallbacks[fallbacks.length - 1][1]]] as const) {
    const requests: string[] = [];
    const passes = textCodingLexPasses.count;
    reseed(0x804);
    const opened = await readIfcBytesDetailed(file, {}, { createWorker: countingWorker(requests), deferScan: true });
    const scans = label === 'puur' ? 'letterlijk' : 'gewoon';
    check(`een ${label} 0.1-bestand opent met één scan (${scans}), zonder lex vooraf en met een bron`,
      requests.join() === scans && textCodingLexPasses.count === passes && !!opened.result.ifcSource && !opened.result.pendingIfcSource,
      `${requests.join()} lex=${textCodingLexPasses.count - passes} bron=${!!opened.result.ifcSource}`);
  }
  const foreignOld = encode(ownOld.replace("'Pad C:\\map\\bestand'", "'\\\\server\\map'")
    .replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, "#90004=IFCPERSON($,'Vreemd',$,$,$,$,$,$);\nENDSEC;\nEND-ISO-10303-21;\n"));
  const foreignScan = scanForeignToOpenLiterally(foreignOld);
  const requests: string[] = [];
  reseed(0x804);
  const opened = await readIfcBytesDetailed(foreignOld, {}, { createWorker: countingWorker(requests), deferScan: true });
  const names = opened.result.tasks.map(task => task.name);
  check('een 0.1-bestand met een vreemd deel in de letterlijke lezing: een tweede, gewone scan en de gemengde lezing',
    lexedStepTextCoding(foreignOld) === 'ops-0.1' && foreignScan.ok && foreignScan.counts.C + foreignScan.counts.A + foreignScan.counts.V > 0
      && requests.join() === 'letterlijk,gewoon' && opened.result.ifcSource?.foreign === true && names.includes('\\server\\map'),
    `${requests.join()} vreemd=${opened.result.ifcSource?.foreign} namen=${names.filter(name => name.includes('server')).join()}`);
}
const projectData = new TextDecoder().decode(readFileSync(join(repo, 'tests/planning/fixtures/projectnaam-in-settings/03-kantoorgebouw-zuidas.ifc')));
const projectDataFacts = await readIFCWithXerReconstruction(projectData, {}, { scanFactsOut: {} }).then(() => 'gelezen', (error: unknown) => error);
check('de lezer leidt de planningstaken niet zelf af met projectgegevens in de instellingen',
  projectDataFacts instanceof ReaderScanFactsUnknown, String(projectDataFacts));
{
  const Decoder = globalThis.TextDecoder;
  let strict = 0;
  globalThis.TextDecoder = class extends Decoder {
    constructor(label?: string, options?: TextDecoderOptions) { super(label, options); if (options?.fatal) strict++; }
  } as typeof TextDecoder;
  const strictAfter = (bytes: Uint8Array) => {
    strict = 0;
    const ahead = readAhead(bytes);
    const atRead = strict;
    return { atRead, utf8: ahead.utf8, asked: strict };
  };
  const at = exampleText.indexOf("'", exampleText.indexOf('IFCPROJECT')) + 1;
  const invalid = new Uint8Array([...encode(exampleText.slice(0, at)), 0xff, ...encode(exampleText.slice(at))]);
  const replacement = encode(`${exampleText.slice(0, at)}\uFFFD${exampleText.slice(at)}`);
  const plain = strictAfter(example), broken = strictAfter(invalid), literal = strictAfter(replacement);
  globalThis.TextDecoder = Decoder;
  check('vooruit lezen decodeert niet strikt; zonder U+FFFD in de tekst is UTF-8 zonder strikte decodering bewezen',
    plain.atRead === 0 && plain.utf8 && plain.asked === 0, JSON.stringify(plain));
  check('ongeldige UTF-8 blijkt pas bij de vraag, met één strikte decodering', broken.atRead === 0 && !broken.utf8 && broken.asked === 1, JSON.stringify(broken));
  check('een geldig geschreven U+FFFD blijft geldige UTF-8', literal.atRead === 0 && literal.utf8 && literal.asked === 1, JSON.stringify(literal));
}
{
  const order: string[] = [];
  const subtle = globalThis.crypto.subtle;
  const digest = subtle.digest.bind(subtle);
  const Decoder = globalThis.TextDecoder;
  Object.defineProperty(subtle, 'digest', { configurable: true, value: (...args: Parameters<SubtleCrypto['digest']>) => { order.push('hash'); return digest(...args); } });
  globalThis.TextDecoder = class extends Decoder {
    override decode(...args: Parameters<TextDecoder['decode']>) { order.push('decodeert'); return super.decode(...args); }
  } as typeof TextDecoder;
  const deferred = await readIfcBytesDetailed(example.slice(), {}, { createWorker: () => null, deferScan: true });
  globalThis.TextDecoder = Decoder;
  Reflect.deleteProperty(subtle, 'digest');
  check('uitgesteld openen hasht de bytes niet vóór de eerste paint', !order.includes('hash') && order.includes('decodeert')
    && !!deferred.result.pendingIfcSource, order.join(', '));
}
const budget = readAhead(example);
budget.grammar.releaseInstances();
check('geen lezing vóór de scan zonder vastgelegde instanties (budget op)', await readBeforeScan(budget, {}, {}) === undefined);

const exampleScan = scanForeign(example);
const { early: exampleRead } = await early(example);
if (!exampleScan.ok || !exampleRead) check('het voorbeeld wordt vooruit gelezen', false);
else {
  check('het voorbeeld past bij zijn scan', readFitsScan(exampleRead, exampleScan));
  check('een scan met V-delen past niet', !readFitsScan(exampleRead, { ...exampleScan, counts: { ...exampleScan.counts, V: 1 } }));
  const fewer = { ...exampleScan, selection: { ...exampleScan.selection, tasks: exampleScan.selection.tasks.slice(1) } };
  check('een scan met een andere selectie van taken past niet', !readFitsScan(exampleRead, fewer));
  const shifted = encode(exampleText.replace("'Set up site'", "'Pad C:\\S\\'"));
  const shiftedText = new TextDecoder().decode(shifted);
  const { early: shiftedEarly } = await early(shifted);
  const shiftedScan = scanForeign(shifted);
  reseed(0x804);
  const shiftedDeferred = await readIfcBytesDetailed(shifted, {}, { createWorker: () => null, deferScan: true });
  const shiftedReference = shiftedScan.ok ? await referenceRead(shiftedText, shiftedScan) : undefined;
  const { ifcSource: shiftedSource, pendingIfcSource: shiftedPending, ...shiftedResult } = shiftedDeferred.result;
  const shiftedAhead = readAhead(shifted);
  check('met een verschoven apostrof faalt de grammatica van het vooruit lezen op de gewone tekstgrenzen', shiftedAhead.grammar.state === 'failed', shiftedAhead.grammar.state);
  check('met een verschoven apostrof leest de lezer niet vooruit en opent de route via de scan, ook als ze de scan niet hoeft af te wachten',
    shiftedText !== exampleText && shiftedEarly === undefined && !shiftedDeferred.fallback && !!shiftedSource && shiftedPending === undefined
      && !!shiftedReference && comparable(shiftedResult) === comparable(shiftedReference.result),
    `vooruit=${shiftedEarly !== undefined} bron=${!!shiftedSource} wachtend=${!!shiftedPending}`);
  reseed(0x804);
  const viaRoute = await readIfcBytesDetailed(example, {}, { createWorker: () => null });
  const reference = await referenceRead(exampleText, exampleScan);
  const { ifcSource, ...routeResult } = viaRoute.result;
  check('de route leest vooruit en geeft de lezing met de feiten van de scan', !viaRoute.fallback && !!ifcSource
    && comparable(routeResult) === comparable(reference.result));
}

function countedBytes(bytes: Uint8Array): { readonly bytes: Uint8Array; readonly positions: () => number } {
  let positions = 0;
  const searched = (from: number | undefined, found: number) => {
    const start = from === undefined ? 0 : from < 0 ? Math.max(0, bytes.length + from) : from;
    positions += Math.max(0, (found < 0 ? bytes.length : found + 1) - start);
  };
  const counted = new Proxy(bytes, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) {
        positions++;
        return target[Number(key)];
      }
      if (key === 'indexOf' || key === 'includes') {
        return (value: number, from?: number) => {
          const found = target.indexOf(value, from);
          searched(from, found);
          return key === 'indexOf' ? found : found >= 0;
        };
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { bytes: counted, positions: () => positions };
}

{
  const counted = countedBytes(example);
  const coding = likelyStepTextCoding(counted.bytes);
  check('openen zoekt de tekstcodering in de bytes zonder elke bytepositie te bekijken', coding === likelyStepTextCoding(example)
    && counted.positions() > 0 && counted.positions() < example.byteLength / 4,
    `${counted.positions()} bekeken posities in ${example.byteLength} bytes`);
  const opened = await readIfcBytesDetailed(example.slice(), {}, { createWorker: () => null, deferScan: true });
  opened.result.pendingIfcSource?.release();
  check('openen leest dit voorbeeld vooruit, langs de gemeten zoektocht', !!opened.result.pendingIfcSource);
}

async function settledOrThrown(source: PendingIfcSource): Promise<IfcSourceSettlement | string> {
  try {
    return await source.settle();
  } catch (error) {
    return `gooit ${String(error)}`;
  }
}

{
  const open = async () => (await readIfcBytesDetailed(example.slice(), {}, { createWorker: () => null, deferScan: true })).result.pendingIfcSource;
  const early = await open();
  early?.release();
  const beforeSettle = early ? await settledOrThrown(early) : 'zonder bron';
  const late = await open();
  const first = late ? await settledOrThrown(late) : 'zonder bron';
  late?.release();
  const afterSettle = late ? await settledOrThrown(late) : 'zonder bron';
  const describe = (found: IfcSourceSettlement | string) => (typeof found === 'string' ? found
    : found.kind === 'refused' ? `geweigerd: ${String(found.error)}` : found.kind);
  check('een wachtende bron die is vrijgegeven, rondt af als geweigerd, of ze nu vóór of na het afronden werd vrijgegeven',
    typeof first === 'object' && first.kind === 'ready'
      && typeof beforeSettle === 'object' && beforeSettle.kind === 'refused'
      && describe(beforeSettle) === describe(afterSettle),
    `eerst ${describe(first)}, vrijgegeven vóór ${describe(beforeSettle)}, na ${describe(afterSettle)}`);
}

const showcase = new Uint8Array(readFileSync(join(repo, 'public/examples/showcase-appartementencomplex.ifc')));
const showcaseText = new TextDecoder().decode(showcase);
{
  const facts = await retainedPerItem(async () => {
    const out: { value?: () => never } = {};
    await readIFCWithXerReconstruction(showcaseText, {}, { scanFactsOut: out });
    return out;
  }, out => typeof out.value === 'function');
  check('de uitgestelde scanfeiten houden hooguit de leestekst vast, niet de entiteiten van de lezing', facts.ready && facts.retained < showcase.byteLength,
    `${Math.round(facts.retained)} bytes per lezing vastgehouden bij een bestand van ${showcase.byteLength} bytes`);
}
{
  const sources = await retainedPerItem(async () => {
    const source = (await readIfcBytesDetailed(showcase, {}, { createWorker: () => null, deferScan: true })).result.pendingIfcSource;
    const kind = source ? (await source.settle()).kind : 'zonder bron';
    source?.release();
    return { source, kind };
  }, ({ source, kind }) => source !== undefined && kind === 'ready');
  check('een afgeronde en vrijgegeven wachtende bron houdt de vroege lezing, tekst en scan niet vast', sources.ready && sources.retained < showcase.byteLength / 4,
    `${Math.round(sources.retained)} bytes per bron vastgehouden bij een bestand van ${showcase.byteLength} bytes`);
}

console.log(`Lezen vóór de scan: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
