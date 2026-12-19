import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { taskMinutesPerDay } from '@/services/ifc/dayMeasureIo';
import { checkMergeOutput, MergeNeedsPhase2Error, prepareIfcWrite, type OwnOutputCheck } from '@/services/ifc/foreign/mergeWriter';
import type { ForeignChange } from '@/services/ifc/foreign/changeList';
import { readIfcBytesDetailed } from '@/services/ifc/foreign/ifcBytesRoute';
import { TASKTIME_SLOT } from '@/services/ifc/ifcTaskSlots';
import { parseIfcDuration } from '@/services/ifc/isoDuration';
import { writeIFC, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { readP6XML } from '@/services/p6/p6xmlReader';
import { readXER } from '@/services/xer/xerReader';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import { effHoursPerDay } from '@/utils/taskDuration';
import { isMultiDocumentImport, type ImportResult } from '@/services/importTypes';
import { MSPDI_FIXTURE, P6XML_FIXTURE } from '../fixtures/recordedTimesFormats';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { PROGRESS_TASK, recordedExample, recordedPhaseExample, withWall } from './opgeslagenDatumsVoorbeeld';
import { installDOMParser } from './xmldom-shim';
import { checkVoltooid } from './checkKit';

installDeterminism();
installDOMParser();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const enc = new TextEncoder(), dec = new TextDecoder();

let passed = 0, failed = 0;
async function check(name: string, action: () => Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) {
    failed++;
    console.error(`XX ${name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 4000)}`);
  }
}

type Store = Awaited<ReturnType<typeof openInStore>>['store'];
const TIME_KEYS = ['earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical'] as const;
const shown = (store: Store) => store.getState().tasks.map(t => [t.name, ...TIME_KEYS.map(k => t.time[k])]);
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const refusal = (error: unknown) => error instanceof MergeNeedsPhase2Error
  ? `${[...new Set(error.cases.map(c => c.kind))].sort().join(', ')}: ${error.cases.map(c => c.detail).join(' | ').slice(0, 900)}`
  : String(error);

async function merged(store: Store): Promise<Uint8Array> {
  const state = store.getState();
  try { return (await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!)).bytes; }
  catch (error) { throw new Error(`de merge weigerde: ${refusal(error)}`); }
}

async function opened(bytes: Uint8Array): Promise<Store> {
  const { store } = await openInStore(bytes, 'met-model.ifc');
  const s = store.getState();
  assert(s.ifcSource?.foreign, 'geopend met een vreemd deel');
  return store;
}

async function importedThenSaved(parsed: ImportResult): Promise<Uint8Array> {
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().applyOpenedImport(parsed, { filePath: null, recompute: true });
  assert.equal(store.getState().datesAsRecorded, true, 'de verse import staat in de modus');
  return withWall(writeIFC(buildWriteIFCInput(store.getState(), 'merge')));
}

function xerWithEarlyDates(successor = false): ImportResult {
  const plain = readFileSync(join(root, 'tests/browser/fixtures/xer/zonder-bijzonderheden.xer'), 'utf8')
    .replace('\ttarget_start_date\ttarget_end_date\r\n', '\ttarget_start_date\ttarget_end_date\tearly_start_date\tearly_end_date\r\n')
    .replace('\t2026-06-01 08:00\t2026-06-12 16:00\r\n', '\t2026-06-01 08:00\t2026-06-12 16:00\t2026-06-02 08:00\t2026-06-15 16:00\r\n');
  const text = successor ? plain.replace('%E\r\n', [
    '%R\tT3\tP1\tC1\tA300\tOpvolger\tTT_Task\tDT_FixedDrtn\tTK_NotStart\t80\t80\t2026-06-15 08:00\t2026-06-26 16:00\t2026-06-16 08:00\t2026-06-29 16:00',
    '%T\tTASKPRED', '%F\ttask_pred_id\ttask_id\tpred_task_id\tproj_id\tpred_proj_id\tpred_type\tlag_hr_cnt',
    '%R\tR1\tT3\tT2\tP1\tP1\tPR_FS\t0', '%E', ''].join('\r\n')) : plain;
  assert(text.includes('early_start_date') && text.includes('2026-06-15 16:00'), 'de proef zette vroege datums in de XER');
  assert(!successor || text.includes('TASKPRED'), 'de proef zette een opvolger in de XER');
  const read = readXER(enc.encode(text));
  const result = isMultiDocumentImport(read) ? read.results[0] : read;
  assert(result.xerSourceArchive, 'de XER-planning heeft een bronarchief');
  return result;
}

const withProfile = (baseId: 'p6' | 'msproject', name: string) => (input: WriteIFCInput) => {
  input.project = { ...input.project, schedulingProfile: { baseId, id: baseId, name, overrides: {} } };
};

interface Stand { readonly name: string; readonly make: () => Promise<Uint8Array>; readonly task?: string }
const STANDS: readonly Stand[] = [
  { name: 'MSPDI-herkomst (de reproductie van de review)', make: () => recordedExample() },
  { name: 'MSPDI-herkomst, ongewijzigd sinds import', make: () => recordedExample({ edit: input => { input.importPristine = true; } }) },
  { name: 'rekenprofiel P6', make: () => recordedExample({ edit: withProfile('p6', 'P6') }) },
  { name: 'rekenprofiel MS Project', make: () => recordedExample({ edit: withProfile('msproject', 'MS Project') }) },
  { name: 'echte MSPDI-import, opgeslagen als IFC', make: () => importedThenSaved(readMSPDI(MSPDI_FIXTURE)) },
  { name: 'echte P6 XML-import, opgeslagen als IFC', make: () => importedThenSaved(readP6XML(P6XML_FIXTURE)) },
  { name: 'echte XER-import met bronarchief, opgeslagen als IFC', make: () => importedThenSaved(xerWithEarlyDates()) },
  { name: 'oud document (minuteModelPending)', make: () => recordedExample({ edit: input => { input.minuteModelPending = true; } }) },
  { name: 'MSPDI-herkomst met een lopende taak', make: () => recordedExample({ progress: 0.5 }), task: PROGRESS_TASK },
  { name: 'MSPDI-herkomst met een voltooide taak', make: () => recordedExample({ progress: 1 }), task: PROGRESS_TASK },
];

for (const { name: stand, make } of STANDS) {
  await check(`2231 ${stand}: Ctrl+S zonder bewerking geeft de bron byte voor byte terug`, async () => {
    const source = await make(), store = await opened(source);
    assert.equal(store.getState().datesAsRecorded, true, 'geopend in "datums zoals opgeslagen"');
    assert(sameBytes(await merged(store), source), 'de merge geeft de bron terug');
  });

  await check(`2231 ${stand}: Ctrl+S na een bewerking schrijft, en heropenen toont de datums die de planner zag`, async () => {
    const store = await opened(await make());
    const task = store.getState().tasks.find(t => !t.childIds.length)!;
    store.getState().updateTask(task.id, { name: `${task.name} (hernoemd)` });
    assert.equal(store.getState().datesAsRecorded, true, 'een naam laat de modus staan');
    const reopened = await opened(await merged(store));
    assert.equal(reopened.getState().datesAsRecorded, true, 'heropend in de modus');
    assert.deepEqual(shown(reopened), shown(store));
  });
}

await check('2231 Set up site: de modus toont de opgeslagen vroege start, niet de berekening', async () => {
  const store = await opened(await recordedExample());
  const s = store.getState(), task = s.tasks.find(t => t.name === 'Set up site')!;
  assert.equal(task.time.earlyStart, task.time.scheduleStart);
  assert.equal(s.recordedDates?.total, s.tasks.length, 'alle taken zijn vastgelegd');
});

await check('2231 een datumbewerking zonder herberekening (scheduleStale): Ctrl+S schrijft, en heropenen toont wat main toont voor hetzelfde bestand zonder gebouwmodel', async () => {
  const lengthen = (store: Store) => {
    const task = store.getState().tasks.find(t => t.name === 'Set up site')!;
    store.getState().updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } });
    assert.equal(store.getState().datesAsRecorded, false, 'een duurwijziging verlaat de modus');
    assert.equal(store.getState().scheduleStale, true, 'nog niet herberekend');
  };
  const store = await opened(await recordedExample());
  lengthen(store);
  const reopened = await opened(await merged(store));
  const { store: plain } = await openInStore(await recordedExample({ wall: false }), 'zonder-model.ifc');
  assert.equal(plain.getState().ifcSource, null);
  lengthen(plain);
  const written = await prepareIfcOutput(plain.getState(), buildWriteIFCInput(plain.getState(), 'merge'));
  assert(!written.prepared, 'zonder gebouwmodel de gewone writer, zoals main');
  const { store: plainReopened } = await openInStore(enc.encode(written.content), 'zonder-model.ifc');
  assert.equal(reopened.getState().datesAsRecorded, plainReopened.getState().datesAsRecorded);
  assert.deepEqual(shown(reopened), shown(plainReopened));
});

