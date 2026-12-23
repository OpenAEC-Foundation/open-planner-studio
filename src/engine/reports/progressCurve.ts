import { clamp } from '@/utils/collections';
import { MS_PER_DAY, dayOf, parseDate, parseInstant } from '@/utils/dateUtils';
import { effectiveActualStart } from '@/utils/taskDates';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import type { Task } from '@/types/task';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { varianceSideOf, varianceWorkDays } from '@/engine/variance';
import { loadProgressOf, type LoadOptions } from '@/engine/scheduler/ResourceLoad';
import { isElapsedTask } from '@/engine/scheduler/duration';
import {
  type ReportContext, activityTasks, durationWeightDays, elapsedWorkFraction, makeEngineCache, progressState, referenceDay,
  round1, scheduleSlip, statusMoment, taskFinish, taskStart,
} from './reportCommon';
import { baselineHasCosts } from '@/types/baseline';
import {
  computeTaskCosts, costByWork, costCurveAt, fromBaselineCostCurve, type CostCurve, type TaskCost,
} from './taskCost';

export type ProgressCurveWeighting = 'workDays' | 'cost';

export type ProgressCurveOptions =
  | { weighting: 'workDays' }
  | { weighting: 'cost'; loadOptions: LoadOptions };

export interface CurvePoint {
  day: string;
  pct: number;
}

export interface ProgressCurveRiskRow {
  taskId: string;
  wbs: string;
  name: string;
  baselineFinish?: string;
  finish: string;
  finishVarianceDays?: number;
  totalFloat: number;
  isCritical: boolean;
  late: boolean;
}

export interface ProgressCurveNextMilestone {
  taskId: string;
  name: string;
  day: string;
  daysUntil: number;
}

export interface ProgressCurveCost {
  total: number;
  planned: number;
  actual: number;
}

export interface ProgressCurveResult {
  weighting: ProgressCurveWeighting;
  cost?: ProgressCurveCost;
  costMissing: boolean;
  costNotPositiveTotal?: number;
  costNearZeroTotal?: number;
  statusDate: string;
  statusDateMissing: boolean;
  hasBaseline: boolean;
  plannedBasis: 'baseline' | 'current';
  plannedPct: number;
  actualPct: number;
  hasProgress: boolean;
  hasLateDates: boolean;
  weightedTasks: number;
  hasCredits: boolean;
  plannedEstimate: boolean;
  axis?: { from: string; to: string };
  plannedCurve?: CurvePoint[];
  earlyCurve: CurvePoint[];
  lateCurve?: CurvePoint[];
  actualCurve: CurvePoint[];
  ticks: { day: string; kind: 'month' | 'week' }[];
  lateTasks: { count: number; critical: number; basis: 'baseline' | 'schedule' };
  negativeFloat: { count: number; minDays?: number };
  nextMilestone?: ProgressCurveNextMilestone;
  baselineFinish?: string;
  forecastFinish?: string;
  finishVarianceDays?: number;
  riskRows: ProgressCurveRiskRow[];
}

export const PROGRESS_CURVE_MAX_SAMPLES = 240;

export function isoDayNumber(iso: string): number {
  const [y, m, d] = dayOf(iso).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}
function isoOfDayNum(n: number): string {
  return dayOf(new Date(n * MS_PER_DAY).toISOString());
}

interface Window {
  start: string;
  finish: string;
  startAt: string;
  finishAt: string;
}

interface Weighted {
  task: Task;
  weight: number;
  eng: CalendarEngine;
  cost?: TaskCost;
}

interface Contribution {
  start: string;
  finish: string;
  full: number;
  valueAt: (day: string, moment?: Date) => number;
}

function endOfSample(day: string, moment?: Date): number {
  return (moment ?? new Date(parseDate(day).getTime() + MS_PER_DAY)).getTime();
}

function momentOf(iso: string): number {
  return isDateOnly(iso) ? parseDate(iso).getTime() + MS_PER_DAY : parseInstant(iso).getTime();
}

function dayEndingAt(ms: number): string {
  return dayOf(new Date(ms - 1).toISOString());
}

function workFraction(it: Weighted, win: Window, day: string, moment?: Date): number {
  const measure = it.cost?.measure;
  if (!measure || !it.eng.isHourMode || isElapsedTask(it.task)) return elapsedWorkFraction(it.eng, win.startAt, win.finishAt, day, moment, isElapsedTask(it.task));
  const s = parseInstant(win.startAt);
  const f = new Date(momentOf(win.finishAt));
  const at = moment ?? new Date(parseDate(day).getTime() + MS_PER_DAY);
  if (at >= f) return 1;
  if (at <= s) return 0;
  const between = (a: Date, b: Date) => (measure === 'minutes' ? it.eng.workMinutesBetween(a, b) : it.eng.measuredWorkdaysBetween(a, b));
  const total = between(s, f);
  const part = total > 0 ? between(s, at) / total : (at.getTime() - s.getTime()) / (f.getTime() - s.getTime());
  return Math.min(1, Math.max(0, part));
}

