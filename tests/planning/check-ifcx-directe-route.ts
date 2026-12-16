import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readIfcx, writeIfcx, writeIfcxWithChoices } from '@/services/ifc/ifcx';
import { writeIfcxRoute } from '@/services/ifc/ifcx/ifcxWriter';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';
import { CLOCK } from './ifcxProof';
import { WORK_RULES } from '@/types/workRule';
import { RESOURCE_CURVES, RESOURCE_TYPES } from '@/types/resource';
import { hasOwn } from '@/utils/guards';
import { outsideDirectClass } from '@/services/ifc/ifcx/directPlanning';
import { installDOMParser } from './xmldom-shim';
import { CSV_FIXTURE, MSPDI_FIXTURE, P6XML_FIXTURE } from '../fixtures/recordedTimesFormats';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
globalThis.Date = new Proxy(Date, {
  construct: (real, args) => Reflect.construct(real, args.length > 0 ? args : [CLOCK.getTime()]),
  get: (real, key) => (key === 'now' ? () => CLOCK.getTime() : Reflect.get(real, key)),
});
const SAMPLES = Number(process.env.OPS_DIRECT_SAMPLES ?? 900);
let seed = Number(process.env.OPS_DIRECT_SEED ?? 804);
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

function candidates(current: unknown, key: string, label: string): unknown[] {
  const named = ENUMS[`${label}.${key}`] ?? ENUMS[key];
  if (named) return [...named, undefined, ''];
  if (/date|start|finish|stop|resume|deadline|createdAt|modifiedAt|from$/i.test(key) && (typeof current === 'string' || current === undefined)) return [...DATES, undefined];
  if (typeof current === 'number') return [...NUMBERS, undefined];
  if (typeof current === 'boolean') return [true, false, undefined];
  if (typeof current === 'string') return [...STRINGS, undefined, current + 'X'];
  if (current === undefined || current === null) return [...NUMBERS.slice(0, 4), ...STRINGS.slice(0, 2), true, false, '2027-03-04T07:00', null];
  return [undefined, null];
}

function mutateObject(target: Record<string, unknown>, keys: readonly string[], label: string): string {
  const key = pick(keys);
  const value = pick(candidates(target[key], key, label));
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
  'asg.curve': [...RESOURCE_CURVES, 'UNIFORM', 'uniform'], 'res.type': [...RESOURCE_TYPES, 'X'],
  'seq.type': ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH', 'X'], 'seq.lagUnit': ['ELAPSEDTIME', 'WORKTIME', 'X'],
  'time.durationType': ['WORKTIME', 'ELAPSEDTIME', 'X'], 'time.durationUnit': ['days', 'hours', 'X'],
  'task.taskType': ['CONSTRUCTION', 'NOTDEFINED', 'USERDEFINED', 'X'], 'task.status': ['NOT_STARTED', 'STARTED', 'COMPLETED', 'X'],
  'task.milestoneKind': ['START', 'FINISH', 'X'], 'project.defaultTaskDurationUnit': ['days', 'hours', 'X'],
  'res.color': ['#FF0000', '#ff0000', '#AbCdEf', 'red', '#FFF', '#12345G'], 'blrow.costCurve': [[0, 0.5, 1], [], [1, 0.5], [0, NaN], 'x'],
  'blrow.sourceTaskId': ['', 'A100', ' A 1 '], 'blrow.sourceTaskCode': ['', 'A100', 'ü'], 'bl.sourceProjectId': ['', 'P1', ' '],
};
const ODD_IDS = ['nieuw', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '', ' ', 'a:b', 'task:1', 'ü ✓', '1', '0',
  'res-ifc-0Ab', 'seq-ifc-0Ab', 'rescal-ifc-0Ab', 'cal-default', 'x'.repeat(300), 'x'.repeat(256), 'x'.repeat(257), 'a\u0001b', 'tab\tid', 'del\u007f'];
