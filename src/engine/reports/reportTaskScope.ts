import type { Task } from '@/types/task';
import type { FilterNode } from '@/types/view';
import { evaluate, type ViewContext } from '@/engine/view/filterEval';
import { leavesWithAncestors } from '@/engine/view/visibleRows';
import { activityTasks, type ReportContext } from './reportCommon';

export interface ReportTaskScope {
  projectTasks: readonly Task[];
}

export function narrowReportContext<C extends ReportContext>(ctx: C, filter: FilterNode | null, viewCtx: ViewContext): C {
  if (!filter) return ctx;
  const selected = leavesWithAncestors(ctx.tasks, leaf => evaluate(filter, leaf, viewCtx));
  return { ...ctx, tasks: ctx.tasks.filter(t => selected.has(t.id)), scope: { projectTasks: ctx.tasks } };
}

export function projectTasksOf(ctx: Pick<ReportContext, 'tasks' | 'scope'>): readonly Task[] {
  return ctx.scope?.projectTasks ?? ctx.tasks;
}

export function scopedActivityCounts(ctx: Pick<ReportContext, 'tasks' | 'scope'>): { shown: number; total: number } {
  return { shown: activityTasks(ctx.tasks).length, total: activityTasks(projectTasksOf(ctx)).length };
}
