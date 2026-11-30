import { computeResourceLoad, taskWorkDayIsos, type LoadOptions } from '@/engine/scheduler/ResourceLoad';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { ReportContext } from './reportCommon';

export interface TaskCost {
  total: number;
  shape: readonly number[];
}

export interface ProjectCosts {
  byTask: ReadonlyMap<string, TaskCost>;
  total: number;
}

export const EVEN_COST_SHAPE: readonly number[] = [0, 1];

export function costShareAt(shape: readonly number[], fraction: number): number {
  const f = Math.min(1, Math.max(0, fraction));
  const slots = shape.length - 1;
  if (slots <= 1) return f;
  const x = f * slots;
  const i = Math.min(slots - 1, Math.floor(x));
  return shape[i] + (shape[i + 1] - shape[i]) * (x - i);
}

export function computeTaskCosts(
  ctx: Pick<ReportContext, 'tasks' | 'resources' | 'assignments' | 'calendar' | 'calendars'>,
  loadOptions: LoadOptions,
): ProjectCosts {
  const resourceById = new Map(ctx.resources.map(r => [r.id, r]));
  const leafIds = new Set(ctx.tasks.filter(t => t.childIds.length === 0).map(t => t.id));
  const taskById = new Map(ctx.tasks.map(t => [t.id, t]));
  const engines = createTaskEngineCache(ctx.calendars as WorkCalendar[], ctx.calendar);
  const perDay = new Map<string, Map<string, number>>();
  const spreadEvenly = new Map<string, number>();
  const addEven = (taskId: string, amount: number) => spreadEvenly.set(taskId, (spreadEvenly.get(taskId) ?? 0) + amount);

  computeResourceLoad(
    ctx.resources as Resource[], ctx.assignments as ResourceAssignment[], ctx.tasks as Task[],
    ctx.calendar, ctx.calendars as WorkCalendar[], loadOptions,
    (assignment, { isos, units }, hours) => {
      const rate = resourceById.get(assignment.resourceId)?.costPerHour;
      if (rate == null || !(rate > 0) || !(hours > 0)) return;
      const cost = hours * rate;
      const booked = units.reduce((sum, u) => sum + Math.max(0, u), 0);
      if (!(booked > 0)) { addEven(assignment.taskId, cost); return; }
      let days = perDay.get(assignment.taskId);
      if (!days) {
        days = new Map();
        perDay.set(assignment.taskId, days);
        const task = taskById.get(assignment.taskId);
        if (task) for (const iso of taskWorkDayIsos(task, engines.forTask(task), task.time.scheduleDuration)) days.set(iso, 0);
      }
      for (let i = 0; i < units.length && i < isos.length; i++) {
        days.set(isos[i], (days.get(isos[i]) ?? 0) + cost * (Math.max(0, units[i]) / booked));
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
    const even = spreadEvenly.get(taskId) ?? 0;
    const days = perDay.get(taskId);
    const daily = days ? [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v) : [];
    const taskTotal = daily.reduce((sum, v) => sum + v, 0) + even;
    if (!(taskTotal > 0)) continue;
    total += taskTotal;
    if (daily.length <= 1) {
      byTask.set(taskId, { total: taskTotal, shape: EVEN_COST_SHAPE });
      continue;
    }
    const n = daily.length;
    const shape = [0];
    let acc = 0;
    for (let k = 0; k < n; k++) {
      acc += daily[k] + even / n;
      shape.push(k === n - 1 ? 1 : acc / taskTotal);
    }
    byTask.set(taskId, { total: taskTotal, shape });
  }
  return { byTask, total };
}
