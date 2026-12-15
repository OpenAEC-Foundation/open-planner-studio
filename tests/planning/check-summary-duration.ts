import './domStub';
import { useAppStore } from '@/state/appStore';
import { runGridMutation } from '@/state/gridTransaction';
import { buildTaskColumnRegistry } from '@/engine/taskGrid/taskColumnRegistry';
import { solveProject, cloneTasksForSolve } from '@/engine/scheduler/solveProject';
import { applyCpmResult, rollupSummaryTasks } from '@/engine/scheduler/applyCpmResult';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { CellEditIntent, TaskColumnContext } from '@/types/taskGrid';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { phaseDurationUnit } from '@/state/phaseDurationUnit';
import { effectiveCalendarOf, effHoursPerDay, formatRemainingDurationText, formatTaskDurationDisplay } from '@/utils/taskDuration';
import { captureSpanDuration } from '@/engine/scheduler/recordedDates';
import { formatTaskDurationInput } from '@/utils/taskDurationInput';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { opsSolveInput } from './legacySolveOptions';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
const J = (v: unknown) => JSON.stringify(v);
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (J(got) !== J(want)) diffs.push(`${label}: verwacht ${J(want)}, kreeg ${J(got)}`);
}
function ok(label: string, condition: boolean): void {
  checks++;
  if (!condition) diffs.push(label);
}

const S = () => useAppStore.getState();
const task = (id: string): Task => S().tasks.find(t => t.id === id)!;
const durationColumn = buildTaskColumnRegistry({
  projectId: 'issue-145', activityCodeTypes: [], customFieldDefs: [], baselines: [],
}).find(descriptor => String(descriptor.id) === 'task.time.scheduleDuration')!;

function durationCellText(id: string): string {
  const t = task(id);
  const raw = durationColumn.read(t, {} as TaskColumnContext);
  return durationColumn.format ? durationColumn.format(raw, t, {} as TaskColumnContext) : String(raw);
}

function markImportedManual(id: string): void {
  useAppStore.setState(state => { state.tasks.find(t => t.id === id)!.manuallyScheduled = true; });
}

function setTime(id: string, patch: Partial<Task['time']>): void {
  S().updateTask(id, { time: { ...task(id).time, ...patch } });
}

function reset(startDate = '2026-09-01'): void {
  S().newProject();
  S().setProject({ startDate });
}

function parentWithChild(days: number): { parent: string; child: string } {
  const parent = S().addTask({ name: 'Fase' });
  const child = S().addTask({ name: 'Kind' });
  S().indentTasks([child]);
  setTime(child, { scheduleDuration: days });
  return { parent, child };
}

{
  reset();
  const { parent } = parentWithChild(10);
  S().runCPM();
  eq('De verzameltaak toont de span van haar kind', durationCellText(parent), '10d');
}

{
  reset();
  const { parent } = parentWithChild(10);
  const second = S().addTask({ name: 'Kind2', parentId: parent });
  setTime(second, { scheduleStart: '2026-10-01' });
  S().runCPM();
  eq('De verzameltaak spant beide kinderen', durationCellText(parent), '27d');
}

{
  reset();
  const outer = S().addTask({ name: 'Buiten' });
  const inner = S().addTask({ name: 'Binnen' });
  S().indentTasks([inner]);
  const leaf = S().addTask({ name: 'Blad', parentId: inner });
  setTime(leaf, { scheduleDuration: 12 });
  S().runCPM();
  eq('Nesting: binnenste én buitenste volgen het blad',
    [durationCellText(inner), durationCellText(outer)], ['12d', '12d']);
}

{
  reset();
  const sevenDay: WorkCalendar = { ...S().calendar, id: 'cal7', name: '7-daags', workDays: [1, 2, 3, 4, 5, 6, 7] };
  useAppStore.setState(state => { state.calendars = [...state.calendars, sevenDay]; });
  const { parent, child } = parentWithChild(10);
  S().updateTask(parent, { calendarId: 'cal7' });
  S().runCPM();
  eq('Eigen taakkalender op de verzameltaak wordt genegeerd',
    [durationCellText(parent), durationCellText(child)], ['10d', '10d']);
}

