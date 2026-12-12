import type { MeasuredDuration } from '@/utils/taskDuration';
import type { Task } from '@/types/task';
import { flattenOrder } from '@/utils/wbs';
import { varianceSideOf, varianceWorkDays } from '@/engine/variance';
import { descendantLeaves, isSummaryProgressDerived, summaryProgressOf } from '@/engine/scheduler/summaryProgress';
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

export function computeWbsSummary(ctx: ReportContext, opts: WbsSummaryOptions): WbsSummaryResult {
  const byId = new Map(ctx.tasks.map(t => [t.id, t]));
  const projectById = ctx.scope ? new Map(projectTasksOf(ctx).map(t => [t.id, t])) : null;
  const depths = taskDepths(ctx.tasks);
  const baseMap = new Map(ctx.baseline ? ctx.baseline.tasks.map(b => [b.taskId, b]) : []);
  const projectEngine = makeEngineCache(ctx).project;

  const leafCache = new Map<string, Task[]>();
  const workDays = (l: Task) => durationWeightDays(ctx, l);

  const rows: WbsSummaryRow[] = [];
  let elements = 0;
  let activities = 0;
  for (const t of flattenOrder(ctx.tasks)) {
    const level = depths.get(t.id) ?? 1;
    const isSummary = isSummaryTask(t);
    if (opts.maxLevel > 0 && level > opts.maxLevel) continue;
    if (!isSummary && !opts.includeActivities) continue;

    const leaves = descendantLeaves(t, byId, leafCache);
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
    const spanLeaves = isSummary && projectById ? leafDescendants(t, byId) : [];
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
    for (const id of t.childIds) {
      const c = byId.get(id);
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
