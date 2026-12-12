import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCheckKit } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { settledAfterOpen } from './scanNaOpenen';

installDeterminism();
const { eq, finish } = createCheckKit();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { ifcGuid128, writeIFC } = await import('@/services/ifc/ifcWriter');
const { readIFC } = await import('@/services/ifc/ifcReader');
const { ifcStr, asciiJson, OPS_JSON_PROPS, PSET, PROP } = await import('@/services/ifc/ifcPsets');
const { stepText } = await import('@/services/ifc/stepLexical');
const { jsonInWriterForm } = await import('@/services/ifc/foreign/lossCheck');
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { scanStep } = await import('@/services/ifc/foreign/stepScanner');
const { classify, classOf } = await import('@/services/ifc/foreign/classify');
const { planningDifference, sameWrittenPlanning } = await import('@/services/ifc/foreign/planningCanon');
const { fixture } = await import('./ifcRoundtripFixture');

type Store = ReturnType<typeof createAppStoreContext>['store'];
type Input = Parameters<typeof writeIFC>[0];
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const end = (t: string, body: string) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, () => `${body}\nENDSEC;\nEND-ISO-10303-21;\n`);
const bytesOf = (t: string) => new Uint8Array(Buffer.from(t, 'latin1'));
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const refusal = (e: unknown) => JSON.stringify((e as { cases?: unknown }).cases ?? (e as Error).message).slice(0, 400);
const foreign = (t: string) => {
  const project = /^#(\d+)=IFCPROJECT\(/m.exec(t)![1];
  return end(t, [
    "#980001=IFCPROPERTYSINGLEVALUE('Vreemd',$,IFCLABEL('x'),$);",
    "#980002=IFCPROPERTYSET('0000000000000000980002',$,'Pset_Vreemd',$,(#980001));",
    `#980003=IFCRELDEFINESBYPROPERTIES('0000000000000000980003',$,$,$,(#${project}),#980002);`].join('\n'));
};

async function opened(bytes: Uint8Array, flags: boolean): Promise<Store> {
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: flags }; s.ui.foreignChangesQuestion = false; });
  await store.getState().openOpenedFile({ name: 'v.ifc', content: flags ? '' : latin1(bytes), bytes, ref: null });
  await settledAfterOpen(store);
  return store;
}
async function saved(store: Store): Promise<{ out?: Uint8Array; refused?: string }> {
  const input = buildWriteIFCInput(store.getState(), 'merge');
  try { return { out: (await prepareIfcWrite(input, store.getState().ifcSource!)).bytes }; } catch (e) { return { refused: refusal(e) }; }
}
async function reopenedEqual(store: Store, out: Uint8Array): Promise<string> {
  const a = buildWriteIFCInput(store.getState(), 'merge');
  const re = await opened(out, true);
  const b = buildWriteIFCInput(re.getState(), 'merge');
  return sameWrittenPlanning(a, b) ? '' : planningDifference(a, b).slice(0, 300);
}

const toBase = (baseId: 'ops' | 'p6' | 'msproject', overrides: Record<string, boolean> = {}) => (s: Store) => {
  s.getState().applySchedulingSettings({
    profile: baseId === 'ops' && Object.keys(overrides).length === 0 ? undefined : { baseId, id: baseId, name: '', overrides },
    options: s.getState().project.schedulingOptions,
  });
};