const oddId = () => (rnd() < 0.5 ? `${pick(ODD_IDS)}${Math.floor(rnd() * 3) || ''}` : pick(ODD_IDS));

const SEED_KINDS: Record<string, string> = { task: 'task', res: 'res', seq: 'seq', cal: 'cal', asgn: 'asgn', bl: 'bl' };
function moveSeed(given: Given, kind: string, from: string, to: string): void {
  if (!given.ifcGlobalIds) return;
  const ids = { ...given.ifcGlobalIds };
  const guid = ids[`${kind}:${from}`];
  delete ids[`${kind}:${from}`];
  if (guid !== undefined && rnd() < 0.6) ids[`${kind}:${to}`] = guid;
  given.ifcGlobalIds = ids;
}
const swap = (value: unknown, from: string, to: string) => (value === from ? to : value);
function renameObject(given: Given, kind: string, from: string, to: string): void {
  const tasks = given.tasks as Given[];
  if (kind === 'task') {
    for (const task of tasks) {
      if (task.id === from) task.id = to;
      task.parentId = swap(task.parentId, from, to);
      task.childIds = task.childIds.map((id: string) => swap(id, from, to));
    }
    for (const sequence of given.sequences as Given[]) {
      sequence.predecessorId = swap(sequence.predecessorId, from, to);
      sequence.successorId = swap(sequence.successorId, from, to);
    }
    for (const assignment of (given.assignments ?? []) as Given[]) assignment.taskId = swap(assignment.taskId, from, to);
    if (rnd() < 0.7) for (const baseline of (given.baselines ?? []) as Given[]) for (const row of baseline.tasks) row.taskId = swap(row.taskId, from, to);
    if (given.recordedFields && hasOwn(given.recordedFields, from)) {
      const fields = given.recordedFields[from];
      given.recordedFields = Object.fromEntries(Object.entries(given.recordedFields).filter(([id]) => id !== from));
      if (rnd() < 0.7) Object.defineProperty(given.recordedFields, to, { value: fields, enumerable: true, writable: true, configurable: true });
    }
  }
  if (kind === 'res') {
    for (const resource of (given.resources ?? []) as Given[]) {
      if (resource.id === from) resource.id = to;
      resource.parentId = swap(resource.parentId, from, to);
    }
    for (const assignment of (given.assignments ?? []) as Given[]) assignment.resourceId = swap(assignment.resourceId, from, to);
    for (const entry of given.project.schedulingOptions?.leveling?.resources ?? []) entry.resourceId = swap(entry.resourceId, from, to);
    for (const task of tasks) task.resourceIds = task.resourceIds.map((id: string) => swap(id, from, to));
    if (rnd() < 0.5) {
      const options = given.project.schedulingOptions ?? {};
      const leveling = options.leveling ?? {};
      given.project.schedulingOptions = { ...options, leveling: { ...leveling, resources: [...(leveling.resources ?? []), { resourceId: to, maxUnitsPerHour: pick([1, 2, 0.5]) }] } };
    }
  }
  if (kind === 'seq') for (const sequence of given.sequences as Given[]) if (sequence.id === from) sequence.id = to;
  if (kind === 'cal') {
    for (const calendar of (given.resourceCalendars ?? []) as Given[]) if (calendar.id === from) calendar.id = to;
    for (const task of tasks) task.calendarId = swap(task.calendarId, from, to);
    for (const resource of (given.resources ?? []) as Given[]) resource.calendarId = swap(resource.calendarId, from, to);
    if (given.ifcLiteralCalendarIds) given.ifcLiteralCalendarIds = given.ifcLiteralCalendarIds.map((id: string) => swap(id, from, to));
  }
  if (kind === 'asgn') for (const assignment of (given.assignments ?? []) as Given[]) if (assignment.id === from) assignment.id = to;
  if (kind === 'bl') {
    for (const baseline of (given.baselines ?? []) as Given[]) if (baseline.id === from) baseline.id = to;
    given.activeBaselineId = swap(given.activeBaselineId, from, to);
    if (given.comparedBaselineIds) given.comparedBaselineIds = given.comparedBaselineIds.map((id: string) => swap(id, from, to));
  }
  moveSeed(given, SEED_KINDS[kind], from, to);
}

