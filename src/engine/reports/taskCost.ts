import { computeResourceLoad, taskLoadPlacement, taskWorkDayIsos, type LoadOptions } from '@/engine/scheduler/ResourceLoad';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { parseDate } from '@/utils/dateUtils';
import type { ReportContext } from './reportCommon';

export interface CostShape {
  time: readonly number[];
  cost: readonly number[];
}

export type CostWorkMeasure = 'minutes' | 'workdays';

export interface TaskCost {
  total: number;
  measure: CostWorkMeasure;
  work: CostShape;
  span: CostShape;
  placed: CostShape;
}

export interface ProjectCosts {
  byTask: ReadonlyMap<string, TaskCost>;
  total: number;
}

export const EVEN_COST_SHAPE: CostShape = { time: [0, 1], cost: [0, 1] };

export function costShareAt(shape: CostShape, fraction: number): number {
  const f = Math.min(1, Math.max(0, fraction));
  if (shape === EVEN_COST_SHAPE) return f;
  const { time, cost } = shape;
  let i = 1;
  while (i < time.length - 1 && time[i] < f) i++;
  const t0 = time[i - 1];
  const t1 = time[i];
  return t1 > t0 ? cost[i - 1] + (cost[i] - cost[i - 1]) * ((f - t0) / (t1 - t0)) : cost[i];
}

interface WorkPiece { spanFrom: number; spanTo: number; work: number }
interface CostDay { pieces: WorkPiece[]; cost: number }

function dayPieces(task: Task, engine: CalendarEngine, loadOptions: LoadOptions): Map<string, WorkPiece[]> {
  const days = new Map<string, WorkPiece[]>();
  const placed = taskLoadPlacement(task, engine, loadOptions);
  if (placed) {
    for (const d of placed.days) {
      days.set(d.iso, d.ranges.map(r => ({ spanFrom: r.afterMinutes, spanTo: r.afterMinutes + r.axisMinutes, work: Math.max(0, r.share) })));
    }
    return days;
  }
  const isos = taskWorkDayIsos(task, engine, task.time.scheduleDuration);
  const first = isos.length > 0 ? parseDate(isos[0]) : undefined;
  for (const iso of isos) {
    const at = first ? engine.workDaysBetween(first, parseDate(iso)) - 1 : 0;
    days.set(iso, [{ spanFrom: at, spanTo: at + 1, work: 1 }]);
  }
  return days;
}

function shapesOf(days: readonly CostDay[], even: number, total: number): { work: CostShape; span: CostShape; placed: CostShape } {
  const spanEnd = days.reduce((end, d) => d.pieces.reduce((e, p) => Math.max(e, p.spanTo), end), 0);
  const pieces = days.flatMap(d => {
    const width = d.pieces.reduce((sum, p) => sum + p.work, 0);
    if (width > 0) return d.pieces.map(p => ({ ...p, cost: d.cost * (p.work / width), rest: 0 }));
    const at = d.pieces[0]?.spanFrom ?? spanEnd;
    return [{ spanFrom: at, spanTo: at, work: 0, cost: 0, rest: d.cost }];
  });
  const totalWork = pieces.reduce((sum, p) => sum + p.work, 0);
  if (!(totalWork > 0) || !(spanEnd > 0)) return { work: EVEN_COST_SHAPE, span: EVEN_COST_SHAPE, placed: EVEN_COST_SHAPE };
  const work = { time: [0], cost: [0] };
  const span = { time: [0], cost: [0] };
  const placed = { time: [0], cost: [0] };
  const push = (shape: { time: number[]; cost: number[] }, time: number, cost: number) => {
    const last = shape.time.length - 1;
    if (shape.time[last] === time && shape.cost[last] === cost) return;
    shape.time.push(Math.min(1, time));
    shape.cost.push(Math.min(1, cost));
  };
  let workAt = 0;
  let acc = 0;
  for (const p of pieces) {
    push(span, p.spanFrom / spanEnd, acc / total);
    acc += p.rest;
    push(work, workAt / totalWork, acc / total);
    push(span, p.spanFrom / spanEnd, acc / total);
    push(placed, p.spanFrom / spanEnd, workAt / totalWork);
    acc += p.cost + even * (p.work / totalWork);
    workAt += p.work;
    push(work, workAt / totalWork, acc / total);
    push(span, p.spanTo / spanEnd, acc / total);
    push(placed, p.spanTo / spanEnd, workAt / totalWork);
  }
  return { work: closed(work), span: closed(span), placed: closed(placed) };
}