function fractionAtMoment(it: Weighted, win: Window, ms: number): number {
  return it.eng.isHourMode ? workFraction(it, win, dayOf(new Date(ms).toISOString()), new Date(ms)) : workFraction(it, win, dayEndingAt(ms));
}

function overWindow(win: Window | undefined, full: number, valueAt: Contribution['valueAt']): Contribution | undefined {
  return win ? { start: win.start, finish: win.finish, full, valueAt } : undefined;
}

function alongCurve(curve: CostCurve): Contribution | undefined {
  const n = curve.at.length;
  if (n === 0) return undefined;
  return {
    start: dayOf(new Date(curve.at[0]).toISOString()),
    finish: dayEndingAt(curve.at[n - 1]),
    full: curve.value[n - 1],
    valueAt: (day, moment) => costCurveAt(curve, endOfSample(day, moment)),
  };
}

function curveOver(contributions: readonly Contribution[], samples: readonly string[], totalWeight: number): number[] {
  const n = samples.length;
  const sums = new Array<number>(n).fill(0);
  const full = new Array<number>(n + 1).fill(0);
  const first = isoDayNumber(samples[0]);
  const step = n > 1 ? isoDayNumber(samples[1]) - first : 1;
  for (const c of contributions) {
    const i0 = Math.max(0, Math.ceil((isoDayNumber(c.start) - first) / step));
    const iFull = Math.max(0, Math.ceil((isoDayNumber(c.finish) - first) / step));
    for (let i = i0; i < Math.min(iFull, n); i++) sums[i] += c.valueAt(samples[i]);
    if (iFull < n) full[iFull] += c.full;
  }
  let acc = 0;
  return sums.map((v, i) => {
    acc += full[i];
    return totalWeight > 0 ? ((v + acc) / totalWeight) * 100 : 0;
  });
}

function valueAt(contributions: readonly Contribution[], day: string, moment: Date | undefined, totalWeight: number): number {
  let sum = 0;
  for (const c of contributions) sum += c.valueAt(day, moment);
  return totalWeight > 0 ? (sum / totalWeight) * 100 : 0;
}

function win(start: string | undefined, finish: string | undefined): Window | undefined {
  if (!start || !finish) return undefined;
  const s = dayOf(start);
  const f = dayOf(finish);
  return f < s
    ? { start: s, finish: s, startAt: start, finishAt: start }
    : { start: s, finish: f, startAt: start, finishAt: finish };
}

function defined<T>(list: readonly (T | undefined)[]): T[] {
  return list.filter((x): x is T => x !== undefined);
}

const NET_ROUNDING = 1e-9;

const MAX_PERCENT_TICKS = 12;
const PERCENT_TICK_MANTISSAS = [2.5, 5, 10];

function percentTickStep(rank: number): number {
  return PERCENT_TICK_MANTISSAS[rank % 3] * 10 ** (1 + Math.floor(rank / 3));
}

