import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { castDraft, current, isDraft, produce } from 'immer';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { readIFC, stepTextReadings } from '@/services/ifc/ifcReader';
import {
  carriedJsonArgs, carriedJsonDependencies, generatedJsonArgs, survivingUnreadableJsonWith, withRegeneratedJson, writeIFC,
  type WriteIFCInput,
} from '@/services/ifc/ifcWriter';
import { PROP, PSET } from '@/services/ifc/ifcPsets';
import { EXACT_FLOAT_PROP } from '@/services/ifc/dayMeasureIo';
import { jsonValueEnd, jsonValueEnds, jsonValueScan } from '@/services/ifc/jsonMembers';
import { STRUCTURE_KEYS, stepJsonReading } from '@/services/ifc/stepJsonMembers';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import type { CarriedOpsJson, UnreadableOpsJson } from '@/services/importTypes';
import type { AppState } from '@/state/appStore';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { draftValue } from '@/state/immerDraft';
import { markSupersededJson, primeSupersededJson } from '@/state/supersededJson';
import type { Task } from '@/types/task';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
let seed = 4242;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
const TEXTS = ['C:\\map\\', 'Pad C:\\S\\', 'a"b', "O'Neil", 'caf\u00e9', '\\X\\E9', 'gewoon', '', 'x\\'];
const text = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(TEXTS)).join(' ');
let checks = 0;
const failures: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  try { assert.deepEqual(got, want); } catch { failures.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`); }
};

const value = (pset: string, name: string, owners: string[]): CarriedOpsJson => ({ owners, pset, name, args: [], followedBy: [] });

const BASES = ['tests/planning/fixtures/h7-kalender-oude-writer.ifc', 'tests/planning/fixtures/werkdag-einde-main-bibliotheek.ifc',
  'tests/planning/fixtures/ifc-arity-oude-writer.ifc', 'public/examples/showcase-verbouwing-eengezinswoning.ifc'];
let targeted = 0;
for (const file of BASES) {
  const base = readIFC(readFileSync(join(root, file), 'utf8')) as unknown as WriteIFCInput;
  for (let round = 0; round < 12; round++) {
    const origin = () => (random() < 0.6 ? { companyId: text(), libraryItemId: text(), poolVersion: Math.floor(random() * 9), ...(random() < 0.5 ? { syncedHash: text() } : {}) } : undefined);
    const tasks: Task[] = base.tasks.map(task => ({
      ...task,
      notes: random() < 0.4 ? Array.from({ length: Math.floor(random() * 3) }, (_, k) => ({ id: `n${k}`, text: text(), done: random() < 0.5 })) : undefined,
      externalLinks: random() < 0.3 ? [{
        id: 'l1', direction: 'predecessor', relType: 'FS', anchorDate: '2026-01-05T08:00:00', sourceMissing: random() < 0.5,
        sourceRef: { projectId: text(), taskId: text(), taskName: text(), filePath: text() },
      }] : undefined,
    }));
    const resources = base.resources.map(resource => ({ ...resource, libraryOrigin: origin() }));
    const calendar = { ...base.calendar, libraryOrigin: origin() };
    const resourceCalendars = (base.resourceCalendars ?? []).map(cal => ({ ...cal, libraryOrigin: origin() }));
    if (round % 4 === 3 && resources.length > 1) resources.push({ ...resources[0] });
    if (round % 4 === 2 && resourceCalendars.length > 0) resourceCalendars.push({ ...resourceCalendars[0], libraryOrigin: origin() });
    if (round % 3 === 1) resourceCalendars.unshift({ ...calendar, libraryOrigin: origin() });
    const activityCodeTypes = random() < 0.7 ? [{ id: 'act-0', name: text(), values: [{ id: 'v0', code: text(), description: text(), color: '#aabbcc' }] }] : [];
    const customFieldDefs = random() < 0.7 ? [{ id: 'cfd-0', name: text(), type: 'text' as const }] : [];
    const input: WriteIFCInput = { ...base, tasks, resources, calendar, resourceCalendars, activityCodeTypes, customFieldDefs };
    const full = generatedJsonArgs(input);
    const fast = carriedJsonArgs(input, () => input);
    const missing = 'ontbreekt';
    const values = [
      value(PSET.StructureMeta, PROP.StructureMeta.structure, [`proj:${input.project.id}`]),
      value(PSET.Library, PROP.Library.pool, [`proj:${input.project.id}`]),
      value(PSET.TaskNotes, PROP.TaskNotes.Notes, [...tasks.map(task => `task:${task.id}`), `task:${missing}`]),
      value(PSET.ExternalLink, PROP.ExternalLink.Links, tasks.filter(() => random() < 0.5).map(task => `task:${task.id}`)),
      value(PSET.Calendar, PROP.Calendar.LibraryOrigin, [`cal:${calendar.id}`, ...resourceCalendars.map(cal => `cal:${cal.id}`), `cal:${missing}`]),
      value(PSET.Resource, PROP.Resource.LibraryOrigin, [...resources.map(resource => `res:${resource.id}`), `res:${missing}`]),
    ];
    for (const carried of values) {
      if (carriedJsonDependencies(carried, input)) targeted++;
      eq(`${file} ronde ${round}: ${carried.pset}.${carried.name} gericht gelijk aan de volledige writer`, fast(carried), full(carried));
    }
  }
}
eq('de gerichte weg draait voor de meeste waarden', targeted > BASES.length * 12 * 4, true);

const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};
const OPS_APP = /IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/;
const JSON_PROPS = /(IFCPROPERTYSINGLEVALUE\('(?:structure|Notes|Links|LibraryOrigin)',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/g;
const mixed01 = (content: string) => withLines(content
  .replace(JSON_PROPS, (_, open: string, body: string, close: string) => open + decodeStepText(unescapeStepQuotes(body)).replace(/'/g, "''") + close)
  .replace(OPS_APP, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`),
