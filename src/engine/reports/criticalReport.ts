import type { MeasuredDuration } from '@/utils/taskDuration';
import { type ReportContext, isNearCritical, activityTasks, progressState, remainingDays, remainingMeasure, taskFinish, taskStart } from './reportCommon';

export interface CriticalRow {
  taskId: string;
  wbs: string;
  name: string;
  start: string;
  finish: string;
  remainingDays: number;
  remaining: MeasuredDuration;
  totalFloat: number;
  freeFloat: number;
  floatPath?: number;
  status: 'critical' | 'nearCritical';
}

export interface CriticalReportOptions {
  nearCriticalDays: number;
}

export interface CriticalReportResult {
  rows: CriticalRow[];
  counts: { critical: number; nearCritical: number; leaves: number };
  pathCount: number;
  calculated: boolean;
}

export function computeCriticalReport(ctx: ReportContext, opts: CriticalReportOptions): CriticalReportResult {
  const leaves = activityTasks(ctx.tasks);
  const rows: CriticalRow[] = [];
  for (const t of leaves) {
    if (progressState(t) === 'complete') continue;
    const status: CriticalRow['status'] | null = t.time.isCritical
      ? 'critical'
      : isNearCritical(t, opts.nearCriticalDays) ? 'nearCritical' : null;
    if (!status) continue;
    rows.push({
      taskId: t.id,
      wbs: t.wbsCode,
      name: t.name,
      start: taskStart(t),
      finish: taskFinish(t),
      remainingDays: remainingDays(ctx, t),
      remaining: remainingMeasure(t),
      totalFloat: t.time.totalFloat,
      freeFloat: t.time.freeFloat,
      floatPath: t.time.floatPath,
      status,
    });
  }
  rows.sort((a, b) =>
    (a.floatPath ?? Number.MAX_SAFE_INTEGER) - (b.floatPath ?? Number.MAX_SAFE_INTEGER)
    || a.totalFloat - b.totalFloat
    || a.start.localeCompare(b.start)
    || a.wbs.localeCompare(b.wbs));
  const cpm = ctx.cpmResult && !ctx.cpmResult.error ? ctx.cpmResult : null;
  const inScope = new Set(ctx.tasks.map(t => t.id));
  const paths = !cpm ? [] : ctx.scope ? cpm.criticalPaths.filter(path => path.some(id => inScope.has(id))) : cpm.criticalPaths;
  return {
    rows,
    counts: {
      critical: rows.filter(r => r.status === 'critical').length,
      nearCritical: rows.filter(r => r.status === 'nearCritical').length,
      leaves: leaves.length,
    },
    pathCount: paths.length,
    calculated: cpm !== null,
  };
}
