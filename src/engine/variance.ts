import type { Task } from '@/types/task';
import { isLeafTask } from '@/utils/taskHierarchy';
import { isInstantBaselineMilestone, type Baseline, type BaselineTask, type VarianceSide } from '@/types/baseline';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { MIN_PER_HOUR, MS_PER_DAY, MS_PER_MIN, parseDate, parseInstant } from '@/utils/dateUtils';
import { shownStart, shownFinish } from '@/utils/taskDates';

export type VarianceStatus = 'onSchedule' | 'late' | 'early' | 'new' | 'dropped';

export interface VarianceRow {
  taskId: string;
  wbs: string;
  name: string;
  baselineStart?: string;
  baselineFinish?: string;
  currentStart?: string;
  currentFinish?: string;
  deltaStart?: number;
  deltaFinish?: number;
  status: VarianceStatus;
}

export interface VarianceResult {
  rows: VarianceRow[];
  projectEndDelta?: number;
}

const TENTHS = 10;

function varianceInstant(cal: CalendarEngine, iso: string, side: VarianceSide): Date {
  if (iso.includes('T')) return parseInstant(iso);
  const day = parseDate(iso);
  const bands = cal.effectiveBandsOn(day);
  if (bands.length === 0) return side === 'start' ? day : new Date(day.getTime() + MS_PER_DAY);
  const minute = side === 'start'
    ? Math.min(...bands.map(b => b.start))
    : Math.max(MS_PER_DAY / MS_PER_MIN, ...bands.map(b => b.end));
  return new Date(day.getTime() + minute * MS_PER_MIN);
}

export function varianceWorkDays(cal: CalendarEngine, fromIso: string, toIso: string, side: VarianceSide): number {
  const minutesPerDay = cal.hoursPerDay * MIN_PER_HOUR;
  if (!(minutesPerDay > 0)) return 0;
  const minutes = cal.workMinutesBetween(varianceInstant(cal, fromIso, side), varianceInstant(cal, toIso, side));
  const tenths = Math.round((Math.abs(minutes) * TENTHS) / minutesPerDay);
  return tenths === 0 ? 0 : (Math.sign(minutes) * tenths) / TENTHS;
}

export function varianceSideOf(bt: Pick<BaselineTask, 'isMilestone' | 'duration' | 'milestoneKind'>, side: VarianceSide): VarianceSide {
  if (!isInstantBaselineMilestone(bt)) return side;
  return bt.milestoneKind === 'FINISH' ? 'finish' : 'start';
}

function statusFromDelta(deltaFinish: number): VarianceStatus {
  if (deltaFinish > 0) return 'late';
  if (deltaFinish < 0) return 'early';
  return 'onSchedule';
}

export function computeVariance(
  tasks: Task[],
  baseline: Baseline | null,
  cal: CalendarEngine,
  currentEnd?: string,
): VarianceResult {
  if (!baseline) return { rows: [] };

  const leaves = tasks.filter(isLeafTask);
  const baseMap = new Map<string, BaselineTask>();
  for (const bt of baseline.tasks) baseMap.set(bt.taskId, bt);
  const currentIds = new Set(leaves.map((t) => t.id));

  const rows: VarianceRow[] = [];

  for (const t of leaves) {
    const currentStart = shownStart(t);
    const currentFinish = shownFinish(t);
    const bt = baseMap.get(t.id);
    if (!bt) {
      rows.push({
        taskId: t.id, wbs: t.wbsCode, name: t.name,
        currentStart, currentFinish, status: 'new',
      });
      continue;
    }
    const deltaStart = varianceWorkDays(cal, bt.start, currentStart, varianceSideOf(bt, 'start'));
    const deltaFinish = varianceWorkDays(cal, bt.finish, currentFinish, varianceSideOf(bt, 'finish'));
    rows.push({
      taskId: t.id, wbs: t.wbsCode, name: t.name,
      baselineStart: bt.start, baselineFinish: bt.finish,
      currentStart, currentFinish,
      deltaStart, deltaFinish,
      status: statusFromDelta(deltaFinish),
    });
  }

  for (const bt of baseline.tasks) {
    if (currentIds.has(bt.taskId)) continue;
    rows.push({
      taskId: bt.taskId, wbs: '', name: '',
      baselineStart: bt.start, baselineFinish: bt.finish,
      status: 'dropped',
    });
  }

  const result: VarianceResult = { rows };
  if (baseline.projectEnd && currentEnd) {
    result.projectEndDelta = varianceWorkDays(cal, baseline.projectEnd, currentEnd, 'finish');
  }
  return result;
}