["#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);

type Opened = Awaited<ReturnType<typeof openInStore>>;
const marks = (entries: readonly UnreadableOpsJson[] | null | undefined) =>
  entries?.flatMap(entry => entry.values.map(v => `${v.pset}.${v.name}:${v.owners.join('|')}:${v.superseded ? 'vervangen' : 'gedragen'}`)) ?? [];

function documentWith(size: number) {
  const g = generateBenchmarkProject(size, { seed: 0x5eed }) as unknown as WriteIFCInput;
  const leaves = g.tasks.filter(task => task.childIds.length === 0);
  const noted = new Set(leaves.slice(0, 3).map(task => task.id));
  const tasks = g.tasks.map(task => (noted.has(task.id) ? { ...task, notes: [{ id: 'n0', text: 'C:\\map\\', done: false }] } : task));
  const activityCodeTypes = [{ id: 'act-0', name: 'Fase', values: [{ id: 'v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }];
  const customFieldDefs = [{ id: 'cfd-0', name: 'Opmerking', type: 'text' as const }];
  const content = mixed01(writeIFC({ ...g, tasks, activityCodeTypes, customFieldDefs }));
  assert.equal(stepTextCoding(content), 'gemengd');
  return { content, noted: [...noted], other: leaves.slice(3, 40).map(task => task.id) };
}

for (const foreign of [false, true]) {
  const { content, noted, other } = documentWith(120);
  const opened: Opened = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: foreign });
  const store = opened.store;
  const carried = marks(store.getState().ifcUnreadableJson);
  eq(`flag ${foreign}: structuur en drie notities worden gedragen`, carried.filter(m => m.endsWith(':gedragen')).length, 4);
  const steps: [string, () => void][] = [
    ['naam van een andere taak', () => store.getState().updateTask(pick(other), { name: `Nieuw ${text()}` })],
    ['nog een andere taak', () => store.getState().updateTask(pick(other), { name: `Weer ${text()}` })],
    ['notitie van een gedragen taak', () => store.getState().updateTask(noted[0], { notes: [{ id: 'n0', text: text(), done: true }] })],
    ['zelfde notitie terug', () => store.getState().updateTask(noted[1], { notes: [{ id: 'n0', text: 'C:\\map\\', done: false }] })],
    ['andere taak voor het veld', () => store.getState().updateTask(pick(other), { name: `Veld ${text()}` })],
    ['nieuw veld', () => store.getState().addCustomField(`Veld ${text()}`, 'text')],
    ['ongedaan maken', () => store.getState().undo()],
    ['opnieuw', () => store.getState().redo()],
    ['notitie van de derde taak', () => store.getState().updateTask(noted[2], { notes: [] })],
    ['ongedaan maken', () => store.getState().undo()],
    ['andere taak voor de code', () => store.getState().updateTask(pick(other), { name: `Code ${text()}` })],
    ['nog een taak voor de code', () => store.getState().updateTask(pick(other), { name: `Code ${text()}` })],
    ['code hernoemd', () => store.getState().renameActivityCodeType(store.getState().activityCodeTypes[0].id, `Fase ${text()}`)],
  ];
  for (const [label, step] of steps) {
    const before = store.getState().ifcUnreadableJson;
    step();
    const after = store.getState();
    const input = opened.snapshot(store) as unknown as WriteIFCInput;
    const reference = before ? survivingUnreadableJsonWith(before, true, generatedJsonArgs(input)) : before;
    if (label === 'ongedaan maken' || label === 'opnieuw') continue;
    eq(`flag ${foreign}, ${label}: de markering is die van de volledige writer`, marks(after.ifcUnreadableJson), marks(reference));
  }
}

const stringifyCalls = async (size: number) => {
  const { content, other } = documentWith(size);
  const { store } = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: false });
  const stringify = JSON.stringify;
  let calls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => { calls++; return stringify(...args); }) as typeof JSON.stringify;
  try {
    for (const id of other.slice(0, 10)) store.getState().updateTask(id, { name: `Bewerkt ${id}` });
  } finally {
    JSON.stringify = stringify;
  }
  return calls;
};
const small = await stringifyCalls(300), large = await stringifyCalls(3000);
eq(`een bewerking zonder gedragen eigenaar schrijft niet het hele document (300 taken: ${small}, 3000 taken: ${large} JSON-regels)`,
  large <= small + 20, true);