{
  reset();
  const band = [{ start: 480, end: 720 }, { start: 780, end: 1020 }];
  useAppStore.setState(state => {
    state.calendar = {
      ...state.calendar,
      workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } },
    } as WorkCalendar;
  });
  const parent = S().addTask({ name: 'Fase' });
  const child = S().addTask({ name: 'Kind' });
  S().indentTasks([child]);
  setTime(child, { durationUnit: 'hours', durationMinutes: 16 * 60, scheduleStart: '2026-09-01T08:00' });
  S().runCPM();
  eq('Uurproject: het kind beslaat twee werkdagen',
    [task(child).time.earlyStart, task(child).time.earlyFinish],
    ['2026-09-01T08:00', '2026-09-02T17:00']);
  eq('Uurproject: de verzameltaak telt precies die 16 uur, geen 8',
    [task(parent).time.durationMinutes, task(parent).time.durationUnit], [960, 'hours']);
}

{
  reset();
  const { parent } = parentWithChild(10);
  setTime(parent, { durationType: 'ELAPSEDTIME' });
  S().runCPM();
  const derived = task(parent).time.scheduleDuration;
  const span: [string, string] = [task(parent).time.earlyStart, task(parent).time.earlyFinish];

  reset();
  const leaf = S().addTask({ name: 'Elapsed' });
  setTime(leaf, { durationType: 'ELAPSEDTIME', scheduleDuration: derived, scheduleStart: span[0] });
  S().runCPM();
  eq('ELAPSEDTIME-verzameltaak: de afgeleide duur reproduceert haar eigen span',
    [task(leaf).time.earlyStart, task(leaf).time.earlyFinish], span);
  ok('ELAPSEDTIME-verzameltaak telt klokdagen, niet de 10 werkdagen van haar kind', derived !== 10);
}

{
  reset();
  const parent = S().addTask({ name: 'Fase' });
  const child = S().addTask({ name: 'Kind', parentId: parent });
  useAppStore.setState((s) => { s.tasks.find(t => t.id === parent)!.isMilestone = true; });
  setTime(child, { scheduleDuration: 10 });
  setTime(parent, { scheduleDuration: 0 });
  S().runCPM();
  eq('Mijlpaal met kinderen houdt duur 0', task(parent).time.scheduleDuration, 0);
}

{
  reset();
  const { parent } = parentWithChild(10);
  const before: [string, string] = [task(parent).time.scheduleStart, task(parent).time.scheduleFinish];
  S().runCPM();
  eq('De afleiding raakt de opgeslagen datums van de verzameltaak niet aan',
    [task(parent).time.scheduleStart, task(parent).time.scheduleFinish], before);
  ok('…terwijl de duur wél is bijgewerkt', task(parent).time.scheduleDuration === 10);
}

{
  reset();
  const { parent } = parentWithChild(10);
  markImportedManual(parent);
  S().updateTask(parent, {
    time: { ...task(parent).time, scheduleStart: '2026-09-01', scheduleFinish: '2026-09-03', scheduleDuration: 3 },
  });
  S().runCPM();
  eq('Manual verzameltaak houdt haar eigen duur en datums',
    [task(parent).time.scheduleDuration, task(parent).time.earlyStart, task(parent).time.earlyFinish],
    [3, "2026-09-01T07:00", "2026-09-03T16:00"]);
}

{
  reset();
  const { parent, child } = parentWithChild(10);
  S().runCPM();
  eq('Duur is read-only op een rij mét kinderen, bewerkbaar op een blad',
    typeof durationColumn.readOnly === 'function'
      ? [durationColumn.readOnly(task(parent), {} as TaskColumnContext),
         durationColumn.readOnly(task(child), {} as TaskColumnContext)]
      : null,
    [true, false]);
  const rejected = runGridMutation([{
    kind: 'cell-edit', taskId: parent,
    columnId: 'task.time.scheduleDuration' as CellEditIntent['columnId'],
    route: 'task-schedule', value: 3 * 8 * 60,
  } satisfies CellEditIntent]);
  eq('Een duurbewerking op een verzameltaak wordt geweigerd', rejected.ok, false);
}

{
  reset();
  const { parent } = parentWithChild(10);
  const clone = cloneTasksForSolve(S().tasks);
  solveProject(opsSolveInput({
    tasks: clone, sequences: S().sequences, calendar: S().calendar, calendars: S().calendars,
    projectStartDate: S().project.startDate,
  }));
  eq('Efemere solve leidt af op de kloon en laat het origineel met rust',
    [clone.find(t => t.id === parent)!.time.scheduleDuration, task(parent).time.scheduleDuration],
    [10, 5]);
}