{
  const PROJ = 'proj-mvp6ekykczhm1287';
  const base = foreign(readFileSync(join(root, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'latin1'));
  const SHORT = '{"baseId":"p6","id":"p6"}';
  const file = end(base, [
    `#90001=IFCPROPERTYSINGLEVALUE('SchedulingProfile',$,IFCTEXT(${ifcStr(SHORT)}),$);`,
    `#90007=IFCPROPERTYSET(${ifcStr(ifcGuid128(`${PROJ}/pset_schedprofile`))},#6,'OPS_SchedulingProfile',$,(#90001));`,
    `#90008=IFCRELDEFINESBYPROPERTIES(${ifcStr(ifcGuid128(`${PROJ}/rel_schedprofile`))},#6,$,$,(#47),#90007);`].join('\n'));
  const routes: [string, (s: Store) => void, (out: string) => boolean][] = [
    ['hernoemen', s => { s.getState().setProject({ name: 'Eigen projectnaam' }); }, out => out.split('\n').includes(file.split('\n').find(l => l.startsWith('#90001='))!)],
    ['ander profiel', toBase('msproject'), out => out.includes('"baseId":"msproject"')],
    ['afwijking op hetzelfde profiel', toBase('p6', { clampNegativeFreeFloat: false }), out => /"overrides":\{"clampNegativeFreeFloat":false\}/.test(out)],
    ['wissen', toBase('ops'), out => !out.includes("'SchedulingProfile'") && !out.includes("'OPS_SchedulingProfile'")],
  ];
  for (const [what, edit, written] of routes) {
    const store = await opened(bytesOf(file), true);
    eq(`knownbug 2921: het verkorte profiel is gelezen (${what})`, store.getState().project.schedulingProfile?.baseId, 'p6');
    edit(store);
    const { out, refused } = await saved(store);
    eq(`knownbug 2921: ${what} schrijft`, refused ?? 'schrijft', 'schrijft');
    if (!out) continue;
    eq(`knownbug 2921: ${what} staat in de uitvoer`, written(latin1(out)), true);
    eq(`knownbug 2921: ${what}, heropenen geeft dezelfde planning`, await reopenedEqual(store, out), '');
  }
}

const rich: Input = {
  ...(fixture as Input),
  project: {
    ...fixture.project,
    schedulingOptions: {
      ...fixture.project.schedulingOptions,
      leveling: { ...fixture.project.schedulingOptions!.leveling!, resources: [] },
    },
  },
  customTaskTypes: [{ id: 'tt-1', name: 'Ruwbouwsoort', color: '#336699' }],
  baselines: [...(fixture.baselines ?? []), { ...fixture.baselines![0], id: 'bl-2', name: 'Tweede meting' }],
  comparedBaselineIds: ['bl-2', null],
  tasks: fixture.tasks.map(t => (t.id === 't-y' ? { ...t, customTaskTypeId: 'tt-1' } : t)),
  sequences: fixture.sequences.map(s => (s.id === 's3' ? { ...s, lagDays: 1.5 } : s)),
};
const written = foreign(writeIFC(rich));
const lines = written.split('\n');
const lineById = new Map(lines.flatMap(l => { const m = /^#(\d+)=/.exec(l); return m ? [[m[1], l] as const] : []; }));

interface JsonProp { pset: string; prop: string; line: string; json: string }
const found: JsonProp[] = [];
for (const l of lines) {
  const set = /^#\d+=IFCPROPERTYSET\('[^']*',[^,]*,'(OPS_\w+)',[^,]*,\(([^)]*)\)\);$/.exec(l);
  if (!set) continue;
  for (const ref of set[2].split(',')) {
    const member = lineById.get(ref.trim().slice(1));
    const m = member && /^#\d+=IFCPROPERTYSINGLEVALUE\('(\w+)',\$,IFCTEXT\(('[\s\S]*')\),\$\);$/.exec(member);
    if (!m || !OPS_JSON_PROPS.get(set[1])?.has(m[1]) || found.some(f => f.pset === set[1] && f.prop === m[1])) continue;
    found.push({ pset: set[1], prop: m[1], line: member!, json: stepText(m[2]) });
  }
}
const NOT_WRITTEN_HERE: Record<string, string> = {
  [`${PSET.WorkRule}.${PROP.WorkRule.DayMeasureDurations}`]: 'alleen bij een dagtaak met een duur in delen van dagen, dezelfde weg als ExactFloat',
  [`${PSET.WorkRule}.${PROP.WorkRule.ExactMinutes}`]: 'alleen bij een dagtaak met een duur in delen van dagen, dezelfde weg als ExactFloat',
  [`${PSET.StructureMeta}.${PROP.StructureMeta.structureUpdate}`]: 'alleen naast een gedragen structuur (check-ifc-structuur-leden.ts)',
  [`${PSET.Sequences}.${PROP.Sequences.ExactMinuteLags}`]: 'alleen bij een lag in minuten die geen hele dag is, dezelfde weg als DayMeasureLags',
  [`${PSET.Library}.${PROP.Library.pool}`]: 'alleen met een resourcebibliotheek in het project',
};
eq('elke eigen JSON-eigenschap staat in het rijke bestand, of de reden staat erbij',
  [...OPS_JSON_PROPS].flatMap(([pset, props]) => [...props].map(prop => `${pset}.${prop}`))
    .filter(key => !found.some(f => `${f.pset}.${f.prop}` === key) && !(key in NOT_WRITTEN_HERE)), []);

const sortedKeys = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sortedKeys);
  if (v === null || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return v;
  return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortedKeys((v as Record<string, unknown>)[k])]));
};
const reference = sortedKeys(readIFC(written)) as Input;
const readsSame = (text: string): boolean => {
  try { return sameWrittenPlanning(reference, sortedKeys(readIFC(text)) as Input); } catch { return false; }
};
const withJson = (f: JsonProp, step: string) => written.replace(f.line, () => f.line.replace(/IFCTEXT\('[\s\S]*'\)/, () => `IFCTEXT(${step})`));
const asStep = (json: string) => ifcStr(asciiJson(json));

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const escapeLetters = (s: string) => s.replace(/[A-Za-z0-9]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
function serialize(v: Json, o: { reverse?: boolean; space?: boolean; escape?: boolean }): string {
  const sp = o.space ? ' ' : '';
  const str = (s: string) => (o.escape ? `"${escapeLetters(JSON.stringify(s).slice(1, -1))}"` : JSON.stringify(s));
  if (Array.isArray(v)) return `[${sp}${v.map(x => serialize(x, o)).join(`${sp},${sp}`)}${sp}]`;
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v);
    if (o.reverse) keys.reverse();
    return `{${sp}${keys.map(k => `${str(k)}${sp}:${sp}${serialize(v[k], o)}`).join(`${sp},${sp}`)}${sp}}`;
  }
  return typeof v === 'string' ? str(v) : JSON.stringify(v);
}
type Path = (string | number)[];
function paths(v: Json, at: Path = []): Path[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => paths(x, [...at, i]));
  if (v !== null && typeof v === 'object') return Object.keys(v).flatMap(k => [[...at, k], ...paths(v[k], [...at, k])]);
  return [];
}
function without(v: Json, drop: readonly Path[]): Json {
  const copy = JSON.parse(JSON.stringify(v)) as Json;
  for (const p of [...drop].sort((a, b) => b.length - a.length)) {
    let node: Json = copy;
    for (const k of p.slice(0, -1)) node = (node as Record<string, Json>)[k as string];
    if (node && typeof node === 'object' && !Array.isArray(node)) delete (node as Record<string, Json>)[p[p.length - 1] as string];
  }
  return copy;
}