const draftsAfterMarking = async () => {
  const { content, other } = documentWith(300);
  const { store } = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: false });
  const own = (parent: object, key: PropertyKey): unknown => Object.getOwnPropertyDescriptor(parent, key)?.value;
  const drafts = (draft: AppState) => {
    const fields = Reflect.ownKeys(draft).filter(key => isDraft(own(draft, key))).map(String).sort();
    const tasks = own(draft, 'tasks') as object;
    let taskDrafts = 0;
    for (let at = 0, count = Number(own(tasks, 'length')); at < count; at++) if (isDraft(own(tasks, at))) taskDrafts++;
    return { fields, taskDrafts };
  };
  let before: unknown, after: unknown;
  const at = store.getState().tasks.findIndex(task => task.id === other[0]);
  produce(store.getState(), draft => {
    draft.tasks[at].name = 'Bewerkt';
    before = drafts(draft as AppState);
    markSupersededJson(draft as AppState);
    after = drafts(draft as AppState);
  });
  return { before, after };
};
const draftValues = produce({ a: { x: 1 }, b: { y: 2 }, list: [{ z: 3 }, { z: 4 }], gone: 1 } as Record<string, unknown>, draft => {
  const list = draft.list as { z: number }[];
  list[1].z = 5;
  draft.b = { y: 6 };
  delete draft.gone;
  const read = (parent: unknown, key: PropertyKey) => [draftValue(parent, key), Object.getOwnPropertyDescriptor(parent, key)?.value];
  const pairs = [read(draft, 'a'), read(draft, 'b'), read(draft, 'list'), read(draft, 'gone'), read(list, 0), read(list, 1), read(list, 'length'), read(list[1], 'z')];
  eq('draftValue leest dezelfde waarde als de eigenschapsbeschrijving van Immer', pairs.every(([own, described]) => own === described), true);
});
eq('draftValue verandert niets aan het resultaat', [(draftValues.list as { z: number }[])[1].z, (draftValues.b as { y: number }).y, 'gone' in draftValues], [5, 6, false]);