function idsOf(given: Given, kind: string): string[] {
  if (kind === 'task') return (given.tasks as Given[]).map(task => task.id);
  if (kind === 'res') return ((given.resources ?? []) as Given[]).map(resource => resource.id);
  if (kind === 'seq') return (given.sequences as Given[]).map(sequence => sequence.id);
  if (kind === 'cal') return ((given.resourceCalendars ?? []) as Given[]).map(calendar => calendar.id).filter(id => id !== given.calendar.id);
  if (kind === 'asgn') return ((given.assignments ?? []) as Given[]).map(assignment => assignment.id);
  return ((given.baselines ?? []) as Given[]).map(baseline => baseline.id);
}

function canonicalGlobalIds(given: Given): Record<string, string> | undefined {
  try {
    return readIfcx(new TextEncoder().encode(writeIfcx(structuredClone(given) as never, CLOCK))).ifcGlobalIds ?? undefined;
  } catch {
    return undefined;
  }
}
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
    'hours', 'hours', 'progress', 'progress', 'extlink', 'avail', 'avail', 'res-cost', 'rename', 'rename', 'rename', 'rename', 'leveling', 'leveling',
    'lib-cal', 'lib-cal', 'gid-steal', 'gid-steal', 'orphan', 'orphan', 'recorded', 'meta']);
  if (kind === 'recorded' && tasks.length) {
    const task = pick(tasks);
    const fields = pick([undefined, [], ['scheduleStart'], ['scheduleStart', 'scheduleFinish', 'earlyStart'], ['x'], ['scheduleDuration', 'remainingTime']]);
    const record = { ...(given.recordedFields ?? {}) };
    if (fields === undefined) delete record[task.id]; else Object.defineProperty(record, task.id, { value: fields, enumerable: true, writable: true, configurable: true });
    if (rnd() < 0.2) record[pick(['spook', 'constructor'])] = ['scheduleStart'];
    given.recordedFields = pick([record, record, undefined]);
    return `recorded ${JSON.stringify(fields)}`;
  }
  if (kind === 'meta') {
    const key = pick(['importPristine', 'recordedTimesOrigin', 'timeModel']);
    given[key] = pick<unknown>(key === 'importPristine' ? [true, false, undefined] : key === 'timeModel' ? ['MINUTES-1', 'MINUTES-0', undefined, 'X'] : ['ifc-own', 'ifc', 'xer', undefined]);
    return `meta ${key}=${given[key]}`;
  }
  if (kind === 'rename') {
    const object = pick(['task', 'res', 'res', 'seq', 'cal', 'asgn', 'bl']);
    const ids = idsOf(given, object);
    if (!ids.length) return 'none';
    const from = pick(ids), to = oddId();
    renameObject(given, object, from, to);
    return `rename ${object} ${JSON.stringify(from).slice(0, 30)}→${JSON.stringify(to).slice(0, 30)}`;
  }
  if (kind === 'leveling') {
    const resources = idsOf(given, 'res');
    const entry = () => ({ resourceId: pick([...resources, ...resources, 'nope', ...resources.map(id => `res-ifc-${id}`)]), ...(rnd() < 0.5 ? { maxUnitsPerHour: pick([1, 2, 0.25]) } : {}) });
    given.project.schedulingOptions = { ...(given.project.schedulingOptions ?? {}), leveling: {
      ...(rnd() < 0.5 ? { levelAllResources: pick([true, false]) } : {}), ...(rnd() < 0.3 ? { preserveScheduledDates: pick([true, false]) } : {}),
      ...(rnd() < 0.3 ? { priority: [{ field: pick(['priority', 'totalFloat', 'x']), direction: pick(['ASC', 'DESC']) }] } : {}),
      resources: Array.from({ length: Math.floor(rnd() * 4) }, entry),
    } };
    return `leveling ${JSON.stringify(given.project.schedulingOptions.leveling.resources).slice(0, 60)}`;
  }
  if (kind === 'lib-cal') {
    const library = (given.resourceCalendars ??= []) as Given[];
    const source = pick([given.calendar, ...library]);
    const made = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => {
      const copy = { ...structuredClone(source), id: rnd() < 0.5 ? oddId() : `lib-${Math.floor(rnd() * 1e6)}` };
      if (rnd() < 0.4) copy.name = pick(STRINGS);
      library.push(copy);
      return copy.id as string;
    });
    for (const task of tasks) if (rnd() < 0.2) task.calendarId = pick(made);
    for (const resource of (given.resources ?? []) as Given[]) if (rnd() < 0.2) resource.calendarId = pick(made);
    const all = [given.calendar.id, ...library.map(calendar => calendar.id)];
    given.ifcLiteralCalendarIds = all.filter(() => rnd() < 0.6).sort(() => rnd() - 0.5);
    return `lib-cal ${made.length} lit=${JSON.stringify(given.ifcLiteralCalendarIds).slice(0, 40)}`;
  }
  if (kind === 'gid-steal') {
    const canonical = canonicalGlobalIds(given);
    if (!canonical) return 'none';
    const stolen = pick(Object.entries(canonical).filter(([seed]) => /^(asgn|bl|seq|res|cal|task|proj|wp|ws):/.test(seed)));
    if (!stolen) return 'none';
    const victim = pick(['task', 'task', 'res', 'seq', 'bl', 'cal', 'proj', 'ghost', 'ghost']);
    if (victim === 'ghost') {
      given.ifcGlobalIds = { ...(given.ifcGlobalIds ?? {}), [`${pick(['task', 'res', 'seq', 'cal', 'asgn', 'bl'])}:spook-${Math.floor(rnd() * 1e6)}`]: stolen[1] };
      return `gid-steal ${stolen[0].split(':')[0]}→spook`;
    }
    const id = victim === 'proj' ? given.project.id : pick(idsOf(given, victim));
    if (id === undefined) return 'none';
    given.ifcGlobalIds = { ...(given.ifcGlobalIds ?? {}), [`${victim}:${id}`]: stolen[1] };
    return `gid-steal ${stolen[0].split(':')[0]}→${victim}`;
  }
  if (kind === 'orphan' && tasks.length) {
    const template = pick(tasks);
    const row = { taskId: pick([oddId(), oddId(), 'verwijderd']), start: template.time.scheduleStart, finish: template.time.scheduleFinish,
      duration: template.time.scheduleDuration, isMilestone: template.isMilestone };
    const baselines = (given.baselines ??= []) as Given[];
    if (!baselines.length || rnd() < 0.3) baselines.push({ id: rnd() < 0.5 ? oddId() : `bl-o${Math.floor(rnd() * 1e6)}`, name: 'O', createdAt: '2027-01-01T00:00:00.000Z', tasks: [row] });
    else pick(baselines).tasks.push(row);
    return `orphan ${JSON.stringify(row.taskId).slice(0, 30)}`;
  }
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
    if (op === 'row' && baseline.tasks.length) {
      return mutateObject(pick(baseline.tasks as Given[]), ['start', 'finish', 'duration', 'isMilestone', 'milestoneKind', 'taskId', 'costCurve', 'sourceTaskId', 'sourceTaskCode'], 'blrow');
    }
    if (op === 'row-del' && baseline.tasks.length) { baseline.tasks.splice(Math.floor(rnd() * baseline.tasks.length), 1); return 'bl-row-del'; }
    if (op === 'del') { given.baselines = baselines.filter(b => b !== baseline); return 'bl-del'; }
    if (op === 'active') { given.activeBaselineId = pick([baseline.id, undefined, null, 'nope']); return `bl-active=${given.activeBaselineId}`; }
    if (op === 'compared') { given.comparedBaselineIds = pick([[baseline.id], [], undefined, ['nope'], [baseline.id, baseline.id]]); return `bl-compared`; }
    if (op === 'name') return mutateObject(baseline, ['name', 'createdAt', 'projectEnd', 'projectDuration', 'sourceProjectId'], 'bl');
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
    task.customFields = pick([undefined, {}, def ? { [def.id]: pick([1, 'x', true, 2.5, '', -0, 1e21, 0.1 + 0.2, ' spatie ', 'a\nb', false, 0, 2 ** 53 + 2]) } : { x: 1 }]);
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

