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
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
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
  eq('Uurkalender, project in dagen: de verzameltaak telt precies die 16 uur als 2 dagen',
    [task(parent).time.scheduleDuration, task(parent).time.durationMinutes, task(parent).time.durationUnit],
    [2, undefined, 'days']);
}

function mixedPhase(unit: 'days' | 'hours'): { parent: string; day: string; pour: string } {
  reset();
  S().setProject({ defaultTaskDurationUnit: unit });
  const parent = S().addTask({ name: 'Fundering' });
  const day = S().addTask({ name: 'Grondwerk', parentId: parent });
  const pour = S().addTask({ name: 'Storten', parentId: parent });
  setTime(day, { durationUnit: 'days', durationMinutes: undefined, scheduleDuration: 2 });
  setTime(pour, { durationUnit: 'hours', durationMinutes: 6 * 60 });
  S().addSequence({ predecessorId: day, successorId: pour, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  return { parent, day, pour };
}

{
  const { parent, pour } = mixedPhase('days');
  const hoursPerDay = S().calendar.hoursPerDay;
  eq('Fase met dag- en uurtaken, project in dagen: de fase toont dagen',
    [task(parent).time.durationUnit, task(parent).time.durationMinutes, task(parent).time.scheduleDuration],
    ['days', undefined, (2 * hoursPerDay * 60 + 360) / (hoursPerDay * 60)]);
  eq('…het uurkind houdt zijn uren', [task(pour).time.durationUnit, task(pour).time.durationMinutes], ['hours', 360]);
  eq('…en de cel toont dagen', durationCellText(parent).endsWith('d'), true);
}

{
  const { parent } = mixedPhase('hours');
  const hoursPerDay = S().calendar.hoursPerDay;
  eq('Dezelfde fase, project in uren: de fase toont uren',
    [task(parent).time.durationUnit, task(parent).time.durationMinutes],
    ['hours', 2 * hoursPerDay * 60 + 360]);
  eq('…en de cel toont uren', durationCellText(parent).endsWith('d'), false);
}

{
  const { parent } = mixedPhase('days');
  const computed = () => S().tasks.map(t => {
    const time = t.time;
    return [t.id, time.earlyStart, time.earlyFinish, time.lateStart, time.lateFinish, time.totalFloat, time.freeFloat,
      time.totalFloatMinutes, time.freeFloatMinutes, time.isCritical, time.scheduleStart, time.scheduleFinish,
      t.id === parent ? time.scheduleDuration : [time.durationUnit, time.durationMinutes, time.scheduleDuration]];
  });
  const before = computed();
  S().setProject({ defaultTaskDurationUnit: 'hours' });
  S().runCPM();
  eq('De projecteenheid wisselen verandert geen datum, speling of duur, alleen de eenheid van de fase',
    computed(), before);
  eq('…de fase staat nu in uren', task(parent).time.durationUnit, 'hours');
}

{
  reset();
  S().setProject({ defaultTaskDurationUnit: 'hours' });
  const { parent, child } = parentWithChild(10);
  setTime(child, { durationUnit: 'days', durationMinutes: undefined, scheduleDuration: 10 });
  S().runCPM();
  eq('Hele dagen, project in uren: de fase toont uren',
    [task(parent).time.durationUnit, task(parent).time.durationMinutes],
    ['hours', 10 * S().calendar.hoursPerDay * 60]);
  reset();
  const days = parentWithChild(10);
  S().runCPM();
  eq('Hele dagen, project in dagen: de fase toont dagen',
    [task(days.parent).time.durationUnit, task(days.parent).time.scheduleDuration, durationCellText(days.parent)],
    ['days', 10, '10d']);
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
    applyCpmResult(cyclic, result, { projectCalendar: S().calendar, calendars: [], summaryDurationUnit: 'days' });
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

const hm = (h: number) => h * 60;
function hourCalendar(id: string, byWeekday: Partial<Record<1 | 2 | 3 | 4 | 5, number[]>>): WorkCalendar {
  const bands = (span: number[] | undefined) => span ? [{ start: hm(span[0]), end: hm(span[1]) }] : [];
  return {
    id, name: id, description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 8, workEndHour: 16, hoursPerDay: 8,
    holidays: [],
    workTime: { byWeekday: {
      1: bands(byWeekday[1]), 2: bands(byWeekday[2]), 3: bands(byWeekday[3]), 4: bands(byWeekday[4]),
      5: bands(byWeekday[5]), 6: [], 7: [],
    } },
  };
}

{
  reset();
  const { parent, child } = parentWithChild(1);
  setTime(child, { durationUnit: 'hours', durationMinutes: 6 * 60 });
  S().runCPM();
  eq('Projectinstellingen, uitgangspunt: de fase toont 6 uur als 0,75 dag',
    [task(parent).time.durationUnit, task(parent).time.scheduleDuration], ['days', 0.75]);
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  eq('Toepassen met een andere maat zet de planning op herberekenen', S().scheduleStale, true);
  S().runCPM();
  eq('…en de volgende berekening toont de fase in uren',
    [task(parent).time.durationUnit, task(parent).time.durationMinutes], ['hours', 360]);
  reset();
  S().addTask({ name: 'Los' });
  S().runCPM();
  S().applyProjectInfo({ defaultTaskDurationUnit: 'hours' }, undefined);
  eq('Zonder fase blijft de planning na Toepassen berekend', S().scheduleStale, false);
}

{
  reset('2026-09-07');
  const eight = hourCalendar('acht', { 1: [8, 16], 2: [8, 16], 3: [8, 16], 4: [8, 16], 5: [8, 16] });
  const four = hourCalendar('vier', { 1: [8, 12], 2: [8, 12], 3: [8, 12], 4: [8, 12], 5: [8, 12] });
  S().setCalendar(eight);
  useAppStore.setState(s => { s.calendars.push(four); });
  const { parent, child } = parentWithChild(1);
  setTime(child, { durationUnit: 'hours', durationMinutes: 6 * 60, scheduleStart: '2026-09-07T08:00' });
  S().setTaskCalendar(parent, 'vier');
  S().runCPM();
  const st = S();
  const ifc = writeIFC(buildWriteIFCInput(st, 'planOnly'));
  const taskLine = ifc.split('\n').find(line => /=IFCTASK\('[^']*',[^,]*,'Fase',/.test(line)) ?? '';
  const timeRef = /,(#\d+),\.[A-Z]+\.\);$/.exec(taskLine)?.[1];
  const timeLine = ifc.split('\n').find(line => timeRef !== undefined && line.startsWith(`${timeRef}=IFCTASKTIME(`)) ?? '';
  eq('Fase met een eigen kalender van 4 uur: IFC schrijft de 6 werkuren van haar span',
    /'(PT[^']*)'/.exec(timeLine)?.[1], 'PT6H0M0S');
  const xml = writeMSPDI(st.project, st.calendar, st.tasks, st.sequences, st.resources, st.assignments, st.calendars);
  eq('…en MSPDI ook', /<Name>Fase<\/Name>[\s\S]*?<Duration>([^<]+)<\/Duration>/.exec(xml)?.[1], 'PT6H0M0S');
}

{
  reset('2026-09-07');
  S().setCalendar(hourCalendar('korte-maandag', { 1: [8, 12], 2: [8, 16], 3: [8, 16], 4: [8, 16], 5: [8, 16] }));
  const { parent, child } = parentWithChild(1);
  setTime(child, { durationUnit: 'hours', durationMinutes: 4 * 60, scheduleStart: '2026-09-07T08:00' });
  S().runCPM();
  eq('Korte maandag: de fase beslaat de hele maandag',
    [task(parent).time.earlyStart, task(parent).time.earlyFinish], ['2026-09-07T08:00', '2026-09-07T12:00']);
  S().outdentTasks([child]);
  S().runCPM();
  eq('Het laatste kind uitspringen: de vroegere fase houdt als taak dezelfde span',
    [task(parent).time.earlyStart, task(parent).time.earlyFinish], ['2026-09-07T08:00', '2026-09-07T12:00']);
}

if (diffs.length === 0) {
  console.log(`OK  verzameltaak-duur (issue #145): ${checks} controles groen`);
} else {
  for (const diff of diffs) console.log(`XX  ${diff}`);
  console.log(`XX  verzameltaak-duur (issue #145): ${diffs.length}/${checks} controles rood`);
  process.exit(1);
}
checkVoltooid();
