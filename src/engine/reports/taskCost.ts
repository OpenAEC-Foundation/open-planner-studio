import {
  computeResourceLoad, progressPlacement, taskLoadPlacement, taskWorkDayIsos, type LoadOptions, type LoadProgress,
} from '@/engine/scheduler/ResourceLoad';
import { placementWork, type PlacementDay } from '@/engine/scheduler/workPlacement';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import { isBaselineCostCurve, type BaselineCostCurve } from '@/types/baseline';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { MS_PER_DAY, MS_PER_MIN, parseDate, parseInstant } from '@/utils/dateUtils';
import { shownFinish } from '@/utils/taskDates';
import { fixedCost, workCost } from '@/utils/resourceCostTotals';
import type { ReportContext } from './reportCommon';

export interface CostCurve {
  at: readonly number[];
  value: readonly number[];
}

export type CostWorkMeasure = 'minutes' | 'workdays';

export interface TaskCost {
  total: number;
  gross: number;
  hasCredit: boolean;
  measure: CostWorkMeasure;
  cost: CostCurve;
  done: CostCurve;
}

export interface ProjectCosts {
  byTask: ReadonlyMap<string, TaskCost>;
  total: number;
}

interface CostSpan { from: number; to: number; amount: number }
interface WorkSpan { from: number; to: number; work: number }

export function costCurveAt(curve: CostCurve, x: number): number {
  const { at, value } = curve;
  if (at.length === 0 || x < at[0]) return 0;
  let lo = 0;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (at[mid] <= x) lo = mid; else hi = mid - 1;
  }
  const next = lo + 1;
  if (next >= at.length || !(at[next] > at[lo])) return value[lo];
  return value[lo] + (value[next] - value[lo]) * ((x - at[lo]) / (at[next] - at[lo]));
}

function costCurveBefore(curve: CostCurve, x: number): number {
  const { at, value } = curve;
  if (at.length === 0 || x <= at[0]) return 0;
  let lo = 0;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (at[mid] < x) lo = mid; else hi = mid - 1;
  }
  const next = lo + 1;
  if (next >= at.length) return value[lo];
  return value[lo] + (value[next] - value[lo]) * ((x - at[lo]) / (at[next] - at[lo]));
}

function pushPoint(at: number[], value: number[], x: number, v: number) {
  const n = at.length;
  if (n > 0 && at[n - 1] === x && value[n - 1] === v) return;
  if (n >= 2 && at[n - 2] < at[n - 1] && at[n - 1] < x) {
    const slope = (value[n - 1] - value[n - 2]) / (at[n - 1] - at[n - 2]);
    const expected = value[n - 1] + slope * (x - at[n - 1]);
    if (Math.abs(expected - v) <= 1e-9 * Math.max(1, Math.abs(v))) {
      at[n - 1] = x;
      value[n - 1] = v;
      return;
    }
  }
  at.push(x);
  value.push(v);
}

function cumulative(spans: readonly CostSpan[]): CostCurve {
  const events = new Map<number, { rate: number; jump: number }>();
  const event = (x: number) => {
    let e = events.get(x);
    if (!e) events.set(x, e = { rate: 0, jump: 0 });
    return e;
  };
  for (const s of spans) {
    if (s.to > s.from) {
      const rate = s.amount / (s.to - s.from);
      event(s.from).rate += rate;
      event(s.to).rate -= rate;
    } else {
      event(s.from).jump += s.amount;
    }
  }
  const at: number[] = [];
  const value: number[] = [];
  let acc = 0;
  let rate = 0;
  let prev = 0;
  for (const x of [...events.keys()].sort((a, b) => a - b)) {
    if (at.length > 0) acc += rate * (x - prev);
    pushPoint(at, value, x, acc);
    const e = events.get(x)!;
    if (e.jump !== 0) {
      acc += e.jump;
      pushPoint(at, value, x, acc);
    }
    rate += e.rate;
    prev = x;
  }
  return { at, value };
}