function firstDifference(step: string, direct: string): string {
  let at = 0;
  while (at < step.length && step[at] === direct[at]) at++;
  const from = Math.max(0, at - 60);
  return `STEP …${JSON.stringify(step.slice(from, at + 80))}… direct …${JSON.stringify(direct.slice(from, at + 80))}…`;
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
  if (!same(stepText, direct)) problems.push(`de STEP-route zonder zelfcontrole geeft ${stepText && 'text' in stepText ? `een andere tekst (${firstDifference(stepText.text, direct.text)})` : shown(stepText)}`);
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

const zuidas = () => structuredClone(bases.find(([label]) => label === '03-kantoorgebouw-zuidas.ifc')![1]);
const reopened = (given: Given) => readIfcx(new TextEncoder().encode(writeIfcx(structuredClone(given) as never, CLOCK)));
const noRouteProblem = (given: Given) => assert.equal(routeProblem(given).problem, undefined);

test('review #1709 ronde 1, punt 2: een taak met de GlobalId die een toewijzing pas in de canonieke planning krijgt, weigert zoals de STEP-route', () => {
  const given = zuidas();
  const canonical = reopened(given).ifcGlobalIds!;
  const [, assignmentGuid] = Object.entries(canonical).find(([seed]) => seed.startsWith('asgn:'))!;
  given.ifcGlobalIds = { ...given.ifcGlobalIds, [`task:${given.tasks[0].id}`]: assignmentGuid };
  assert.deepEqual(outcome(() => writeIfcx(structuredClone(given) as never, CLOCK)), { refused: 'inconsistent' });
  noRouteProblem(given);
});

test('review #1709 ronde 1, punt 3: nivelleren volgt het nieuwe id van een resource die de app maakte', () => {
  const given = zuidas();
  const first = given.resources[0].id as string;
  given.resources[0].id = 'new-crane';
  for (const assignment of given.assignments as Given[]) if (assignment.resourceId === first) assignment.resourceId = 'new-crane';
  for (const task of given.tasks as Given[]) task.resourceIds = task.resourceIds.map((id: string) => (id === first ? 'new-crane' : id));
  const ids = { ...given.ifcGlobalIds };
  delete ids[`res:${first}`];
  given.ifcGlobalIds = ids;
  given.project.schedulingOptions = { ...given.project.schedulingOptions, leveling: { resources: [{ resourceId: 'new-crane', maxUnitsPerHour: 2 }] } };
  const read = reopened(given);
  assert.deepEqual(read.project.schedulingOptions?.leveling?.resources, [{ resourceId: read.resources[0].id, maxUnitsPerHour: 2 }]);
  assert.notEqual(read.resources[0].id, 'new-crane');
  noRouteProblem(given);
});

test('review #1709 ronde 1, punt 4: een weesrij met het taak-id __proto__ houdt haar GlobalId', () => {
  const given = zuidas();
  const task = given.tasks[0];
  given.baselines = [{ id: 'bl-wees', name: 'Wees', createdAt: '2027-01-01T00:00:00.000Z', projectEnd: task.time.scheduleFinish, projectDuration: task.time.scheduleDuration,
    tasks: [{ taskId: '__proto__', start: task.time.scheduleStart, finish: task.time.scheduleFinish, duration: task.time.scheduleDuration, isMilestone: task.isMilestone }] }];
  const orphans = reopened(given).baselineOrphanGuids ?? {};
  assert.ok(hasOwn(orphans, '__proto__'), 'de weesrij heeft een eigen GlobalId');
  assert.equal(typeof orphans['__proto__'], 'string');
  noRouteProblem(given);
});

test('review #1709 ronde 1, punt 5: letterlijke kalenders staan in de volgorde van de canonieke kalenders; de aanroeper krijgt de lijst van de writer', () => {
  const given = zuidas();
  const library = (given.resourceCalendars ?? []).filter((calendar: Given) => calendar.id !== given.calendar.id);
  given.resourceCalendars = [...library, { ...structuredClone(given.calendar), id: 'kal-a', name: 'A' }, { ...structuredClone(given.calendar), id: 'kal-b', name: 'B' }];
  given.tasks[0].calendarId = 'kal-b';
  given.ifcLiteralCalendarIds = [given.calendar.id, 'kal-a', 'kal-b'];
  const written = writeIfcxWithChoices(structuredClone(given) as never, CLOCK);
  assert.deepEqual(written.literalCalendarIds, [given.calendar.id, 'kal-a', 'kal-b']);
  const read = readIfcx(new TextEncoder().encode(written.content));
  const [a, b] = ['A', 'B'].map(name => read.resourceCalendars!.find(calendar => calendar.name === name)!.id);
  assert.equal(read.tasks[0].calendarId, b);
  assert.deepEqual(read.ifcLiteralCalendarIds, [read.calendar.id, b, a]);
  noRouteProblem(given);
});

test('review #1709 ronde 1, punt 6: een uitdrukkelijke gelijkmatige verdeling schrijft de STEP-route niet, de directe route ook niet', () => {
  const given = zuidas();
  given.assignments[0].curve = 'UNIFORM';
  const text = writeIfcx(structuredClone(given) as never, CLOCK);
  assert.equal(readIfcx(new TextEncoder().encode(text)).assignments[0].curve, undefined);
  delete given.assignments[0].curve;
  assert.equal(text, writeIfcx(structuredClone(given) as never, CLOCK));
});

test('review #1709 ronde 1, punt 8: de boomtoets leest de kinderlijst van een verzameltaak met 3000 kinderen een vast aantal keer per kind', () => {
  const given = zuidas();
  const leaf = (given.tasks as Given[]).find(task => !task.childIds.length && !task.parentId && !task.isMilestone)
    ?? (given.tasks as Given[]).find(task => !task.childIds.length && !task.isMilestone)!;
  const summary = (given.tasks as Given[]).find(task => task.childIds.length > 0)!;
  const children = Array.from({ length: 3000 }, (_, index) => ({ ...structuredClone(leaf), id: `kind-${index}`, parentId: 'wijd' }));
  let reads = 0;
  const childIds = new Proxy(children.map(child => child.id), { get: (target, key, receiver) => { reads++; return Reflect.get(target, key, receiver); } });
  given.tasks = [...children, { ...structuredClone(summary), id: 'wijd', parentId: null, childIds }];
  given.sequences = []; given.assignments = []; given.baselines = [];
  outsideDirectClass(given as never);
  assert.ok(reads < 20 * children.length, `${reads} lezingen van de kinderlijst bij ${children.length} kinderen`);
});

test('een taak-id dat de STEP-lezer niet als id bewaart (langer dan 256 tekens, of met een stuurteken) krijgt bij het openen hetzelfde id als via de STEP-route', () => {
  for (const id of ['x'.repeat(257), 'a\u0001b']) {
    const given = zuidas();
    renameObject(given, 'task', given.tasks[0].id, id);
    assert.notEqual(reopened(given).tasks.find(task => task.name === given.tasks[0].name)?.id, id);
    noRouteProblem(given);
  }
});

test('vastgelegde velden zonder de duur: de duur staat altijd in IFCX, dus beide routes geven de planning die de lezer teruggeeft en de STEP-route weigert niet meer', () => {
  const given = zuidas();
  given.recordedFields = { ...given.recordedFields, [given.tasks[0].id]: ['scheduleStart', 'scheduleFinish'] };
  assert.equal('text' in (outcome(() => writeIfcxRoute('step', structuredClone(given) as never, CLOCK, true)) ?? {}), true);
  assert.ok(reopened(given).recordedFields?.[given.tasks[0].id]?.includes('scheduleDuration'));
  noRouteProblem(given);
});

const coverage = new Session();
coverage.connect();
await coverage.post('Profiler.enable');
await coverage.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
async function writeViews(run: () => unknown): Promise<number> {
  await coverage.post('Profiler.takePreciseCoverage');
  run();
  const { result } = await coverage.post('Profiler.takePreciseCoverage');
  return result.flatMap(script => script.functions).filter(fn => /^minuteModelWriteView\d*$/.test(fn.functionName))
    .reduce((total, fn) => total + (fn.ranges[0]?.count ?? 0), 0);
}
const afterProbe: [string, Given][] = [
  ['een lege lijst werkuitzonderingen', { ...zuidas(), calendar: { ...zuidas().calendar, workingExceptions: [] } }],
  ['een kalender met een ploeg', { ...zuidas(), calendar: { ...zuidas().calendar, shift: 'FIRST' } }],
];
const viewCounts: [string, number, number][] = [];
for (const [label, given] of afterProbe) {
  writeIfcx(structuredClone(given) as never, CLOCK);
  viewCounts.push([label, await writeViews(() => writeIfcx(structuredClone(given) as never, CLOCK)),
    await writeViews(() => writeIfcxRoute('step', structuredClone(given) as never, CLOCK, true))]);
}
await coverage.post('Profiler.stopPreciseCoverage');
coverage.disconnect();

test('review #1709 ronde 2, punt 3: een opslag die na de toets van de samenhang terugvalt, rekent de schrijfweergave even vaak als de STEP-route alleen', () => {
  for (const [label, given] of afterProbe) {
    assert.equal(outsideDirectClass(given as never), undefined, label);
    assert.equal(routeProblem(given).direct, false, label);
  }
  for (const [label, attempt, step] of viewCounts) {
    assert.ok(step > 0, `${label}: de STEP-route rekent de schrijfweergave`);
    assert.equal(attempt, step, `${label}: ${attempt} keer bij opslaan, ${step} keer in de STEP-route`);
  }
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
    if (problem) wrong.push(`${label}, ${steps.join(' ; ')}: ${problem}`);
  }
  console.log(`   ${counts.direct} van ${SAMPLES} via de directe route, ${counts.refused} geweigerd door de STEP-route, `
    + `waarvan ${counts.stepSelfCheckOnly} alleen door een verschil van de STEP-lezing in een afgeleid veld`);
  const show = Number(process.env.OPS_DIRECT_SHOW ?? 10);
  for (const line of wrong.slice(0, show)) console.log(`   !! ${line}`);
  assert.equal(wrong.length, 0, `${wrong.length} van ${SAMPLES} planningen wijken af${wrong.length > show ? `, de eerste ${show} staan hierboven` : ''}`);
  assert.ok(counts.direct >= SAMPLES / 4, `de directe route schreef maar ${counts.direct} van ${SAMPLES} planningen`);
  assert.ok(counts.refused > 0, 'de fuzz raakt ook weigeringen');
});

console.log(`\nIFCX, de directe route: ${passed} proeven geslaagd, ${failed} fouten`);
if (failed > 0) process.exit(1);
checkVoltooid();
