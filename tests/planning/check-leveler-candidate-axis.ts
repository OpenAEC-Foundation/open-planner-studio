import { levelResources } from '@/engine/scheduler/ResourceLeveler';
import { solveProject } from '@/engine/scheduler/solveProject';
import { solveInputFor, solveOptionsFor } from '@/engine/scheduler/solveInput';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { workPlacement } from '@/engine/scheduler/workPlacement';
import { makeBands } from '@/utils/effectiveWorkTime';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { createDefaultProject } from '@/state/defaults';
import type { Task, TaskConstraint, TaskTime } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Holiday, WorkCalendar, WorkTimeBands } from '@/types/calendar';
import { checkVoltooid } from './checkKit';

let checks = 0;
const diffs: string[] = [];
function eq(label: string, actual: unknown, expected: unknown): void {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    diffs.push(`${label}: kreeg ${JSON.stringify(actual)}, verwacht ${JSON.stringify(expected)}`);
  }
}
function ok(label: string, cond: boolean): void { checks++; if (!cond) diffs.push(label); }

const B = (start: number, end: number) => ({ start, end });
function calendar(id: string, workTime: WorkTimeBands, holidays: Holiday[] = []): WorkCalendar {
  return {
    id, name: id, description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 8, workEndHour: 16,
    hoursPerDay: 8, holidays, workTime,
  };
}
const WEEK = calendar('week', makeBands([1, 2, 3, 4, 5], [B(480, 960)]));
const options = solveOptionsFor({ startDate: '2026-06-01', endDate: '' });

function time(extra: Partial<TaskTime>): TaskTime {
  return {
    durationType: 'WORKTIME', durationUnit: 'days', scheduleDuration: 1,
    scheduleStart: '2026-06-01', scheduleFinish: '2026-06-01', earlyStart: '2026-06-01', earlyFinish: '2026-06-01',
    lateStart: '2026-06-01', lateFinish: '2026-06-01', freeFloat: 0, totalFloat: 0, isCritical: false, completion: 0,
    ...extra,
  };
}
function task(id: string, t: Partial<TaskTime>, extra: Partial<Task> = {}): Task {
  return {
    id, name: id, description: '', wbsCode: id, taskType: 'CONSTRUCTION', status: 'NOT_STARTED', isMilestone: false,
    priority: 500, parentId: null, childIds: [], resourceIds: [], time: time(t), ...extra,
  };
}
const KRAAN: Resource = { id: 'kraan', name: 'Kraan', description: '', type: 'EQUIPMENT', maxUnits: 1 };

function level(cal: WorkCalendar, leaves: Task[]): { starts: string[]; unresolved: number } {
  const tasks = leaves.map(t => ({ ...t, resourceIds: ['kraan'] }));
  const assignments: ResourceAssignment[] = tasks.map(t => ({ id: 'a' + t.id, taskId: t.id, resourceId: 'kraan', unitsPerDay: 1 }));
  const base = solveProject({ tasks, sequences: [], calendar: cal, calendars: [], ...options });
  if (base.error) throw new Error(JSON.stringify(base.error));
  const r = levelResources(tasks, [], [KRAAN], assignments, cal, [], base, { constrainToFloat: false }, options);
  const starts = tasks.map(t => r.shifts[t.id]?.newStart ?? base.tasks.get(t.id)?.earlyStart ?? '?').sort();
  return { starts, unresolved: Object.keys(r.unresolved).length };
}

