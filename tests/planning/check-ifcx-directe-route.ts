import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIfcx } from '@/services/ifc/ifcx';
import { writeIfcxRoute } from '@/services/ifc/ifcx/ifcxWriter';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';
import { CLOCK } from './ifcxProof';
import { WORK_RULES } from '@/types/workRule';
import { outsideDirectClass } from '@/services/ifc/ifcx/directPlanning';
import { installDOMParser } from './xmldom-shim';
import { CSV_FIXTURE, MSPDI_FIXTURE, P6XML_FIXTURE } from '../fixtures/recordedTimesFormats';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
globalThis.Date = new Proxy(Date, {
  construct: (real, args) => Reflect.construct(real, args.length > 0 ? args : [CLOCK.getTime()]),
  get: (real, key) => (key === 'now' ? () => CLOCK.getTime() : Reflect.get(real, key)),
});
const SAMPLES = 600;
let seed = 804;
const rnd = () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

type Outcome = { text: string } | { refused: string } | { error: string };
function outcome(route: () => string | undefined): Outcome | undefined {
  try {
    const text = route();
    return text === undefined ? undefined : { text };
  } catch (error) {
    return error instanceof IfcxWriteRefusedError ? { refused: error.code } : { error: error instanceof Error ? error.message : String(error) };
  }
}
const shown = (result: Outcome | undefined) => (result === undefined ? 'buiten de directe route' : 'text' in result ? 'tekst' : JSON.stringify(result));

