import {
  assignmentDayUnits, computeResourceLoad, taskLoadPlacement, taskWorkDayIsos, type LoadOptions,
} from '@/engine/scheduler/ResourceLoad';
import { assignmentPlacementSource, taskWorkPlacement, workPlacement, type PlacementResult } from '@/engine/scheduler/workPlacement';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { isPinnedComplete } from '@/engine/scheduler/duration';
import { taskAxisMinutes } from '@/engine/contour/contourEngine';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task, TaskSplitGap, TaskTimephasedContour } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { parseDate } from '@/utils/dateUtils';
import { fixedCost, workCost } from '@/utils/resourceCostTotals';
import type { ReportContext } from './reportCommon';

export interface CostShape {
  time: readonly number[];
  cost: readonly number[];
}

export type CostWorkMeasure = 'minutes' | 'workdays';

export interface CostPart {
  amount: number;
  work: CostShape;
  span: CostShape;
  placed: CostShape;
}

export interface TaskCost {
  total: number;
  measure: CostWorkMeasure;
  parts: readonly CostPart[];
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
  let i = 0;
  while (i < time.length - 1 && time[i + 1] <= f) i++;
  if (i === time.length - 1) return cost[i];
  return cost[i] + (cost[i + 1] - cost[i]) * ((f - time[i]) / (time[i + 1] - time[i]));
}

export function costShareBy(shape: CostShape, fraction: number): number {
  const f = Math.min(1, Math.max(0, fraction));
  if (shape === EVEN_COST_SHAPE || f >= 1) return costShareAt(shape, f);
  const { time, cost } = shape;
  let i = 0;
  while (i < time.length - 1 && time[i] < f) i++;
  if (i === 0 || time[i] <= f) return cost[i];
  return cost[i - 1] + (cost[i] - cost[i - 1]) * ((f - time[i - 1]) / (time[i] - time[i - 1]));
}

interface AxisPart { from: number; to: number; amount: number }
interface SpanPiece { spanFrom: number; spanTo: number; work: number }

const WHOLE_AXIS: readonly AxisPart[] = [{ from: 0, to: 1, amount: 1 }];

function slotParts(slots: readonly number[]): AxisPart[] {
  return slots.map((u, i) => ({ from: i / slots.length, to: (i + 1) / slots.length, amount: Math.max(0, u) }));
}

function usableGaps(gaps: readonly TaskSplitGap[] | undefined): TaskSplitGap[] {
  return (gaps ?? []).filter(g => Number.isFinite(g.afterMinutes) && Number.isFinite(g.gapMinutes) && g.gapMinutes > 0)
    .slice().sort((a, b) => a.afterMinutes - b.afterMinutes);
}

function workPosition(gaps: readonly TaskSplitGap[], spanMinutes: number): number {
  let work = spanMinutes;
  for (const g of gaps) work -= Math.min(Math.max(spanMinutes - g.afterMinutes, 0), g.gapMinutes);
  return work;
}

function contourParts(task: Task, contour: TaskTimephasedContour, engine: CalendarEngine): AxisPart[] {
  const gaps = usableGaps(task.splitGaps);
  const raw: AxisPart[] = [];
  for (const p of contour.periods) {
    if (!Number.isFinite(p.afterMinutes) || !Number.isFinite(p.minutes) || !Number.isFinite(p.workMinutes)
      || p.afterMinutes < 0 || p.minutes <= 0 || p.workMinutes <= 0) continue;
    const end = p.afterMinutes + p.minutes;
    const cuts = [p.afterMinutes, end];
    for (const g of gaps) for (const at of [g.afterMinutes, g.afterMinutes + g.gapMinutes]) if (at > p.afterMinutes && at < end) cuts.push(at);
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      if (!(cuts[i] > cuts[i - 1])) continue;
      raw.push({
        from: workPosition(gaps, cuts[i - 1]), to: workPosition(gaps, cuts[i]),
        amount: p.workMinutes * (cuts[i] - cuts[i - 1]) / p.minutes,
      });
    }
  }
  const length = taskAxisMinutes(task.time, engine.hoursPerDay);
  const axis = length > 0 ? length : raw.reduce((end, part) => Math.max(end, part.to), 0);
  if (!(axis > 0)) return [];
  return raw.map(part => ({ from: Math.min(1, part.from / axis), to: Math.min(1, part.to / axis), amount: part.amount }));
}