console.log('-- leveler-candidate-axis: kalenderwerk bij oplopende capaciteitsdruk --');
function calendarWork(n: number): number {
  const leaves = Array.from({ length: n }, (_, i) => task(`t${i}`, {}, { resourceIds: ['kraan'] }));
  const tasks = [task('start', { scheduleDuration: 0 }, { isMilestone: true }), ...leaves, task('end', { scheduleDuration: 0 }, { isMilestone: true })];
  const sequences: Sequence[] = leaves.flatMap(t => [
    { id: `in-${t.id}`, predecessorId: 'start', successorId: t.id, type: 'FINISH_START', lagDays: 0 },
    { id: `out-${t.id}`, predecessorId: t.id, successorId: 'end', type: 'FINISH_START', lagDays: 0 },
  ]);
  const assignments: ResourceAssignment[] = leaves.map(t => ({ id: `a-${t.id}`, taskId: t.id, resourceId: 'kraan', unitsPerDay: 1 }));
  const base = solveProject({ tasks, sequences, calendar: WEEK, calendars: [], ...options });
  if (base.error) throw new Error(JSON.stringify(base.error));
  const proto = CalendarEngine.prototype as unknown as { findContaining: (...args: unknown[]) => unknown };
  const original = proto.findContaining;
  let calls = 0;
  proto.findContaining = function (this: unknown, ...args: unknown[]) { calls++; return original.apply(this, args); };
  try {
    const r = levelResources(tasks, sequences, [KRAAN], assignments, WEEK, [], base, { constrainToFloat: false }, options);
    eq(`waaier ${n}: alles opgelost`, Object.keys(r.unresolved).length, 0);
    eq(`waaier ${n}: n − 1 taken plus het einde verschoven`, Object.keys(r.shifts).length, n);
  } finally {
    proto.findContaining = original;
  }
  return calls;
}
{
  const small = calendarWork(60);
  const large = calendarWork(120);
  ok(`kalenderwerk groeit sterker dan kwadratisch: ${small} → ${large} (factor ${(large / small).toFixed(2)}, grens 5)`,
    small > 0 && large <= small * 5);
  console.log(`   kalenderwerk 60/120 taken: ${small} → ${large} (factor ${(large / small).toFixed(2)})`);
}

console.log('-- leveler-candidate-axis: korte vrijdag, nachtdienst en feestdag --');
const snet = (date: string): { constraint: TaskConstraint } => ({ constraint: { type: 'SNET', date } });
const hourTask = (minutes: number) => ({ durationUnit: 'hours' as const, durationMinutes: minutes, scheduleDuration: minutes / 480 });

{
  const cal = calendar('korte-vrijdag', { byWeekday: { 1: [B(480, 960)], 2: [B(480, 960)], 3: [B(480, 960)], 4: [B(480, 960)], 5: [B(480, 840)], 6: [], 7: [] } });
  const leaves = ['A', 'B', 'C', 'D'].map(id => task(id, hourTask(480), snet('2026-06-03T14:00')));
  const r = level(cal, leaves);
  eq('korte vrijdag: starts', r.starts, ['2026-06-03T14:00', '2026-06-04T14:00', '2026-06-08T08:00', '2026-06-09T14:00']);
  eq('korte vrijdag: niets onopgelost', r.unresolved, 0);
}

{
  const cal = calendar('nacht', makeBands([1, 2, 3, 4, 5], [B(1320, 1800)]));
  const leaves = ['A', 'B', 'C', 'D', 'E', 'F'].map(id => task(id, hourTask(480)));
  const r = level(cal, leaves);
  eq('nachtdienst: starts', r.starts,
    ['2026-06-01T22:00', '2026-06-02T22:00', '2026-06-03T22:00', '2026-06-04T22:00', '2026-06-05T22:00', '2026-06-08T22:00']);
  eq('nachtdienst: niets onopgelost', r.unresolved, 0);
}

{
  const cal = calendar('feestdag', makeBands([1, 2, 3, 4, 5], [B(480, 960)]),
    [{ name: 'feestdag', startDate: '2026-06-03', endDate: '2026-06-03' }]);
  const leaves = ['A', 'B', 'C'].map(id => task(id, hourTask(480), snet('2026-06-02T12:00')));
  const r = level(cal, leaves);
  eq('feestdag: starts', r.starts, ['2026-06-02T12:00', '2026-06-02T12:00', '2026-06-05T12:00']);
  eq('feestdag: niets onopgelost', r.unresolved, 0);
}

