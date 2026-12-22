import type { MeasuredDuration } from '@/utils/taskDuration';
import { computeResourceLoad, loadProgressOf } from '@/engine/scheduler/ResourceLoad';
import { resolveConventions } from '@/engine/scheduler/conventions/registry';
import { isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { WorkCalendar } from '@/types/calendar';
import { workCost, fixedCost } from '@/utils/resourceCostTotals';
import type { Task } from '@/types/task';
import { flattenOrder } from '@/utils/wbs';
import { varianceSideOf, varianceWorkDays } from '@/engine/variance';
import { isSummaryProgressDerived, summaryProgressOf } from '@/engine/scheduler/summaryProgress';
import { MS_PER_DAY, dayOf, parseDate, parseInstant } from '@/utils/dateUtils';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import { latestFinish } from '@/utils/taskDates';
import { projectTasksOf } from './reportTaskScope';
import {
  type ReportContext, round1, durationDays, durationWeightDays, durationMeasure, taskHoursPerDay, makeEngineCache, progressState,
  taskDepths, taskFinish, taskStart,
} from './reportCommon';

export interface WbsSummaryRow {
  taskId: string;
  level: number;
  isSummary: boolean;
  wbs: string;
  name: string;
  start: string;
  finish: string;
  baselineStart?: string;
  baselineFinish?: string;
  durationDays: number;
  duration?: MeasuredDuration;
  hoursPerDay: number;
  completion: number;
  plannedCost?: number;
  missingPrice: boolean;
  unavailableHours: boolean;
  finishVarianceDays?: number;
  minTotalFloat: number;
  isCritical: boolean;
  counts: { total: number; critical: number; inProgress: number; complete: number };
}

export interface WbsSummaryOptions {
  maxLevel: number;
  includeActivities: boolean;
}

export interface WbsSummaryResult {
  rows: WbsSummaryRow[];
  counts: { elements: number; activities: number };
}

function plannedCosts(ctx: ReportContext, tasks: ReadonlyMap<string, Task>) {
  const totals = new Map<string, number>();
  const missingPrices = new Set<string>();
  const missingHours = new Set<string>();
  const resources = new Map(ctx.resources.map(r => [r.id, r]));
  const add = (id: string, cost: number | undefined) => {
    if (cost === undefined || !Number.isFinite(cost)) missingPrices.add(id);
    else totals.set(id, (totals.get(id) ?? 0) + cost);
  };
  if (ctx.assignments.length) {
    const hours = new Map<ResourceAssignment, number>();
    computeResourceLoad(
      ctx.resources as Resource[], ctx.assignments as ResourceAssignment[], ctx.tasks as Task[],
      ctx.calendar, ctx.calendars as WorkCalendar[], ctx.solveOptions?.schedulingOptions ?? resolveConventions(undefined),
      (a, _, value) => hours.set(a, value),
      loadProgressOf(ctx, ctx.cpmResult),
    );
    for (const a of ctx.assignments) {
      const task = tasks.get(a.taskId);
      if (!task || !isLeafTask(task)) continue;
      const resource = resources.get(a.resourceId);
      if (isCostResource(resource)) {
        add(task.id, fixedCost(resource, a, task));
      } else if (!task.isMilestone) {
        const duration = durationMeasure(task);
        const zero = duration.unit === 'hours' ? duration.minutes === 0 : duration.days === 0;
        const assigned = hours.get(a) ?? (zero ? 0 : undefined);
        if (!Number.isFinite(assigned)) {
          missingHours.add(task.id);
          if (!Number.isFinite(resource?.costPerHour)) missingPrices.add(task.id);
        } else {
          add(task.id, workCost(resource, assigned));
        }
      }
    }
  }
  return (leaves: readonly Task[]) => {
    let plannedCost: number | undefined;
    let missingPrice = false;
    let unavailableHours = false;
    for (const leaf of leaves) {
      const cost = totals.get(leaf.id);
      if (cost !== undefined) plannedCost = (plannedCost ?? 0) + cost;
      if (missingPrices.has(leaf.id)) missingPrice = true;
      if (missingHours.has(leaf.id)) unavailableHours = true;
    }
    return { plannedCost, missingPrice, unavailableHours };
  };
}

export function computeWbsSummary(ctx: ReportContext, opts: WbsSummaryOptions): WbsSummaryResult {
  const byId = new Map(ctx.tasks.map(t => [t.id, t]));
  const projectById = ctx.scope ? new Map(projectTasksOf(ctx).map(t => [t.id, t])) : null;
  const depths = taskDepths(ctx.tasks);
  const baseMap = new Map(ctx.baseline ? ctx.baseline.tasks.map(b => [b.taskId, b]) : []);
  const projectEngine = makeEngineCache(ctx).project;

  const costOf = plannedCosts(ctx, byId);
  const workDays = (l: Task) => durationWeightDays(ctx, l);

  const rows: WbsSummaryRow[] = [];
  let elements = 0;
  let activities = 0;
  for (const t of flattenOrder(ctx.tasks)) {
    const level = depths.get(t.id) ?? 1;
    const isSummary = isSummaryTask(t);
    if (opts.maxLevel > 0 && level > opts.maxLevel) continue;
    if (!isSummary && !opts.includeActivities) continue;

    const spanLeaves = isSummary ? leafDescendants(t, byId) : [t];
    const leaves = spanLeaves.filter(leaf => !leaf.isHammock);
    let bStart: string | undefined;
    let bFinish: string | undefined;
    for (const l of leaves) {
      const b = baseMap.get(l.id);
      if (b) {
        if (!bStart || b.start < bStart) bStart = b.start;
        bFinish = bFinish ? latestFinish([bFinish, b.finish]) : b.finish;
      }
    }
    const ownBaseline = isSummary ? undefined : baseMap.get(t.id);
    const finishSide = ownBaseline ? varianceSideOf(ownBaseline, 'finish') : 'finish';
    const partial = isSummary && !!projectById && leafDescendants(t, projectById).length !== spanLeaves.length;
    const span = partial ? leafSpan(spanLeaves) : undefined;
    const start = span?.start ?? taskStart(t);
    const finish = span?.finish ?? taskFinish(t);
    const completion = isSummary && !partial && (!isSummaryProgressDerived(t) || ctx.datesAsRecorded)
      ? Math.round(Math.min(1, Math.max(0, t.time.completion)) * 1000) / 1000
      : summaryProgressOf(leaves, workDays).completion;
    if (isSummary) elements++; else activities++;
    rows.push({
      taskId: t.id,
      level,
      isSummary,
      wbs: t.wbsCode,
      name: t.name,
      start,
      finish,
      baselineStart: bStart,
      baselineFinish: bFinish,
      durationDays: span ? spanWorkDays(projectEngine, span) : isSummary ? Math.max(0, t.time.scheduleDuration) : durationDays(ctx, t),
      ...(isSummary ? {} : { duration: durationMeasure(t) }),
      hoursPerDay: taskHoursPerDay(ctx, t),
      completion,
      ...costOf(spanLeaves),
      finishVarianceDays: bFinish ? varianceWorkDays(projectEngine, bFinish, finish, finishSide) : undefined,
      minTotalFloat: leaves.length ? leaves.reduce((m, l) => Math.min(m, l.time.totalFloat), Infinity) : t.time.totalFloat,
      isCritical: leaves.some(l => l.time.isCritical),
      counts: {
        total: leaves.length,
        critical: leaves.filter(l => l.time.isCritical && progressState(l) !== 'complete').length,
        inProgress: leaves.filter(l => progressState(l) === 'inProgress').length,
        complete: leaves.filter(l => progressState(l) === 'complete').length,
      },
    });
  }
  return { rows, counts: { elements, activities } };
}

function leafDescendants(root: Task, byId: ReadonlyMap<string, Task>): Task[] {
  const out: Task[] = [];
  const seen = new Set<string>([root.id]);
  const stack: Task[] = [root];
  while (stack.length) {
    const t = stack.pop()!;
    for (let i = t.childIds.length - 1; i >= 0; i--) {
      const c = byId.get(t.childIds[i]);
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      if (isLeafTask(c)) out.push(c); else stack.push(c);
    }
  }
  return out;
}

function leafSpan(leaves: readonly Task[]): { start: string; finish: string } | undefined {
  let start: string | undefined;
  for (const l of leaves) {
    const s = taskStart(l);
    if (s && (!start || s < start)) start = s;
  }
  const finish = latestFinish(leaves.map(taskFinish));
  return start && finish ? { start, finish } : undefined;
}

function spanWorkDays(eng: CalendarEngine, span: { start: string; finish: string }): number {
  if (!eng.isHourMode) return eng.workDaysBetween(parseDate(dayOf(span.start)), parseDate(dayOf(span.finish)));
  const from = isDateOnly(span.start) ? parseDate(span.start) : parseInstant(span.start);
  const to = isDateOnly(span.finish) ? new Date(parseDate(span.finish).getTime() + MS_PER_DAY) : parseInstant(span.finish);
  return to > from ? round1(eng.workMinutesBetween(from, to) / (eng.hoursPerDay * 60)) : 0;
}