export function curvePercentTicks(curves: readonly (readonly CurvePoint[] | undefined)[]): number[] {
  let lo = 0;
  let hi = 100;
  for (const c of curves) for (const p of c ?? []) {
    if (!Number.isFinite(p.pct)) continue;
    lo = Math.min(lo, p.pct);
    hi = Math.max(hi, p.pct);
  }
  let rank = 0;
  let step = percentTickStep(rank);
  while ((Math.ceil(hi / step) - Math.floor(lo / step)) + 1 > MAX_PERCENT_TICKS) step = percentTickStep(++rank);
  const first = Math.floor(lo / step);
  const last = Math.ceil(hi / step);
  const ticks: number[] = [];
  for (let k = first; k <= last; k++) ticks.push(k * step);
  return ticks;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function axisTicks(from: number, to: number): { day: string; kind: 'month' | 'week' }[] {
  const months: string[] = [];
  const f = isoOfDayNum(from);
  let y = Number(f.slice(0, 4));
  let m = Number(f.slice(5, 7));
  if (Number(f.slice(8, 10)) !== 1) { m++; if (m > 12) { m = 1; y++; } }
  for (;;) {
    const iso = `${y}-${String(m).padStart(2, '0')}-01`;
    if (isoDayNumber(iso) > to) break;
    months.push(iso);
    m++; if (m > 12) { m = 1; y++; }
  }
  if (months.length >= 3) {
    const k = Math.ceil(months.length / 12);
    return months.filter((_, i) => i % k === 0).map(day => ({ day, kind: 'month' as const }));
  }
  const mondays: string[] = [];
  let d = from + ((4 - (from % 7) + 7) % 7);
  for (; d <= to; d += 7) mondays.push(isoOfDayNum(d));
  const k = Math.max(1, Math.ceil(mondays.length / 12));
  return mondays.filter((_, i) => i % k === 0).map(day => ({ day, kind: 'week' as const }));
}

export function computeProgressCurve(ctx: ReportContext, options: ProgressCurveOptions = { weighting: 'workDays' }): ProgressCurveResult {
  const { day: ref, statusDateMissing } = referenceDay(ctx);
  const moment = statusMoment(ctx);
  const engines = makeEngineCache(ctx);
  const baseMap = new Map(ctx.baseline ? ctx.baseline.tasks.map(b => [b.taskId, b]) : []);
  const hasBaseline = !!ctx.baseline;
  const cpm = ctx.cpmResult && !ctx.cpmResult.error ? ctx.cpmResult : null;
  const hasLateDates = !!cpm;

  const leaves = activityTasks(ctx.tasks);
  const costs = options.weighting === 'cost' ? computeTaskCosts(ctx, options.loadOptions, loadProgressOf(ctx, ctx.cpmResult)) : undefined;
  const items: Weighted[] = [];
  let totalWeight = 0;
  let grossWeight = 0;
  let hasCredits = false;
  let hasProgress = false;
  const started = (t: Task) => t.time.completion > 0 || progressState(t) !== 'notStarted';
  for (const t of leaves) if (started(t)) hasProgress = true;
  if (costs) {
    for (const t of ctx.tasks) {
      const cost = costs.byTask.get(t.id);
      if (!cost) continue;
      if (started(t)) hasProgress = true;
      items.push({ task: t, weight: cost.total, eng: engines.forTask(t), cost });
      totalWeight += cost.total;
      grossWeight += cost.gross;
      if (cost.hasCredit) hasCredits = true;
    }
  } else {
    for (const t of leaves) {
      const weight = durationWeightDays(ctx, t);
      if (!(weight > 0)) continue;
      items.push({ task: t, weight, eng: engines.forTask(t) });
      totalWeight += weight;
      grossWeight += weight;
    }
  }
  const netUnchartable = !!costs && items.length > 0 && !(totalWeight > grossWeight * NET_ROUNDING);
  const costNearZeroTotal = netUnchartable && totalWeight > 0 ? totalWeight : undefined;
  const costNotPositiveTotal = netUnchartable && !(totalWeight > 0)
    ? (Math.abs(totalWeight) > grossWeight * NET_ROUNDING ? totalWeight : 0)
    : undefined;
  if (netUnchartable) {
    items.length = 0;
    totalWeight = 0;
    hasCredits = false;
  }

  const earlyWin = (w: Weighted) => win(taskStart(w.task), taskFinish(w.task));
  const lateWin = (w: Weighted): Window | undefined => {
    const t = w.task;
    const state = progressState(t);
    if (state === 'complete') return earlyWin(w);
    const start = state === 'inProgress' ? taskStart(t) : (t.time.lateStart || taskStart(t));
    return win(start, t.time.lateFinish || taskFinish(t));
  };
  const actualWin = (w: Weighted): Window | undefined => {
    const t = w.task;
    const state = progressState(t);
    if (state === 'notStarted' && !(t.time.completion > 0)) return undefined;
    const start = effectiveActualStart(t) || taskStart(t);
    const finish = state === 'complete' ? (t.time.actualFinish || taskFinish(t)) : (moment ? ctx.statusDate : ref);
    return win(start, finish);
  };
  const actualScale = (w: Weighted) => (progressState(w.task) === 'complete' ? 1 : Math.min(1, Math.max(0, w.task.time.completion)));
  const elapsedIn = (w: Window, it: Weighted) => (day: string, m?: Date) => elapsedWorkFraction(it.eng, w.startAt, w.finishAt, day, m, isElapsedTask(it.task));

  const byWork = new Map<Weighted, CostCurve>();
  const workCurve = (it: Weighted, cost: TaskCost) => {
    let curve = byWork.get(it);
    if (!curve) byWork.set(it, curve = costByWork(cost));
    return curve;
  };
  const earnedOf = (it: Weighted) => {
    const scale = actualScale(it);
    if (!it.cost) return it.weight * clamp(scale, 0, 1);
    return scale > 0 ? costCurveAt(workCurve(it, it.cost), scale) : 0;
  };
  const actualSum = items.reduce((sum, it) => sum + earnedOf(it), 0);

  const early = (it: Weighted): Contribution | undefined => {
    if (it.cost) return alongCurve(it.cost.cost);
    const w = earlyWin(it);
    if (!w) return undefined;
    const fraction = elapsedIn(w, it);
    return overWindow(w, it.weight, (day, m) => it.weight * fraction(day, m));
  };
  const late = (it: Weighted): Contribution | undefined => {
    const w = lateWin(it);
    if (!w) return undefined;
    const cost = it.cost;
    if (!cost) {
      const fraction = elapsedIn(w, it);
      return overWindow(w, it.weight, (day, m) => it.weight * fraction(day, m));
    }
    const placement = earlyWin(it);
    const shape: CostCurve = placement
      ? { at: cost.cost.at.map(ms => fractionAtMoment(it, placement, ms)), value: cost.cost.value }
      : { at: [0, 1], value: [0, cost.total] };
    return overWindow(w, cost.total, (day, m) => costCurveAt(shape, workFraction(it, w, day, m)));
  };
  const actual = (it: Weighted): Contribution | undefined => {
    const w = actualWin(it);
    if (!w) return undefined;
    const scale = actualScale(it);
    const cost = it.cost;
    if (!cost) {
      const amount = it.weight * scale;
      const fraction = elapsedIn(w, it);
      return overWindow(w, amount, (day, m) => amount * fraction(day, m));
    }
    if (!(scale > 0)) return undefined;
    const work = workCurve(it, cost);
    const doneAtEnd = costCurveAt(cost.done, momentOf(w.finishAt));
    const fraction = elapsedIn(w, it);
    return overWindow(w, costCurveAt(work, scale), (day, m) => {
      const progress = doneAtEnd > 0 ? Math.min(1, costCurveAt(cost.done, endOfSample(day, m)) / doneAtEnd) : fraction(day, m);
      return costCurveAt(work, scale * progress);
    });
  };

  let plannedEstimate = false;
  const planned = (): Contribution[] => {
    const baseline = ctx.baseline;
    if (!baseline) return [];
    if (costs && baselineHasCosts(baseline)) {
      return defined(baseline.tasks.map(row => {
        const curve = fromBaselineCostCurve(row.costCurve);
        return curve ? alongCurve(curve) : undefined;
      }));
    }
    if (costs) plannedEstimate = true;
    return defined(items.map(it => {
      const row = baseMap.get(it.task.id);
      if (!row) return costs ? undefined : early(it);
      const w = win(row.start, row.finish);
      if (!w) return undefined;
      const fraction = it.cost ? (day: string, m?: Date) => workFraction(it, w, day, m) : elapsedIn(w, it);
      return overWindow(w, it.weight, (day, m) => it.weight * fraction(day, m));
    }));
  };

  const earlyLine = defined(items.map(early));
  const plannedLine = hasBaseline ? planned() : undefined;
  const lateLine = hasLateDates ? defined(items.map(late)) : undefined;
  const actualLine = defined(items.map(actual));

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of [...earlyLine, ...(plannedLine ?? []), ...(lateLine ?? []), ...actualLine]) {
    lo = Math.min(lo, isoDayNumber(c.start) - 1);
    hi = Math.max(hi, isoDayNumber(c.finish));
  }
  let axis: ProgressCurveResult['axis'];
  let samples: string[] = [];
  if (items.length > 0 && Number.isFinite(lo)) {
    const refNum = isoDayNumber(ref);
    lo = Math.min(lo, refNum);
    hi = Math.max(hi, refNum);
    const step = Math.max(1, Math.ceil((hi - lo) / (PROGRESS_CURVE_MAX_SAMPLES - 1)));
    for (let d = lo; d < hi; d += step) samples.push(isoOfDayNum(d));
    samples.push(isoOfDayNum(hi));
    axis = { from: samples[0], to: samples[samples.length - 1] };
  }

  const curve = (line: readonly Contribution[]): CurvePoint[] => {
    const pts = curveOver(line, samples, totalWeight).map((pct, i) => ({ day: samples[i], pct: round2(pct) }));
    const at = { day: ref, pct: round2(valueAt(line, ref, moment, totalWeight)) };
    const i = pts.findIndex(p => p.day >= ref);
    if (i < 0) pts.push(at);
    else if (pts[i].day === ref && (!moment || pts[i].pct === at.pct)) pts[i] = at;
    else pts.splice(i, 0, at);
    return pts;
  };
  const earlyCurve = samples.length ? curve(earlyLine) : [];
  const plannedCurve = plannedLine && samples.length ? curve(plannedLine) : undefined;
  const lateCurve = lateLine && samples.length ? curve(lateLine) : undefined;

  const actualPct = totalWeight > 0 ? (actualSum / totalWeight) * 100 : 0;
  let actualCurve: CurvePoint[] = [];
  if (samples.length) {
    const upto = samples.filter(d => d < ref);
    const vals = upto.length ? curveOver(actualLine, upto, totalWeight) : [];
    actualCurve = vals.map((pct, i) => ({ day: upto[i], pct: round2(pct) }));
    actualCurve.push({ day: ref, pct: round2(actualPct) });
  }

  const plannedPct = valueAt(plannedLine ?? earlyLine, ref, moment, totalWeight);

  let lateCount = 0;
  let lateCritical = 0;
  let negCount = 0;
  let minFloat: number | undefined;
  const riskRows: ProgressCurveRiskRow[] = [];
  let next: ProgressCurveNextMilestone | undefined;
  let nextWbs = '';
  for (const t of leaves) {
    const state = progressState(t);
    if (state === 'complete') continue;
    const finish = taskFinish(t);
    const bt = baseMap.get(t.id);
    const slip = scheduleSlip(t, state, ref) !== undefined;
    const finishVariance = bt ? varianceWorkDays(engines.project, bt.finish, finish, varianceSideOf(bt, 'finish')) : undefined;
    const afterBaseline = finishVariance !== undefined && finishVariance > 0;
    const late = slip || afterBaseline;
    const tf = t.time.totalFloat;
    const negative = Number.isFinite(tf) && tf < 0;
    if (late) {
      lateCount++;
      if (t.time.isCritical) lateCritical++;
    }
    if (negative) {
      negCount++;
      minFloat = minFloat === undefined ? tf : Math.min(minFloat, tf);
    }
    if (late || negative) {
      riskRows.push({
        taskId: t.id, wbs: t.wbsCode, name: t.name,
        baselineFinish: bt?.finish, finish,
        finishVarianceDays: finishVariance,
        totalFloat: tf, isCritical: t.time.isCritical, late,
      });
    }
    if (t.isMilestone) {
      const day = dayOf(finish);
      if (day && (!next || day < next.day || (day === next.day && t.wbsCode.localeCompare(nextWbs) < 0))) {
        next = { taskId: t.id, name: t.name, day, daysUntil: isoDayNumber(day) - isoDayNumber(ref) };
        nextWbs = t.wbsCode;
      }
    }
  }
  riskRows.sort((a, b) => a.totalFloat - b.totalFloat || a.finish.localeCompare(b.finish) || a.wbs.localeCompare(b.wbs));

  const forecastFinish = cpm?.projectEnd
    ?? (leaves.length ? leaves.map(taskFinish).sort()[leaves.length - 1] : undefined);
  const baselineFinish = ctx.baseline?.projectEnd;
  const finishVarianceDays = baselineFinish && forecastFinish
    ? varianceWorkDays(engines.project, baselineFinish, forecastFinish, 'finish')
    : undefined;

  return {
    weighting: options.weighting,
    cost: costs && totalWeight > 0
      ? { total: totalWeight, planned: (plannedPct / 100) * totalWeight, actual: actualSum }
      : undefined,
    costMissing: !!costs && !(totalWeight > 0),
    ...(costNotPositiveTotal !== undefined ? { costNotPositiveTotal } : {}),
    ...(costNearZeroTotal !== undefined ? { costNearZeroTotal } : {}),
    statusDate: ref,
    statusDateMissing,
    hasBaseline,
    plannedBasis: hasBaseline ? 'baseline' : 'current',
    plannedPct: round1(plannedPct),
    actualPct: round1(actualPct),
    hasProgress,
    hasLateDates,
    weightedTasks: new Set(items.map(it => it.task.id)).size,
    hasCredits,
    plannedEstimate,
    axis,
    plannedCurve,
    earlyCurve,
    lateCurve,
    actualCurve,
    ticks: axis ? axisTicks(isoDayNumber(axis.from), isoDayNumber(axis.to)) : [],
    lateTasks: { count: lateCount, critical: lateCritical, basis: hasBaseline ? 'baseline' : 'schedule' },
    negativeFloat: { count: negCount, minDays: minFloat === undefined ? undefined : round1(minFloat) },
    nextMilestone: next,
    baselineFinish,
    forecastFinish,
    finishVarianceDays,
    riskRows,
  };
}