const shapesOf = (f: JsonProp): [string, string][] => {
  const value = JSON.parse(f.json) as Json;
  const omittable: Path[] = [];
  for (const p of paths(value)) {
    const trial = without(value, [...omittable, p]);
    if (readsSame(withJson(f, asStep(JSON.stringify(trial))))) omittable.push(p);
  }
  const short = without(value, omittable);
  const shapes: [string, string][] = [
    ['sleutelvolgorde en witruimte', asStep(serialize(value, { reverse: true, space: true }))],
    ['JSON-escapes', asStep(serialize(value, { escape: true }))],
    ['STEP-codering', asStep(f.json).replace(/^'([[{])/, (_m, c: string) => `'\\X2\\00${c.charCodeAt(0).toString(16).toUpperCase()}\\X0\\`)],
  ];
  if (omittable.length > 0) shapes.push(['verkort', asStep(JSON.stringify(short))]);
  shapes.push(['alles samen', asStep(serialize(short, { reverse: true, space: true, escape: true }))]);
  return shapes;
};

const allShapes = new Map<JsonProp, [string, string][]>();
for (const f of found) {
  const key = `${f.pset}.${f.prop}`;
  const shapes = shapesOf(f);
  allShapes.set(f, shapes);
  for (const [shape, step] of shapes) {
    const text = withJson(f, step);
    eq(`${key} ${shape}: de vorm is aangebracht`, text !== written, true);
    eq(`${key} ${shape}: de lezer leest hetzelfde als de vorm van de writer`, readsSame(text), true);
    eq(`${key} ${shape}: de verliesbewaking ziet de vorm als volledig gedragen`, jsonInWriterForm(stepText(step), f.json), true);
  }
  const value = JSON.parse(f.json) as Json;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const extra = asStep(JSON.stringify({ zzOnbekend: 1, ...value }));
    eq(`${key} met een onbekend lid: de verliesbewaking ziet de vorm als deels gedragen`, jsonInWriterForm(stepText(extra), f.json), false);
    const first = Object.keys(value)[0];
    if (first !== undefined) {
      const twice = `{${JSON.stringify(first)}:"zzAnders",${f.json.slice(1)}`;
      eq(`${key} met een sleutel twee keer, eerst met een andere waarde: deels gedragen`, jsonInWriterForm(twice, f.json), false);
    }
  }
}
eq('getallen exact: een cijfer voorbij de dubbele precisie is deels gedragen', jsonInWriterForm('[0.10000000000000000001]', '[0.1]'), false);
eq('getallen exact: 1.0 en 1 zijn gelijk', jsonInWriterForm('[1.0,1e0,10E-1]', '[1,1,1]'), true);
eq('een lid met een andere waarde is deels gedragen', jsonInWriterForm('{"a":"x"}', '{"a":"y"}'), false);
eq('een lijst met een element minder is deels gedragen', jsonInWriterForm('[1]', '[1,2]'), false);

const pyDir = mkdtempSync(join(tmpdir(), 'ops-json-vormen-'));
const ownClass = (text: string, id: string): [string | undefined, string | undefined] => {
  const index = scanStep(bytesOf(text));
  const ts = classOf(classify(index), index.chunkOf(id));
  const path = join(pyDir, 'v.ifc');
  writeFileSync(path, bytesOf(text));
  const r = spawnSync('python3', ['-I', join(root, 'scripts/proef/classify-v9.py'), path, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const py = r.status === 0 ? (JSON.parse(r.stdout.split('\n').find(l => l.startsWith('{')) ?? '{}') as { classes?: Record<string, string> }).classes?.[id] : `fout: ${r.stderr || r.error}`;
  return [ts, py];
};
for (const [f, shapes] of allShapes) {
  const id = /^#(\d+)=/.exec(f.line)![1];
  for (const [shape, step] of shapes) {
    eq(`${f.pset}.${f.prop} ${shape}: classify.ts en classify-v9.py zien de property als eigen`, ownClass(withJson(f, step), id), ['P', 'P']);
  }
}
rmSync(pyDir, { force: true, recursive: true });

for (const [f, shapes] of allShapes) {
  const key = `${f.pset}.${f.prop}`;
  const step = shapes[shapes.length - 1][1];
  const text = withJson(f, step);
  const line = text.split('\n').find(l => l.startsWith(f.line.slice(0, f.line.indexOf('=') + 1)))!;
  const store = await opened(bytesOf(text), true);
  store.getState().setProject({ name: 'Eigen projectnaam' });
  const { out, refused } = await saved(store);
  eq(`${key} alles samen: hernoemen schrijft`, refused ?? 'schrijft', 'schrijft');
  if (out && f.prop !== PROP.Calendar.WorkingExceptionIds) eq(`${key} alles samen: hernoemen houdt de bronvorm bytegelijk`, latin1(out).split('\n').includes(line), true);
}

const byKey = (pset: string, prop: string) => [...allShapes].find(([f]) => f.pset === pset && f.prop === prop)!;
const firstTask = (s: Store, has: (t: ReturnType<Store['getState']>['tasks'][number]) => boolean) => s.getState().tasks.find(has)!;
const edits: { pset: string; prop: string; label: string; edit: (s: Store) => void; check: (out: string) => boolean }[] = [
  { pset: PSET.SchedulingProfile, prop: PROP.SchedulingProfile.SchedulingProfile, label: 'ander profiel', edit: toBase('msproject'), check: out => out.includes('"baseId":"msproject"') },
  { pset: PSET.SchedulingProfile, prop: PROP.SchedulingProfile.SchedulingProfile, label: 'wissen', edit: toBase('ops'), check: out => !out.includes("'OPS_SchedulingProfile'") },
  {
    pset: PSET.SchedulingOptions, prop: PROP.SchedulingOptions.SchedulingOptions, label: 'drempel wijzigen',
    edit: s => { s.getState().applySchedulingSettings({ profile: s.getState().project.schedulingProfile, options: { ...s.getState().project.schedulingOptions, nearCriticalThreshold: 7 } }); },
    check: out => out.includes('"nearCriticalThreshold":7'),
  },
  {
    pset: PSET.SchedulingOptions, prop: PROP.SchedulingOptions.SchedulingOptions, label: 'wissen',
    edit: s => { s.getState().applySchedulingSettings({ profile: s.getState().project.schedulingProfile, options: undefined }); },
    check: out => !out.includes("'OPS_SchedulingOptions'"),
  },
  {
    pset: PSET.TaskNotes, prop: PROP.TaskNotes.Notes, label: 'notitie wijzigen',
    edit: s => { const t = firstTask(s, x => (x.notes?.length ?? 0) > 0); s.getState().updateTask(t.id, { notes: [{ id: 'n9', text: 'Nieuwe notitie', done: false }] }); },
    check: out => out.includes('Nieuwe notitie'),
  },
  {
    pset: PSET.TaskNotes, prop: PROP.TaskNotes.Notes, label: 'wissen',
    edit: s => { const t = firstTask(s, x => (x.notes?.length ?? 0) > 0); s.getState().updateTask(t.id, { notes: [] }); },
    check: out => !out.includes("'OPS_TaskNotes'"),
  },
  {
    pset: PSET.TaskTypes, prop: PROP.TaskTypes.TaskTypes, label: 'kleur wijzigen',
    edit: s => { s.setState(st => { st.customTaskTypes = st.customTaskTypes.map(t => ({ ...t, color: '#aa0000' })); }); },
    check: out => out.includes('#aa0000'),
  },
  {
    pset: PSET.Calendar, prop: PROP.Calendar.P6NonWorkPenaltyDates, label: 'datum erbij',
    edit: s => { const c = s.getState().calendars.find(x => (x.p6NonWorkPenaltyDates?.length ?? 0) > 0)!; s.getState().updateCalendar(c.id, { p6NonWorkPenaltyDates: [...c.p6NonWorkPenaltyDates!, '2026-12-28'] }); },
    check: out => out.includes('2026-12-28'),
  },
  {
    pset: PSET.Resource, prop: PROP.Resource.LibraryOrigin, label: 'wissen',
    edit: s => { const r = s.getState().resources.find(x => x.libraryOrigin)!; s.getState().updateResource(r.id, { libraryOrigin: undefined }); },
    check: () => true,
  },
  {
    pset: PSET.StructureMeta, prop: PROP.StructureMeta.structure, label: 'veld erbij',
    edit: s => { s.getState().addCustomField('Nieuw veld', 'text'); },
    check: out => out.includes('Nieuw veld'),
  },
  {
    pset: PSET.ExternalLink, prop: PROP.ExternalLink.Links, label: 'wissen',
    edit: s => { const t = firstTask(s, x => (x.externalLinks?.length ?? 0) > 0); s.getState().updateTask(t.id, { externalLinks: [] }); },
    check: out => !out.includes("'OPS_ExternalLink'"),
  },
  {
    pset: PSET.Baselines, prop: PROP.Baselines.ComparedBaselineIds, label: 'vergelijking uit',
    edit: s => { s.getState().toggleComparedBaseline('bl-2'); },
    check: out => !out.includes('bl-2"]'),
  },
];
for (const { pset, prop, label, edit, check } of edits) {
  const entry = byKey(pset, prop);
  if (!entry) { eq(`${pset}.${prop} ${label}: de eigenschap staat in het rijke bestand`, false, true); continue; }
  const [f, shapes] = entry;
  for (const [shape, step] of shapes) {
    const store = await opened(bytesOf(withJson(f, step)), true);
    edit(store);
    store.getState().runCPM();
    const { out, refused } = await saved(store);
    eq(`${pset}.${prop} ${shape}: ${label} schrijft`, refused ?? 'schrijft', 'schrijft');
    if (!out) continue;
    eq(`${pset}.${prop} ${shape}: ${label} staat in de uitvoer`, check(latin1(out)), true);
    eq(`${pset}.${prop} ${shape}: ${label}, heropenen geeft dezelfde planning`, await reopenedEqual(store, out), '');
  }
}

finish('check-ifc-foreign-eigen-json-vormen');
