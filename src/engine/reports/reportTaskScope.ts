import type { Task } from '@/types/task';
import type { FilterNode } from '@/types/view';
import { matchesLeaf, type ViewContext } from '@/engine/view/filterEval';
import { leavesWithAncestors } from '@/engine/view/visibleRows';
import { isLeafTask } from '@/utils/taskHierarchy';
import type { ReportContext } from './reportCommon';

export interface ReportTaskScope {
  projectTasks: readonly Task[];
}

export interface ScopedCountOptions {
  includeHammocks: boolean;
}

export function narrowReportContext<C extends ReportContext>(ctx: C, filter: FilterNode | null, viewCtx: ViewContext): C {
  if (!filter) return ctx;
  const selected = leavesWithAncestors(ctx.tasks, matchesLeaf(ctx.tasks, filter, viewCtx));
  return { ...ctx, tasks: ctx.tasks.filter(t => selected.has(t.id)), scope: { projectTasks: ctx.tasks } };
}

export function projectTasksOf(ctx: Pick<ReportContext, 'tasks' | 'scope'>): readonly Task[] {
  return ctx.scope?.projectTasks ?? ctx.tasks;
}

export function selectedLeafIds(ctx: Pick<ReportContext, 'tasks'>): Set<string> {
  return new Set(ctx.tasks.filter(isLeafTask).map(t => t.id));
}

export function scopedActivityCounts(
  ctx: Pick<ReportContext, 'tasks' | 'scope'>,
  opts: ScopedCountOptions,
): { shown: number; total: number } {
  const counts = (t: Task) => isLeafTask(t) && (opts.includeHammocks || !t.isHammock);
  return { shown: ctx.tasks.filter(counts).length, total: projectTasksOf(ctx).filter(counts).length };
}