function assignmentParts(
  task: Task,
  assignment: ResourceAssignment,
  contour: TaskTimephasedContour | null,
  engine: CalendarEngine,
  dayUnits: readonly number[],
): readonly AxisPart[] {
  if (!engine.isHourMode) return slotParts(dayUnits);
  if (contour && contour.periods.length > 0) return contourParts(task, contour, engine);
  const mpd = engine.hoursPerDay * 60;
  const source = assignmentPlacementSource(assignment, () => assignmentDayUnits(task, assignment, mpd, null));
  return source ? slotParts(source) : WHOLE_AXIS;
}

function pushPoint(shape: { time: number[]; cost: number[] }, time: number, cost: number) {
  const last = shape.time.length - 1;
  if (last >= 0 && shape.time[last] === time && shape.cost[last] === cost) return;
  shape.time.push(Math.min(1, time));
  shape.cost.push(Math.min(1, cost));
}

function closed(shape: { time: number[]; cost: number[] }): CostShape {
  const last = shape.time.length - 1;
  if (shape.time[last] >= 1) shape.cost[last] = 1;
  else { shape.time.push(1); shape.cost.push(1); }
  return shape;
}

function workShape(parts: readonly AxisPart[]): CostShape {
  const events = new Map<number, { rate: number; jump: number }>();
  const at = (x: number) => {
    let e = events.get(x);
    if (!e) events.set(x, e = { rate: 0, jump: 0 });
    return e;
  };
  at(0);
  at(1);
  for (const p of parts) {
    const from = Math.min(1, Math.max(0, p.from));
    const to = Math.min(1, Math.max(0, p.to));
    if (to > from) {
      const rate = p.amount / (to - from);
      at(from).rate += rate;
      at(to).rate -= rate;
    } else {
      at(from).jump += p.amount;
    }
  }
  const xs = [...events.keys()].sort((a, b) => a - b);
  const points: { x: number; acc: number }[] = [];
  let acc = 0;
  let rate = 0;
  let prev = 0;
  for (const x of xs) {
    acc += rate * (x - prev);
    points.push({ x, acc });
    const e = events.get(x)!;
    if (e.jump !== 0) {
      acc += e.jump;
      points.push({ x, acc });
    }
    rate += e.rate;
    prev = x;
  }
  if (!(acc > 0)) return EVEN_COST_SHAPE;
  const shape = { time: [] as number[], cost: [] as number[] };
  for (const p of points) pushPoint(shape, p.x, p.acc / acc);
  return closed(shape);
}

function shapePlacement(task: Task, engine: CalendarEngine, loadOptions: LoadOptions): PlacementResult | null {
  const placed = taskLoadPlacement(task, engine, loadOptions);
  if (!placed || !isPinnedComplete(task.time) || task.time.durationType === 'ELAPSEDTIME' || usableGaps(task.splitGaps).length === 0) {
    return placed;
  }
  const span = taskWorkPlacement(task, engine, loadOptions);
  return span ? workPlacement(engine, { ...span, gaps: task.splitGaps }) : placed;
}

function spanPieces(task: Task, engine: CalendarEngine, loadOptions: LoadOptions): SpanPiece[] {
  const placed = shapePlacement(task, engine, loadOptions);
  if (placed) {
    return placed.days.flatMap(d => d.ranges.map(r => ({ spanFrom: r.afterMinutes, spanTo: r.afterMinutes + r.axisMinutes, work: Math.max(0, r.share) })));
  }
  const isos = taskWorkDayIsos(task, engine, task.time.scheduleDuration);
  const first = isos.length > 0 ? parseDate(isos[0]) : undefined;
  return isos.map(iso => {
    const at = first ? engine.workDaysBetween(first, parseDate(iso)) - 1 : 0;
    return { spanFrom: at, spanTo: at + 1, work: 1 };
  });
}