{
  const base = S().tasks[0];
  const node = (id: string, parentId: string | null, childIds: string[]): Task => ({
    ...base, id, parentId, childIds, isHammock: undefined, manuallyScheduled: undefined,
    time: { ...base.time, earlyStart: '2026-03-02', earlyFinish: '2026-03-02' },
  });
  const cyclic = [node('R', null, ['A']), node('A', 'R', ['R', 'L']), node('L', 'A', [])];
  const result = {
    tasks: new Map([['L', {
      earlyStart: '2026-03-02', earlyFinish: '2026-03-06', lateStart: '2026-03-02', lateFinish: '2026-03-06',
      totalFloat: 0, freeFloat: 0, isCritical: true, interferingFloat: 0,
    }]]),
  } as unknown as CPMResult;
  let error: unknown = null;
  try {
    applyCpmResult(cyclic, result, { projectCalendar: S().calendar, calendars: [] });
  } catch (err) {
    error = err;
  }
  eq('Rollup over een childIds-kring eindigt zonder fout', error === null ? null : String(error), null);
  eq('Het blad krijgt zijn CPM-datums ondanks de kring', cyclic[2].time.earlyFinish, '2026-03-06');
  eq('De tussenlaag rolt het blad op', cyclic[1].time.earlyFinish, '2026-03-06');
}

{
  const base = S().tasks[0];
  const node = (id: string, parentId: string | null, childIds: string[]): Task => ({
    ...base, id, parentId, childIds, isSummary: childIds.length > 0,
    isHammock: undefined, manuallyScheduled: undefined,
    time: { ...base.time, earlyStart: '2026-03-02', earlyFinish: '2026-03-03' },
  });
  const r = node('R', null, ['A', 'B', 'M', 'ontbreekt']);
  const a = node('A', r.id, ['C']);
  const b = node('B', r.id, ['C']);
  const c = node('C', a.id, ['L']);
  const l = node('L', c.id, []);
  l.time.earlyStart = '2026-03-10'; l.time.earlyFinish = '2026-03-12';
  const m = node('M', r.id, ['C']);
  m.manuallyScheduled = true;
  m.time.scheduleStart = '2026-02-02'; m.time.scheduleFinish = '2026-02-04'; m.time.scheduleDuration = 3;
  const empty = { ...node('E', null, []), isSummary: true };
  const orphan = node('O', 'onbekende-ouder', ['L']);
  const nodes = [r, a, b, c, l, m, empty, orphan];
  const shape = JSON.stringify(nodes.map(t => [t.id, t.parentId, t.childIds, t.isSummary]));
  const emptyTime = JSON.stringify(empty.time);
  const orphanTime = JSON.stringify(orphan.time);
  const order: string[] = [];
  rollupSummaryTasks(nodes, { skip: t => { order.push(t.id); return t.id === 'A'; } });
  eq('Rollup bezoekt gedeelde fasen één keer, in de oorspronkelijke terugkeervolgorde', order, ['C', 'A', 'B', 'M', 'R', 'E']);
  eq('Kind onder overgeslagen fase wordt wel opgerold; gedeelde ouder ziet dat resultaat',
    [c.time.earlyFinish, a.time.earlyFinish, b.time.earlyFinish], ['2026-03-12', '2026-03-03', '2026-03-12']);
  eq('Handmatige fase houdt eigen datums en duur',
    [m.time.earlyStart, m.time.earlyFinish, m.time.scheduleDuration], ['2026-02-02', '2026-02-04', 3]);
  eq('Buitenste fase volgt de afgeronde kindresultaten', [r.time.earlyStart, r.time.earlyFinish], ['2026-02-02', '2026-03-12']);
  eq('Expliciet lege fase en wees houden hun bestandswaarden',
    [JSON.stringify(empty.time), JSON.stringify(orphan.time)], [emptyTime, orphanTime]);
  eq('Rollup verandert geen taakvolgorde, identiteiten, verwijzingen of fasemarkeringen',
    JSON.stringify(nodes.map(t => [t.id, t.parentId, t.childIds, t.isSummary])), shape);
}

type StateOf = typeof S;

function shownPhaseUnit(get: StateOf = S) {
  return phaseDurationUnit(get().project, get().calendar, get().calendars, get().datesAsRecorded ? get().recordedDates?.times : undefined);
}

function shownPhaseText(id: string, get: StateOf = S): string {
  const t = get().tasks.find(k => k.id === id)!;
  const ctx = {
    phaseUnit: shownPhaseUnit(get),
    effectiveHoursPerDay: (k: Task) => effHoursPerDay(effectiveCalendarOf(k, get().calendar, get().calendars)),
  } as TaskColumnContext;
  const raw = durationColumn.read(t, ctx);
  return durationColumn.format ? durationColumn.format(raw, t, ctx) : String(raw);
}