{
  const dates = ['2026-06-13', '2026-06-20'];
  const cal: WorkCalendar = {
    ...calendar('werkzaterdagen', makeBands([], [])), workDays: [], workEndHour: 12, hoursPerDay: 4,
    boundedWorkingTimes: dates.map(date => ({
      name: date, startDate: date, endDate: date, recurrence: 'DAILY', bands: [B(480, 720)],
    })),
  };
  const project = { ...createDefaultProject(), calendarId: cal.id, startDate: dates[0] };
  const resources = [{ ...KRAAN, calendarId: cal.id }];
  const shortHours = (minutes: number) => ({
    ...hourTask(minutes), scheduleDuration: minutes / 240,
    scheduleStart: dates[0] + 'T08:00', earlyStart: dates[0] + 'T08:00',
  });
  const tasks = [
    task('kort', shortHours(240), { priority: 1000, calendarId: cal.id, resourceIds: [KRAAN.id] }),
    task('lang', shortHours(360), { calendarId: cal.id, resourceIds: [KRAAN.id] }),
  ];
  const assignments = tasks.map(t => ({ id: 'a-' + t.id, taskId: t.id, resourceId: KRAAN.id, unitsPerDay: 1 }));
  const reopened = readIFC(writeIFC({ project, calendar: cal, tasks, sequences: [], resources, assignments }));
  const engine = new CalendarEngine(reopened.calendar);
  const lastStart = new Date(dates[1] + 'T08:00:00Z');
  eq('werkzaterdagen uit IFC: na de laatste werkdag ontbreekt een halve dag',
    workPlacement(engine, { start: lastStart, duration: 1.5, measure: 'workdays' }).capped, true);
  eq('werkzaterdagen uit IFC: een werkdag past precies op de laatste zaterdag',
    workPlacement(engine, { start: lastStart, duration: 1, measure: 'workdays' }).capped, undefined);
  const calendars = reopened.resourceCalendars ?? [];
  const solveInput = solveInputFor(reopened.project, reopened.tasks, reopened.sequences, reopened.calendar, calendars);
  const base = solveProject(solveInput);
  const long = reopened.tasks.find(t => t.name === 'lang')!;
  eq('werkzaterdagen uit IFC: basisplanning past volledig', base.error, undefined);
  eq('werkzaterdagen uit IFC: zes uur gebruikt beide zaterdagen',
    [base.tasks.get(long.id)?.earlyStart, base.tasks.get(long.id)?.earlyFinish],
    ['2026-06-13T08:00', '2026-06-20T10:00']);
  for (const allowSplits of [false, true]) {
    const r = levelResources(reopened.tasks, reopened.sequences, reopened.resources, reopened.assignments,
      reopened.calendar, calendars, base, { constrainToFloat: false, allowSplits }, solveInput);
    eq(`werkzaterdagen uit IFC (splits ${allowSplits}): onvolledige plaatsing geeft geen verschuiving`,
      r.delays[long.id], undefined);
    eq(`werkzaterdagen uit IFC (splits ${allowSplits}): conflict op eerste zaterdag blijft staan`,
      r.unresolved[long.id], [dates[0]]);
    eq(`werkzaterdagen uit IFC (splits ${allowSplits}): geen onhaalbare splitsing`, r.gaps[long.id], undefined);
  }
  Object.assign(long.time, shortHours(240));
  const shortBase = solveProject(solveInput);
  const r = levelResources(reopened.tasks, reopened.sequences, reopened.resources, reopened.assignments,
    reopened.calendar, calendars, shortBase, { constrainToFloat: false }, solveInput);
  eq('werkzaterdagen uit IFC: vier uur kan wel naar de laatste zaterdag', r.delayMinutes?.[long.id], 240);
  eq('werkzaterdagen uit IFC: volledig passende kandidaat lost het conflict op', r.unresolved[long.id], undefined);
}

if (diffs.length === 0) { console.log(`OK  leveler-candidate-axis: alle checks groen (${checks})`); checkVoltooid(); process.exit(0); }
console.log(`XX  leveler-candidate-axis: ${diffs.length} afwijking(en) van ${checks}`);
for (const d of diffs) console.log(`   - ${d}`);
process.exit(1);