function closed(shape: { time: number[]; cost: number[] }): CostShape {
  const last = shape.time.length - 1;
  if (shape.time[last] >= 1) shape.cost[last] = 1;
  else { shape.time.push(1); shape.cost.push(1); }
  return shape;
}

export function computeTaskCosts(
  ctx: Pick<ReportContext, 'tasks' | 'resources' | 'assignments' | 'calendar' | 'calendars'>,
  loadOptions: LoadOptions,
): ProjectCosts {
  const resourceById = new Map(ctx.resources.map(r => [r.id, r]));
  const leafIds = new Set(ctx.tasks.filter(t => t.childIds.length === 0).map(t => t.id));
  const taskById = new Map(ctx.tasks.map(t => [t.id, t]));
  const engines = createTaskEngineCache(ctx.calendars as WorkCalendar[], ctx.calendar);
  const perDay = new Map<string, Map<string, CostDay>>();
  const spreadEvenly = new Map<string, number>();
  const addEven = (taskId: string, amount: number) => spreadEvenly.set(taskId, (spreadEvenly.get(taskId) ?? 0) + amount);
  const daysOf = (task: Task): Map<string, CostDay> => {
    let days = perDay.get(task.id);
    if (!days) {
      days = new Map([...dayPieces(task, engines.forTask(task), loadOptions)].map(([iso, pieces]) => [iso, { pieces, cost: 0 }]));
      perDay.set(task.id, days);
    }
    return days;
  };

  computeResourceLoad(
    ctx.resources as Resource[], ctx.assignments as ResourceAssignment[], ctx.tasks as Task[],
    ctx.calendar, ctx.calendars as WorkCalendar[], loadOptions,
    (assignment, { isos, units }, hours) => {
      const rate = resourceById.get(assignment.resourceId)?.costPerHour;
      if (rate == null || !(rate > 0) || !(hours > 0)) return;
      const cost = hours * rate;
      const booked = units.reduce((sum, u) => sum + Math.max(0, u), 0);
      const task = taskById.get(assignment.taskId);
      if (!(booked > 0) || !task) { addEven(assignment.taskId, cost); return; }
      const days = daysOf(task);
      for (let i = 0; i < units.length && i < isos.length; i++) {
        const day = days.get(isos[i]) ?? { pieces: [], cost: 0 };
        day.cost += cost * (Math.max(0, units[i]) / booked);
        days.set(isos[i], day);
      }
    },
  );

  for (const a of ctx.assignments) {
    if (!leafIds.has(a.taskId) || !isCostResource(resourceById.get(a.resourceId))) continue;
    if (a.costAmount !== undefined && a.costAmount > 0) addEven(a.taskId, a.costAmount);
  }

  const byTask = new Map<string, TaskCost>();
  let total = 0;
  for (const taskId of new Set([...perDay.keys(), ...spreadEvenly.keys()])) {
    const task = taskById.get(taskId);
    const even = spreadEvenly.get(taskId) ?? 0;
    const days = task ? daysOf(task) : new Map<string, CostDay>();
    const ordered = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, d]) => d);
    const taskTotal = ordered.reduce((sum, d) => sum + d.cost, 0) + even;
    if (!(taskTotal > 0)) continue;
    total += taskTotal;
    const measure: CostWorkMeasure = task && taskCountsInWorkdays(task, loadOptions) ? 'workdays' : 'minutes';
    byTask.set(taskId, { total: taskTotal, measure, ...shapesOf(ordered, even, taskTotal) });
  }
  return { byTask, total };
}