function taskTimeArgs(text: string, task: string) {
  const line = text.split('\n').find(l => l.includes(`IFCTASKTIME('${task} Time'`));
  assert(line, `de taaktijd van ${task}`);
  const open = line.indexOf('(');
  return { line, head: line.slice(0, open + 1), args: line.slice(open + 1, line.lastIndexOf(')')).split(',') };
}

function withSlot(text: string, task: string, slot: number, token: string): Uint8Array {
  const { line, head, args } = taskTimeArgs(text, task);
  const changed = [...args];
  changed[slot] = token;
  return enc.encode(text.replace(line, `${head}${changed.join(',')});`));
}

async function verdict(bytes: Uint8Array, input: WriteIFCInput, source: NonNullable<ReturnType<Store['getState']>['ifcSource']>,
  own?: OwnOutputCheck, changes?: readonly ForeignChange[]): Promise<string> {
  try { await checkMergeOutput(bytes, input, source, own, changes); return 'aanvaard'; }
  catch (error) {
    return error instanceof MergeNeedsPhase2Error ? [...new Set(error.cases.map(c => c.kind))].sort().join('+') : `fout: ${String(error)}`;
  }
}

async function preparedWithOwn(store: Store) {
  const s = store.getState(), input = buildWriteIFCInput(s, 'merge');
  let own: OwnOutputCheck | undefined;
  const { bytes, foreignChanges } = await prepareIfcWrite(input, s.ifcSource!, undefined, observed => { own = observed; });
  assert(own, 'de merge schreef de uitvoer zelf');
  return { input, source: s.ifcSource!, bytes, own, foreignChanges };
}

await check('2231 een nagebootste fout in de writer (een andere opgeslagen vroege start) weigert nog met planning-na-openen', async () => {
  const store = await opened(await recordedExample());
  const task = store.getState().tasks.find(t => !t.childIds.length)!;
  store.getState().updateTask(task.id, { name: `${task.name} (hernoemd)` });
  const state = store.getState(), input = buildWriteIFCInput(state, 'merge');
  const text = dec.decode(await merged(store));
  for (const wrong of ["'2027-05-05T07:00:00'", '$']) {
    const faulty = withSlot(text, 'Set up site', TASKTIME_SLOT.earlyStart, wrong);
    await assert.rejects(checkMergeOutput(faulty, input, state.ifcSource!), (error: unknown) => {
      assert(error instanceof MergeNeedsPhase2Error, String(error));
      assert.deepEqual([...new Set(error.cases.map(c => c.kind))], ['planning-na-openen'], refusal(error));
      return true;
    }, `vroege start ${wrong}`);
  }
});

await check('2231 de drie XER-kandidaten van de review: de geldige opslag slaagt, een andere en een ontbrekende vroege start weigeren met planning-na-openen, ook al herstelt het bronarchief de appdatum', async () => {
  const store = await opened(await importedThenSaved(xerWithEarlyDates()));
  assert.equal(store.getState().recordedDates?.origin, 'xer-archive');
  const recorded = store.getState().tasks.find(t => !!store.getState().recordedDates?.times[t.id])!;
  const name = 'Naam uit de XER-proef';
  store.getState().updateTask(recorded.id, { name });
  const { input, source, bytes: good, own } = await preparedWithOwn(store);
  const text = dec.decode(good);
  assert.equal(taskTimeArgs(text, name).args[TASKTIME_SLOT.earlyStart], "'2026-06-02T08:00:00'", 'de merge schreef de vroege start');
  const candidates = [
    ['de geldige uitvoer', good, '2026-06-02T08:00', 'aanvaard'],
    ['een andere vroege start', withSlot(text, name, TASKTIME_SLOT.earlyStart, "'2026-06-04T08:00:00'"), '2026-06-04T08:00', 'planning-na-openen'],
    ['een ontbrekende vroege start', withSlot(text, name, TASKTIME_SLOT.earlyStart, '$'), undefined, 'planning-na-openen'],
  ] as const;
  for (const [label, bytes, slot, expected] of candidates) {
    const { result } = await readIfcBytesDetailed(bytes);
    const read = result.tasks.find(t => t.name === name)!;
    assert.equal(result.recordedFields?.[read.id]?.includes('earlyStart') ? read.time.earlyStart : undefined, slot, `${label}: het slot`);
    const app = (await opened(bytes)).getState().tasks.find(t => t.name === name)!;
    assert.equal(app.time.earlyStart, '2026-06-02T08:00', `${label}: het bronarchief geeft de app de datum uit de XER`);
    assert.equal(await verdict(bytes, input, source, own), expected, label);
  }
});

async function renamedAndWritten(bytes: Uint8Array, task?: string) {
  const store = await opened(bytes);
  const leaves = store.getState().tasks.filter(t => !t.childIds.length && !t.isMilestone);
  const edited = task ? leaves.find(t => t.name === task)! : leaves[0];
  store.getState().updateTask(edited.id, { name: `${edited.name} (hernoemd)` });
  assert.equal(store.getState().datesAsRecorded, true, 'een naam laat de modus staan');
  return { store, edited, ...await preparedWithOwn(store) };
}

await check('2231 de gevallen van review ronde 2 binnen de modus: een leeg slot waar de planning een waarde heeft, weigert met planning-na-openen', async () => {
  const done = await renamedAndWritten(await recordedExample({ progress: 1 }), PROGRESS_TASK);
  const plain = await renamedAndWritten(await recordedExample());
  const completed = `${PROGRESS_TASK} (hernoemd)`;
  const summary = plain.input.tasks.find(t => t.name === '1. Preparation')!;
  const milestone = plain.input.tasks.find(t => t.name === 'Start of refurbishment')!;
  assert.equal(summary.time.scheduleDuration, 8, 'de fase duurt acht dagen');
  assert(milestone.isMilestone && milestone.time.scheduleDuration === 0, 'de mijlpaal heeft een expliciete nulduur');
  const cases: [string, typeof done, string, ProbedSlot][] = [
    ['het werkelijke einde van een taak op 100%', done, completed, 'actualFinish'],
    ['de gereedheid van een taak op 100%', done, completed, 'completion'],
    ['de rest van een taak op 100%', done, completed, 'remainingTime'],
    ['de statustijd van een taak op 100%', done, completed, 'statusTime'],
    ['het duurtype', plain, 'Set up site (hernoemd)', 'durationType'],
    ['de geplande start', plain, 'Set up site (hernoemd)', 'scheduleStart'],
    ['de duur van acht dagen van een fase', plain, summary.name, 'scheduleDuration'],
    ['de nulduur van een mijlpaal', plain, milestone.name, 'scheduleDuration'],
  ];
  for (const written of [done, plain]) assert.equal(await verdict(written.bytes, written.input, written.source, written.own), 'aanvaard', 'de geldige uitvoer');
  for (const [label, written, task, slot] of cases) {
    const text = dec.decode(written.bytes);
    assert.notEqual(taskTimeArgs(text, task).args[TASKTIME_SLOT[slot]], '$', `${label}: de merge schreef het slot`);
    assert.equal(await verdict(withSlot(text, task, TASKTIME_SLOT[slot], '$'), written.input, written.source, written.own), 'planning-na-openen', label);
  }
});

await check('2231 een rest op een eigen kalender van vier uur: de lezer rekent met de kalender van de taak', async () => {
  const running = await renamedAndWritten(await recordedExample({ progress: 0.5, halfDay: true }), PROGRESS_TASK);
  const text = dec.decode(running.bytes), task = `${PROGRESS_TASK} (hernoemd)`;
  const domain = running.input.tasks.find(t => t.name === task)!;
  assert.equal(domain.time.remainingTime, 1.5, 'de rest is anderhalve werkdag');
  assert.equal(taskTimeArgs(text, task).args[TASKTIME_SLOT.remainingTime], "'PT6H0M0S'", 'anderhalve werkdag van vier uur');
  assert.equal(await verdict(running.bytes, running.input, running.source, running.own), 'aanvaard', 'de geldige uitvoer');
  assert.equal(await verdict(withSlot(text, task, TASKTIME_SLOT.remainingTime, "'PT12H0M0S'"), running.input, running.source, running.own),
    'planning-na-openen', 'twaalf uur is op deze kalender drie werkdagen, geen anderhalve');
});

