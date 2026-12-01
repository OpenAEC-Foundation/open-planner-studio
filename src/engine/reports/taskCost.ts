import { computeResourceLoad, taskLoadPlacement, taskWorkDayIsos, type LoadOptions } from '@/engine/scheduler/ResourceLoad';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { ReportContext } from './reportCommon';

export interface CostShape {
  time: readonly number[];
  cost: readonly number[];
}

export interface TaskCost {
  total: number;
  shape: CostShape;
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

interface CostDay { width: number; cost: number }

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

  const taskDays = (task: Task): Map<string, CostDay> => {
    const days = new Map<string, CostDay>();
    const engine = engines.forTask(task);
    const placed = taskLoadPlacement(task, engine, loadOptions);
    if (placed) for (const d of placed.days) days.set(d.iso, { width: Math.max(0, d.share), cost: 0 });
    else for (const iso of taskWorkDayIsos(task, engine, task.time.scheduleDuration)) days.set(iso, { width: 1, cost: 0 });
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
      let days = perDay.get(task.id);
      if (!days) { days = taskDays(task); perDay.set(task.id, days); }
      for (let i = 0; i < units.length && i < isos.length; i++) {
        const day = days.get(isos[i]) ?? { width: 1, cost: 0 };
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
    const even = spreadEvenly.get(taskId) ?? 0;
    const days = perDay.get(taskId);
    const ordered = days ? [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, d]) => d) : [];
    const totalWidth = ordered.reduce((sum, d) => sum + d.width, 0);
    const taskTotal = ordered.reduce((sum, d) => sum + d.cost, 0) + even;
    if (!(taskTotal > 0)) continue;
    total += taskTotal;
    if (ordered.length <= 1 || !(totalWidth > 0)) {
      byTask.set(taskId, { total: taskTotal, shape: EVEN_COST_SHAPE });
      continue;
    }
    const time = [0];
    const cost = [0];
    let width = 0;
    let acc = 0;
    ordered.forEach((d, k) => {
      width += d.width;
      acc += d.cost + even * (d.width / totalWidth);
      const last = k === ordered.length - 1;
      time.push(last ? 1 : width / totalWidth);
      cost.push(last ? 1 : acc / taskTotal);
    });
    byTask.set(taskId, { total: taskTotal, shape: { time, cost } });
  }
  return { byTask, total };
}