const recordedFloat = async () => {
  const { content, other } = documentWith(120);
  const { store, snapshot } = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: false });
  const owner = other[0];
  const broken: CarriedOpsJson = {
    owners: [`task:${owner}`], pset: PSET.Analysis, name: EXACT_FLOAT_PROP, followedBy: [],
    args: [`'${EXACT_FLOAT_PROP}'`, '$', `IFCTEXT('{"TotalFloat":[1.5,')`, '$'],
  };
  store.setState(produce(store.getState(), draft => {
    const s = draft as AppState;
    s.tasks.find(task => task.id === owner)!.time.totalFloat = 1.5;
    s.datesAsRecorded = true;
    s.recordedDates = { times: {}, total: 0, shifted: 1, shiftedTaskIds: [owner], origin: 'ifc-own' };
    const input = buildWriteIFCInput(current(s), 'merge') as unknown as WriteIFCInput;
    const carried = [{ label: `taak (${EXACT_FLOAT_PROP})`, ids: [owner], values: [broken] }];
    s.ifcUnreadableJson = castDraft(withRegeneratedJson({ ...input, ifcUnreadableJson: carried }) ?? null);
  }));
  const before = store.getState().ifcUnreadableJson;
  const withheld = store.getState().datesAsRecorded;
  store.getState().addTask({ name: 'Nieuwe taak' });
  const after = store.getState();
  const reference = survivingUnreadableJsonWith(before ?? undefined, true, generatedJsonArgs(snapshot(store) as unknown as WriteIFCInput));
  return { withheld, cleared: !after.datesAsRecorded, marking: marks(after.ifcUnreadableJson), reference: marks(reference) };
};
const floatRun = await recordedFloat();
eq('een bewerking die de vastgelegde datums loslaat markeert gedragen ExactFloat tegen de toestand zonder vastgelegde datums',
  floatRun, { withheld: true, cleared: true, marking: floatRun.reference, reference: floatRun.reference });
eq('de gedragen ExactFloat is dan vervangen', floatRun.reference.every(mark => mark.endsWith(':vervangen')) && floatRun.reference.length > 0, true);

const marking = await draftsAfterMarking();
eq('de markering maakt geen nieuwe drafts van taken of velden', marking.after, marking.before);