await check('2231 de twee kandidaten van review ronde 3: een andere kloktijd van de peildatum en een onbepaald duurtype weigeren met planning-na-openen', async () => {
  const running = await renamedAndWritten(await recordedExample({ progress: 0.5, statusClock: '10:30' }), PROGRESS_TASK);
  const text = dec.decode(running.bytes), task = `${PROGRESS_TASK} (hernoemd)`, { args } = taskTimeArgs(text, task);
  const statusDate = running.input.project.statusDate!;
  assert.match(statusDate, /^\d{4}-\d{2}-\d{2}T10:30$/, 'de peildatum heeft een kloktijd');
  assert.equal(args[TASKTIME_SLOT.statusTime], `'${statusDate}:00'`, 'de merge schreef de peildatum met haar kloktijd');
  assert.equal(args[TASKTIME_SLOT.durationType], '.WORKTIME.', 'de merge schreef het duurtype');
  const verdictOf = (bytes: Uint8Array) => verdict(bytes, running.input, running.source, running.own);
  assert.equal(await verdictOf(running.bytes), 'aanvaard', 'de geldige uitvoer');
  assert.equal(await verdictOf(withSlot(text, task, TASKTIME_SLOT.statusTime, `'${statusDate.slice(0, 10)}T13:45:00'`)),
    'planning-na-openen', 'een andere kloktijd op dezelfde dag');
  assert.equal(await verdictOf(withSlot(text, task, TASKTIME_SLOT.durationType, '.NOTDEFINED.')), 'planning-na-openen', 'een onbepaald duurtype');
});

await check('2231 een opslag in de modus waarin de merge een koppeling naar het gebouwmodel laat vervallen (#1199): de geldige uitvoer slaagt, een ander tijdslot weigert', async () => {
  const source = dec.decode(await recordedExample());
  const resourceLine = source.split('\n').find(l => /=IFCLABORRESOURCE\('[^']*',#\d+,'Tilers'/.test(l));
  assert(resourceLine, 'de resource Tilers');
  const at = source.lastIndexOf('ENDSEC;');
  const link = `#90007=IFCRELASSIGNSTOPRODUCT('${'2231Koppeling'.padEnd(22, '0')}',$,$,$,(#${/^#(\d+)=/.exec(resourceLine)![1]}),$,#90006);`;
  const store = await opened(enc.encode(`${source.slice(0, at)}${link}\n${source.slice(at)}`));
  store.getState().removeResource(store.getState().resources.find(r => r.name === 'Tilers')!.id);
  assert.equal(store.getState().datesAsRecorded, true, 'een resource wissen laat de modus staan');
  const written = await preparedWithOwn(store);
  assert.deepEqual(written.foreignChanges?.map(c => `${c.kind} #${c.id}`), ['vervallen #90007'], 'de merge laat de koppeling vervallen');
  assert(written.input.recordedSourceFormat, 'de slottoets draait');
  const text = dec.decode(written.bytes), { args } = taskTimeArgs(text, 'Set up site');
  assert(!text.includes('#90007='), 'de koppeling staat niet in de uitvoer');
  const verdictOf = (bytes: Uint8Array) => verdict(bytes, written.input, written.source, written.own, written.foreignChanges);
  assert.equal(await verdictOf(written.bytes), 'aanvaard', 'de geldige uitvoer');
  const earlyStart = args[TASKTIME_SLOT.earlyStart];
  assert.equal(await verdictOf(withSlot(text, 'Set up site', TASKTIME_SLOT.earlyStart, earlyStart.replace(/T\d\d:\d\d/, 'T13:45'))),
    'planning-na-openen', 'een andere kloktijd van de vroege start');
  assert.equal(await verdictOf(withSlot(text, 'Set up site', TASKTIME_SLOT.durationType, '.NOTDEFINED.')), 'planning-na-openen', 'een onbepaald duurtype');
});

async function savedOrRefused(store: Store) {
  const s = store.getState(), input = buildWriteIFCInput(s, 'merge');
  let own: OwnOutputCheck | undefined;
  try {
    const { bytes } = await prepareIfcWrite(input, s.ifcSource!, undefined, observed => { own = observed; });
    return { input, source: s.ifcSource!, bytes, own: own! };
  } catch (error) {
    return { refused: refusal(error) };
  }
}

await check('2231 de XER-bronnen van review ronde 4, geopend vóór het hernoemen: slot en archief gelijk schrijft; een slot dat het archief tegenspreekt weigert met planning-na-openen; een leeg bronslot blijft leeg', async () => {
  const good = dec.decode(await importedThenSaved(xerWithEarlyDates()));
  const probe = await opened(enc.encode(good));
  const name = probe.getState().tasks.find(t => !!probe.getState().recordedDates?.times[t.id])!.name;
  assert.equal(taskTimeArgs(good, name).args[TASKTIME_SLOT.earlyStart], "'2026-06-02T08:00:00'", 'in de bron zeggen slot en archief 2 juni');
  const sources = [
    ['slot en archief gelijk', enc.encode(good), "'2026-06-02T08:00:00'"],
    ['een slot dat het archief tegenspreekt', withSlot(good, name, TASKTIME_SLOT.earlyStart, "'2026-06-04T08:00:00'"), undefined],
    ['een leeg bronslot', withSlot(good, name, TASKTIME_SLOT.earlyStart, '$'), '$'],
  ] as const;
  for (const [label, source, written] of sources) {
    const store = await opened(source);
    const task = store.getState().tasks.find(t => t.name === name)!;
    assert.equal(task.time.earlyStart, '2026-06-02T08:00', `${label}: de planner ziet 2 juni uit het archief`);
    store.getState().updateTask(task.id, { name: `${name} (hernoemd)` });
    assert.equal(store.getState().datesAsRecorded, true, `${label}: in de modus`);
    const result = await savedOrRefused(store);
    if (written === undefined) {
      assert.match('refused' in result ? String(result.refused) : 'geschreven', /^planning-na-openen: .*argument 7 \(earlyStart\)/, label);
      assert(sameBytes(store.getState().ifcSource!.bytes, source), `${label}: de bron blijft byte voor byte staan`);
      continue;
    }
    assert(!('refused' in result), `${label}: ${'refused' in result ? result.refused : ''}`);
    const text = dec.decode(result.bytes);
    assert.equal(taskTimeArgs(text, `${name} (hernoemd)`).args[TASKTIME_SLOT.earlyStart], written, `${label}: het geschreven slot`);
    const reopened = (await opened(result.bytes)).getState().tasks.find(t => t.name === `${name} (hernoemd)`)!;
    assert.equal(reopened.time.earlyStart, '2026-06-02T08:00', `${label}: heropend weer 2 juni`);
    if (written === '$') {
      assert.equal(await verdict(withSlot(text, `${name} (hernoemd)`, TASKTIME_SLOT.earlyStart, "'2026-06-01T08:00:00'"), result.input, result.source, result.own),
        'planning-na-openen', `${label}: de afgeleide geplande start in het lege slot`);
    }
  }
});

const hourTaskWithFraction = (input: WriteIFCInput) => {
  const task = input.tasks.find(t => t.name === PROGRESS_TASK)!;
  task.time.durationUnit = 'hours';
  task.time.durationMinutes = task.time.scheduleDuration * input.calendar.hoursPerDay * 60 + 0.25;
  task.time.remainingMinutes = task.time.remainingTime! * input.calendar.hoursPerDay * 60;
};

function propertyLine(text: string, task: string, prop: string): string | undefined {
  const lines = text.split('\n');
  const esc = task.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const id = lines.map(l => new RegExp(`^#(\\d+)=IFCTASK\\('[^']*',[^,]*,'${esc}',`).exec(l)?.[1]).find(Boolean);
  if (!id) return undefined;
  for (const rel of lines) {
    const m = /^#\d+=IFCRELDEFINESBYPROPERTIES\(.*,\(([^)]*)\),#(\d+)\);$/.exec(rel);
    if (!m || !m[1].split(',').includes(`#${id}`)) continue;
    const pset = lines.find(l => l.startsWith(`#${m[2]}=IFCPROPERTYSET(`));
    const props = pset ? /,\(([^)]*)\)\);$/.exec(pset)?.[1].split(',') : undefined;
    const line = props?.map((ref: string) => lines.find(l => l.startsWith(`${ref}=IFCPROPERTYSINGLEVALUE('${prop}',`))).find(Boolean);
    if (line) return line;
  }
  return undefined;
}