let passed = 0, failed = 0;
function test(name: string, action: () => void): void {
  try { action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${String(error instanceof Error ? error.stack ?? error.message : error).slice(0, 2000)}`); }
}

const DATES = ['2027-03-04T07:00', '2027-03-04T16:00', '2027-03-04T12:30', '2027-03-04', '2027-03-04T07:00:00', '2027-03-05T00:00', '', '2027-02-30T07:00',
  '2027-03-06T07:00', '2027-03-04T07:00:00.000Z', '2027-03-04T23:59'];
const NUMBERS = [0, 1, 2, 0.5, 0.3, 1 / 3, 2.333333, -1, -0.5, 10, 480, 1e-7, 100, 0.1 + 0.2, 9999, 7.25, 1.5, NaN];
const STRINGS = ['', 'x', 'Taak é ✓', ' spatie ', 'a\nb', "quote'\"\\"];

function candidates(current: unknown, key: string): unknown[] {
  if (ENUMS[key]) return [...ENUMS[key], undefined, ''];
  if (/date|start|finish|stop|resume|deadline|createdAt|modifiedAt|from$/i.test(key) && (typeof current === 'string' || current === undefined)) return [...DATES, undefined];
  if (typeof current === 'number') return [...NUMBERS, undefined];
  if (typeof current === 'boolean') return [true, false, undefined];
  if (typeof current === 'string') return [...STRINGS, undefined, current + 'X'];
  if (current === undefined || current === null) return [...NUMBERS.slice(0, 4), ...STRINGS.slice(0, 2), true, false, '2027-03-04T07:00', null];
  return [undefined, null];
}

function mutateObject(target: Record<string, unknown>, keys: readonly string[], label: string): string {
  const key = pick(keys);
  const value = pick(candidates(target[key], key));
  if (value === undefined) delete target[key]; else target[key] = value;
  return `${label}.${key}=${JSON.stringify(value)}`;
}

const TASK_KEYS = ['name', 'description', 'wbsCode', 'taskType', 'status', 'isMilestone', 'milestoneKind', 'mandatory', 'priority', 'calendarId',
  'manuallyScheduled', 'customTaskTypeId', 'deadline', 'isHammock', 'color', 'workRule', 'effortDriven', 'mspTaskType', 'levelingDelay',
  'p6DurationType', 'p6ActivityType', 'p6ProjectId', 'p6TaskId', 'p6ExplicitTargetWindow'];
const ENUMS: Record<string, readonly unknown[]> = {
  workRule: [...WORK_RULES, 'FIXED_X'], defaultWorkRule: [...WORK_RULES, 'FIXED_X'], mspTaskType: ['FIXED_UNITS', 'FIXED_DURATION', 'FIXED_WORK', 'fixed'],
  p6DurationType: ['DT_FixedDrtn', 'DT_FixedDUR2', 'DT_FixedRate', 'DT_FixedQty', 'DT_X'],
  p6ActivityType: ['TT_Task', 'TT_Rsrc', 'TT_LOE', 'TT_Mile', 'TT_FinMile', 'TT_WBS', 'TT_X'],
};
const TIME_KEYS = ['durationType', 'completion', 'durationUnit', 'scheduleDuration', 'durationMinutes', 'scheduleStart', 'scheduleFinish', 'earlyStart',
  'earlyFinish', 'lateStart', 'lateFinish', 'freeFloat', 'totalFloat', 'totalFloatMinutes', 'freeFloatMinutes', 'isCritical', 'actualStart',
  'actualFinish', 'actualDuration', 'remainingTime', 'remainingMinutes', 'floatPath', 'isNearCritical', 'interferingFloat'];
const SEQ_KEYS = ['type', 'lagDays', 'lagMinutes', 'lagUnit', 'lagPercent'];
const RES_KEYS = ['name', 'type', 'description', 'maxUnits', 'costPerHour', 'unitOfMeasure', 'color', 'calendarId', 'parentId'];
const ASG_KEYS = ['unitsPerDay', 'plannedUnitsPerDay', 'curve', 'plannedWorkMinutes', 'costAmount'];
const CAL_KEYS = ['name', 'description', 'workStartHour', 'workEndHour', 'hoursPerDay', 'workDays'];
const PROJECT_KEYS = ['name', 'description', 'startDate', 'endDate', 'statusDate', 'author', 'company', 'ifcSchema', 'wbsAutoNumber', 'defaultTaskDurationUnit',
  'ifcSchemaUnconfirmed', 'createdAt', 'modifiedAt', 'defaultWorkRule'];

type Given = Record<string, any>;
function mutate(given: Given): string {
  const tasks = given.tasks as Given[];
  const kind = pick(['task', 'time', 'time', 'time', 'seq', 'seq-add', 'seq-del', 'res', 'asg', 'asg-move', 'asg-add', 'cal', 'project', 'task-del-leaf', 'parent',
    'baseline', 'constraint', 'note', 'code', 'holiday', 'task-cal', 'res-cal', 'gid-del', 'lit', 'add-task', 'milestone', 'sched',
    'hours', 'hours', 'progress', 'progress', 'extlink', 'avail', 'avail', 'res-cost']);
  if (kind === 'hours' && tasks.length) {
    const task = pick(tasks);
    const minutes = pick([0, 30, 90, 480, 0.5, 123.25, 2400]);
    const hpd = (given.calendar.hoursPerDay ?? 8) || 8;
    task.time.durationUnit = 'hours';
    task.time.durationMinutes = minutes;
    task.time.scheduleDuration = pick([minutes / (hpd * 60), minutes / 480, 1]);
    if (rnd() < 0.5) { task.time.remainingMinutes = pick([0, 15, minutes]); task.time.remainingTime = pick([task.time.scheduleDuration * task.time.remainingMinutes / (minutes || 1), 0.1]); }
    else if (rnd() < 0.5) { delete task.time.remainingMinutes; delete task.time.remainingTime; }
    return `hours ${minutes}`;
  }
  if (kind === 'progress' && tasks.length) {
    const task = pick(tasks.filter(t => !t.childIds?.length));
    if (!task) return 'none';
    const op = pick(['start', 'finish', 'pct', 'status', 'clear']);
    if (op === 'start') task.time.actualStart = task.time.scheduleStart;
    if (op === 'finish') { task.time.actualStart = task.time.scheduleStart; task.time.actualFinish = task.time.scheduleFinish; task.time.completion = 1; task.status = 'COMPLETED'; }
    if (op === 'pct') { task.time.completion = pick([0.25, 0.5, 0.333, 1]); task.time.actualStart ??= task.time.scheduleStart; task.status = 'STARTED'; }
    if (op === 'status') task.status = pick(['NOT_STARTED', 'STARTED', 'COMPLETED']);
    if (op === 'clear') { delete task.time.actualStart; delete task.time.actualFinish; task.time.completion = 0; task.status = 'NOT_STARTED'; }
    return `progress ${op}`;
  }
  if (kind === 'extlink' && tasks.length) {
    const task = pick(tasks);
    task.externalLinks = pick([undefined, [], [{ id: 'x1', direction: 'predecessor', relType: 'FS', anchorDate: '2027-03-04T07:00', sourceRef: { projectId: 'p', taskId: 't' }, sourceMissing: false }],
      [{ id: '', direction: 'successor', relType: 'SS', lagDays: 2, anchorDate: '2027-03-04', sourceRef: { projectId: 'p', taskId: 't', taskName: 5 }, sourceMissing: true }]]);
    return `extlink ${JSON.stringify(task.externalLinks)?.slice(0, 20)}`;
  }
  const calendars = [given.calendar, ...(given.resourceCalendars ?? [])] as Given[];
  if (kind === 'baseline') {
    const baselines = (given.baselines ?? []) as Given[];
    const op = pick(['row', 'row-del', 'del', 'active', 'compared', 'add', 'name']);
    if (op === 'add' && tasks.length) {
      const id = `bl-n${Math.floor(rnd() * 1e6)}`;
      given.baselines = [...baselines, { id, name: pick(STRINGS), createdAt: pick(['2027-01-01T00:00:00.000Z', '2027-01-01']),
        tasks: tasks.slice(0, 3).map(t => ({ taskId: t.id, start: t.time.scheduleStart, finish: t.time.scheduleFinish, duration: t.time.scheduleDuration, isMilestone: t.isMilestone })) }];
      return 'bl-add';
    }
    if (!baselines.length) return 'none';
    const baseline = pick(baselines);
    if (op === 'row' && baseline.tasks.length) return mutateObject(pick(baseline.tasks as Given[]), ['start', 'finish', 'duration', 'isMilestone', 'milestoneKind', 'taskId'], 'blrow');
    if (op === 'row-del' && baseline.tasks.length) { baseline.tasks.splice(Math.floor(rnd() * baseline.tasks.length), 1); return 'bl-row-del'; }
    if (op === 'del') { given.baselines = baselines.filter(b => b !== baseline); return 'bl-del'; }
    if (op === 'active') { given.activeBaselineId = pick([baseline.id, undefined, null, 'nope']); return `bl-active=${given.activeBaselineId}`; }
    if (op === 'compared') { given.comparedBaselineIds = pick([[baseline.id], [], undefined, ['nope'], [baseline.id, baseline.id]]); return `bl-compared`; }
    if (op === 'name') return mutateObject(baseline, ['name', 'createdAt', 'projectEnd', 'projectDuration'], 'bl');
    return 'none';
  }
  if (kind === 'constraint' && tasks.length) {
    const task = pick(tasks);
    const key = pick(['constraint', 'constraint2']);
    task[key] = pick([undefined, { type: pick(['SNET', 'FNLT', 'MSO', 'ALAP', 'XX']), date: pick(DATES) }, { type: 'SNET', date: '2027-03-04T07:00', hard: pick([true, false]) }]);
    return `${key}=${JSON.stringify(task[key])}`;
  }
  if (kind === 'note' && tasks.length) {
    const task = pick(tasks);
    task.notes = pick([undefined, [], [{ id: 'n1', text: pick(STRINGS), done: pick([true, false]) }], [{ id: 'n1', text: 'x' }]]);
    return `notes=${JSON.stringify(task.notes)}`;
  }
  if (kind === 'code' && tasks.length) {
    const task = pick(tasks);
    const types = (given.activityCodeTypes ?? []) as Given[];
    const defs = (given.customFieldDefs ?? []) as Given[];
    if (rnd() < 0.5) {
      const type = types.length ? pick(types) : undefined;
      task.activityCodes = pick([undefined, {}, type && type.values.length ? { [type.id]: pick(type.values as Given[]).id } : { x: 'y' }, { nope: 'v' }]);
      return `codes=${JSON.stringify(task.activityCodes)}`;
    }
    const def = defs.length ? pick(defs) : undefined;
    task.customFields = pick([undefined, {}, def ? { [def.id]: pick([1, 'x', true, 2.5, '']) } : { x: 1 }]);
    return `fields=${JSON.stringify(task.customFields)}`;
  }
  if (kind === 'holiday') {
    const calendar = pick(calendars);
    calendar.holidays = [...(calendar.holidays ?? []), { name: pick(STRINGS), startDate: pick(DATES), endDate: pick(DATES) }];
    return 'holiday';
  }
  if (kind === 'task-cal' && tasks.length) { const task = pick(tasks); task.calendarId = pick([...calendars.map(c => c.id), undefined, 'nope']); return `task-cal=${task.calendarId}`; }
  if (kind === 'avail' && given.resources?.length) {
    const res = pick(given.resources as Given[]);
    res.availabilitySteps = pick([undefined, [], [{ from: '2027-03-01', maxUnits: 2 }], [{ from: '2027-03-01', maxUnits: 0.5 }, { from: '2027-02-01', maxUnits: 1 }],
      [{ from: '2027-02-01', maxUnits: 1 }, { from: '2027-03-01', maxUnits: 1 / 3 }], [{ from: '2027-03-01T07:00', maxUnits: 1 }], [{ from: ' 2027-03-01', maxUnits: 1 }],
      [{ from: '2027-03-01', maxUnits: 1, x: 1 }], [{ from: '2027-03-01', maxUnits: NaN }], [{ from: '2027-03-01', maxUnits: 1e-7 }], [{ from: '2027-02-30', maxUnits: 1 }],
      [{ from: '2027-03-01', maxUnits: 2 }, { from: '2027-03-01', maxUnits: 1 }], [{ from: '2027-03-01', maxUnits: -0 }]]);
    return `avail=${JSON.stringify(res.availabilitySteps)}`;
  }
  if (kind === 'res-cal' && given.resources?.length) { const res = pick(given.resources as Given[]); res.calendarId = pick([...calendars.map(c => c.id), undefined, 'nope']); return `res-cal=${res.calendarId}`; }
  if (kind === 'gid-del' && given.ifcGlobalIds) {
    const keys = Object.keys(given.ifcGlobalIds);
    if (!keys.length) return 'none';
    const key = pick(keys);
    given.ifcGlobalIds = { ...given.ifcGlobalIds };
    if (rnd() < 0.5) delete given.ifcGlobalIds[key]; else given.ifcGlobalIds[key] = given.ifcGlobalIds[pick(keys)];
    return `gid ${key.split(':')[0]}`;
  }
  if (kind === 'lit') { given.ifcLiteralCalendarIds = pick([undefined, [], [given.calendar.id], calendars.map(c => c.id)]); return `lit=${JSON.stringify(given.ifcLiteralCalendarIds)}`; }
  if (kind === 'add-task' && tasks.length) {
    const template = structuredClone(pick(tasks.filter(t => !t.childIds?.length)) ?? tasks[0]);
    const id = `nieuw-${Math.floor(rnd() * 1e6)}`;
    const parent = pick([undefined, ...tasks.filter(t => t.childIds?.length)]);
    Object.assign(template, { id, childIds: [], resourceIds: [], parentId: parent?.id ?? null });
    if (parent) parent.childIds = [...parent.childIds, id];
    tasks.splice(Math.floor(rnd() * (tasks.length + 1)), 0, template);
    return 'add-task';
  }
  if (kind === 'milestone' && tasks.length) {
    const task = pick(tasks.filter(t => !t.childIds?.length));
    if (!task) return 'none';
    task.isMilestone = !task.isMilestone;
    if (task.isMilestone) { task.time.scheduleDuration = 0; task.time.scheduleFinish = task.time.scheduleStart; task.milestoneKind = pick([undefined, 'START', 'FINISH']); }
    return `milestone=${task.isMilestone}`;
  }
  if (kind === 'sched') {
    given.project.schedulingOptions = { ...(given.project.schedulingOptions ?? {}), [pick(['lagCalendar', 'floatPaths', 'nearCriticalThreshold', 'x'])]: pick(['predecessor', 'successor', 'projectDefault', '24hour', 1, true, undefined]) };
    return 'sched';
  }
  if (kind === 'task' && tasks.length) return mutateObject(pick(tasks), TASK_KEYS, 'task');
  if (kind === 'time' && tasks.length) return mutateObject(pick(tasks).time, TIME_KEYS, 'time');
  if (kind === 'seq' && given.sequences.length) return mutateObject(pick(given.sequences), SEQ_KEYS, 'seq');
  if (kind === 'seq-add' && tasks.length > 1) {
    const a = pick(tasks), b = pick(tasks);
    given.sequences.push({ id: `nieuw-${Math.floor(rnd() * 1e6)}`, predecessorId: a.id, successorId: b.id, type: pick(['FINISH_START', 'START_START', 'FINISH_FINISH']), lagDays: pick([0, 1, 0.5]) });
    return 'seq-add';
  }
  if (kind === 'seq-del' && given.sequences.length) { given.sequences.splice(Math.floor(rnd() * given.sequences.length), 1); return 'seq-del'; }
  if (kind === 'res-cost' && given.resources?.length) { const res = pick(given.resources as Given[]); res.type = 'COST'; return `res-cost=${res.id}`; }
  if (kind === 'res' && given.resources?.length) return mutateObject(pick(given.resources), RES_KEYS, 'res');
  if (kind === 'asg' && given.assignments?.length) return mutateObject(pick(given.assignments), ASG_KEYS, 'asg');
  if (kind === 'asg-move' && given.assignments?.length > 1) {
    const [a] = given.assignments.splice(Math.floor(rnd() * given.assignments.length), 1);
    given.assignments.push(a);
    return 'asg-move';
  }
  if (kind === 'asg-add' && given.resources?.length && tasks.length) {
    const task = pick(tasks.filter(t => !t.childIds?.length));
    if (!task) return 'none';
    const resource = pick(given.resources as Given[]);
    given.assignments ??= [];
    given.assignments.splice(Math.floor(rnd() * (given.assignments.length + 1)), 0, { id: `asgn-n${Math.floor(rnd() * 1e6)}`, taskId: task.id, resourceId: resource.id, unitsPerDay: pick([1, 0.5, 8]) });
    if (!task.resourceIds.includes(resource.id)) task.resourceIds = [...task.resourceIds, resource.id];
    return 'asg-add';
  }
  if (kind === 'cal') return mutateObject(pick([given.calendar, ...(given.resourceCalendars ?? [])]), CAL_KEYS, 'cal');
  if (kind === 'project') return mutateObject(given.project, PROJECT_KEYS, 'project');
  if (kind === 'task-del-leaf') {
    const leaf = pick(tasks.filter(t => !t.childIds?.length));
    if (!leaf) return 'none';
    given.tasks = tasks.filter(t => t !== leaf);
    for (const t of given.tasks) if (t.childIds?.includes(leaf.id)) t.childIds = t.childIds.filter((id: string) => id !== leaf.id);
    given.sequences = given.sequences.filter((s: Given) => s.predecessorId !== leaf.id && s.successorId !== leaf.id);
    given.assignments = (given.assignments ?? []).filter((a: Given) => a.taskId !== leaf.id);
    return 'task-del-leaf';
  }
  if (kind === 'parent' && tasks.length > 2) {
    const child = pick(tasks.filter(t => !t.childIds?.length));
    const parent = pick(tasks.filter(t => t !== child));
    if (!child || !parent) return 'none';
    for (const t of tasks) if (t.childIds?.includes(child.id)) t.childIds = t.childIds.filter((id: string) => id !== child.id);
    child.parentId = parent.id;
    parent.childIds = [...(parent.childIds ?? []), child.id];
    return 'parent';
  }
  return 'none';
}

const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { ifcxInputWithoutXerArchive } = await import('@/state/ifcxGuard');
type OpenedStore = Awaited<ReturnType<typeof openInStore>>['store'];
const saveInputOf = (store: OpenedStore): Given => {
  const state = store.getState();
  return { ...buildWriteIFCInput(state, 'planOnly'), ...(state.ifcxReferences ?? {}) };
};

function withCodesFieldsAndBaselines(store: OpenedStore): void {
  const api = store.getState();
  const type = api.addActivityCodeType('Fase');
  const first = api.addActivityCodeValue(type, { code: 'A', description: 'Ruwbouw' });
  const second = api.addActivityCodeValue(type, { code: 'B', description: 'Afbouw é' });
  const text = api.addCustomField('Opmerking', 'text');
  const count = api.addCustomField('Aantal', 'integer');
  const flag = api.addCustomField('Vlag', 'boolean');
  const cost = api.addCustomField('Kosten', 'cost');
  const leaves = store.getState().tasks.filter(task => task.childIds.length === 0);
  leaves.forEach((task, index) => {
    if (index % 2 === 0) api.setTaskActivityCode(task.id, type, index % 4 === 0 ? first : second);
    if (index % 3 === 0) api.setTaskCustomField(task.id, text, `waarde ${index}`);
    if (index % 3 === 1) api.setTaskCustomField(task.id, count, index);
    if (index % 5 === 0) api.setTaskCustomField(task.id, flag, true);
    if (index % 7 === 0) api.setTaskCustomField(task.id, cost, 12.5);
  });
  api.saveBaseline('B1');
  if (leaves.length > 3) api.deleteTask(leaves[1].id);
  api.saveBaseline('B2');
  store.getState().runCPM();
}

const files = [
  ...readdirSync(join(root, 'public/examples')).filter(name => name.endsWith('.ifc')).map(name => join(root, 'public/examples', name)),
  ...readdirSync(join(root, 'tests/fixtures/ifcx/eigen')).filter(name => name.endsWith('.ifcx')).map(name => join(root, 'tests/fixtures/ifcx/eigen', name)),
];
const bases: [string, Given][] = [];
for (const file of files) {
  const name = file.split('/').pop()!;
  const { store } = await openInStore(new Uint8Array(readFileSync(file)), name, {});
  store.getState().runCPM();
  bases.push([name, saveInputOf(store)]);
  withCodesFieldsAndBaselines(store);
  bases.push([`${name} met codes, velden en baselines`, saveInputOf(store)]);
}
{
  const generated = generateBenchmarkProject(300, { seed: 0x5eed });
  const { store } = await openInStore(new TextEncoder().encode(writeIFC(generated)), 'benchmark.ifc', {});
  store.getState().runCPM();
  bases.push(['benchmark met 300 taken na F5', saveInputOf(store)]);
}

installDOMParser();
const listed = (dir: string, extension: string) => readdirSync(join(root, dir)).filter(name => name.endsWith(extension)).map(name => `${dir}/${name}`);
const imported: [string, Uint8Array][] = [
  ...['extern', 'planningsimport', 'vreemd'].flatMap(dir => listed(`tests/fixtures/ifcx/${dir}`, '.ifcx')),
  ...listed('tests/browser/fixtures/msproject', '.xml'), 'tests/browser/fixtures/statusdatum-1700.xml',
  'tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml', ...listed('tests/browser/fixtures/xer', '.xer'),
].map(path => [path, new Uint8Array(readFileSync(join(root, path)))] as [string, Uint8Array]);
imported.push(['P6XML_FIXTURE.xml', new TextEncoder().encode(P6XML_FIXTURE)], ['MSPDI_FIXTURE.xml', new TextEncoder().encode(MSPDI_FIXTURE)],
  ['CSV_FIXTURE.csv', new TextEncoder().encode(String(CSV_FIXTURE))]);
const importedPlans: [string, Given][] = [];
const unopened: string[] = [];
for (const [path, bytes] of imported) {
  let opened;
  try { opened = await openInStore(bytes, path.split('/').pop()!, {}); } catch { unopened.push(path); continue; }
  const { store } = opened;
  const input = () => ({ ...ifcxInputWithoutXerArchive(saveInputOf(store) as never), ...(store.getState().ifcxReferences ?? {}) }) as Given;
  importedPlans.push([`${path} na openen`, input()]);
  store.getState().runCPM();
  importedPlans.push([`${path} na F5`, input()]);
}

const same = (a: Outcome | undefined, b: Outcome | undefined) => a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b);

function routeProblem(given: Given): { problem?: string; direct: boolean; stepRefused?: string } {
  const run = (route: 'direct' | 'step', selfCheck: boolean) => outcome(() => writeIfcxRoute(route, structuredClone(given) as never, CLOCK, selfCheck));
  const written = outcome(() => writeIfcx(structuredClone(given) as never, CLOCK));
  const step = run('step', true);
  const stepRefused = step !== undefined && 'refused' in step ? step.refused : undefined;
  const direct = run('direct', false);
  if (direct === undefined || !('text' in direct)) {
    return same(written, step) ? { direct: false, stepRefused } : { problem: `buiten de directe route geeft writeIfcx ${shown(written)}, de STEP-route ${shown(step)}`, direct: false, stepRefused };
  }
  const problems: string[] = [];
  if (!same(written, direct)) problems.push(`writeIfcx geeft ${shown(written)} in plaats van de tekst van de directe route`);
  const stepText = run('step', false);
  if (!same(stepText, direct)) problems.push(`de STEP-route zonder zelfcontrole geeft ${stepText && 'text' in stepText ? 'een andere tekst' : shown(stepText)}`);
  const checked = run('direct', true);
  if (!same(checked, direct)) problems.push(`readIfcx van de uitvoer geeft een andere planning dan de directe route schreef: ${shown(checked)}`);
  if (stepRefused !== undefined && stepRefused !== 'self-check') problems.push(`de STEP-route weigert met ${stepRefused}`);
  return { problem: problems.length ? problems.join('; ') : undefined, direct: true, stepRefused };
}

test('elke planning uit de voorbeelden, de IFCX-fixtures en de benchmark gaat de directe route, geeft byte voor byte de tekst van de STEP-route en leest terug als de planning die ze schreef', () => {
  const wrong: string[] = [];
  for (const [label, base] of bases) {
    const { problem, direct } = routeProblem(base);
    if (!direct) wrong.push(`${label}: niet via de directe route`);
    if (problem) wrong.push(`${label}: ${problem}`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(bases.some(([, base]) => (base.tasks as Given[]).some(task => task.time.durationUnit === 'hours')), 'er is een urentaak');
  assert.ok(bases.some(([, base]) => (base.resources as Given[] | undefined)?.some(resource => resource.availabilitySteps?.length)), 'er is een beschikbaarheidsstap');
});

const CONTEXT = 'samenhang met de STEP-lezing';
const FALLBACKS: Record<string, string> = {
  'tests/browser/fixtures/msproject/budget.xml na openen': 'withheldTaskTimeFields',
  'tests/browser/fixtures/msproject/schoon.xml na openen': 'withheldTaskTimeFields',
  'tests/browser/fixtures/msproject/verslag.xml na openen': 'withheldTaskTimeFields',
  'MSPDI_FIXTURE.xml na openen': 'withheldTaskTimeFields',
  'P6XML_FIXTURE.xml na openen': 'withheldTaskTimeFields',
  'tests/browser/fixtures/statusdatum-1700.xml na openen': 'recordedSourceFormat',
  'tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml na openen': 'task.float',
  'tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml na F5': 'task.float',
  'tests/browser/fixtures/xer/onbekend-taaktype.xer na openen': CONTEXT,
  'tests/browser/fixtures/xer/onbekend-taaktype.xer na F5': CONTEXT,
  'tests/browser/fixtures/xer/zonder-bijzonderheden.xer na openen': CONTEXT,
  'tests/browser/fixtures/xer/zonder-bijzonderheden.xer na F5': CONTEXT,
  'tests/browser/fixtures/xer/zonder-geplande-start.xer na openen': CONTEXT,
  'tests/browser/fixtures/xer/zonder-geplande-start.xer na F5': CONTEXT,
  'tests/fixtures/ifcx/planningsimport/gevel.ifcx na openen': CONTEXT,
  'tests/fixtures/ifcx/planningsimport/gevel.ifcx na F5': CONTEXT,
};
const UNOPENED: string[] = [
  'tests/fixtures/ifcx/extern/zonder-bouwdelen.ifcx',
  'tests/fixtures/ifcx/planningsimport/ongeldig-veld.ifcx',
  'tests/fixtures/ifcx/planningsimport/oud-attribuut.ifcx',
  'tests/fixtures/ifcx/vreemd/werkpakketten.ifcx',
];

test('elke ingelezen planning uit de fixtures (IFCX van buiten, MSPDI, P6 XML, XER en CSV) gaat de directe route, behalve de vastgelegde uitzonderingen, en elke uitkomst is die van de STEP-route', () => {
  const wrong: string[] = [];
  const fallbacks: Record<string, string> = {};
  for (const [label, given] of importedPlans) {
    const { problem, direct } = routeProblem(given);
    if (problem) wrong.push(`${label}: ${problem}`);
    if (direct) bases.push([label, given]);
    else fallbacks[label] = outsideDirectClass(given as never) ?? CONTEXT;
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(unopened, UNOPENED);
  assert.deepEqual(fallbacks, FALLBACKS);
});

test(`opslaan als IFCX bij ${SAMPLES} gemuteerde planningen (vaste seed): de directe route geeft de tekst van de STEP-route en leest terug als haar planning, en elke andere planning krijgt precies de uitkomst van de STEP-route met haar zelfcontrole`, () => {
  const wrong: string[] = [];
  const counts = { direct: 0, refused: 0, stepSelfCheckOnly: 0 };
  for (let sample = 0; sample < SAMPLES; sample++) {
    const [label, base] = pick(bases);
    const given = structuredClone(base);
    const steps = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => mutate(given));
    const { problem, direct, stepRefused } = routeProblem(given);
    if (direct) counts.direct++;
    if (stepRefused !== undefined) counts.refused++;
    if (direct && stepRefused === 'self-check') counts.stepSelfCheckOnly++;
    if (problem && wrong.length < 10) wrong.push(`${label}, ${steps.join(' ; ')}: ${problem}`);
  }
  console.log(`   ${counts.direct} van ${SAMPLES} via de directe route, ${counts.refused} geweigerd door de STEP-route, `
    + `waarvan ${counts.stepSelfCheckOnly} alleen door een verschil van de STEP-lezing in een afgeleid veld`);
  assert.deepEqual(wrong, []);
  assert.ok(counts.direct >= SAMPLES / 4, `de directe route schreef maar ${counts.direct} van ${SAMPLES} planningen`);
  assert.ok(counts.refused > 0, 'de fuzz raakt ook weigeringen');
});

console.log(`\nIFCX, de directe route: ${passed} proeven geslaagd, ${failed} fouten`);
if (failed > 0) process.exit(1);
checkVoltooid();