const counted = (fn: () => void) => {
  const set = Map.prototype.set, stringify = JSON.stringify, some = Array.prototype.some;
  const iterate = Map.prototype[Symbol.iterator], values = Map.prototype.values;
  let sets = 0, writes = 0, scans = 0, walks = 0;
  Map.prototype.set = function counting<K, V>(this: Map<K, V>, key: K, value: V) { sets++; return set.call(this, key, value) as Map<K, V>; };
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => { writes++; return stringify(...args); }) as typeof JSON.stringify;
  Array.prototype.some = function scanning(this: unknown[], ...args: Parameters<typeof some>) { scans++; return some.apply(this, args); };
  Map.prototype[Symbol.iterator] = function walking<K, V>(this: Map<K, V>) { walks++; return iterate.call(this) as MapIterator<[K, V]>; };
  Map.prototype.values = function walking<K, V>(this: Map<K, V>) { walks++; return values.call(this) as MapIterator<V>; };
  try { fn(); } finally {
    Map.prototype.set = set; JSON.stringify = stringify; Array.prototype.some = some;
    Map.prototype[Symbol.iterator] = iterate; Map.prototype.values = values;
  }
  return { sets, writes, scans, walks };
};
const rootReads = (state: AppState) => {
  let reads = 0;
  const root = Object.defineProperty({}, Symbol.for('immer-state'), { get: () => { reads++; return { copy_: state, base_: state }; } });
  markSupersededJson(root as AppState);
  return reads;
};
const markingCost = (store: Opened['store'], id: string, name: string) => {
  const at = store.getState().tasks.findIndex(task => task.id === id);
  let cost = { sets: 0, writes: 0, scans: 0, walks: 0 };
  produce(store.getState(), draft => {
    draft.tasks[at].name = name;
    cost = counted(() => markSupersededJson(draft as AppState));
  });
  return cost;
};
const fastPath = (cost: ReturnType<typeof markingCost>) => cost.sets === 0 && cost.writes === 0 && cost.scans === 0 && cost.walks === 0;
for (const size of [300, 3000]) {
  const { content, noted, other } = documentWith(size);
  const { store } = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: false });
  const first = markingCost(store, other[0], 'Eerste bewerking');
  eq(`het openen bereidt de markering voor: de eerste bewerking neemt de snelle weg (${size} taken: ${JSON.stringify(first)})`, fastPath(first), true);
  eq(`${size} taken: de snelle weg leest de draft-toestand van de root één keer`, rootReads(store.getState()), 1);
  const owner = store.getState().tasks.findIndex(task => task.id === noted[0]);
  const fresh = store.getState().ifcUnreadableJson!.map(entry => ({ ...entry, values: entry.values.map(carried => ({ ...carried })) }));
  let full = { sets: 0, writes: 0, scans: 0, walks: 0 };
  store.setState(produce(store.getState(), draft => {
    draft.tasks[owner].name = 'Eigenaar';
    (draft as AppState).ifcUnreadableJson = fresh;
    full = counted(() => markSupersededJson(draft as AppState));
  }));
  eq(`${size} taken: een volledige controle zoekt de eigenaren zonder elke voorgaande taak te onthouden (${JSON.stringify(full)})`, full.sets < 60, true);
  eq(`${size} taken: een volledige controle tijdens de bewerking van een eigenaar laat de gedragen waarden staan`,
    store.getState().ifcUnreadableJson === fresh, true);
  const changed = (settle: (draft: AppState) => void) => produce(store.getState(), draft => {
    draft.tasks[owner].notes = [{ id: 'n0', text: 'Nieuw', done: true }];
    settle(draft as AppState);
  }).ifcUnreadableJson !== store.getState().ifcUnreadableJson;
  eq(`${size} taken: voorbereiden verandert de gedragen waarden nooit, markeren wel`, [changed(primeSupersededJson), changed(markSupersededJson)], [false, true]);
  const rename = markingCost(store, noted[1], 'Ook eigenaar');
  eq(`een naam van een eigenaar van gedragen JSON wijzigen houdt de markering op de snelle weg (${size} taken: ${JSON.stringify(rename)})`,
    fastPath(rename), true);
}

for (let t = 0; t < 3000; t++) {
  const alphabet = ['"', '\\', '{', '}', '[', ']', ',', ':', 'a', ' '];
  let s = '';
  for (let i = Math.floor(random() * 40); i > 0; i--) s += pick(alphabet);
  const ends = jsonValueEnds(s);
  const scanned = Array.from({ length: s.length + 1 }, (_, i) => jsonValueEnd(s, i));
  if (!scanned.every((end, i) => ends[i] === end)) eq(`jsonValueEnds gelijk aan jsonValueEnd voor ${JSON.stringify(s)}`, [...ends.slice(0, s.length + 1)], scanned);
}
checks++;
for (const members of [2000, 15000, 60000]) {
  const body = '{' + Array.from({ length: members }, () => '"k":"a\\\\"').join(',') + '}';
  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => { parsed += text.length; return parse(text, reviver) as unknown; }) as typeof JSON.parse;
  const scanned = jsonValueScan.chars;
  try {
    stepJsonReading(body, STRUCTURE_KEYS);
  } finally {
    JSON.parse = parse;
  }
  const work = { scanned: jsonValueScan.chars - scanned, parsed, length: body.length };
  eq(`${members} leden splitsen leest elk teken een vast aantal keer (${JSON.stringify(work)})`, work.scanned <= 8 * body.length && work.parsed <= body.length, true);
}

const ifcFiles = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return ifcFiles(path);
  return name.endsWith('.ifc') ? [path] : [];
});
const RECORDS = ["#99100=IFCPROPERTYSINGLEVALUE('Notes',$,IFCTEXT('[{\"text\":\"C:\\\\map\\\\\"}]'),$);",
  "#99101=IFCPROPERTYSINGLEVALUE('a',$,IFCTEXT('Pad C:\\S\\''/* x */'),$);", "#99102=IFCLABEL('x\\');",
  "#99103=IFCPROPERTYSINGLEVALUE('b',$,IFCTEXT('\\X2\\00E9\\X0\\'),$);", "#99104=IFCLABEL('a\\S\\');\n#99105=IFCLABEL('b');"];