function recordOf(text: string, task: string, prop: string, key: string): readonly [number, number | null] | undefined {
  const line = propertyLine(text, task, prop);
  const m = line && new RegExp(`"${key}":\\[(-?[\\d.e+-]+),(-?[\\d.e+-]+|null)\\]`).exec(line);
  return m ? [Number(m[1]), m[2] === 'null' ? null : Number(m[2])] : undefined;
}

function withRecord(bytes: Uint8Array, task: string, prop: string, key: string, record: readonly [number, number | null]): Uint8Array {
  const text = dec.decode(bytes), line = propertyLine(text, task, prop)!;
  const changed = line.replace(new RegExp(`"${key}":\\[[^\\]]*\\]`), () => `"${key}":[${record[0]},${record[1]}]`);
  assert.notEqual(changed, line, `het record ${prop}.${key}`);
  return enc.encode(text.split(line).join(changed));
}

const hourToken = (minutes: number) => `'PT${Math.floor(minutes / 60)}H${minutes % 60}M0S'`;

await check('2231 de hulprecords van review ronde 4: een slot en zijn record die samen veranderen, weigeren met planning-na-openen; de fractie van 0,25 minuut blijft', async () => {
  const hour = await renamedAndWritten(await recordedExample({ progress: 0.5, edit: hourTaskWithFraction }), PROGRESS_TASK);
  const half = await renamedAndWritten(await recordedExample({ progress: 0.5, halfDay: true }), PROGRESS_TASK);
  const task = `${PROGRESS_TASK} (hernoemd)`;
  const cases = [
    ['ExactMinutes, geplande duur', hour, 'ExactMinutes', 'ScheduleDuration', 'scheduleDuration'],
    ['DayMeasureDurations, geplande duur', half, 'DayMeasureDurations', 'ScheduleDuration', 'scheduleDuration'],
    ['DayMeasureDurations, rest', half, 'DayMeasureDurations', 'RemainingTime', 'remainingTime'],
  ] as const;
  const fraction = recordOf(dec.decode(hour.bytes), task, 'ExactMinutes', 'ScheduleDuration');
  assert(fraction && fraction[0] % 1 === 0.25, 'de urentaak houdt haar fractie van 0,25 minuut in het record');
  for (const written of [hour, half]) assert.equal(await verdict(written.bytes, written.input, written.source, written.own), 'aanvaard', 'de geldige uitvoer');
  for (const [label, written, prop, key, slot] of cases) {
    const text = dec.decode(written.bytes), record = recordOf(text, task, prop, key);
    assert(record && record[1] !== null, `${label}: het record staat in de uitvoer`);
    assert.equal(taskTimeArgs(text, task).args[TASKTIME_SLOT[slot]], hourToken(record[1]), `${label}: het slot draagt de minuten van het record`);
    const longer = withSlot(text, task, TASKTIME_SLOT[slot], hourToken(record[1] + 60));
    const verdictOf = (bytes: Uint8Array) => verdict(bytes, written.input, written.source, written.own);
    assert.equal(await verdictOf(longer), 'planning-na-openen', `${label}: een uur meer in het slot`);
    assert.equal(await verdictOf(withRecord(longer, task, prop, key, [record[0], record[1] + 60])), 'planning-na-openen', `${label}: slot en record samen een uur meer`);
    assert.equal(await verdictOf(withRecord(written.bytes, task, prop, key, [record[0], record[1] + 60])), 'planning-na-openen', `${label}: een record zonder bijpassend slot`);
  }
});

await check('2231 de vorm van review ronde 4: een onbestaande datum, een regel met een argument te weinig of te veel en een ander REAL-getal weigeren met planning-na-openen', async () => {
  const literal = await renamedAndWritten(await recordedExample({ progress: 0.5, statusClock: '10:30', edit: input => {
    input.ifcLiteralCalendarIds = [input.calendar.id];
    input.tasks.find(t => t.name === 'Painting')!.time.earlyStart = '2027-07-01T11:00';
  } }), PROGRESS_TASK);
  const text = dec.decode(literal.bytes), { line, head, args } = taskTimeArgs(text, 'Painting');
  assert.equal(args[TASKTIME_SLOT.earlyStart], "'2027-07-01T11:00:00'", 'de merge schreef 1 juli om 11.00 uur');
  const verdictOf = (bytes: Uint8Array) => verdict(bytes, literal.input, literal.source, literal.own);
  const withLine = (changed: readonly string[]) => enc.encode(text.split(line).join(`${head}${changed.join(',')});`));
  assert.equal(await verdictOf(literal.bytes), 'aanvaard', 'de geldige uitvoer');
  assert.equal(await verdictOf(withSlot(text, 'Painting', TASKTIME_SLOT.earlyStart, "'2027-06-31T11:00:00'")), 'planning-na-openen', '31 juni');
  assert.equal(await verdictOf(withLine(args.slice(0, -1))), 'planning-na-openen', 'zonder het laatste argument');
  assert.equal(await verdictOf(withLine([...args, '$'])), 'planning-na-openen', 'met een argument te veel');
  const running = `${PROGRESS_TASK} (hernoemd)`;
  assert.equal(taskTimeArgs(text, running).args[TASKTIME_SLOT.completion], '0.50');
  assert.equal(await verdictOf(withSlot(text, running, TASKTIME_SLOT.completion, '0.50000000000000001')), 'planning-na-openen', '0.50000000000000001');
});

const PROBED_SLOTS = [
  'durationType', 'scheduleDuration', 'scheduleStart', 'scheduleFinish', 'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish',
  'freeFloat', 'totalFloat', 'isCritical', 'statusTime', 'actualDuration', 'actualStart', 'actualFinish', 'remainingTime', 'completion',
] as const;
type ProbedSlot = typeof PROBED_SLOTS[number];
const DATE_SLOTS: ReadonlySet<ProbedSlot> = new Set<ProbedSlot>([
  'scheduleStart', 'scheduleFinish', 'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'statusTime', 'actualStart', 'actualFinish',
]);
type DomainTask = WriteIFCInput['tasks'][number];
const WITHHELD_RULE = 'in de modus houdt de schrijfinvoer dit rekenslot achter (withheldTaskTimeFields, ifcSaveInput.ts)';
const EMPTY_BY_RULE: Readonly<Record<ProbedSlot, (task: DomainTask, withheld: readonly string[], statusDate?: string) => string | undefined>> = {
  durationType: () => undefined,
  scheduleDuration: () => undefined,
  scheduleStart: t => (t.time.scheduleStart ? undefined : 'de planning heeft geen geplande start'),
  scheduleFinish: t => (t.time.scheduleFinish ? undefined : 'de planning heeft geen gepland einde'),
  earlyStart: (_t, w) => (w.includes('earlyStart') ? WITHHELD_RULE : undefined),
  earlyFinish: (_t, w) => (w.includes('earlyFinish') ? WITHHELD_RULE : undefined),
  lateStart: (_t, w) => (w.includes('lateStart') ? WITHHELD_RULE : undefined),
  lateFinish: (_t, w) => (w.includes('lateFinish') ? WITHHELD_RULE : undefined),
  freeFloat: (_t, w) => (w.includes('freeFloat') ? WITHHELD_RULE : undefined),
  totalFloat: (_t, w) => (w.includes('totalFloat') ? WITHHELD_RULE : undefined),
  isCritical: (_t, w) => (w.includes('isCritical') ? WITHHELD_RULE : undefined),
  statusTime: (t, _w, statusDate) => (t.time.actualStart || t.time.actualFinish
    ? (statusDate ? undefined : 'het project heeft geen statusdatum')
    : 'de statustijd staat alleen bij een taak met een werkelijke datum (StatusTime in IFC_TASKTIME_SLOTS)'),
  actualDuration: t => (t.time.actualDuration == null ? 'de planning heeft geen werkelijke duur' : undefined),
  actualStart: t => (t.time.actualStart ? undefined : 'de planning heeft geen werkelijke start'),
  actualFinish: t => (t.time.actualFinish ? undefined : 'de planning heeft geen werkelijk einde'),
  remainingTime: t => (t.time.remainingTime == null && t.time.remainingMinutes == null ? 'de planning heeft geen rest' : undefined),
  completion: t => (t.time.completion > 0 ? undefined : 'gereedheid 0 schrijft $, want IfcPositiveRatioMeasure moet groter zijn dan 0 (ifcCompletionReal)'),
};