function hourCalendarPhase(): { parent: string; day: string; pour: string } {
  reset();
  const band = [{ start: 480, end: 720 }, { start: 780, end: 1020 }];
  useAppStore.setState(state => {
    state.calendar = {
      ...state.calendar,
      workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } },
    } as WorkCalendar;
  });
  const parent = S().addTask({ name: 'Fundering' });
  const day = S().addTask({ name: 'Grondwerk', parentId: parent });
  const pour = S().addTask({ name: 'Storten', parentId: parent });
  setTime(day, { durationUnit: 'days', durationMinutes: undefined, scheduleDuration: 2, scheduleStart: '2026-09-01T08:00' });
  setTime(pour, { durationUnit: 'hours', durationMinutes: 6 * 60 });
  S().addSequence({ predecessorId: day, successorId: pour, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  return { parent, day, pour };
}

{
  const { parent, pour } = hourCalendarPhase();
  eq('Fase op een urenkalender, project in dagen: de fase toont dagen', shownPhaseText(parent), '2.75d');
  eq('…het uurkind houdt zijn uren', shownPhaseText(pour), '6h');
  const stored = J(S().tasks);
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  eq('Project in uren: dezelfde fase toont uren', shownPhaseText(parent), '22h');
  eq('De maat wisselen verandert geen enkel taakveld', J(S().tasks), stored);
  eq('…en zet de planning niet op herberekenen', S().scheduleStale, false);
}

{
  const { parent } = hourCalendarPhase();
  markImportedManual(parent);
  S().runCPM();
  eq('Een handmatig geplande fase houdt haar eigen maat', shownPhaseText(parent), durationCellText(parent));
}

{
  reset();
  const fourHour: WorkCalendar = { ...S().calendar, id: 'cal4', name: '4 uur', hoursPerDay: 4 };
  useAppStore.setState(state => { state.calendars = [...state.calendars, fourHour]; });
  const { parent } = parentWithChild(2);
  S().updateTask(parent, { calendarId: 'cal4' });
  S().runCPM();
  eq('Fase met een eigen kalender van 4 uur, project in dagen', shownPhaseText(parent), '2d');
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  eq('…project in uren: de fase telt op de projectkalender, 2 × 8 uur', shownPhaseText(parent), '16h');
  eq('…de tooltip en de afdruk tonen hetzelfde',
    formatTaskDurationDisplay(task(parent), fourHour, 'auto', undefined, undefined, shownPhaseUnit()), '16h');
}

function recordPhase(id: string, withDuration: boolean): void {
  const t = task(id);
  useAppStore.setState(state => {
    state.datesAsRecorded = true;
    state.recordedDates = {
      times: { [id]: {
        start: t.time.earlyStart, finish: t.time.earlyFinish,
        ...(withDuration ? { spanDuration: captureSpanDuration(t) } : {}),
      } },
      total: 1,
    };
  });
}

{
  const { parent } = hourCalendarPhase();
  recordPhase(parent, true);
  eq('Een fase met haar duur uit het bestand toont die duur in de projectmaat', shownPhaseText(parent), '2.75d');
}

{
  const { parent } = hourCalendarPhase();
  recordPhase(parent, false);
  eq('Een fase met alleen datums uit het bestand toont de projectmaat', shownPhaseText(parent), '2.75d');
}

{
  reset();
  const { parent } = parentWithChild(2);
  setTime(parent, { durationType: 'ELAPSEDTIME' });
  S().runCPM();
  eq('Fase in verstreken tijd, project in dagen: 33 klokuren tellen als 1,375 kalenderdag',
    shownPhaseText(parent), '1.38d');
  const phase = shownPhaseUnit()(task(parent))!;
  eq('…en het veld Duur in Eigenschappen toont 1.375',
    formatTaskDurationInput(task(parent), { shownUnit: phase.unit, hoursPerDay: phase.hoursPerDay }), '1.375');
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  eq('…project in uren: 33h', shownPhaseText(parent), '33h');
}

function reopen(text: string): StateOf {
  const opened = createAppStoreContext();
  opened.store.getState().applyOpenedImport(readIFC(text), { filePath: null, recompute: true });
  return opened.store.getState;
}

function withoutPhaseDuration(text: string, phaseName: string, earlyFinish: string, recordedFinish: string): string {
  return text.split('\n').map(line => {
    if (!line.includes(`IFCTASKTIME('${phaseName} Time'`)) return line;
    const args = line.split(',');
    args[4] = '$';
    args[8] = args[8].replace(`${earlyFinish}:00`, `${recordedFinish}:00`);
    return args.join(',');
  }).join('\n');
}

{
  const { parent } = hourCalendarPhase();
  const name = task(parent).name;
  const first = reopen(withoutPhaseDuration(writeIFC({ ...buildWriteIFCInput(S(), 'planOnly'), recordedSourceFormat: 'ifc' }), name,
    task(parent).time.earlyFinish!, '2026-09-03T16:00'));
  const firstId = first().tasks.find(k => k.name === name)!.id;
  ok('Opslaan en heropenen: het eerste bestand opent in Datums zoals opgeslagen, zonder duur van de fase',
    first().datesAsRecorded && first().recordedDates?.times[firstId]?.spanDuration === undefined);
  eq('…de fase toont de projectmaat', shownPhaseText(firstId, first), '2.75d');
  const second = reopen(writeIFC(buildWriteIFCInput(first(), 'planOnly')));
  const secondId = second().tasks.find(k => k.name === name)!.id;
  ok('…na opslaan en heropenen draagt de vastlegging de duur van de fase',
    second().datesAsRecorded && second().recordedDates?.times[secondId]?.spanDuration !== undefined);
  eq('…en de fase toont nog steeds de projectmaat', shownPhaseText(secondId, second), '2.75d');
}

function shownRemainingText(id: string, get: StateOf = S): string {
  const t = get().tasks.find(k => k.id === id)!;
  return formatRemainingDurationText(t, effHoursPerDay(effectiveCalendarOf(t, get().calendar, get().calendars)),
    { phaseUnit: shownPhaseUnit(get) });
}

{
  reset();
  const fourHour: WorkCalendar = { ...S().calendar, id: 'cal4', name: '4 uur', hoursPerDay: 4 };
  useAppStore.setState(state => { state.calendars = [...state.calendars, fourHour]; });
  const { parent } = parentWithChild(2);
  S().updateTask(parent, { calendarId: 'cal4' });
  S().runCPM();
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  const name = task(parent).name;
  useAppStore.setState(state => {
    const phase = state.tasks.find(k => k.id === parent)!;
    phase.time = { ...phase.time, durationUnit: 'days', scheduleDuration: 1.5, durationMinutes: undefined,
      remainingTime: 1.25, earlyFinish: '2026-09-02T11:00', scheduleFinish: '2026-09-02T11:00' };
  });
  const saved = writeIFC({ ...buildWriteIFCInput(S(), 'planOnly'), recordedSourceFormat: 'ifc' });
  ok('Opgeslagen fase op een eigen kalender van 4 uur: het bestand bewaart PT6H en een rest van PT5H',
    saved.includes(`IFCTASKTIME('${name} Time',`) && /PT6H0M0S/.test(saved) && /PT5H0M0S/.test(saved));
  const opened = reopen(saved);
  const openedId = opened().tasks.find(k => k.name === name)!.id;
  ok('…opent in Datums zoals opgeslagen met de duur uit het bestand',
    opened().datesAsRecorded && opened().recordedDates?.times[openedId]?.spanDuration !== undefined);
  eq('…project in uren: Duur en Rest tonen de waarden uit het bestand',
    [shownPhaseText(openedId, opened), shownRemainingText(openedId, opened)], ['6h', '5h']);
  const savedAs = reopen(writeIFC(buildWriteIFCInput(opened(), 'planOnly')));
  const savedAsId = savedAs().tasks.find(k => k.name === name)!.id;
  eq('…na Opslaan als en heropenen nog steeds 6h en 5h',
    [shownPhaseText(savedAsId, savedAs), shownRemainingText(savedAsId, savedAs)], ['6h', '5h']);
  savedAs().applyProjectInfo({ defaultTaskDurationUnit: 'days' }, undefined);
  eq('…project in dagen: dezelfde waarden op de kalender van de fase',
    [shownPhaseText(savedAsId, savedAs), shownRemainingText(savedAsId, savedAs)], ['1.5d', '1.25d']);
}

if (diffs.length === 0) {
  console.log(`OK  verzameltaak-duur (issue #145): ${checks} controles groen`);
} else {
  for (const diff of diffs) console.log(`XX  ${diff}`);
  console.log(`XX  verzameltaak-duur (issue #145): ${diffs.length}/${checks} controles rood`);
  process.exit(1);
}
checkVoltooid();