let readings = 0;
for (const file of ['public/examples', 'tests/fixtures/ifc-foreign', 'tests/planning/fixtures'].flatMap(dir => ifcFiles(join(root, dir)))) {
  const content = readFileSync(file, 'utf8');
  for (const variant of [content, withLines(content, RECORDS.filter(() => random() < 0.6))]) {
    readings++;
    eq(`${file}: de korte lezing is gelijk aan de volledige`, stepTextReadings(variant, variant, true), stepTextReadings(variant, variant, false));
  }
}

const allocated = (fn: () => unknown): number => {
  const profiler = new v8.GCProfiler();
  const before = v8.getHeapStatistics().used_heap_size;
  profiler.start();
  fn();
  const after = v8.getHeapStatistics().used_heap_size;
  let total = 0, last = before;
  for (const gc of profiler.stop()?.statistics ?? []) {
    total += gc.beforeGC.heapStatistics.usedHeapSize - last;
    last = gc.afterGC.heapStatistics.usedHeapSize;
  }
  return total + after - last;
};
const mb = (bytes: number) => (bytes / 1e6).toFixed(2);
const big = generateBenchmarkProject(3000, { seed: 0x5eed }) as unknown as WriteIFCInput;
const noted = new Set(big.tasks.filter(task => task.childIds.length === 0).slice(1, 4).map(task => task.id));
const bigText = writeIFC({
  ...big,
  tasks: big.tasks.map(task => (noted.has(task.id) ? { ...task, notes: [{ id: 'n0', text: 'C:\\map\\', done: false }] } : task)),
  activityCodeTypes: [{ id: 'act-0', name: 'Fase', values: [{ id: 'v0', code: 'RUW', description: 'C:\\Site', color: '#aabbcc' }] }],
});
const pureOld = bigText
  .replace(/(IFCPROPERTYSINGLEVALUE\('(?:structure|Notes)',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/g,
    (_, open: string, body: string, close: string) => open + decodeStepText(unescapeStepQuotes(body)).replace(/'/g, "''") + close)
  .replace(/IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`);
const mixedOld = pureOld.replace(/ENDSEC;(?![\s\S]*ENDSEC;)/, "#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');\nENDSEC;");
eq('de codering van het pure en het gemengde 0.1-bestand', [stepTextCoding(pureOld), stepTextCoding(mixedOld)], ['ops-0.1', 'gemengd']);
const mixedRead = readIFC(mixedOld);
eq('het gemengde bestand geeft beide meldingen', [mixedRead.ifcUnreadableJson?.length, mixedRead.ifcTextReadings?.length], [4, 4]);
for (let round = 0; round < 5; round++) { readIFC(mixedOld); readIFC(pureOld); stepTextReadings(mixedOld, mixedOld, true); }
const readingBytes = allocated(() => stepTextReadings(mixedOld, mixedOld, true));
const mapSets = (fn: () => unknown): number => {
  const set = Map.prototype.set;
  let calls = 0;
  Map.prototype.set = function counted<K, V>(this: Map<K, V>, key: K, value: V) { calls++; return set.call(this, key, value) as Map<K, V>; };
  try { fn(); } finally { Map.prototype.set = set; }
  return calls;
};
const mixedSets = mapSets(() => readIFC(mixedOld)), pureSets = mapSets(() => readIFC(pureOld));
eq(`de tekstlezingen van een gemengd 0.1-bestand met 3000 taken maken ${mb(readingBytes)} MB afval`, readingBytes < 1e6, true);
eq(`de onleesbare JSON van het gemengde bestand vraagt geen kaart per taak of propertyset: ${mixedSets - pureSets} keer Map.set meer dan het pure bestand`,
  mixedSets - pureSets < 300, true);

for (const failure of failures.slice(0, 20)) console.error(`XX ${failure}`);
if (failures.length > 0) {
  console.error(`XX ifc-gedragen-json-gericht: ${failures.length} van ${checks} checks rood`);
  process.exit(1);
}
console.log(`OK ifc-gedragen-json-gericht: ${checks} checks groen (${targeted} gerichte waarden, ${readings} lezingen)`);
checkVoltooid();