type SlotSort = 'tijdstip' | 'enum' | 'duur' | 'logische waarde' | 'getal';
const sortOf = (slot: ProbedSlot): SlotSort => DATE_SLOTS.has(slot) ? 'tijdstip' : slot === 'durationType' ? 'enum'
  : slot === 'isCritical' ? 'logische waarde' : slot === 'completion' ? 'getal' : 'duur';

const RULES = {
  'iso-duur': 'ISO 8601: dezelfde duur in een andere schrijfwijze, met weggelaten nulcomponenten of in minuten (parseIfcDuration)',
  werkdag: 'een rest, werkelijke duur of speling van een dagtaak rekent minuten om met de werkdag van de taakkalender, een speling met haar minuten (applyTaskTimeRecords)',
  getal: 'STEP REAL: hetzelfde getal in een andere schrijfwijze',
} as const;
type RuleId = keyof typeof RULES;
interface Candidate {
  readonly kind: string; readonly token: string; readonly rule?: RuleId; readonly refusal?: string;
  readonly edit?: (bytes: Uint8Array) => Uint8Array;
}

const nextDate = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

function stampCandidates(token: string, read: boolean): Candidate[] {
  const m = /^'(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):00'$/.exec(token);
  assert(m, `een tijdstip: ${token}`);
  const [, date, clock] = m;
  return [
    { kind: 'een andere dag', token: `'${nextDate(date)}T${clock}:00'` },
    { kind: 'een andere kloktijd op dezelfde dag', token: `'${date}T${clock === '13:45' ? '10:30' : '13:45'}:00'` },
    { kind: 'een datum zonder tijd', token: `'${date}'` },
    clock === '07:00'
      ? { kind: 'middernacht waar 07:00 de datum zonder tijd is', token: `'${date}T00:00:00'` }
      : { kind: '07:00, de datum zonder tijd, waar een kloktijd hoort', token: `'${date}T07:00:00'` },
    { kind: 'de tijdzone Z', token: `'${date}T${clock}:00Z'` },
    { kind: 'de tijdzone +01:00', token: `'${date}T${clock}:00+01:00'` },
    { kind: 'andere seconden', token: `'${date}T${clock}:30'` },
    { kind: 'een onbestaande dag', token: `'${date.slice(0, 4)}-02-30T${clock}:00'` },
    { kind: 'een onbestaande kloktijd', token: `'${date}T25:${clock.slice(3)}:00'`, ...(read ? { refusal: 'uitvoer-controle' } : {}) },
    ...sameDayOverflow(date, clock),
  ];
}

function sameDayOverflow(date: string, clock: string): Candidate[] {
  const [year, month, day] = date.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 1, 0));
  if (day !== 1 || previous.getUTCDate() !== 30) return [];
  return [{ kind: 'een onbestaande dag die de lezer naar dezelfde dag schuift', token: `'${previous.toISOString().slice(0, 8)}31T${clock}:00'` }];
}

function sameLengthRule(slot: ProbedSlot, task: DomainTask, to: 'uren' | 'dagen', minutes: number): RuleId | undefined {
  const hourTask = taskDurationUnit(task) === 'hours';
  if (slot === 'scheduleDuration') return undefined;
  if (slot === 'remainingTime') return hourTask ? undefined : 'werkdag';
  if (slot === 'actualDuration') return 'werkdag';
  const own = slot === 'totalFloat' ? task.time.totalFloatMinutes : task.time.freeFloatMinutes;
  return (to === 'uren' ? own === minutes : own === undefined) ? 'werkdag' : undefined;
}

function durationCandidates(slot: ProbedSlot, token: string, task: DomainTask, minutesPerDay: number, recorded: boolean): Candidate[] {
  const inner = token.slice(1, -1), negative = inner.startsWith('-'), body = negative ? inner.slice(1) : inner, sign = negative ? '-' : '';
  const { days, timeMinutes } = parseIfcDuration(inner);
  const signed = timeMinutes === null ? days * minutesPerDay : timeMinutes + days * minutesPerDay, minutes = Math.abs(signed);
  const planned = Math.abs(Number(task.time[slot as keyof DomainTask['time']] ?? 0));
  const out: Candidate[] = timeMinutes === null ? [
    { kind: 'een andere lengte in dezelfde vorm', token: `'${sign}P0Y0M${Math.abs(days) + 1}D'` },
    { kind: 'dezelfde lengte zonder nulcomponenten', token: `'${sign}P${Math.abs(days)}D'`, rule: 'iso-duur' },
    { kind: 'dezelfde lengte in uren', token: `'${sign}PT${minutes}M'`, rule: recorded ? undefined : sameLengthRule(slot, task, 'uren', signed) },
  ] : [
    { kind: 'een andere lengte in dezelfde vorm', token: `'${sign}${/T\d+H/.test(body) ? body.replace(/T(\d+)H/, (_, h: string) => `T${Number(h) + 1}H`) : body.replace('T', 'T1H')}'` },
    { kind: 'dezelfde lengte in minuten', token: `'${sign}PT${minutes}M'`, rule: 'iso-duur' },
    { kind: 'dezelfde lengte in dagen', token: `'${sign}P0Y0M${planned}D'`, rule: recorded ? undefined : sameLengthRule(slot, task, 'dagen', signed) },
  ];
  if (minutes !== 0) {
    out.push({ kind: 'het andere teken', token: `'${negative ? body : `-${body}`}'` });
    out.push({ kind: 'een nulduur', token: "'P0Y0M0D'" });
  }
  return out;
}

function realCandidates(token: string): Candidate[] {
  const out: Candidate[] = [
    { kind: 'een andere waarde', token: token === '0.37' ? '0.38' : '0.37' },
    { kind: 'hetzelfde getal met een extra nul', token: token.includes('E') ? token.replace('E', '0E') : `${token}0`, rule: 'getal' },
  ];
  if (!token.includes('E')) out.push({ kind: 'hetzelfde getal met een exponent', token: `${token}E0`, rule: 'getal' });
  if (/^0\./.test(token)) out.push({ kind: 'hetzelfde getal zonder cijfer voor de punt', token: token.slice(1) });
  if (Number.isInteger(Number(token))) out.push({ kind: 'hetzelfde getal als INTEGER', token: String(Number(token)) });
  out.push({ kind: 'een extra significant cijfer', token: token.includes('E') ? token.replace('E', '000000000000001E') : `${token}000000000000001` });
  return out;
}

const RECORDS: Partial<Record<ProbedSlot, readonly (readonly [string, string])[]>> = {
  scheduleDuration: [['DayMeasureDurations', 'ScheduleDuration'], ['ExactMinutes', 'ScheduleDuration']],
  remainingTime: [['DayMeasureDurations', 'RemainingTime'], ['ExactMinutes', 'RemainingTime']],
  actualDuration: [['DayMeasureDurations', 'ActualDuration']],
  totalFloat: [['ExactFloat', 'TotalFloat']],
  freeFloat: [['ExactFloat', 'FreeFloat']],
};

function recordCandidates(slot: ProbedSlot, text: string, task: string, token: string): Candidate[] {
  const out: Candidate[] = [];
  for (const [prop, key] of RECORDS[slot] ?? []) {
    const record = recordOf(text, task, prop, key);
    if (!record) continue;
    const days = parseIfcDuration(token.slice(1, -1)).days;
    const other: readonly [number, number | null] = prop === 'ExactFloat' ? [record[0] + 1, record[1]] : [record[0], record[1]! + 60];
    const moved = prop === 'ExactFloat' ? `'${days + 1 < 0 ? '-' : ''}P0Y0M${Math.abs(days + 1)}D'` : hourToken(record[1]! + 60);
    const edit = (bytes: Uint8Array) => withRecord(bytes, task, prop, key, other);
    out.push({ kind: `${prop}: het record verandert mee met het slot`, token: moved, edit });
    out.push({ kind: `${prop}: een record zonder bijpassend slot`, token, edit });
  }
  return out;
}