function spanShapes(pieces: readonly SpanPiece[], work: CostShape): { span: CostShape; placed: CostShape } {
  const used = pieces.filter(p => p.work > 0 && p.spanTo >= p.spanFrom);
  const totalWork = used.reduce((sum, p) => sum + p.work, 0);
  const spanEnd = used.reduce((end, p) => Math.max(end, p.spanTo), 0);
  if (!(totalWork > 0) || !(spanEnd > 0)) return { span: work, placed: EVEN_COST_SHAPE };
  const span = { time: [0], cost: [0] };
  const placed = { time: [0], cost: [0] };
  let workAt = 0;
  used.forEach((p, index) => {
    const last = index === used.length - 1;
    const w0 = workAt / totalWork;
    workAt += p.work;
    const w1 = last ? 1 : workAt / totalWork;
    const s0 = p.spanFrom / spanEnd;
    const s1 = p.spanTo / spanEnd;
    pushPoint(placed, s0, w0);
    pushPoint(placed, s1, w1);
    pushPoint(span, s0, costShareBy(work, w0));
    pushPoint(span, s0, costShareAt(work, w0));
    for (let k = 0; k < work.time.length; k++) {
      const t = work.time[k];
      if (t > w0 && (t < w1 || (last && t === w1))) pushPoint(span, s0 + (s1 - s0) * ((t - w0) / (w1 - w0)), work.cost[k]);
    }
    pushPoint(span, s1, costShareBy(work, w1));
  });
  return { span: closed(span), placed: closed(placed) };
}

interface SignedAxis { debit: AxisPart[]; credit: AxisPart[] }

export function computeTaskCosts(
  ctx: Pick<ReportContext, 'tasks' | 'resources' | 'assignments' | 'calendar' | 'calendars'>,
  loadOptions: LoadOptions,
): ProjectCosts {
  const resourceById = new Map(ctx.resources.map(r => [r.id, r]));
  const leafIds = new Set(ctx.tasks.filter(t => t.childIds.length === 0).map(t => t.id));
  const taskById = new Map(ctx.tasks.map(t => [t.id, t]));
  const engines = createTaskEngineCache(ctx.calendars as WorkCalendar[], ctx.calendar);
  const axisByTask = new Map<string, SignedAxis>();
  const add = (taskId: string, parts: readonly AxisPart[], cost: number | undefined) => {
    if (cost === undefined || !Number.isFinite(cost) || cost === 0) return;
    const sum = parts.reduce((s, p) => s + p.amount, 0);
    const own = axisByTask.get(taskId) ?? { debit: [], credit: [] };
    axisByTask.set(taskId, own);
    const side = cost > 0 ? own.debit : own.credit;
    for (const p of sum > 0 ? parts : WHOLE_AXIS) side.push({ from: p.from, to: p.to, amount: Math.abs(cost) * (p.amount / (sum > 0 ? sum : 1)) });
  };

  computeResourceLoad(
    ctx.resources as Resource[], ctx.assignments as ResourceAssignment[], ctx.tasks as Task[],
    ctx.calendar, ctx.calendars as WorkCalendar[], loadOptions,
    (assignment, { units, contour }, hours) => {
      const cost = workCost(resourceById.get(assignment.resourceId), hours);
      if (cost === undefined || cost === 0) return;
      const task = taskById.get(assignment.taskId);
      const booked = units.reduce((sum, u) => sum + Math.max(0, u), 0);
      const parts = task && booked > 0 ? assignmentParts(task, assignment, contour, engines.forTask(task), units) : WHOLE_AXIS;
      add(assignment.taskId, parts, cost);
    },
  );

  for (const a of ctx.assignments) {
    if (leafIds.has(a.taskId)) add(a.taskId, WHOLE_AXIS, fixedCost(resourceById.get(a.resourceId), a));
  }

  const byTask = new Map<string, TaskCost>();
  let total = 0;
  for (const [taskId, axis] of axisByTask) {
    const task = taskById.get(taskId);
    const pieces = task ? spanPieces(task, engines.forTask(task), loadOptions) : undefined;
    const parts: CostPart[] = [];
    for (const [sign, side] of [[1, axis.debit], [-1, axis.credit]] as const) {
      const magnitude = side.reduce((sum, p) => sum + p.amount, 0);
      if (!(magnitude > 0)) continue;
      const work = side.every(p => p.from === 0 && p.to === 1) ? EVEN_COST_SHAPE : workShape(side);
      const shapes = pieces ? spanShapes(pieces, work) : { span: work, placed: EVEN_COST_SHAPE };
      parts.push({ amount: sign * magnitude, work, ...shapes });
    }
    if (parts.length === 0) continue;
    const taskTotal = parts.reduce((sum, p) => sum + p.amount, 0);
    total += taskTotal;
    const measure: CostWorkMeasure = task && taskCountsInWorkdays(task, loadOptions) ? 'workdays' : 'minutes';
    byTask.set(taskId, { total: taskTotal, measure, parts });
  }
  return { byTask, total };
}
