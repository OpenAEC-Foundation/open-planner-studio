import { contourSiblings, costResourceIds, resourceHasLoad, type Resource, type ResourceAssignment, type ResourceCurve } from '@/types/resource';
import { exceedsCapacity } from '@/engine/scheduler/capacityTolerance';
import { completeSteps, groupBy, recordById } from '@/utils/collections';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import type { Task, TaskTimephasedContour } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import type { CPMResult } from './CPMSolver';
import { CalendarEngine } from './CalendarEngine';
import { resolveCalendar } from './resolveCalendar';
import { enumerateTaskWorkDays } from './splitWalk';
import { createTaskEngineCache } from './taskEngineCache';
import {
  assignmentPlacementLoad, assignmentPlacementWork, hasManualPlacement, taskWorkPlacement, workPlacement,
  type PlacementDay, type PlacementOptions, type PlacementResult, type ProgressSplit,
} from './workPlacement';
import { isPinnedComplete, isPinnedInProgress } from './duration';
import {
  CONTOUR_SHAPE_VALUES, CURVE_TO_SHAPE, contourForLoad, matchContoursToAssignments, periodsToWorkDaySlots,
  slotWeightsFromValues,
} from '@/engine/contour/contourEngine';
import { parseDate, parseInstant, formatDate, addCalendarDays, addCalendarMonths, getMonthStart, getWeekStart, dayOf, diffCalendarDays } from '@/utils/dateUtils';
import { calendarForEngine } from '@/utils/effectiveWorkTime';

const CURVE_POINTS: Partial<Record<ResourceCurve, [number, number][]>> = {
  UNIFORM: [[0, 1.0], [1, 1.0]],
  FRONT_LOADED: [[0, 1.0], [1, 0.2]],
  BACK_LOADED: [[0, 0.2], [1, 1.0]],
  BELL: [[0, 0.2], [0.5, 1.0], [1, 0.2]],
  EARLY_PEAK: [[0, 0.2], [1 / 3, 1.0], [1, 0.2]],
  LATE_PEAK: [[0, 0.2], [2 / 3, 1.0], [1, 0.2]],
};

export function distributeUnits(unitsPerDay: number, durationDays: number, curve: ResourceCurve = 'UNIFORM'): number[] {
  const total = unitsPerDay * durationDays;
  if (durationDays <= 1) return durationDays > 0 ? [total] : [];

  const points = CURVE_POINTS[curve];
  let weights: number[];
  if (points) {
    const raw: number[] = [];
    for (let i = 0; i < durationDays; i++) {
      const t = i / (durationDays - 1);
      raw.push(interpolate(points, t));
    }
    const sumRaw = raw.reduce((a, b) => a + b, 0);
    weights = raw.map(r => r / sumRaw);
  } else {
    weights = slotWeightsFromValues(CONTOUR_SHAPE_VALUES[CURVE_TO_SHAPE[curve]], durationDays);
  }

  return largestRemainderRound(weights.map(w => w * total), total, unitsPerDay);
}

function interpolate(points: [number, number][], t: number): number {
  for (let i = 0; i < points.length - 1; i++) {
    const [t0, w0] = points[i];
    const [t1, w1] = points[i + 1];
    if (t >= t0 && t <= t1) {
      const frac = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return w0 + frac * (w1 - w0);
    }
  }
  return points[points.length - 1][1];
}