function candidatesFor(slot: ProbedSlot, token: string, task: DomainTask, minutesPerDay: number, text: string): Candidate[] {
  switch (sortOf(slot)) {
    case 'tijdstip': return stampCandidates(token, slot !== 'statusTime');
    case 'enum': return ['.WORKTIME.', '.ELAPSEDTIME.', '.NOTDEFINED.', '.ONBEKEND.'].filter(m => m !== token)
      .map(member => ({ kind: `het lid ${member}`, token: member }));
    case 'logische waarde': return [{ kind: 'de andere waarde', token: token === '.T.' ? '.F.' : '.T.' }, { kind: 'onbekend (.U.)', token: '.U.' }];
    case 'getal': return realCandidates(token);
    default: {
      const records = recordCandidates(slot, text, task.name, token);
      return [...durationCandidates(slot, token, task, minutesPerDay, records.length > 0), ...records];
    }
  }
}

function valueWhereEmpty(slot: ProbedSlot, args: readonly string[]): string {
  const sort = sortOf(slot);
  if (sort === 'tijdstip') return args[TASKTIME_SLOT.scheduleStart];
  if (sort === 'logische waarde') return '.F.';
  if (sort === 'getal') return '0.37';
  return "'P0Y0M23D'";
}

function kindOf(task: DomainTask): string {
  const shape = task.childIds.length ? 'fase' : task.isMilestone ? 'mijlpaal' : 'bladtaak';
  const progress = task.time.actualFinish ? 'voltooid' : task.time.actualStart || task.time.completion > 0 ? 'lopend' : 'niet begonnen';
  return `${shape}, ${progress}`;
}

const PROPERTY_STANDS: readonly Stand[] = [
  ...STANDS,
  { name: 'MSPDI-herkomst met een lopende taak op een kalender van vier uur', make: () => recordedExample({ progress: 0.5, halfDay: true }), task: PROGRESS_TASK },
  { name: 'MSPDI-herkomst met een lopende taak en een peildatum om 10.30 uur', make: () => recordedExample({ progress: 0.5, statusClock: '10:30' }), task: PROGRESS_TASK },
  { name: 'MSPDI-herkomst met een lopende fase en een voltooide mijlpaal', make: () => recordedPhaseExample(false), task: PROGRESS_TASK },
  { name: 'MSPDI-herkomst met een voltooide fase en een voltooide mijlpaal', make: () => recordedPhaseExample(true), task: 'Pour ground floor slab' },
];
interface Tally { copies: number; refused: number; byRule: Map<RuleId, number> }
const probed = { copies: 0, kinds: new Set<string>(), empty: new Map<string, number>(), byDifference: new Map<string, Tally>() };
for (const { name: stand, make, task: named } of PROPERTY_STANDS) {
  await check(`2231 ${stand}: elk soort verschil in elk tijdslot weigert, behalve wat een regel van de lijst gelijk noemt`, async () => {
    const { input, source, bytes: good, own, edited } = await renamedAndWritten(await make(), named);
    assert.equal(await verdict(good, input, source, own), 'aanvaard', 'de geldige uitvoer');
    const withheld = (id: string): readonly string[] => input.withheldTaskTimeFields?.[id] ?? [];
    const picked = new Map<string, string>([[`${kindOf(input.tasks.find(t => t.id === edited.id)!)} | ${JSON.stringify(withheld(edited.id))}`, edited.id]]);
    for (const t of input.tasks) {
      const key = `${kindOf(t)} | ${JSON.stringify(withheld(t.id))}`;
      if (!picked.has(key)) picked.set(key, t.id);
    }
    const text = dec.decode(good), deviations: string[] = [];
    const probe = async (difference: string, bytes: Uint8Array, rule: RuleId | undefined, label: string, refusal = 'planning-na-openen') => {
      const result = await verdict(bytes, input, source, own);
      const tally = probed.byDifference.get(difference) ?? { copies: 0, refused: 0, byRule: new Map<RuleId, number>() };
      probed.byDifference.set(difference, tally);
      tally.copies++;
      probed.copies++;
      if (result === refusal) tally.refused++;
      if (rule && result === 'aanvaard') tally.byRule.set(rule, (tally.byRule.get(rule) ?? 0) + 1);
      if (result !== (rule ? 'aanvaard' : refusal)) deviations.push(`${label}: ${result}${rule ? `, de regel ${rule} noemt het gelijk` : ''}`);
    };
    for (const id of picked.values()) {
      const task = input.tasks.find(t => t.id === id)!, { args } = taskTimeArgs(text, task.name);
      const calendar = resolveCalendar(task.calendarId, input.resourceCalendars ?? [], input.calendar);
      const minutesPerDay = taskMinutesPerDay(task, effHoursPerDay(calendar));
      probed.kinds.add(kindOf(task));
      for (const slot of PROBED_SLOTS) {
        const at = TASKTIME_SLOT[slot], token = args[at];
        const rule = EMPTY_BY_RULE[slot](task, withheld(id), input.project.statusDate);
        if ((token === '$') !== (rule !== undefined)) deviations.push(`${stand} | ${task.name} | ${slot}: de merge schreef ${token}, de regel zegt ${rule ?? 'gevuld'}`);
        if (rule) probed.empty.set(rule, (probed.empty.get(rule) ?? 0) + 1);
        const candidates: Candidate[] = token === '$'
          ? [{ kind: 'een waarde waar de regel het slot leeg laat', token: valueWhereEmpty(slot, args) }]
          : [...candidatesFor(slot, token, task, minutesPerDay, text), { kind: 'leeg ($) waar de planning een waarde heeft', token: '$' }];
        for (const candidate of candidates) {
          const bytes = withSlot(text, task.name, at, candidate.token);
          await probe(`${sortOf(slot)} | ${candidate.kind}`, candidate.edit ? candidate.edit(bytes) : bytes, candidate.rule,
            `${stand} | ${kindOf(task)} | ${task.name} | ${slot} | ${candidate.kind}: ${token} → ${candidate.token}`, candidate.refusal);
        }
      }
      const { line, head } = taskTimeArgs(text, task.name);
      for (const [kind, changed] of [['een argument te weinig', args.slice(0, -1)], ['een argument te veel', [...args, '$']]] as const) {
        await probe(`regel | ${kind}`, enc.encode(text.split(line).join(`${head}${changed.join(',')});`)), undefined, `${stand} | ${task.name} | ${kind}`);
      }
    }
    assert.equal(deviations.length, 0, `elke kopie weigert met planning-na-openen, behalve wat een regel gelijk noemt:\n${deviations.join('\n')}`);
  });
}

const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const VILLA = 'tests/planning/fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc';
const R7 = 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc';
const BONSAI = 'tests/fixtures/ifc-foreign/bonsai-4d.ifc';
const STATE_KEYS = [...TIME_KEYS, 'scheduleDuration', 'durationUnit', 'durationMinutes'] as const;
const shownWithDuration = (store: Store) => store.getState().tasks.map(t => [t.name, t.status, ...STATE_KEYS.map(k => t.time[k])]);