function bandSpans(engine: CalendarEngine, iso: string, from: number, to: number, work: number): WorkSpan[] {
  if (!(to > from)) return [{ from, to: from, work }];
  const dayMs = parseDate(iso).getTime();
  const cuts: { from: number; to: number }[] = [];
  for (const b of engine.effectiveBandsOn(parseDate(iso))) {
    const s = Math.max(from, dayMs + b.start * MS_PER_MIN);
    const f = Math.min(to, dayMs + b.end * MS_PER_MIN);
    if (f > s) cuts.push({ from: s, to: f });
  }
  const length = cuts.reduce((sum, c) => sum + (c.to - c.from), 0);
  return length > 0 ? cuts.map(c => ({ ...c, work: work * (c.to - c.from) / length })) : [{ from, to, work }];
}

function wholeDay(iso: string): WorkSpan {
  const from = parseDate(iso).getTime();
  return { from, to: from + MS_PER_DAY, work: 1 };
}

function endMoment(iso: string): number {
  return isDateOnly(iso) ? parseDate(iso).getTime() + MS_PER_DAY : parseInstant(iso).getTime();
}

function daySpans(engine: CalendarEngine, day: PlacementDay): WorkSpan[] {
  return day.ranges.flatMap(r => bandSpans(engine, day.iso, r.at, r.until, Math.max(0, r.share)));
}

function withWork(spans: readonly WorkSpan[], iso: string, work: number): WorkSpan[] {
  if (spans.length === 0) return [{ ...wholeDay(iso), work }];
  const weight = spans.reduce((sum, s) => sum + s.work, 0);
  const length = spans.reduce((sum, s) => sum + (s.to - s.from), 0);
  if (weight > 0) return spans.map(s => ({ ...s, work: work * s.work / weight }));
  if (length > 0) return spans.map(s => ({ ...s, work: work * (s.to - s.from) / length }));
  return spans.map(s => ({ ...s, work: work / spans.length }));
}

function taskWorkSpans(
  task: Task, engine: CalendarEngine, loadOptions: LoadOptions, progress: LoadProgress | undefined,
): Map<string, WorkSpan[]> {
  const byDay = new Map<string, WorkSpan[]>();
  const placed = taskLoadPlacement(task, engine, loadOptions);
  if (placed) {
    const { days, split } = progressPlacement(task, placed, engine, progress);
    const work = placementWork(days, split);
    days.forEach((d, i) => byDay.set(d.iso, withWork(daySpans(engine, d), d.iso, Math.max(0, work[i] ?? 0))));
  } else {
    for (const iso of taskWorkDayIsos(task, engine, task.time.scheduleDuration)) byDay.set(iso, [wholeDay(iso)]);
  }
  return byDay;
}

function spread(spans: readonly WorkSpan[], amount: number, fallbackAt: number): CostSpan[] {
  const work = spans.reduce((sum, s) => sum + s.work, 0);
  const length = spans.reduce((sum, s) => sum + (s.to - s.from), 0);
  if (work > 0) return spans.filter(s => s.work > 0).map(s => ({ from: s.from, to: s.to, amount: amount * s.work / work }));
  if (length > 0) return spans.filter(s => s.to > s.from).map(s => ({ from: s.from, to: s.to, amount: amount * (s.to - s.from) / length }));
  const at = spans.length > 0 ? spans[0].from : fallbackAt;
  return [{ from: at, to: at, amount }];
}