function largestRemainderRound(values: number[], targetSum: number, unitsPerDay: number): number[] {
  const scale = Math.abs(unitsPerDay - Math.round(unitsPerDay)) < 1e-9 ? 1 : 100;
  const floors = values.map(v => Math.floor(v * scale));
  let remainder = Math.round(targetSum * scale) - floors.reduce((a, b) => a + b, 0);
  const fracIdx = values
    .map((v, i) => ({ i, frac: v * scale - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  const result = [...floors];
  for (let k = 0; k < fracIdx.length && remainder > 0; k++, remainder--) {
    result[fracIdx[k].i] += 1;
  }
  return result.map(v => v / scale);
}

export function assignmentDayUnits(
  task: Task,
  assignment: ResourceAssignment,
  mpd: number,
  contour?: TaskTimephasedContour | null,
  siblings?: readonly ResourceAssignment[],
): number[] {
  const durationDays = task.time.scheduleDuration;
  const resolved = contour === undefined
    ? contourLookup(siblings ?? [assignment])(task, assignment)
    : contour;
  if (resolved && resolved.periods.length > 0) {
    const slotMinutes = Math.max(1, mpd);
    const slotWork = periodsToWorkDaySlots(resolved.periods, task.splitGaps, slotMinutes, 0);
    if (slotWork.length > 0) return slotWork.map((w) => w / slotMinutes);
  }
  const storedWork = assignment.remainingWorkMinutes !== undefined && Number.isFinite(assignment.remainingWorkMinutes) && durationDays > 0;
  const storedTotalUnits = (): number => {
    const slotMinutes = Math.max(1, mpd);
    const doneUnits = assignment.actualWorkMinutes !== undefined
      ? Math.max(0, assignment.actualWorkMinutes) / slotMinutes
      : Math.max(0, durationDays - remainingDaysOf(task, slotMinutes)) * assignment.unitsPerDay;
    return Math.max(0, assignment.remainingWorkMinutes!) / slotMinutes + doneUnits;
  };
  if (assignment.curveValues && durationDays > 0) {
    const weights = slotWeightsFromValues(assignment.curveValues, durationDays);
    const total = storedWork ? storedTotalUnits() : assignment.unitsPerDay * durationDays;
    return weights.map((w) => w * total);
  }
  if (storedWork) {
    const totalUnits = storedTotalUnits();
    const weights = slotWeightsFromValues(CONTOUR_SHAPE_VALUES[CURVE_TO_SHAPE[assignment.curve ?? 'UNIFORM']], durationDays);
    return weights.map((w) => w * totalUnits);
  }
  return distributeUnits(assignment.unitsPerDay, durationDays, assignment.curve ?? 'UNIFORM');
}

function remainingDaysOf(task: Task, slotMinutes: number): number {
  const t = task.time;
  if (t.durationUnit === 'hours' && typeof t.durationMinutes === 'number' && Number.isFinite(t.durationMinutes)) {
    const rem = t.remainingMinutes ?? Math.round(t.durationMinutes * (1 - (t.completion ?? 0)));
    return Math.max(0, rem) / slotMinutes;
  }
  return Math.max(0, t.remainingTime ?? Math.round(t.scheduleDuration * (1 - (t.completion ?? 0))));
}

export function contourLookup(
  assignments: readonly ResourceAssignment[],
): (task: Task, assignment: ResourceAssignment) => TaskTimephasedContour | null {
  let byTask: Map<string, ResourceAssignment[]> | undefined;
  const cache = new Map<string, Map<string, TaskTimephasedContour>>();
  return (task, assignment) => {
    if (!task.timephasedContours || task.timephasedContours.length === 0) return null;
    let m = cache.get(task.id);
    if (!m) {
      byTask ??= groupBy(assignments, a => a.taskId);
      m = matchContoursToAssignments(task.timephasedContours, byTask.get(task.id) ?? [assignment]);
      cache.set(task.id, m);
    }
    const found = m.get(assignment.id);
    return found ? contourForLoad(task, assignment, found) : null;
  };
}

export function taskWorkDayIsos(task: Task, taskEngine: CalendarEngine, durationDays: number): string[] {
  return task.time.durationType === 'ELAPSEDTIME' || isPinnedComplete(task.time)
    ? enumerateWorkDays(taskEngine, task.time.earlyStart, task.time.earlyFinish)
    : enumerateTaskWorkDays(task.splitGaps, taskEngine, task.time.earlyStart, durationDays);
}

export type LoadOptions = PlacementOptions;

export function taskLoadPlacement(
  task: Task,
  engine: CalendarEngine,
  options: LoadOptions,
  start?: Date,
): PlacementResult | null {
  if (!engine.isHourMode) return null;
  const placement = taskWorkPlacement(task, engine, options, start);
  return placement ? workPlacement(engine, placement) : { days: [], finish: start ?? new Date(NaN) };
}

export function rateFollowsSpan(task: Task): boolean {
  return hasManualPlacement(task) || isPinnedComplete(task.time);
}

export function rateWorkOnPlacement(
  task: Task, units: number, duration: number, remaining: number, days: readonly PlacementDay[], mpd: number,
): { actualWorkMinutes: number; remainingWorkMinutes: number } {
  const minutes = rateFollowsSpan(task) && days.length ? days.reduce((sum, d) => sum + d.share * mpd, 0) : duration;
  const rest = minutes === duration ? remaining : duration > 0 ? Math.min(minutes, remaining * minutes / duration) : 0;
  return { actualWorkMinutes: Math.max(0, minutes - rest) * units, remainingWorkMinutes: rest * units };
}

export function assignmentLoadOnPlacement(
  task: Task,
  assignment: ResourceAssignment,
  days: readonly PlacementDay[],
  engine: CalendarEngine,
  contour: TaskTimephasedContour | null,
  split: ProgressSplit | null = null,
): number[] {
  const mpd = engine.hoursPerDay * 60;
  return assignmentPlacementLoad(
    assignment, days, mpd, contour, () => assignmentDayUnits(task, assignment, mpd, null), split,
  );
}

const SPLIT_EPS = 1e-9;

export interface LoadProgress {
  statusDate?: string;
  remainingStartByTaskId?: Readonly<Record<string, string>>;
}

export function loadProgressOf(
  project: { statusDate?: string },
  cpmResult: Pick<CPMResult, 'remainingStartByTaskId'> | null | undefined,
): LoadProgress {
  return { statusDate: project.statusDate, remainingStartByTaskId: cpmResult?.remainingStartByTaskId };
}

export interface ProgressPlacement {
  days: readonly PlacementDay[];
  split: ProgressSplit | null;
}

function statusCutoff(statusDate: string): Date {
  return statusDate.length > 10 ? parseInstant(statusDate) : parseDate(statusDate.slice(0, 10));
}

function placedShares(engine: CalendarEngine, start: Date, finish: Date): PlacementDay[] {
  if (!(finish > start)) return [];
  return workPlacement(engine, { start, finish, measure: 'minutes' }).days.filter(d => d.share > SPLIT_EPS);
}

function mergedDay(a: PlacementDay | undefined, b: PlacementDay | undefined): PlacementDay {
  if (!a) return b!;
  if (!b) return a;
  const residue = (a.residueMinutes ?? 0) + (b.residueMinutes ?? 0);
  return {
    iso: a.iso,
    minutes: a.minutes + b.minutes,
    share: a.share + b.share,
    ...(residue > 0 ? { residueMinutes: residue } : {}),
    dayAxisMinutes: Math.max(a.dayAxisMinutes, b.dayAxisMinutes),
    ranges: [...a.ranges, ...b.ranges],
  };
}

export function progressPlacement(
  task: Task,
  placed: PlacementResult,
  engine: CalendarEngine,
  progress: LoadProgress | undefined,
): ProgressPlacement {
  const t = task.time;
  const unsplit = { days: placed.days, split: null };
  if (!progress?.statusDate || !isPinnedInProgress(t) || t.durationType === 'ELAPSEDTIME' || task.isHammock === true
    || hasManualPlacement(task) || (task.splitGaps?.length ?? 0) > 0 || placed.days.length === 0) {
    return unsplit;
  }
  const resumeText = progress.remainingStartByTaskId?.[task.id];
  if (!resumeText) return unsplit;
  const resume = parseInstant(resumeText);
  const actualStart = parseInstant(t.actualStart ?? '');
  const cutoff = statusCutoff(progress.statusDate);
  if (![resume, actualStart, cutoff, placed.finish].every(d => Number.isFinite(d.getTime())) || !(placed.finish > resume)) {
    return unsplit;
  }
  const slot = Math.max(1, engine.hoursPerDay * 60);
  const hourTask = t.durationUnit === 'hours' && typeof t.durationMinutes === 'number' && Number.isFinite(t.durationMinutes);
  const total = hourTask ? t.durationMinutes! / slot : t.scheduleDuration;
  const remainingShare = remainingDaysOf(task, slot);
  const doneShare = Math.max(0, total - remainingShare);
  const forecast = placedShares(engine, resume, placed.finish);
  const forecastShare = forecast.reduce((sum, d) => sum + d.share, 0);
  const minuteTolerance = Math.max(0.5 / slot, 1e-6 * Math.max(1, remainingShare));
  if (Math.abs(forecastShare - remainingShare) > minuteTolerance + SPLIT_EPS) return unsplit;
  if (doneShare <= SPLIT_EPS) {
    const same = forecast.length === placed.days.length
      && forecast.every((d, i) => d.iso === placed.days[i].iso && Math.abs(d.share - placed.days[i].share) <= SPLIT_EPS);
    return same ? unsplit : { days: forecast, split: null };
  }
  const history = placedShares(engine, actualStart, cutoff < resume ? cutoff : resume);
  const doneDays = history.length > 0
    ? history
    : [{ iso: formatDate(actualStart), minutes: 0, share: 0, dayAxisMinutes: 0, ranges: [] }];
  const doneWeight = new Map(doneDays.map(d => [d.iso, history.length > 0 ? d.share : 1]));
  const remainingWeight = new Map(forecast.map(d => [d.iso, d.share]));
  const byIso = new Map(doneDays.map(d => [d.iso, d]));
  for (const d of forecast) byIso.set(d.iso, mergedDay(byIso.get(d.iso), d));
  const days = [...byIso.values()].sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
  return {
    days,
    split: {
      done: days.map(d => doneWeight.get(d.iso) ?? 0),
      remaining: days.map(d => remainingWeight.get(d.iso) ?? 0),
      doneShare,
      remainingShare,
    },
  };
}

export function followsUnits(assignment: ResourceAssignment, contour: TaskTimephasedContour | null): boolean {
  return !(contour && contour.periods.length > 0) && assignment.remainingWorkMinutes === undefined;
}

export function dayslotLoad(
  task: Task,
  assignment: ResourceAssignment,
  engine: CalendarEngine,
  contour: TaskTimephasedContour | null,
): { isos: string[]; units: number[] } {
  const units = assignmentDayUnits(task, assignment, engine.hoursPerDay * 60, contour);
  const isos = taskWorkDayIsos(task, engine, Math.max(task.time.scheduleDuration, units.length));
  const n = Math.min(units.length, isos.length);
  return { isos: isos.slice(0, n), units: units.slice(0, n) };
}

export function assignmentDaily(
  task: Task,
  assignment: ResourceAssignment,
  engine: CalendarEngine,
  contour: TaskTimephasedContour | null,
  placed: PlacementResult | null,
  progress?: LoadProgress,
): { isos: string[]; units: number[] } {
  if (placed === null) return dayslotLoad(task, assignment, engine, contour);
  const progressed = followsUnits(assignment, contour)
    ? progressPlacement(task, placed, engine, progress)
    : { days: placed.days, split: null };
  return {
    isos: progressed.days.map(d => d.iso),
    units: assignmentLoadOnPlacement(task, assignment, progressed.days, engine, contour, progressed.split),
  };
}

export interface DailyLoad {
  [isoDate: string]: number;
}

type OverallocationReason = 'non-working-day' | 'over-capacity';

export interface ResourceLoadResult {
  load: Record<string, DailyLoad>;
  capacity: Record<string, DailyLoad>;
  overallocatedDays: Record<string, string[]>;
  overallocatedReasons: Record<string, Record<string, OverallocationReason>>;
  hours: Record<string, number>;
}

function taskPlacementCache(options: LoadOptions): (task: Task, engine: CalendarEngine, retain?: boolean) => PlacementResult | null {
  const cache = new Map<string, PlacementResult | null>();
  return (task, engine, retain = true) => {
    const cached = cache.get(task.id);
    if (cached !== undefined) {
      if (!retain) cache.delete(task.id);
      return cached;
    }
    const placed = taskLoadPlacement(task, engine, options);
    if (retain) cache.set(task.id, placed);
    return placed;
  };
}

export function computeResourceLoad(...args: Parameters<typeof resourceLoadSteps>): ResourceLoadResult {
  return completeSteps(resourceLoadSteps(...args));
}

function* resourceLoadSteps(
  resources: Resource[],
  assignments: ResourceAssignment[],
  tasks: Task[],
  projectCalendar: WorkCalendar,
  resourceCalendars: WorkCalendar[],
  options: LoadOptions,
  onAssignmentLoad?: (
    assignment: ResourceAssignment,
    daily: { isos: readonly string[]; units: readonly number[]; days: readonly PlacementDay[] | null },
    hours: number,
  ) => void,
  progress?: LoadProgress,
): Generator<void, ResourceLoadResult> {
  const load: Record<string, DailyLoad> = recordById();
  const capacity: Record<string, DailyLoad> = recordById();
  const overallocatedDays: Record<string, string[]> = recordById();
  const overallocatedReasons: Record<string, Record<string, OverallocationReason>> = recordById();
  const hours: Record<string, number> = recordById();
  const nonWorkingDaysByResource: Record<string, Set<string>> = recordById();

  const taskById = new Map(tasks.map(t => [t.id, t]));
  const { forTask: engineForTask } = createTaskEngineCache(resourceCalendars, projectCalendar);

  const costIds = costResourceIds(resources);
  const lastAssignmentByTask = new Map<string, number>();
  const validAssignments: ResourceAssignment[] = [];
  for (const a of assignments) {
    if (costIds.has(a.resourceId)) continue;
    const task = taskById.get(a.taskId);
    if (!task || !isLeafTask(task) || task.isMilestone) continue;
    lastAssignmentByTask.set(task.id, validAssignments.length);
    validAssignments.push(a);
  }

  yield;
  const contourOf = contourLookup(validAssignments);
  const placedOf = taskPlacementCache(options);
  for (let index = 0; index < validAssignments.length; index++) {
    if (index % 32 === 0) yield;
    const a = validAssignments[index];
    const task = taskById.get(a.taskId)!;
    const taskEngine = engineForTask(task);
    const contour = contourOf(task, a);
    const placed = placedOf(task, taskEngine, lastAssignmentByTask.get(task.id) !== index);
    const slots = placed === null ? dayslotLoad(task, a, taskEngine, contour) : undefined;
    const progressed = placed === null ? null
      : followsUnits(a, contour) ? progressPlacement(task, placed, taskEngine, progress) : { days: placed.days, split: null };
    const days = progressed === null
      ? slots!.units
      : assignmentLoadOnPlacement(task, a, progressed.days, taskEngine, contour, progressed.split);
    if (days.length === 0) continue;
    const workDayIsos = slots?.isos ?? (onAssignmentLoad && progressed!.days.map(day => day.iso));

    const bucket = load[a.resourceId] ??= {};
    const dayCount = workDayIsos?.length ?? progressed!.days.length;
    let units = 0;
    for (let i = 0; i < days.length && i < dayCount; i++) {
      const iso = workDayIsos ? workDayIsos[i] : progressed!.days[i].iso;
      bucket[iso] = (bucket[iso] ?? 0) + days[i];
      units += days[i];
    }
    const work = progressed ? assignmentPlacementWork(days, progressed.days, contour, taskEngine.hoursPerDay * 60) : units;
    const assignmentHours = work * taskEngine.hoursPerDay;
    hours[a.resourceId] = (hours[a.resourceId] ?? 0) + assignmentHours;
    if (workDayIsos) onAssignmentLoad?.(a, { isos: workDayIsos, units: days, days: progressed?.days ?? null }, assignmentHours);
  }

  const workDaysByCalendar = new Map<WorkCalendar, { engine: CalendarEngine; days: Map<string, boolean> }>();
  for (const resource of resources) {
    const bucket = load[resource.id];
    if (!bucket) continue;

    yield;
    const calendar = resolveCalendar(resource.calendarId, resourceCalendars, projectCalendar);
    let cached = workDaysByCalendar.get(calendar);
    if (!cached) {
      cached = { engine: new CalendarEngine(calendarForEngine(calendar)), days: new Map() };
      workDaysByCalendar.set(calendar, cached);
    }

    const dailyCapacity: DailyLoad = {};
    capacity[resource.id] = dailyCapacity;
    const nonWorkingDays = new Set<string>();
    nonWorkingDaysByResource[resource.id] = nonWorkingDays;
    for (const iso of Object.keys(bucket)) {
      let workDay = cached.days.get(iso);
      if (workDay === undefined) {
        workDay = cached.engine.isWorkDay(parseDate(iso));
        cached.days.set(iso, workDay);
      }
      dailyCapacity[iso] = workDay ? maxUnitsOn(resource, iso) : 0;
      if (!workDay) nonWorkingDays.add(iso);
    }
  }

  for (const resId of Object.keys(load)) {
    yield;
    const bucket = load[resId];
    const cap = capacity[resId] ?? {};
    const nonWorkingDays = nonWorkingDaysByResource[resId];
    const flagged: string[] = [];
    const reasons: Record<string, OverallocationReason> = {};
    for (const iso of Object.keys(bucket)) {
      if (exceedsCapacity(bucket[iso], cap[iso] ?? 0)) {
        flagged.push(iso);
        reasons[iso] = nonWorkingDays?.has(iso) ? 'non-working-day' : 'over-capacity';
      }
    }
    if (flagged.length > 0) {
      overallocatedDays[resId] = flagged.sort();
      overallocatedReasons[resId] = reasons;
    }
  }

  return { load, capacity, overallocatedDays, overallocatedReasons, hours };
}

export function computeReliableResourceLoad(...args: Parameters<typeof reliableResourceLoadSteps>): ResourceLoadResult | null {
  return completeSteps(reliableResourceLoadSteps(...args));
}

export function* reliableResourceLoadSteps(
  cpmResult: CPMResult | null,
  resources: Resource[],
  assignments: ResourceAssignment[],
  tasks: Task[],
  projectCalendar: WorkCalendar,
  resourceCalendars: WorkCalendar[],
  options: LoadOptions,
  statusDate?: string,
): Generator<void, ResourceLoadResult | null> {
  return cpmResult?.error
    ? null
    : yield* resourceLoadSteps(
      resources, assignments, tasks, projectCalendar, resourceCalendars, options, undefined,
      loadProgressOf({ statusDate }, cpmResult),
    );
}

const loadDay = (iso: string): string => iso.startsWith('+') ? iso.slice(0, 13) : dayOf(iso);

function compareLoadDays(a: string, b: string): number {
  if (a.startsWith('+') || b.startsWith('+')) return Date.parse(a) - Date.parse(b);
  return a === b ? 0 : a < b ? -1 : 1;
}

export function maxUnitsOn(resource: Resource, iso: string): number {
  const steps = resource.availabilitySteps;
  if (!steps || steps.length === 0) return resource.maxUnits;
  let best: (typeof steps)[number] | undefined;
  for (const step of steps) {
    if (!(compareLoadDays(step.from, iso) <= 0)) continue;
    if (!best || compareLoadDays(step.from, best.from) >= 0) best = step;
  }
  return best ? best.maxUnits : resource.maxUnits;
}

interface HistogramCause {
  assignmentId: string;
  taskId: string;
  contribution: number;
}

interface HistogramBucket {
  start: string;
  end: string;
  load: number;
  peakDayLoad: number;
  capacity: number;
  overallocatedDays: string[];
  causes?: HistogramCause[];
}

export interface HistogramReport {
  resources: Array<{ resourceId: string; buckets: HistogramBucket[] }>;
}

export interface HistogramInput {
  tasks: Task[];
  sequences: Sequence[];
  assignments: ResourceAssignment[];
  resources: Resource[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  cpmResult: CPMResult | null;
  resourceIds?: string[];
  from?: string;
  to?: string;
  bucket: 'dag' | 'week' | 'maand';
  schedulingOptions: LoadOptions;
  statusDate?: string;
}

function histogramData(input: HistogramInput, mode: 'summary' | 'detail', checkBucketCount?: (count: number) => void) {
  const { tasks, assignments, resources, calendar, calendars, resourceIds, from, to, bucket } = input;
  const idSet = resourceIds?.length ? new Set(resourceIds) : null;
  const reported = resources.filter(r => resourceHasLoad(r) && (!idSet || idSet.has(r.id)));
  if (!reported.length) return null;

  const needsLoadSpan = !from || !to;
  let first = from;
  let last = to;
  if (needsLoadSpan) {
    for (const { time } of tasks) {
      if (!from && time.earlyStart) {
        const start = loadDay(time.earlyStart);
        if (!first || compareLoadDays(start, first) < 0) first = start;
      }
      if (!to && time.earlyFinish) {
        const end = loadDay(time.earlyFinish);
        if (!last || compareLoadDays(end, last) > 0) last = end;
      }
    }
  }
  const requestedRange = histogramRange(first, last, bucket);
  checkBucketCount?.((requestedRange?.count ?? 0) * reported.length);

  const taskById = new Map(tasks.map(t => [t.id, t]));
  const { forTask: engineFor } = createTaskEngineCache(calendars, calendar);

  const byResource = new Map<string, { load: Map<string, number>; assignments?: AssignmentDays[] }>();
  const costIds = costResourceIds(resources);
  const contourOf = contourLookup(contourSiblings(assignments, costIds));
  const placedOf = taskPlacementCache(input.schedulingOptions);
  const progress = loadProgressOf(input, input.cpmResult);
  let firstLoadDay: string | undefined;
  let lastLoadDay: string | undefined;
  for (const a of assignments) {
    if (costIds.has(a.resourceId)) continue;
    const requested = !idSet || idSet.has(a.resourceId);
    if (!requested && !needsLoadSpan) continue;
    const task = taskById.get(a.taskId);
    if (!task || task.isMilestone || isSummaryTask(task)) continue;
    const taskEngine = engineFor(task);
    const { isos: workDayIsos, units: dist } = assignmentDaily(
      task, a, taskEngine, contourOf(task, a), placedOf(task, taskEngine), progress,
    );
    if (dist.length === 0) continue;
    let group = byResource.get(a.resourceId);
    if (requested && !group) {
      group = { load: new Map(), assignments: mode === 'detail' ? [] : undefined };
      byResource.set(a.resourceId, group);
    }
    let daily: Map<string, number> | undefined;
    if (group?.assignments) {
      daily = new Map();
      group.assignments.push({ assignmentId: a.id, taskId: a.taskId, daily });
    }
    for (let i = 0; i < dist.length && i < workDayIsos.length; i++) {
      const iso = workDayIsos[i];
      if (group) group.load.set(iso, (group.load.get(iso) ?? 0) + dist[i]);
      if (daily) daily.set(iso, (daily.get(iso) ?? 0) + dist[i]);
      if (needsLoadSpan && dist[i] > 0) {
        if (!firstLoadDay || compareLoadDays(iso, firstLoadDay) < 0) firstLoadDay = iso;
        if (!lastLoadDay || compareLoadDays(iso, lastLoadDay) > 0) lastLoadDay = iso;
      }
    }
  }

  const extendStart = !from && firstLoadDay && (!first || compareLoadDays(firstLoadDay, first) < 0);
  const extendEnd = !to && lastLoadDay && (!last || compareLoadDays(lastLoadDay, last) > 0);
  const range = extendStart || extendEnd
    ? histogramRange(extendStart ? firstLoadDay : first, extendEnd ? lastLoadDay : last, bucket)
    : requestedRange;
  if (range !== requestedRange) checkBucketCount?.((range?.count ?? 0) * reported.length);
  return { reported, byResource, engineFor, range };
}

function capacityInRange(resource: Resource, engine: CalendarEngine, range: HistogramRange, counts: Map<CalendarEngine, number>) {
  let total = 0;
  if (resource.availabilitySteps?.length) {
    for (let i = 0; i < range.count; i++) {
      const day = addCalendarDays(range.start, i);
      if (engine.isWorkDay(day)) total += maxUnitsOn(resource, formatDate(day));
    }
    return total;
  }
  let days = counts.get(engine);
  if (days === undefined) {
    days = 0;
    for (let i = 0; i < range.count; i++) {
      if (engine.isWorkDay(addCalendarDays(range.start, i))) days++;
    }
    counts.set(engine, days);
  }
  const units = resource.maxUnits;
  if (Number.isSafeInteger(units) && Number.isSafeInteger(days * units)) return days * units;
  for (let i = 0; i < days; i++) total += units;
  return total;
}

export function computeHistogramSummary(input: Omit<HistogramInput, 'bucket' | 'from' | 'to' | 'resourceIds'>) {
  const data = histogramData({ ...input, bucket: 'dag' }, 'summary');
  if (!data) return [];
  const { reported, byResource, engineFor, range } = data;
  const counts = new Map<CalendarEngine, number>();
  const first = range && formatDate(range.start);
  const last = range && formatDate(addCalendarDays(range.start, range.count - 1));
  return reported.map(resource => {
    const engine = engineFor(resource);
    const capacitySum = range ? capacityInRange(resource, engine, range, counts) : 0;
    let peakLoad = 0;
    let peakDate: string | null = null;
    let loadSum = 0;
    let overallocatedDayCount = 0;
    let spanStart: string | null = null;
    let spanEnd: string | null = null;
    const loads = byResource.get(resource.id)?.load;
    if (loads && first && last) {
      for (const iso of [...loads.keys()].sort(compareLoadDays)) {
        if (compareLoadDays(iso, first) < 0 || compareLoadDays(iso, last) > 0) continue;
        const load = loads.get(iso)!;
        if (load > peakLoad) { peakLoad = load; peakDate = iso; }
        loadSum += load;
        const capacity = engine.isWorkDay(new Date(iso)) ? maxUnitsOn(resource, iso) : 0;
        if (exceedsCapacity(load, capacity)) overallocatedDayCount++;
        if (load > 0) {
          spanStart ??= iso;
          spanEnd = iso;
        }
      }
    }
    return { resourceId: resource.id, peakLoad, peakDate, overallocatedDayCount, loadSum, capacitySum, spanStart, spanEnd };
  });
}

export function computeHistogramReport(input: HistogramInput, checkBucketCount?: (count: number) => void): HistogramReport {
  const data = histogramData(input, 'detail', checkBucketCount);
  if (!data) return { resources: [] };
  const { reported, byResource, engineFor, range } = data;
  const { bucket } = input;
  const windows = histogramWindows(range, bucket);
  const counts = new Map<CalendarEngine, Uint8Array>();
  const report: HistogramReport = { resources: [] };
  for (const resource of reported) {
    const group = byResource.get(resource.id);
    const engine = engineFor(resource);
    let workdays: Uint8Array | undefined;
    if (!resource.availabilitySteps?.length) {
      workdays = counts.get(engine);
      if (!workdays) {
        workdays = Uint8Array.from(windows, w => windowWorkDays(engine, w));
        counts.set(engine, workdays);
      }
    }
    const buckets: HistogramBucket[] = windows.map((w, index) => {
      let capacity = 0;
      if (workdays) {
        for (let n = workdays[index]; n > 0; n--) capacity += resource.maxUnits;
      } else {
        for (let day = w.first; day <= w.last; day = addCalendarDays(day, 1)) {
          if (engine.isWorkDay(day)) capacity += maxUnitsOn(resource, formatDate(day));
        }
      }
      return { start: w.start, end: w.end, load: 0, peakDayLoad: 0, capacity, overallocatedDays: [] };
    });
    report.resources.push({ resourceId: resource.id, buckets });
    if (!group || !range) continue;
    const overloaded: HistogramBucket[] = [];
    for (const [iso, load] of group.load) {
      const day = new Date(iso);
      const b = buckets[windowIndexOf(range.start, day, bucket)];
      if (!b) continue;
      b.load += load;
      if (load > b.peakDayLoad) b.peakDayLoad = load;
      const cap = engine.isWorkDay(day) ? maxUnitsOn(resource, iso) : 0;
      if (!exceedsCapacity(load, cap)) continue;
      if (!b.overallocatedDays.length) overloaded.push(b);
      b.overallocatedDays.push(iso);
    }
    if (overloaded.length && group.assignments) explainOverloads(overloaded, group.assignments);
  }

  return report;
}

interface AssignmentDays {
  assignmentId: string;
  taskId: string;
  daily: Map<string, number>;
}

function explainOverloads(buckets: HistogramBucket[], assignments: AssignmentDays[]): void {
  const byDay = new Map<string, HistogramBucket>();
  for (const bucket of buckets) {
    for (const iso of bucket.overallocatedDays.sort(compareLoadDays)) byDay.set(iso, bucket);
  }
  const touched = new Set<HistogramBucket>();
  for (const { assignmentId, taskId, daily } of assignments) {
    const sparse = 2 * daily.size < byDay.size;
    if (sparse) {
      touched.clear();
      for (const iso of daily.keys()) {
        const bucket = byDay.get(iso);
        if (bucket) touched.add(bucket);
      }
    }
    for (const bucket of sparse ? touched : buckets) {
      let contribution = 0;
      for (const iso of bucket.overallocatedDays) contribution += daily.get(iso) ?? 0;
      if (contribution > 0) (bucket.causes ??= []).push({ assignmentId, taskId, contribution });
    }
  }
}

interface HistogramRange {
  start: Date;
  count: number;
}

function histogramRange(from: string | undefined, to: string | undefined, bucket: HistogramInput['bucket']): HistogramRange | null {
  if (!from || !to) return null;
  const first = parseDate(from);
  const end = parseDate(to);
  if (!(first <= end)) return null;
  const start = bucket === 'maand' ? getMonthStart(first) : bucket === 'week' ? getWeekStart(first) : first;
  const limit = bucket === 'dag' ? 1_000_000 : 100_000;
  return { start, count: Math.min(limit, windowIndexOf(start, end, bucket) + 1) };
}

interface HistogramWindow {
  first: Date;
  last: Date;
  start: string;
  end: string;
}

function histogramWindows(range: HistogramRange | null, bucket: HistogramInput['bucket']): HistogramWindow[] {
  if (!range) return [];
  const windows: HistogramWindow[] = [];
  let first = range.start;
  for (let i = 0; i < range.count; i++) {
    const next = bucket === 'maand' ? addCalendarMonths(first, 1) : addCalendarDays(first, bucket === 'week' ? 7 : 1);
    const last = bucket === 'dag' ? first : addCalendarDays(next, -1);
    const start = formatDate(first);
    windows.push({ first, last, start, end: last === first ? start : formatDate(last) });
    first = next;
  }
  return windows;
}

function windowWorkDays(engine: CalendarEngine, { first, last }: HistogramWindow): number {
  if (first === last) return engine.isWorkDay(first) ? 1 : 0;
  if (!engine.hasBoundedWorkingTimes()) return engine.workDaysBetween(first, last);
  let count = 0;
  for (let d = first; d <= last; d = addCalendarDays(d, 1)) if (engine.isWorkDay(d)) count++;
  return count;
}

function windowIndexOf(first: Date, day: Date, bucket: HistogramInput['bucket']): number {
  if (bucket === 'maand') return 12 * (day.getUTCFullYear() - first.getUTCFullYear()) + day.getUTCMonth() - first.getUTCMonth();
  const days = diffCalendarDays(first, day);
  return bucket === 'week' ? Math.floor(days / 7) : days;
}

export function enumerateWorkDays(engine: CalendarEngine, startIso: string, finishIso: string): string[] {
  const start = parseDate(startIso);
  const finish = parseDate(finishIso);
  const isos: string[] = [];
  let current = new Date(start.getTime());
  let guard = 0;
  const MAX_DAYS = 200_000;
  while (current <= finish) {
    if (engine.isWorkDay(current)) isos.push(formatDate(current));
    current = addCalendarDays(current, 1);
    if (++guard > MAX_DAYS) break;
  }
  return isos;
}