function withLine(text: string, line: (id: number) => string): string {
  const max = Math.max(...[...text.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
  return text.replace(/ENDSEC;\s*END-ISO/, `${line(max + 1)}\nENDSEC;\nEND-ISO`);
}
function withReversedSequence(text: string): string {
  const sequence = text.split('\n').find(l => /^#\d+=IFCRELSEQUENCE\(/.test(l));
  assert(sequence, 'een relatie om om te keren');
  const [guid, owner, , , relating, related, ...rest] = sequence.slice(sequence.indexOf('(') + 1, sequence.lastIndexOf(')')).split(',');
  return withLine(text, id => `#${id}=IFCRELSEQUENCE(${guid.slice(0, -2)}Zz',${owner},$,$,${related},${relating},${rest.join(',')});`);
}
const r7Old = () => read(R7).replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
  .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'");
const withoutEmptyNotes = (text: string) => text.split('\n').filter(line => !/^#911[012]=/.test(line)).join('\n');
const withBonsaiEarlyDates = (text: string) => text.replace(/'P5D',('[^']+'),('[^']+'),\$,\$,/g, "'P5D',$1,$2,$1,$2,")
  .split("'2026-02-07T09:00:00','2026-02-11T17:00:00','2026-02-07T09:00:00','2026-02-11T17:00:00'")
  .join("'2026-02-07T09:00:00','2026-02-11T17:00:00','2026-02-09T09:00:00','2026-02-13T17:00:00'");
const withoutVillaEarlyDates = (text: string) => [
  ["'2027-03-01T07:00:00','2027-03-05T07:00:00','2027-03-01T07:00:00','2027-03-08T07:00:00',", "'2027-03-01T07:00:00','2027-03-05T07:00:00',$,$,"],
  ["'2027-03-01T07:00:00','2027-03-02T07:00:00','2027-03-04T07:00:00','2027-03-05T07:00:00',", "'2027-03-01T07:00:00','2027-03-02T07:00:00',$,$,"],
].reduce((out, [from, to]) => {
  assert.equal(out.split(from).length, 2, `precies één ${from}`);
  return out.replace(from, to);
}, text);

async function xerArchiveWithoutTimeModel(): Promise<Uint8Array> {
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().applyOpenedImport(xerWithEarlyDates(), { filePath: null, recompute: true });
  const task = store.getState().tasks.find(t => !!store.getState().recordedDates?.times[t.id] && !t.childIds.length)!;
  store.getState().updateTask(task.id, { name: `${task.name} (hernoemd)` });
  store.getState().runCPM();
  assert.equal(store.getState().datesAsRecorded, false, 'herberekend: buiten de modus');
  const written = writeIFC({ ...buildWriteIFCInput(store.getState(), 'merge'), minuteModelPending: true });
  assert(!written.includes("'TimeModel'") && written.includes('OPS_XerSourceArchive'), 'een oud bestand met het XER-bronarchief');
  return withWall(written);
}

async function savedOutput(store: Store): Promise<Uint8Array> {
  const state = store.getState();
  try {
    const output = await prepareIfcOutput(state, buildWriteIFCInput(state, 'merge'));
    return output.prepared ? output.prepared.bytes : enc.encode(output.content);
  }
  catch (error) { throw new Error(`de merge weigerde: ${refusal(error)}`); }
}

interface ConversionCase { readonly name: string; readonly bytes: () => Uint8Array | Promise<Uint8Array>; readonly conversion: boolean; readonly emptyNotes?: true; readonly pending?: true }
const CONVERSION_CASES: readonly ConversionCase[] = [
  { name: '2913 villa 0.1 met een tweede IfcApplication', conversion: true,
    bytes: () => enc.encode(withLine(read(VILLA), id => `#${id}=IFCAPPLICATION(#4,'2026','Revit','REVIT');`)) },
  { name: '2914 r7sol met TimeModel MINUTES-0, zonder de lege notitielijst', conversion: true, bytes: () => enc.encode(withoutEmptyNotes(r7Old())) },
  { name: '2914 r7sol met TimeModel MINUTES-0 en de lege notitielijst', conversion: true, emptyNotes: true, bytes: () => enc.encode(r7Old()) },
  { name: '2905 bonsai-4d met vroege datums: de omzetting wacht op werktijden', conversion: false, pending: true, bytes: () => enc.encode(withBonsaiEarlyDates(read(BONSAI))) },
  { name: '2905 bonsai-4d zonder vastgelegde rekendatums: de omzetting wacht op werktijden', conversion: false, pending: true, bytes: () => enc.encode(read(BONSAI)) },
  { name: 'kaal 0.1-bestand', conversion: true, bytes: () => enc.encode(read(VILLA)) },
  { name: 'kaal 0.1-bestand met een verzameltaak en een taak zonder rekendatums', conversion: true, bytes: () => enc.encode(withoutVillaEarlyDates(read(VILLA))) },
  { name: 'oud bestand met het XER-bronarchief, herberekend opgeslagen', conversion: true, bytes: xerArchiveWithoutTimeModel },
];

for (const { name, bytes, conversion, emptyNotes, pending = false } of CONVERSION_CASES) {
  await check(`omzetting ongedaan, ${name}: Ctrl+Z direct na openen en Ctrl+S schrijft een bestand dat zo terugkomt`, async () => {
    const source = await bytes();
    const { store } = await openInStore(source, 'bron.ifc');
    const steps = store.getState().historyEvents.filter(e => e.label === 'Omzetting naar minuten');
    assert.equal(steps.length, conversion ? 1 : 0, 'de omzettingsstap');
    store.getState().undo();
    const s = store.getState();
    const written = await savedOutput(store);
    if (emptyNotes) {
      const before = dec.decode(source).split('\n'), after = dec.decode(written).split('\n');
      const at = (lines: readonly string[], id: number) => lines.find(line => line.startsWith(`#${id}=`));
      for (const id of [9110, 9111, 9112]) assert.equal(at(after, id), at(before, id), `#${id} bytegelijk`);
      assert.equal(after.filter(line => line.includes("'OPS_TaskNotes'")).length, 1, 'precies één OPS_TaskNotes');
      assert.equal(after.filter(line => line.includes('IFCRELDEFINESBYPROPERTIES') && line.endsWith(',#9111);')).length, 1, 'precies één relatie naar de pset');
    }
    const { store: reopened } = await openInStore(written, 'bron.ifc');
    const r = reopened.getState();
    assert.equal(r.datesAsRecorded, s.datesAsRecorded, 'heropend in dezelfde modus');
    assert.equal(r.minuteModelPending, pending, 'bij heropenen wacht alleen een kalender zonder werktijden op omzetting');
    assert.equal(r.historyEvents.length, 0, 'heropenen maakt geen nieuwe stap');
    assert.deepEqual([r.recordedDates?.origin, r.recordedDates?.sourceFormat], [s.recordedDates?.origin, s.recordedDates?.sourceFormat], 'dezelfde herkomst');
    assert.deepEqual(shownWithDuration(reopened), shownWithDuration(store));
    assert.equal(s.minuteModelPending, pending, 'de stand vóór de omzetting is die van het heropende bestand');
    if (conversion) assert.equal(s.datesAsRecorded, true, 'ongedaan: de opgenomen datums');
  });
}

await check('omzetting ongedaan, crashherstel van een verzameltaak en een taak zonder rekendatums: actief en op de achtergrond dezelfde stand', async () => {
  const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');
  const { serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshotInput');
  const { store } = await openInStore(enc.encode(withoutVillaEarlyDates(read(VILLA))), 'bron.ifc');
  store.getState().undo();
  const s = store.getState();
  assert.equal(s.datesAsRecorded, true, 'ongedaan: de opgenomen datums');
  const recovered = await readRecoveryDocument({ id: 'herstel', ifc: serializeRecoverySnapshot(s), filePath: null,
    isDirty: true, datesAsRecorded: true, mtime: null }, new Map(), false);
  const other = await readRecoveryDocument({ id: 'ander', ifc: serializeRecoverySnapshot(s), filePath: null,
    isDirty: false, datesAsRecorded: false, mtime: null }, new Map(), false);
  for (const active of [true, false]) {
    const app = createAppStoreContext().store;
    assert.deepEqual(app.getState().restoreDocuments([recovered, other], active ? 'herstel' : 'ander').skippedIds, []);
    if (!active) app.getState().switchDocument('herstel');
    const label = active ? 'actief' : 'achtergrond';
    assert.equal(app.getState().datesAsRecorded, true, `${label}: in de modus`);
    assert.deepEqual(shownWithDuration(app), shownWithDuration(store), `${label}: de stand van vóór de crash`);
  }
});

await check('een verzameltaak zonder ScheduleDuration in een bestand in de modus: heropenen houdt de berekende duur, opslaan schrijft geen nul', async () => {
  const { prepareLoadedPayload } = await import('@/state/documentActivation');
  const { payloadFromImport } = await import('@/state/documentContract');
  const { readIFC } = await import('@/services/ifc/ifcReader');
  const name = '1. Voorbereiding';
  const { store } = await openInStore(enc.encode(read(VILLA)), 'bron.ifc');
  store.getState().undo();
  const saved = dec.decode(await savedOutput(store));
  assert.notEqual(taskTimeArgs(saved, name).args[TASKTIME_SLOT.scheduleDuration], '$', 'de app schrijft de duur');
  const bytes = withSlot(saved, name, TASKTIME_SLOT.scheduleDuration, '$');
  const calculated = prepareLoadedPayload(payloadFromImport(readIFC(dec.decode(bytes)), null), { recompute: true })
    .tasks.find(t => t.name === name)!.time;
  assert(calculated.scheduleDuration > 0, 'de berekende duur is geen nul');
  const { store: reopened } = await openInStore(bytes, 'bron.ifc');
  assert.equal(reopened.getState().datesAsRecorded, true, 'heropend in de modus');
  const summary = reopened.getState().tasks.find(t => t.name === name)!.time;
  assert.deepEqual([summary.scheduleDuration, summary.durationUnit, summary.durationMinutes],
    [calculated.scheduleDuration, calculated.durationUnit, calculated.durationMinutes], 'de berekende duur');
  const written = dec.decode(await savedOutput(reopened));
  const slot = taskTimeArgs(written, name).args[TASKTIME_SLOT.scheduleDuration];
  const written0 = slot === '$' ? undefined : parseIfcDuration(slot.slice(1, -1));
  assert(!written0 || written0.days > 0 || (written0.timeMinutes ?? 0) > 0, `geen expliciete nul: ${slot}`);
  const { store: again } = await openInStore(enc.encode(written), 'bron.ifc');
  assert.deepEqual(shownWithDuration(again), shownWithDuration(reopened));
});

await check('crashherstel in de modus met een kringverwijzing: actief en op de achtergrond de vastgelegde datums zonder telling', async () => {
  const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');
  const { serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshotInput');
  const { store } = await openInStore(enc.encode(read(VILLA)), 'bron.ifc');
  store.getState().undo();
  const s = store.getState();
  assert.equal(s.datesAsRecorded, true, 'ongedaan: de opgenomen datums');
  const snapshot = serializeRecoverySnapshot(s);
  const cyclic = withReversedSequence(snapshot);
  const recovered = await readRecoveryDocument({ id: 'herstel', ifc: cyclic, filePath: null,
    isDirty: true, datesAsRecorded: true, mtime: null }, new Map(), false);
  const other = await readRecoveryDocument({ id: 'ander', ifc: snapshot, filePath: null,
    isDirty: false, datesAsRecorded: false, mtime: null }, new Map(), false);
  for (const active of [true, false]) {
    const app = createAppStoreContext().store;
    assert.deepEqual(app.getState().restoreDocuments([recovered, other], active ? 'herstel' : 'ander').skippedIds, []);
    if (!active) app.getState().switchDocument('herstel');
    const label = active ? 'actief' : 'achtergrond';
    const r = app.getState();
    assert(r.cpmResult?.error === undefined, `${label}: de modus geeft een resultaat uit de vastlegging`);
    assert.equal(r.datesAsRecorded, true, `${label}: in de modus`);
    assert.deepEqual([r.recordedDates?.shifted, r.recordedDates?.shiftedTaskIds], [undefined, undefined], `${label}: geen telling`);
    assert.deepEqual(shown(app), shown(store), `${label}: de vastgelegde datums`);
  }
});

await check('omzetting ongedaan van een verzameltaak zonder ScheduleDuration: de berekende duur blijft, opslaan schrijft geen nul', async () => {
  const name = '1. Voorbereiding';
  const durationOf = (store: Store) => {
    const time = store.getState().tasks.find(t => t.name === name)!.time;
    return [time.scheduleDuration, time.durationUnit, time.durationMinutes];
  };
  const { store } = await openInStore(withSlot(read(VILLA), name, TASKTIME_SLOT.scheduleDuration, '$'), 'bron.ifc');
  assert.equal(store.getState().historyEvents.filter(e => e.label === 'Omzetting naar minuten').length, 1, 'de omzettingsstap');
  const calculated = durationOf(store);
  assert(Number(calculated[0]) > 0, 'de berekende duur is geen nul');
  store.getState().undo();
  assert.equal(store.getState().datesAsRecorded, true, 'ongedaan: de opgenomen datums');
  assert.deepEqual(durationOf(store), calculated, 'ongedaan: de berekende duur');
  const saved = dec.decode(await savedOutput(store));
  const slot = taskTimeArgs(saved, name).args[TASKTIME_SLOT.scheduleDuration];
  const written = slot === '$' ? undefined : parseIfcDuration(slot.slice(1, -1));
  assert(!written || written.days > 0 || (written.timeMinutes ?? 0) > 0, `geen expliciete nul: ${slot}`);
  const { store: reopened } = await openInStore(enc.encode(saved), 'bron.ifc');
  assert.equal(reopened.getState().datesAsRecorded, true, 'heropend in de modus');
  assert.deepEqual(shownWithDuration(reopened), shownWithDuration(store));
});

await check('een bestand in de modus met een kringverwijzing: heropenen herstelt de modus uit de markering en de vastlegging, zonder telling', async () => {
  const xer = dec.decode(await importedThenSaved(xerWithEarlyDates(true)));
  const name = 'Normaal';
  assert.equal(taskTimeArgs(xer, name).args[TASKTIME_SLOT.earlyStart], "'2026-06-02T08:00:00'", 'in de bron zeggen slot en archief 2 juni');
  const own = dec.decode(await recordedExample());
  const cases = [
    ['XER-bronarchief, het slot zegt 1 juni (de proef van de review)', withSlot(xer, name, TASKTIME_SLOT.earlyStart, "'2026-06-01T08:00:00'"), '2026-06-02T08:00'],
    ['XER-bronarchief, slot en archief gelijk', enc.encode(xer), '2026-06-02T08:00'],
    ['eigen IFC met MSPDI-herkomst', enc.encode(own), undefined],
  ] as const;
  for (const [label, source, start] of cases) {
    const text = withReversedSequence(dec.decode(source));
    const store = await opened(enc.encode(text));
    const s = store.getState();
    assert.equal(s.datesAsRecorded, true, `${label}: heropend in de modus`);
    assert.deepEqual([s.recordedDates?.shifted, s.recordedDates?.shiftedTaskIds], [undefined, undefined], `${label}: geen telling`);
    const plain = await opened(source);
    assert.equal(plain.getState().datesAsRecorded, true, `${label}: zonder kring in de modus`);
    assert.deepEqual(shown(store), shown(plain), `${label}: de vastgelegde datums`);
    if (start) assert.equal(s.tasks.find(t => t.name === name)!.time.earlyStart, start, `${label}: de datum uit het archief`);
    store.getState().runCPM();
    assert(store.getState().cpmResult?.error, `${label}: herberekenen faalt op de kring`);
  }
});

for (const label of ['MINUTES-0', 'MINUTES-9']) {
  await check(`een eigen bestand met TimeModel ${label}: een naamswijziging schrijft MINUTES-1 en komt zo terug`, async () => {
    const text = read(R7).replace("IFCLABEL('MINUTES-1')", `IFCLABEL('${label}')`);
    const { store } = await openInStore(enc.encode(text), 'bron.ifc');
    const task = store.getState().tasks.find(t => !t.childIds.length)!;
    store.getState().updateTask(task.id, { name: `${task.name} (hernoemd)` });
    const written = dec.decode(await savedOutput(store));
    assert.match(written, /'TimeModel',\$,IFCLABEL\('MINUTES-1'\)/);
    const { store: reopened } = await openInStore(enc.encode(written), 'bron.ifc');
    assert.equal(reopened.getState().historyEvents.length, 0, 'heropenen zet niets meer om');
    assert.deepEqual(shownWithDuration(reopened), shownWithDuration(store));
  });
}

console.log(`Eigenschapsproef: ${probed.copies} kopieën.`);
for (const [difference, tally] of [...probed.byDifference].sort(([a], [b]) => a.localeCompare(b))) {
  const rules = [...tally.byRule].map(([rule, count]) => `${count}× gelijk volgens ${rule}`).join(', ');
  console.log(`VERSCHIL ${difference}: ${tally.copies} kopieën, ${tally.refused} geweigerd${rules ? `, ${rules}` : ''}`);
}
for (const [rule, text] of Object.entries(RULES)) console.log(`REGEL ${rule}: ${text}`);
console.log(`Taaksoorten: ${[...probed.kinds].sort().join('; ')}.`);
for (const [rule, count] of probed.empty) console.log(`LEEG VOLGENS DE REGEL (${count}×) ${rule}`);
console.log(`Opgeslagen datums bij de merge: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