export function computeTaskCosts(
  ctx: Pick<ReportContext, 'tasks' | 'resources' | 'assignments' | 'calendar' | 'calendars'>,
  loadOptions: LoadOptions,
  progress?: LoadProgress,
): ProjectCosts {
  const resourceById = new Map(ctx.resources.map(r => [r.id, r]));
  const taskById = new Map(ctx.tasks.map(t => [t.id, t]));
  const engines = createTaskEngineCache(ctx.calendars as WorkCalendar[], ctx.calendar);
  const workByTask = new Map<string, Map<string, WorkSpan[]>>();
  const workOf = (task: Task) => {
    let byDay = workByTask.get(task.id);
    if (!byDay) workByTask.set(task.id, byDay = taskWorkSpans(task, engines.forTask(task), loadOptions, progress));
    return byDay;
  };
  const allWork = (task: Task) => [...workOf(task).values()].flat();
  const finishOf = (task: Task) => endMoment(shownFinish(task));
  const spansByTask = new Map<string, CostSpan[]>();
  const add = (task: Task, spans: CostSpan[]) => {
    const own = spansByTask.get(task.id);
    if (own) own.push(...spans); else spansByTask.set(task.id, spans);
  };

  computeResourceLoad(
    ctx.resources as Resource[], ctx.assignments as ResourceAssignment[], ctx.tasks as Task[],
    ctx.calendar, ctx.calendars as WorkCalendar[], loadOptions,
    (assignment, { isos, units, days }, hours) => {
      const cost = workCost(resourceById.get(assignment.resourceId), hours);
      const task = taskById.get(assignment.taskId);
      if (cost === undefined || !Number.isFinite(cost) || cost === 0 || !task) return;
      const booked = units.reduce((sum, u) => sum + Math.max(0, u), 0);
      if (!(booked > 0)) {
        add(task, spread(allWork(task), cost, finishOf(task)));
        return;
      }
      const byDay = workOf(task);
      const engine = engines.forTask(task);
      const spans: CostSpan[] = [];
      isos.forEach((iso, i) => {
        const u = Math.max(0, units[i] ?? 0);
        if (!(u > 0)) return;
        const onDay = days?.[i] ? daySpans(engine, days[i]) : [];
        const within = onDay.length > 0 ? onDay : byDay.get(iso) ?? [wholeDay(iso)];
        spans.push(...spread(within, cost * u / booked, parseDate(iso).getTime()));
      });
      add(task, spans);
    },
    progress,
  );

  for (const a of ctx.assignments) {
    const task = taskById.get(a.taskId);
    if (!task || task.childIds.length > 0) continue;
    const cost = fixedCost(resourceById.get(a.resourceId), a);
    if (cost === undefined || !Number.isFinite(cost) || cost === 0) continue;
    add(task, spread(allWork(task), cost, finishOf(task)));
  }

  const byTask = new Map<string, TaskCost>();
  let total = 0;
  for (const [taskId, spans] of spansByTask) {
    const task = taskById.get(taskId)!;
    const taskTotal = spans.reduce((sum, s) => sum + s.amount, 0);
    byTask.set(taskId, {
      total: taskTotal,
      gross: spans.reduce((sum, s) => sum + Math.abs(s.amount), 0),
      hasCredit: spans.some(s => s.amount < 0),
      measure: taskCountsInWorkdays(task, loadOptions) ? 'workdays' : 'minutes',
      cost: cumulative(spans),
      done: cumulative(spread(allWork(task), 1, finishOf(task))),
    });
    total += taskTotal;
  }
  return { byTask, total };
}

export function costByWork(task: TaskCost): CostCurve {
  const times = [...new Set([...task.cost.at, ...task.done.at])].sort((a, b) => a - b);
  const at: number[] = [];
  const value: number[] = [];
  for (const t of times) {
    pushPoint(at, value, costCurveBefore(task.done, t), costCurveBefore(task.cost, t));
    pushPoint(at, value, costCurveAt(task.done, t), costCurveAt(task.cost, t));
  }
  return { at, value };
}

const MINUTE_DIGITS = 1e3;
const COST_DIGITS = 1e4;

export function toBaselineCostCurve(curve: CostCurve): BaselineCostCurve | undefined {
  if (curve.at.length === 0 || !curve.value.some(v => v !== 0)) return undefined;
  const fromMs = Math.floor(curve.at[0] / MS_PER_MIN) * MS_PER_MIN;
  const points = curve.at.flatMap((x, i) => [
    Math.round(((x - fromMs) / MS_PER_MIN) * MINUTE_DIGITS) / MINUTE_DIGITS,
    Math.round(curve.value[i] * COST_DIGITS) / COST_DIGITS,
  ]);
  return { from: new Date(fromMs).toISOString().slice(0, 16), points };
}

export function fromBaselineCostCurve(stored: unknown): CostCurve | undefined {
  if (!isBaselineCostCurve(stored)) return undefined;
  const fromMs = Date.parse(`${stored.from}Z`);
  const at: number[] = [];
  const value: number[] = [];
  for (let i = 0; i < stored.points.length; i += 2) {
    at.push(fromMs + stored.points[i] * MS_PER_MIN);
    value.push(stored.points[i + 1]);
  }
  return { at, value };
}
