import { useAppStore } from '@/state/appStore';
import {
  type SolvedReportContext, type CurvePoint,
  computeProgressCurve, computeTaskCosts, costByWork, costCurveAt, curvePercentTicks, fromBaselineCostCurve,
} from '@/engine/reports';
import { baselineHasCosts, isBaselineCostCurve, type Baseline } from '@/types/baseline';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { IfcxReadError, readIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { CLOCK, olderIfcx } from './ifcxProof';
import { shiftBaseline } from '@/engine/moveProject';
import { MS_PER_DAY, parseDate } from '@/utils/dateUtils';
import { layoutCurveChart } from '@/services/pdf/pdfCurveChart';
import { workDaySlotsToPeriods } from '@/engine/contour/contourEdit';
import { resourceCostTotals } from '@/utils/resourceCostTotals';
import { DEFAULT_TABLE_REPORT_OPTIONS, parseTableReportOptions } from '@/utils/reportSettings';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import { loadProgressOf } from '@/engine/scheduler/ResourceLoad';
import type { Task } from '@/types/task';
import type { SplitPiece } from '@/engine/scheduler/splitEdit';
import { createCheckKit } from './checkKit';

const { eq, diffs, addCheck, finish } = createCheckKit();
const ok = (label: string, cond: boolean, info = '') => {
  addCheck();
  if (!cond) diffs.push(`${label}${info ? ` (${info})` : ''}`);
};
const near = (label: string, got: number | undefined, want: number, tol = 0.01) => {
  addCheck();
  if (got === undefined || !(Math.abs(got - want) <= tol)) diffs.push(`${label}: verwacht ≈${want}, kreeg ${got}`);
};
const rising = (c: readonly CurvePoint[]) => c.every((p, i) => i === 0 || p.pct + 1e-9 >= c[i - 1].pct);

const S = () => useAppStore.getState();
S().newProject();
S().setProject({ name: 'Kostencurve', startDate: '2026-09-07' });

const task = (name: string, dur: number) => {
  const id = S().addTask({ name });
  const cur = S().tasks.find(t => t.id === id)!;
  S().updateTask(id, { time: { ...cur.time, scheduleDuration: dur } });
  return id;
};
const A = task('A grondwerk', 5);
const B = task('B casco', 10);
const C = task('C vergunning', 5);
const D = task('D zonder kosten', 4);
const E = task('E voorbelast', 4);
S().addSequence({ predecessorId: A, successorId: B, type: 'FINISH_START', lagDays: 0 });

const L = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 4, costPerHour: 50 });
const K = S().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
S().assignResource(A, L, 1);
S().assignResource(B, L, 2);
S().assignResource(C, K, 1, undefined, 1000);
S().assignResource(E, L, 1);
const mpd = 480;
const eAssignment = S().assignments.find(a => a.taskId === E)!;
S().setAssignmentContour(eAssignment.id, workDaySlotsToPeriods([480, 480, 0, 0], undefined, mpd));
S().runCPM();
S().saveBaseline('B0');
S().setActiveBaseline(S().baselines[0].id);

const ctxOf = (): SolvedReportContext => {
  const s = S();
  return {
    tasks: s.tasks, sequences: s.sequences, resources: s.resources, assignments: s.assignments,
    calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult,
    baseline: s.activeBaselineId ? s.baselines.find(b => b.id === s.activeBaselineId) ?? null : null,
    statusDate: s.project.statusDate, today: '2026-09-07',
    solveOptions: solveOptionsFor({ ...s.project, statusDate: s.project.statusDate }),
  };
};
const costOptions = (ctx: SolvedReportContext) => ({ weighting: 'cost' as const, loadOptions: ctx.solveOptions.schedulingOptions });
const costsOf = (ctx: SolvedReportContext) => computeTaskCosts(ctx, ctx.solveOptions.schedulingOptions, loadProgressOf(ctx, ctx.cpmResult));

{
  const ctx = ctxOf();
  const costs = costsOf(ctx);
  near('kosten: A = 5 d × 8 u × 50', costs.byTask.get(A)?.total, 2000);
  near('kosten: B = 10 d × 2 × 8 u × 50', costs.byTask.get(B)?.total, 8000);
  near('kosten: C = bedrag van de kostenresource', costs.byTask.get(C)?.total, 1000);
  eq('kosten: D zonder resource telt niet mee', costs.byTask.has(D), false);
  near('kosten: E = contour 2 × 8 u × 50', costs.byTask.get(E)?.total, 800);
  near('kosten: totaal', costs.total, 11800);

  const perResource = resourceCostTotals(S().resources, S().assignments, S().resourceLoadResult?.hours, S().tasks);
  near('kosten: zelfde totaal als de resourcetabel', (perResource[L] ?? 0) + (perResource[K] ?? 0), costs.total);

  near('kostenresource: gelijkmatig over de taak', costCurveAt(costByWork(costs.byTask.get(C)!), 0.3), 300);
  const eWork = costByWork(costs.byTask.get(E)!);
  ok('contour: kosten naar werk stijgen van 0 tot het totaal', eWork.value[0] === 0 && eWork.value[eWork.value.length - 1] === 800
    && eWork.value.every((v, i) => i === 0 || v >= eWork.value[i - 1]), JSON.stringify(eWork));
  ok('contour: werkas stijgt van 0 tot 1', eWork.at[0] === 0 && eWork.at[eWork.at.length - 1] === 1 && eWork.at.every((v, i) => i === 0 || v >= eWork.at[i - 1]));
  near('contour: na een kwart van E is de helft van de kosten verdiend', costCurveAt(eWork, 0.25), 400);
  eq('alleen positieve kosten: geen creditbedrag', [costs.byTask.get(B)?.hasCredit, costs.byTask.get(B)?.gross], [false, 8000]);
  near('contour: na de helft van E is alles verdiend', costCurveAt(eWork, 0.5), 800);
  near('uniforme taak: kostenaandeel volgt het werk', costCurveAt(costByWork(costs.byTask.get(B)!), 0.3), 2400);
  const eCurve = costs.byTask.get(E)!.cost;
  near('kostenverdeling: eindigt op het totaal', eCurve.value[eCurve.value.length - 1], 800);
  ok('kostenverdeling: tijd loopt op', eCurve.at.every((v, i) => i === 0 || v >= eCurve.at[i - 1]));
}

{
  const baseline = S().baselines[0];
  eq('baseline: bewaart kosten', baselineHasCosts(baseline), true);
  const rowOf = (id: string) => baseline.tasks.find(r => r.taskId === id)!;
  eq('baseline: taak zonder kosten heeft geen verdeling', rowOf(D).costCurve, undefined);
  ok('baseline: verdeling is geldig', [A, B, C, E].every(id => isBaselineCostCurve(rowOf(id).costCurve)));
  ok('baseline: verdeling is een platte lijst van getallen', [A, B, C, E].every(id => rowOf(id).costCurve!.points.every(n => typeof n === 'number')));
  ok('baseline: een oneven lijst is geen verdeling', !isBaselineCostCurve({ from: '2026-09-07T08:00', points: [0, 0, 60] }));
  ok('baseline: aflopende minuten zijn geen verdeling', !isBaselineCostCurve({ from: '2026-09-07T08:00', points: [0, 0, 60, 10, 30, 20] }));
  ok('baseline: paren zijn geen verdeling', !isBaselineCostCurve({ from: '2026-09-07T08:00', points: [[0, 0], [60, 10]] }));
  const ctx = ctxOf();
  const costs = costsOf(ctx);
  for (const id of [A, B, C, E]) {
    const stored = fromBaselineCostCurve(rowOf(id).costCurve)!;
    near(`baseline: bewaard totaal van ${id} = huidige kosten`, stored.value[stored.value.length - 1], costs.byTask.get(id)!.total, 1e-3);
  }
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('baseline: geplande lijn is geen schatting', r.plannedEstimate, false);
  eq('baseline: direct na opslaan is gepland gelijk aan huidig', JSON.stringify(r.plannedCurve), JSON.stringify(r.earlyCurve));
}

{
  const ctx = ctxOf();
  const def = computeProgressCurve(ctx);
  const days = computeProgressCurve(ctx, { weighting: 'workDays' });
  eq('werkdagen blijft de standaard', JSON.stringify(def), JSON.stringify(days));
  eq('werkdagen: geen kostenvelden', [def.weighting, def.cost, def.costMissing], ['workDays', undefined, false]);
  eq('werkdagen: taken met een duur tellen', def.weightedTasks, 5);
  eq('instelling: standaard werkdagen', DEFAULT_TABLE_REPORT_OPTIONS.progressCurveWeighting, 'workDays');
  eq('instelling: kosten blijft bewaard', parseTableReportOptions({ progressCurveWeighting: 'cost' }).progressCurveWeighting, 'cost');
  eq('instelling: onzin valt terug op werkdagen', parseTableReportOptions({ progressCurveWeighting: 'euro' }).progressCurveWeighting, 'workDays');
}

S().setStatusDate('2026-09-16');
S().setActualStart(A, '2026-09-07');
S().setActualFinish(A, '2026-09-11');
S().setActualStart(B, '2026-09-14');
S().setTaskProgress(B, 0.25);
S().setActualStart(C, '2026-09-07');
S().setTaskProgress(C, 0.4);
S().runCPM();

const costsNow = () => {
  const ctx = ctxOf();
  return costsOf(ctx);
};
const totalOf = (id: string) => costsNow().byTask.get(id)?.total ?? 0;

{
  const ctx = ctxOf();
  const costs = costsNow();
  const perResource = resourceCostTotals(S().resources, S().assignments, S().resourceLoadResult?.hours, S().tasks);
  near('na voortgang: zelfde totaal als de resourcetabel', (perResource[L] ?? 0) + (perResource[K] ?? 0), costs.total);
  near('B loopt vóór en boekt toch al haar 160 u, het totaal blijft 11.800', costs.total, 11800);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('kosten: weging en zonder melding', [r.weighting, r.costMissing], ['cost', false]);
  eq('kosten: alleen taken met kosten', r.weightedTasks, 4);
  near('kosten: totaal in het resultaat', r.cost?.total, costs.total);
  const earned = totalOf(A) + 0.25 * totalOf(B) + 0.4 * totalOf(C);
  near('kosten: verdiend = A + 25 % van B + 40 % van C', r.cost?.actual, earned);
  near('kosten: werkelijk % = verdiend / totaal', r.actualPct, (earned / costs.total) * 100, 0.051);
  near('kosten: gepland bedrag = gepland % × totaal', r.cost?.planned, (r.plannedPct / 100) * costs.total, costs.total * 0.0006);
  ok('kosten: geplande curve stijgt', !!r.plannedCurve && rising(r.plannedCurve));
  near('kosten: geplande curve eindigt op het bewaarde bedrag (11.800) van het huidige totaal',
    r.plannedCurve?.[r.plannedCurve.length - 1].pct, Math.round((11800 / costs.total) * 10000) / 100);
  ok('kosten: werkelijke curve stijgt', rising(r.actualCurve));
  near('kosten: werkelijke curve eindigt op werkelijk %', r.actualCurve[r.actualCurve.length - 1].pct, (earned / costs.total) * 100, 0.051);
  const days = computeProgressCurve(ctx);
  ok('kosten wegen anders dan werkdagen', Math.abs(days.actualPct - r.actualPct) > 1, `${days.actualPct} / ${r.actualPct}`);
}

{
  S().setTaskProgress(E, 0.5);
  S().setActualStart(E, '2026-09-14');
  const ctx = ctxOf();
  const r = computeProgressCurve(ctx, costOptions(ctx));
  const before = totalOf(A) + 0.25 * totalOf(B) + 0.4 * totalOf(C);
  near('contour: E op 50 % verdient al zijn kosten', r.cost?.actual, before + totalOf(E));
  const eStart = { ...ctx, tasks: ctx.tasks.map(t => (t.id === E ? { ...t, time: { ...t.time, completion: 0.25 } } as Task : t)) };
  near('contour: E op 25 % verdient de helft', computeProgressCurve(eStart, costOptions(eStart)).cost?.actual, before + totalOf(E) / 2);
}

{
  const ctx = ctxOf();
  const noRates = { ...ctx, resources: ctx.resources.map(r => ({ ...r, costPerHour: undefined })), assignments: ctx.assignments.filter(a => a.resourceId !== K) };
  const r = computeProgressCurve(noRates, costOptions(noRates));
  eq('geen kosten: melding, geen bedragen en geen curve-gewicht', [r.costMissing, r.cost, r.weightedTasks, r.axis], [true, undefined, 0, undefined]);
  const zeroRate = { ...ctx, resources: ctx.resources.map(r => ({ ...r, costPerHour: 0 })), assignments: ctx.assignments.map(a => ({ ...a, costAmount: a.costAmount === undefined ? undefined : 0 })) };
  eq('kosten nul telt als geen kosten', computeProgressCurve(zeroRate, costOptions(zeroRate)).costMissing, true);
}

const pointAt = (c: readonly CurvePoint[] | undefined, day: string) => c?.filter(p => p.day === day).pop()?.pct;
const freshProject = (name: string) => {
  S().newProject();
  S().setProject({ name, startDate: '2026-09-07' });
};
const band = (start: number, end: number) => [{ start, end }];
const setWorkWeek = (monday = band(480, 960)) => {
  const full = band(480, 960);
  S().setCalendar({ ...S().calendar, workTime: { byWeekday: { 1: monday, 2: full, 3: full, 4: full, 5: full, 6: [], 7: [] } } });
};
const hourTask = (name: string, minutes: number) => {
  const id = S().addTask({ name });
  const cur = S().tasks.find(t => t.id === id)!;
  S().updateTask(id, { time: { ...cur.time, durationUnit: 'hours', durationMinutes: minutes, scheduleDuration: minutes / 480 } });
  return id;
};

{
  freshProject('Onderbreking');
  setWorkWeek();
  const T = hourTask('T gesplitst', 960);
  S().updateTask(T, { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 }] });
  const R = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1, costPerHour: 10 });
  S().assignResource(T, R, 1);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  S().setStatusDate('2026-09-08T17:00');
  const ctx = ctxOf();
  near('onderbreking: totaal 2 × 80', costsOf(ctx).byTask.get(T)?.total, 160);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('onderbreking: huidige curve na maandag op 50 %', pointAt(r.earlyCurve, '2026-09-07'), 50);
  near('onderbreking: huidige curve blijft dinsdag op 50 %', pointAt(r.earlyCurve, '2026-09-08'), 50);
  near('onderbreking: huidige curve woensdag op 100 %', pointAt(r.earlyCurve, '2026-09-09'), 100);
  near('onderbreking: basisplanning blijft vlak in de pauze die al in de baseline zat', pointAt(r.plannedCurve, '2026-09-08'), 50);
  near('onderbreking: gepland bedrag op dinsdag = 80', r.cost?.planned, 80);

  const baselineDays = () => {
    const c = computeProgressCurve(ctxOf(), costOptions(ctxOf()));
    const amount = (day: string) => Math.round(((pointAt(c.plannedCurve, day) ?? NaN) / 100) * (c.cost?.total ?? NaN));
    return [amount('2026-09-07'), amount('2026-09-08'), amount('2026-09-09')];
  };
  S().setStatusDate('2026-09-10');
  const before = baselineDays();
  S().setActualStart(T, '2026-09-07');
  S().setActualFinish(T, '2026-09-09');
  S().runCPM();
  eq('onderbreking: basisplanning na maandag 80, dinsdag 80, woensdag 160', before, [80, 80, 160]);
  eq('onderbreking: gereed melden verschuift de basisplanning niet', JSON.stringify(baselineDays()), JSON.stringify(before));
}

const work = (minutes: number): SplitPiece => ({ kind: 'work', minutes });
const gap = (minutes: number): SplitPiece => ({ kind: 'gap', minutes, source: 'user' });
const rate = (name: string, costPerHour: number) => S().addResource({ name, type: 'LABOR', description: '', maxUnits: 4, costPerHour });
const plannedSnapshot = (days: readonly string[]) => {
  const c = computeProgressCurve(ctxOf(), costOptions(ctxOf()));
  return { days: days.map(d => pointAt(c.plannedCurve, d)), planned: c.cost?.planned, total: c.cost?.total };
};
const splitAfterBaseline = (label: string, minutes: number, assign: (T: string) => void, split: (T: string) => void) => {
  freshProject(`Splitsing ${label}`);
  setWorkWeek();
  const T = hourTask(`T ${label}`, minutes);
  assign(T);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  S().setStatusDate('2026-09-07T16:00');
  const baselineFinish = S().baselines[0].tasks.find(b => b.taskId === T)!.finish;
  const days = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10'];
  const before = plannedSnapshot(days);
  split(T);
  S().runCPM();
  ok(`${label}: taak eindigt later dan de baseline`, S().tasks.find(t => t.id === T)!.time.earlyFinish.slice(0, 10) > baselineFinish.slice(0, 10));
  ok(`${label}: onderbreking staat op de taak`, (S().tasks.find(t => t.id === T)!.splitGaps?.length ?? 0) > 0);
  const after = plannedSnapshot(days);
  near(`${label}: zelfde totale kosten na de onderbreking`, after.total, before.total ?? NaN);
  ok(`${label}: basisplanning heeft maandag en dinsdag`, before.days[0] !== undefined && before.days[1] !== undefined);
  days.forEach((d, i) => {
    if (before.days[i] !== undefined) near(`${label}: basisplanning op ${d} blijft gelijk na de onderbreking`, after.days[i], before.days[i]!);
  });
  near(`${label}: gepland bedrag na maandag blijft gelijk`, after.planned, before.planned ?? NaN);
  return before;
};

{
  const uniform = splitAfterBaseline('gelijkmatig', 960,
    T => S().assignResource(T, rate('Timmerman', 10), 1),
    T => S().updateTask(T, { splitGaps: [{ afterMinutes: 720, gapMinutes: 480 }] }));
  near('splitsing: basisplanning na maandag op 50 %', uniform.days[0], 50);
  near('splitsing: gepland bedrag na maandag = 80', uniform.planned, 80);

  const front = splitAfterBaseline('voorbelast', 960,
    T => S().assignResource(T, rate('Timmerman', 10), 1, 'FRONT_LOADED'),
    T => S().setTaskSplits(T, [work(240), gap(240), work(720)]));
  near('voorbelast: totaal 16 u × 10', front.total, 160);
  near('voorbelast: basisplanning na maandag op 100 %', front.days[0], 100);
  near('voorbelast: gepland bedrag na maandag = 160', front.planned, 160);

  const mixed = splitAfterBaseline('gemengd', 960,
    T => {
      S().assignResource(T, rate('Timmerman', 10), 1);
      S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, workDaySlotsToPeriods([720, 240], undefined, mpd));
      S().assignResource(T, rate('Monteur', 20), 1, 'BACK_LOADED');
      S().assignResource(T, S().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 }), 1, undefined, 100);
    },
    T => S().setTaskSplits(T, [work(240), gap(240), work(720)]));
  near('gemengd: totaal contour 160 + achterbelast 320 + bedrag 100', mixed.total, 580);
  near('gemengd: gepland bedrag na maandag = 120 + 0 + 50', mixed.planned, 170);

  const bell = splitAfterBaseline('klokvorm', 1920,
    T => S().assignResource(T, rate('Timmerman', 10), 1, 'BELL'),
    T => S().setTaskSplits(T, [work(720), gap(240), work(1200)]));
  ok('klokvorm: dinsdag zwaarder dan maandag', (bell.days[1] ?? 0) - (bell.days[0] ?? 0) > (bell.days[0] ?? 0), JSON.stringify(bell.days));
}

{
  freshProject('Werkelijk door een pauze');
  setWorkWeek();
  const T = hourTask('T ma en wo', 960);
  S().updateTask(T, { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 }] });
  const R = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1, costPerHour: 10 });
  S().assignResource(T, R, 1);
  S().runCPM();
  S().setStatusDate('2026-09-09T12:00');
  S().setActualStart(T, '2026-09-07T08:00');
  S().setTaskProgress(T, 0.75);
  S().runCPM();
  const ctx = ctxOf();
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('pauze: verdiend op de statusdatum = 120', r.cost?.actual, 120);
  near('pauze: gepland op de statusdatum = 120', r.cost?.planned, 120);
  near('pauze: werkelijk na maandag gelijk aan gepland', pointAt(r.actualCurve, '2026-09-07'), pointAt(r.earlyCurve, '2026-09-07') ?? NaN);
  near('pauze: werkelijk na maandag op 50 %', pointAt(r.actualCurve, '2026-09-07'), 50);
  near('pauze: werkelijk blijft dinsdag op 50 %', pointAt(r.actualCurve, '2026-09-08'), 50);
}

{
  freshProject('Gereed met onderbreking');
  setWorkWeek();
  const T = hourTask('T ma en wo', 960);
  S().setTaskSplits(T, [work(480), gap(480), work(480)]);
  S().assignResource(T, S().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 }), 1, undefined, 160);
  S().runCPM();
  const fixedOnly = S().assignments.filter(a => a.taskId === T);
  S().assignResource(T, rate('Timmerman', 10), 1);
  S().runCPM();
  S().setStatusDate('2026-09-10');
  S().setActualStart(T, '2026-09-07T08:00');
  S().setActualFinish(T, '2026-09-09T16:00');
  S().runCPM();
  eq('gereed: onderbreking blijft op de taak', S().tasks.find(t => t.id === T)!.splitGaps?.length, 1);
  const ctx = ctxOf();
  for (const [label, c] of [['vast bedrag', { ...ctx, assignments: fixedOnly }], ['bedrag en uren', ctx]] as const) {
    const r = computeProgressCurve(c, costOptions(c));
    for (const day of ['2026-09-07', '2026-09-08', '2026-09-09']) {
      near(`gereed, ${label}: werkelijk op ${day} = huidige curve`, pointAt(r.actualCurve, day), pointAt(r.earlyCurve, day) ?? NaN);
    }
    near(`gereed, ${label}: werkelijk op 100 % op de statusdatum`, pointAt(r.actualCurve, '2026-09-10'), 100);
  }
}

{
  freshProject('Korte maandag');
  setWorkWeek(band(480, 720));
  const T = hourTask('T twaalf uur', 720);
  const R = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1, costPerHour: 10 });
  S().assignResource(T, R, 1);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  S().setStatusDate('2026-09-07T12:00');
  const ctx = ctxOf();
  near('korte maandag: totaal 12 u × 10', costsOf(ctx).byTask.get(T)?.total, 120);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('korte maandag: huidige curve na maandag op een derde', pointAt(r.earlyCurve, '2026-09-07'), 100 / 3);
  near('korte maandag: basisplanning na maandag op een derde', pointAt(r.plannedCurve, '2026-09-07'), 100 / 3);
  near('korte maandag: gepland bedrag na maandag = 40', r.cost?.planned, 40);
  const noBase = { ...ctx, baseline: null };
  near('korte maandag: zonder basisplanning gepland bedrag = 40', computeProgressCurve(noBase, costOptions(noBase)).cost?.planned, 40);
}

{
  freshProject('Hamock');
  const A = task('A werk', 2);
  const H = task('H toezicht', 2);
  const R = S().addResource({ name: 'Toezicht', type: 'LABOR', description: '', maxUnits: 2, costPerHour: 10 });
  S().assignResource(A, R, 1);
  S().assignResource(H, R, 1);
  S().runCPM();
  const base = ctxOf();
  const ctx = { ...base, tasks: base.tasks.map(t => (t.id === H ? { ...t, isHammock: true } as Task : t)) };
  const costs = costsOf(ctx);
  near('hamock: kosten worden geboekt', costs.byTask.get(H)?.total, 160);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('hamock: kosten tellen mee in het totaal', r.cost?.total, 320);
  const only = { ...ctx, assignments: ctx.assignments.filter(a => a.taskId === H) };
  eq('hamock: alleen hamockkosten geven geen melding', computeProgressCurve(only, costOptions(only)).costMissing, false);
  eq('hamock: telt niet als werkdagentaak', computeProgressCurve(ctx).weightedTasks, 1);

  const half = { ...ctx, tasks: ctx.tasks.map(t => (t.id === H ? { ...t, time: { ...t.time, completion: 0.5 } } as Task : t)) };
  const withHalf = computeProgressCurve(half, costOptions(half));
  near('hamock op 50 %: verdient de helft van haar kosten', withHalf.cost?.actual, 80);
  eq('hamock op 50 %: telt als voortgang bij kosten', withHalf.hasProgress, true);
  eq('hamock op 50 %: geen voortgang bij werkdagen', computeProgressCurve(half).hasProgress, false);
}

{
  freshProject('Mijlpaal');
  setWorkWeek();
  const M = S().addTask({ name: 'M oplevering', isMilestone: true });
  const K = S().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
  S().assignResource(M, K, 1, undefined, 100);
  S().runCPM();
  const base = ctxOf();
  const at = '2026-09-07T12:00';
  const ctx = {
    ...base, statusDate: at,
    tasks: base.tasks.map(t => (t.id === M ? { ...t, time: { ...t.time, earlyStart: at, earlyFinish: at } } as Task : t)),
  };
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('mijlpaal: op het moment zelf is het hele bedrag gepland', r.cost?.planned, 100);
  near('mijlpaal: curve op die dag op 100 %', pointAt(r.earlyCurve, '2026-09-07'), 100);
}

const tableTotal = () => {
  const s = S();
  return Object.values(resourceCostTotals(s.resources, s.assignments, s.resourceLoadResult?.hours, s.tasks))
    .reduce<number>((sum, v) => sum + (v ?? 0), 0);
};

{
  freshProject('Negatief tarief');
  const T = task('T twee toewijzingen', 1);
  S().assignResource(T, rate('Timmerman', 10), 1);
  S().assignResource(T, rate('Korting', -2), 1);
  S().runCPM();
  const ctx = ctxOf();
  near('negatief tarief: resourcetabel 80 − 16', tableTotal(), 64);
  const costs = costsOf(ctx);
  near('negatief tarief: taakkosten = resourcetabel', costs.byTask.get(T)?.total, 64);
  near('negatief tarief: totaal = resourcetabel', costs.total, 64);
  eq('negatief tarief: een creditbedrag, bruto 80 + 16', [costs.byTask.get(T)?.hasCredit, costs.byTask.get(T)?.gross], [true, 96]);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('negatief tarief: geen melding', r.costMissing, false);
  near('negatief tarief: 100 % = 64', r.cost?.total, 64);
  eq('negatief tarief: één taak gewogen', r.weightedTasks, 1);
  eq('negatief tarief: huidige curve eindigt op 100 %', r.earlyCurve[r.earlyCurve.length - 1].pct, 100);
  const done = { ...ctx, tasks: ctx.tasks.map(t => (t.id === T ? { ...t, time: { ...t.time, completion: 0.5 } } as Task : t)) };
  near('negatief tarief: half gereed verdient de helft van 64', computeProgressCurve(done, costOptions(done)).cost?.actual, 32);
}

{
  freshProject('Taak met creditbedrag');
  const P = task('P werk', 2);
  const N = task('N creditering', 1);
  const Z = task('Z netto nul', 2);
  S().addSequence({ predecessorId: P, successorId: N, type: 'FINISH_START', lagDays: 0 });
  S().assignResource(P, rate('Timmerman', 10), 1);
  S().assignResource(N, rate('Creditering', -5), 1);
  S().assignResource(Z, rate('Monteur', 10), 1);
  S().assignResource(Z, rate('Teruggave', -10), 1, 'BACK_LOADED');
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  S().setStatusDate('2026-09-09');
  S().setActualStart(P, '2026-09-07');
  S().setActualFinish(P, '2026-09-08');
  S().runCPM();
  const ctx = ctxOf();
  const costs = costsOf(ctx);
  near('credit: N kost netto −40', costs.byTask.get(N)?.total, -40);
  near('credit: Z kost netto 0', costs.byTask.get(Z)?.total, 0);
  near('credit: totaal 160 − 40 = resourcetabel', costs.total, tableTotal());
  near('credit: totaal 120', costs.total, 120);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('credit: geen melding', r.costMissing, false);
  near('credit: 100 % = 120', r.cost?.total, 120);
  eq('credit: drie taken gewogen', r.weightedTasks, 3);
  near('credit: verdiend = P', r.cost?.actual, 160);
  near('credit: werkelijk % boven 100', r.actualPct, 133.3, 0.051);
  near('credit: huidige curve na P op 160 / 120', pointAt(r.earlyCurve, '2026-09-08'), 400 / 3);
  for (const [label, c] of [['huidig', r.earlyCurve], ['gepland', r.plannedCurve ?? []]] as const) {
    eq(`credit: ${label} eindigt op 100 %`, c[c.length - 1]?.pct, 100);
    ok(`credit: ${label} heeft alleen eindige punten`, c.every(p => Number.isFinite(p.pct)));
  }
  const highest = Math.max(...[r.earlyCurve, r.actualCurve, r.plannedCurve ?? [], r.lateCurve ?? []].flat().map(p => p.pct));
  ok('credit: een curve komt boven 100 %', highest > 100, String(highest));
  const all = curvePercentTicks([r.plannedCurve, r.earlyCurve, r.lateCurve, r.actualCurve]);
  ok('credit: as dekt de hoogste waarde', all[all.length - 1] >= highest && all[all.length - 2] < highest, `${all} / ${highest}`);
  const ticks = curvePercentTicks([r.actualCurve]);
  eq('credit: as loopt door tot boven de hoogste waarde', ticks, [0, 25, 50, 75, 100, 125, 150]);
  eq('credit: een dip onder nul krijgt een negatieve streep', curvePercentTicks([[{ day: '2026-09-07', pct: -10 }]]), [-25, 0, 25, 50, 75, 100]);
  const layout = layoutCurveChart({
    from: r.axis!.from, to: r.axis!.to, xTicks: [], ariaLabel: '',
    series: [{ key: 'early', label: '', color: '#000', points: [{ day: '2026-09-08', pct: 400 / 3 }] }],
    yTicks: ticks.map(pct => ({ pct, label: String(pct) })),
  });
  const y100 = layout.yTicks[ticks.indexOf(100)].y;
  const yTop = layout.yTicks[ticks.length - 1].y;
  const yPoint = layout.lines[0].pts[0][1];
  ok('credit: grafiek tekent 133 % boven 100 % en onder 150 %', yPoint < y100 && yPoint > yTop, `${yTop} < ${yPoint} < ${y100}`);
  eq('werkdagen: as blijft 0 tot 100', curvePercentTicks([[{ day: '2026-09-07', pct: 40 }]]), [0, 25, 50, 75, 100]);
}

{
  freshProject('Alleen creditbedragen');
  const T = task('T teruggave', 1);
  S().assignResource(T, rate('Teruggave', -5), 1);
  S().runCPM();
  const ctx = ctxOf();
  near('alleen credit: resourcetabel −40', tableTotal(), -40);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('alleen credit: melding, geen bedragen en geen curve', [r.costMissing, r.cost, r.weightedTasks, r.axis, r.earlyCurve.length], [true, undefined, 0, undefined, 0]);
  near('alleen credit: totaal voor de melding', r.costNotPositiveTotal, -40);

  const S2 = task('S werk', 1);
  S().assignResource(S2, rate('Timmerman', 5), 1);
  S().runCPM();
  const zero = ctxOf();
  const z = computeProgressCurve(zero, costOptions(zero));
  eq('netto nul: melding en geen curve', [z.costMissing, z.cost, z.axis], [true, undefined, undefined]);
  near('netto nul: totaal voor de melding', z.costNotPositiveTotal, 0);

  const none = { ...zero, assignments: [] };
  eq('geen kosten: geen totaal in de melding', computeProgressCurve(none, costOptions(none)).costNotPositiveTotal, undefined);
}

const instants = [
  '2026-09-07T09:30', '2026-09-07T12:00', '2026-09-07T13:00', '2026-09-07T14:00', '2026-09-07T16:00',
  '2026-09-08T08:30', '2026-09-08T11:00', '2026-09-08T15:00', '2026-09-08T16:00', '2026-09-09T10:00', '2026-09-09T16:00',
];
const plannedAt = (at: string) => {
  const ctx = { ...ctxOf(), statusDate: at };
  return computeProgressCurve(ctx, costOptions(ctx)).cost?.planned;
};
const contoured = (slots: number[]) => (T: string, R: string) => {
  S().assignResource(T, R, 1);
  S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, workDaySlotsToPeriods(slots, undefined, mpd));
};
const shapes: { label: string; minutes: number; contour: boolean; assign: (T: string, R: string) => void }[] = [
  { label: 'gelijk', minutes: 960, contour: false, assign: (T, R) => { S().assignResource(T, R, 1); } },
  { label: '12/4', minutes: 960, contour: true, assign: contoured([720, 240]) },
  { label: '10/6', minutes: 960, contour: true, assign: contoured([600, 360]) },
  { label: '4/12', minutes: 960, contour: true, assign: contoured([240, 720]) },
  { label: 'voorbelast', minutes: 960, contour: false, assign: (T, R) => { S().assignResource(T, R, 1, 'FRONT_LOADED'); } },
  { label: 'achterbelast', minutes: 960, contour: false, assign: (T, R) => { S().assignResource(T, R, 1, 'BACK_LOADED'); } },
  { label: '4/12/8', minutes: 1440, contour: true, assign: contoured([240, 720, 480]) },
];
const splitsFor = (total: number): { label: string; wholeDays: boolean; pieces: SplitPiece[] }[] => [
  { label: 'pauze midden op de dag', wholeDays: false, pieces: [work(300), gap(240), work(total - 300)] },
  { label: 'hele dag op de daggrens', wholeDays: true, pieces: [work(480), gap(480), work(total - 480)] },
  { label: 'halve dag op de daggrens', wholeDays: false, pieces: [work(480), gap(240), work(total - 480)] },
  { label: 'twee pauzes', wholeDays: false, pieces: [work(240), gap(240), work(120), gap(240), work(total - 360)] },
  { label: 'pauze vlak voor het einde', wholeDays: false, pieces: [work(total - 60), gap(240), work(60)] },
  { label: 'kort uur', wholeDays: false, pieces: [work(120), gap(60), work(total - 120)] },
];
const endsAt100 = (c: readonly CurvePoint[] | undefined) => c?.[c.length - 1]?.pct;

for (const shape of shapes) {
  for (const split of splitsFor(shape.minutes)) {
    const label = `invariant ${shape.label}, ${split.label}`;
    freshProject(label);
    setWorkWeek();
    const T = hourTask('T', shape.minutes);
    shape.assign(T, rate('Timmerman', 10));
    S().runCPM();
    S().saveBaseline('B0');
    S().setActiveBaseline(S().baselines[0].id);
    near(`${label}: totaal = uren × tarief`, costsOf(ctxOf()).total, shape.minutes / 60 * 10);
    const before = instants.map(plannedAt);
    if (shape.label === '12/4') {
      near(`${label}: basisplanning maandag 14:00 = 6 u × 1,5 × 10`, before[3], 90);
    }
    S().setTaskSplits(T, split.pieces);
    S().runCPM();
    const after = instants.map(plannedAt);
    instants.forEach((at, i) => near(`I1 ${label}: gepland op ${at} blijft gelijk na de onderbreking`, after[i], before[i] ?? NaN));
    near(`${label}: zelfde totaal na de onderbreking`, costsOf(ctxOf()).total, shape.minutes / 60 * 10);
    const finishAt = S().tasks.find(t => t.id === T)!.time.earlyFinish;
    S().setStatusDate('2026-09-14');
    S().setActualStart(T, '2026-09-07T08:00');
    S().setActualFinish(T, finishAt);
    S().runCPM();
    const done = instants.map(plannedAt);
    instants.forEach((at, i) => near(`I1 ${label}: gepland bedrag op ${at} blijft gelijk na gereedmelden`, done[i], before[i] ?? NaN));
    const ctx = ctxOf();
    const r = computeProgressCurve(ctx, costOptions(ctx));
    near(`I2 ${label}: gereed verdient precies het totaal`, r.cost?.actual, r.cost?.total ?? NaN, 1e-6);
    near(`I2 ${label}: werkelijk eindigt op 100 %`, endsAt100(r.actualCurve), 100);
    near(`I2 ${label}: gepland eindigt op het bewaarde bedrag`, ((endsAt100(r.plannedCurve) ?? NaN) / 100) * (r.cost?.total ?? NaN), shape.minutes / 60 * 10, 0.5);
    near(`I2 ${label}: huidig eindigt op 100 %`, endsAt100(r.earlyCurve), 100);
    const cost = costsOf(ctx).byTask.get(T)!;
    near(`I2 ${label}: kosten naar werk bereiken het totaal bij 1`, costCurveAt(costByWork(cost), 1), cost.total, 1e-9);
    near(`I2 ${label}: verdeling bereikt het totaal`, cost.cost.value[cost.cost.value.length - 1], cost.total, 1e-9);
  }
}

{
  near('I2 sprong op het eindpunt telt mee', costCurveAt({ at: [0, 0.5, 1, 1], value: [0, 0.25, 0.6, 1] }, 1), 1, 1e-12);
  near('I2 meer punten op het eindpunt: het laatste telt', costCurveAt({ at: [0, 1, 1, 1], value: [0, 0.2, 0.7, 1] }, 1), 1, 1e-12);
  near('I2 zonder sprong blijft interpoleren', costCurveAt({ at: [0, 0.5, 1, 1], value: [0, 0.25, 0.6, 1] }, 0.5), 0.25, 1e-12);
  near('R1 een sprong op een moment telt op dat moment mee', costCurveAt({ at: [0, 0.5, 0.5, 1], value: [0, 0.2, 0.7, 1] }, 0.5), 0.7, 1e-12);
  near('R1 vóór het eerste punt: niets', costCurveAt({ at: [5, 6], value: [0, 1] }, 4), 0, 1e-12);
  near('R1 na het laatste punt: het laatste', costCurveAt({ at: [5, 6], value: [0, 1] }, 9), 1, 1e-12);

  freshProject('Contour voorbij de as');
  setWorkWeek();
  const T = hourTask('T', 960);
  const R = rate('Timmerman', 10);
  S().assignResource(T, R, 1);
  S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, [
    { afterMinutes: 0, minutes: 480, workMinutes: 600, kind: 'remaining' },
    { afterMinutes: 960, minutes: 480, workMinutes: 360, kind: 'remaining' },
  ]);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  S().setStatusDate('2026-09-14');
  S().setActualStart(T, '2026-09-07T08:00');
  S().setActualFinish(T, S().tasks.find(t => t.id === T)!.time.earlyFinish);
  S().runCPM();
  const ctx = ctxOf();
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('I2 eindsprong: gereed verdient het totaal', r.cost?.actual, r.cost?.total ?? NaN);
  near('I2 eindsprong: werkelijk eindigt op 100 %', endsAt100(r.actualCurve), 100);
  near('I2 eindsprong: gepland eindigt op 100 %', endsAt100(r.plannedCurve), 100);
}

const ticksOrNone = (curves: Parameters<typeof curvePercentTicks>[0]): number[] => {
  try {
    return curvePercentTicks(curves);
  } catch {
    return [];
  }
};

{
  const his = [100, 101, 150, 175, 300, 1000, 12345, 400_000, 1e7, 4.0001e7, 1e12];
  const los = [0, -0.5, -10, -500, -1e7];
  for (const hi of his) for (const lo of los) {
    const ticks = ticksOrNone([[{ day: '2026-09-07', pct: lo }, { day: '2026-09-08', pct: hi }]]);
    ok(`I3 as ${lo}…${hi}: de as is te maken`, ticks.length > 0);
    const step = ticks[1] - ticks[0];
    ok(`I3 as ${lo}…${hi}: hoogstens 12 strepen`, ticks.length >= 2 && ticks.length <= 12, String(ticks.length));
    ok(`I3 as ${lo}…${hi}: dekt de waarden`, ticks[0] <= lo && ticks[ticks.length - 1] >= hi, `${ticks[0]}…${ticks[ticks.length - 1]}`);
    ok(`I3 as ${lo}…${hi}: eindige, gelijke stappen`, ticks.every((v, i) => Number.isFinite(v) && (i === 0 || Math.abs(v - ticks[i - 1] - step) <= step * 1e-9)));
    ok(`I3 as ${lo}…${hi}: 0 % staat op de as`, ticks.includes(0));
  }
  eq('I3 gewone as blijft 0 tot 100 in stappen van 25', curvePercentTicks([[{ day: '2026-09-07', pct: 100 }]]), [0, 25, 50, 75, 100]);
  eq('I3 lege curve: gewone as', curvePercentTicks([[]]), [0, 25, 50, 75, 100]);
  eq('I3 niet-eindige punten tellen niet', curvePercentTicks([[{ day: '2026-09-07', pct: Number.NaN }, { day: '2026-09-08', pct: Infinity }]]), [0, 25, 50, 75, 100]);

  freshProject('Tarieven die elkaar bijna opheffen');
  const T = task('T', 1);
  S().assignResource(T, rate('Plus', 1250), 1);
  S().assignResource(T, rate('Min', -1249.9875), 1);
  S().runCPM();
  const ctx = ctxOf();
  near('bijna nul: resourcetabel netto 0,1', tableTotal(), 0.1, 1e-6);
  const r = computeProgressCurve(ctx, costOptions(ctx));
  eq('bijna nul: een gewone curve zonder melding', [r.costMissing, r.costNotPositiveTotal, !!r.axis], [false, undefined, true]);
  near('bijna nul: 100 % = netto 0,1', r.cost?.total, 0.1, 1e-6);
  near('bijna nul: huidige curve eindigt op 100 %', endsAt100(r.earlyCurve), 100, 1e-6);
  const nearZero = [r.earlyCurve, r.actualCurve].flat().map(p => p.pct);
  ok('bijna nul: curve blijft tussen 0 en 100 %', nearZero.every(v => v >= -1e-6 && v <= 100 + 1e-6), JSON.stringify(nearZero));
  eq('bijna nul: as blijft 0 tot 100', curvePercentTicks([r.plannedCurve, r.earlyCurve, r.lateCurve, r.actualCurve]), [0, 25, 50, 75, 100]);
  near('bijna nul: huidige curve na maandag op 100 %', pointAt(r.earlyCurve, '2026-09-07'), 100, 1e-6);
  const halfDone = { ...ctx, tasks: ctx.tasks.map(t => (t.id === T ? { ...t, time: { ...t.time, completion: 0.5 } } as Task : t)) };
  near('bijna nul: half gereed verdient de helft van 0,1', computeProgressCurve(halfDone, costOptions(halfDone)).cost?.actual, 0.05, 1e-6);

  freshProject('Tarieven die elkaar tot op rekenafronding opheffen');
  const Z = task('Z', 1);
  S().assignResource(Z, rate('Plus', 1250), 1);
  S().assignResource(Z, rate('Min', -1249.999999999), 1);
  S().runCPM();
  const tiny = costsOf(ctxOf()).total;
  ok('te dicht bij nul: het netto totaal is positief', tiny > 0 && tiny < 1e-6, String(tiny));
  const zc = computeProgressCurve(ctxOf(), costOptions(ctxOf()));
  eq('te dicht bij nul: melding, geen bedragen en geen curve', [zc.costMissing, zc.cost, zc.axis, zc.costNotPositiveTotal], [true, undefined, undefined, undefined]);
  near('te dicht bij nul: het berekende totaal blijft in het resultaat', zc.costNearZeroTotal, tiny, 1e-15);

  freshProject('Tarieven die elkaar grotendeels opheffen');
  const P = task('P werk', 1);
  const N = task('N creditering', 1);
  S().addSequence({ predecessorId: P, successorId: N, type: 'FINISH_START', lagDays: 0 });
  S().assignResource(P, rate('Plus', 100), 1);
  S().assignResource(N, rate('Min', -97.5), 1);
  S().runCPM();
  const big = ctxOf();
  const g = computeProgressCurve(big, costOptions(big));
  near('grotendeels: netto 20 is een eigen 100 %', g.cost?.total, 20);
  const top = Math.max(...g.earlyCurve.map(p => p.pct));
  ok('grotendeels: curve komt ver boven 100 %', top > 3000, String(top));
  const ticks = ticksOrNone([g.plannedCurve, g.earlyCurve, g.lateCurve, g.actualCurve]);
  ok('grotendeels: hoogstens 12 strepen', ticks.length > 0 && ticks.length <= 12, String(ticks.length));
  if (ticks.length > 0 && ticks.length <= 12) {
    const layout = layoutCurveChart({
      from: g.axis!.from, to: g.axis!.to, xTicks: [], ariaLabel: '',
      series: [{ key: 'early', label: '', color: '#000', points: g.earlyCurve }],
      yTicks: ticks.map(pct => ({ pct, label: String(pct) })),
    });
    ok('grotendeels: grafiek ligt binnen de as', layout.lines[0].pts.every(([, y]) => y >= layout.yTicks[ticks.length - 1].y - 1e-6 && y <= layout.yTicks[0].y + 1e-6));
  }
  eq('grotendeels: creditbedragen tellen mee', g.hasCredits, true);
  eq('zonder creditbedrag: geen creditvlag', computeProgressCurve({ ...big, assignments: big.assignments.filter(a => a.taskId === P) }, costOptions(big)).hasCredits, false);
}

{
  freshProject('Contour in een pauze');
  setWorkWeek();
  const T = hourTask('T ma en wo', 960);
  S().updateTask(T, { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 }] });
  const R = rate('Timmerman', 10);
  S().assignResource(T, R, 1);
  S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, [
    { afterMinutes: 480, minutes: 480, workMinutes: 240, kind: 'remaining' },
  ]);
  S().runCPM();
  const load = S().resourceLoadResult?.load[R] ?? {};
  near('pauzecontour: resourcetabel boekt maandag niets', load['2026-09-07'] ?? 0, 0);
  ok('pauzecontour: resourcetabel boekt het werk woensdag', (load['2026-09-09'] ?? 0) > 0, JSON.stringify(load));
  near('pauzecontour: totaal 4 u × 10', tableTotal(), 40);
  S().setStatusDate('2026-09-07T16:00');
  const ctx = ctxOf();
  const r = computeProgressCurve(ctx, costOptions(ctx));
  near('pauzecontour: totaal = resourcetabel', r.cost?.total, 40);
  near('pauzecontour: huidige curve na maandag op 0 %', pointAt(r.earlyCurve, '2026-09-07'), 0);
  near('pauzecontour: huidige curve dinsdag nog op 0 %', pointAt(r.earlyCurve, '2026-09-08'), 0);
  near('pauzecontour: huidige curve woensdag op 100 %', pointAt(r.earlyCurve, '2026-09-09'), 100);
  near('pauzecontour: gepland bedrag na maandag = 0', r.cost?.planned, 0);
  S().setStatusDate('2026-09-09T16:00');
  const wed = ctxOf();
  near('pauzecontour: gepland bedrag na woensdag = 40', computeProgressCurve(wed, costOptions(wed)).cost?.planned, 40);
}

{
  freshProject('Reviewronde 6: baseline bewaart haar kostenverdeling');
  setWorkWeek();
  const T = hourTask('T 12/4', 960);
  const R = rate('Timmerman', 10);
  S().assignResource(T, R, 1);
  S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, workDaySlotsToPeriods([720, 240], undefined, mpd));
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  const at = '2026-09-07T14:00';
  near('ronde 6: gepland op maandag 14:00 = 90', plannedAt(at), 90);
  S().setTaskSplits(T, [work(300), gap(240), work(660)]);
  S().runCPM();
  ok('ronde 6: de pauze staat op de taak', (S().tasks.find(t => t.id === T)!.splitGaps?.length ?? 0) > 0);
  near('ronde 6: gepland op maandag 14:00 blijft 90 na de pauze', plannedAt(at), 90);
  near('ronde 6: totaal blijft 160', costsOf(ctxOf()).total, 160);

  const ctx = { ...ctxOf(), statusDate: at };
  const stripped: Baseline = { ...ctx.baseline!, tasks: ctx.baseline!.tasks.map(({ costCurve: _drop, ...row }) => row) };
  const old = { ...ctx, baseline: stripped };
  const r = computeProgressCurve(old, costOptions(old));
  eq('zonder bewaarde verdeling: geplande lijn is een schatting', r.plannedEstimate, true);
  near('zonder bewaarde verdeling: 160 gelijk over 16 u werktijd, tot 14:00 6 u = 60', r.cost?.planned, 60);
  eq('met bewaarde verdeling: geen schatting', computeProgressCurve(ctx, costOptions(ctx)).plannedEstimate, false);
  eq('baseline zonder verdeling telt als niet bewaard', baselineHasCosts(stripped), false);

  const ifc = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  eq('IFC: kostenverdeling terug na lezen', JSON.stringify(ifc.baselines?.[0].tasks.map(row => row.costCurve)),
    JSON.stringify(S().baselines[0].tasks.map(row => row.costCurve)));
  const ifcx = readIfcx(new TextEncoder().encode(writeIfcx(buildWriteIFCInput(S(), 'planOnly'))));
  eq('IFCX: kostenverdeling terug na lezen', JSON.stringify(ifcx.baselines?.[0].tasks.map(row => row.costCurve)),
    JSON.stringify(S().baselines[0].tasks.map(row => row.costCurve)));
  const profileOf = (text: string) => (JSON.parse(text) as { data: { attributes: Record<string, { formatVersion?: string }> }[] })
    .data.flatMap(entry => entry.attributes['openaec::ops::document']?.formatVersion ?? [])[0];
  const baselineSchemaOf = (text: string) => JSON.stringify((JSON.parse(text) as { schemas: Record<string, unknown> }).schemas['openaec::ops::baseline']);
  const refusal = (text: string) => { try { readIfcx(new TextEncoder().encode(text)); return 'gelezen'; } catch (e) { return e instanceof IfcxReadError ? e.code : String(e); } };
  const withCurve = olderIfcx(buildWriteIFCInput(S(), 'planOnly'), CLOCK);
  const withoutCurve = olderIfcx({ ...buildWriteIFCInput(S(), 'planOnly'), baselines: S().baselines.map(b => ({ ...b, tasks: b.tasks.map(({ costCurve: _drop, ...row }) => row) })) }, CLOCK);
  eq('IFCX: een ouder bestand met verdeling heeft profiel 1.3.0', profileOf(withCurve), '1.3.0');
  ok('IFCX: het baselineschema van 1.3.0 kent costCurve', baselineSchemaOf(withCurve).includes('costCurve'));
  eq('IFCX: een ouder bestand zonder verdeling heeft profiel 1.0.0', profileOf(withoutCurve), '1.0.0');
  ok('IFCX: zonder verdeling blijft het oude baselineschema', !baselineSchemaOf(withoutCurve).includes('costCurve'));
  eq('IFCX: zonder verdeling leest het bestand', refusal(withoutCurve), 'gelezen');
  eq('IFCX: een verdeling onder profiel 1.0.0 weigert', refusal(withCurve.replace('"formatVersion":"1.3.0"', '"formatVersion":"1.0.0"')), 'invalid');
  eq('IFCX: profiel 1.3.0 zonder verdeling weigert', refusal(withoutCurve.replace('"formatVersion":"1.0.0"', '"formatVersion":"1.3.0"')), 'invalid');
  const json = JSON.stringify(S().baselines);
  const broken = writeIFC(buildWriteIFCInput(S(), 'planOnly')).replace(/"from":"[^"]*"/, '"from":"geen moment"');
  eq('IFC: een onleesbare verdeling leest zonder', readIFC(broken).baselines?.[0].tasks[0].costCurve, undefined);
  eq('IFC: de baseline zelf blijft ongewijzigd', JSON.stringify(S().baselines), json);

  const curve = S().baselines[0].tasks[0].costCurve!;
  const moved = shiftBaseline(S().baselines[0], 7).tasks[0].costCurve!;
  eq('project verschuiven: verdeling schuift met de baselinedatums mee', moved.from, '2026-09-14T08:00');
  eq('project verschuiven: punten blijven gelijk', JSON.stringify(moved.points), JSON.stringify(curve.points));

  const count = S().baselines.length;
  S().saveBaseline('B1');
  ok('opslaan: tweede baseline met eigen verdeling', baselineHasCosts(S().baselines[count]));
  S().undo();
  eq('undo: tweede baseline en haar verdeling weg', S().baselines.length, count);
  S().deleteBaseline(S().baselines[0].id);
  eq('verwijderen: geen baseline, geen geplande lijn', computeProgressCurve(ctxOf(), costOptions(ctxOf())).plannedCurve, undefined);
}

{
  freshProject('Reviewronde 8: een taak van na de baseline hoort niet in Gepland');
  setWorkWeek();
  const T = hourTask('T in de baseline', 480);
  const R = rate('Timmerman', 12.5);
  S().assignResource(T, R, 1);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  const N = hourTask('N na de baseline', 480);
  S().assignResource(N, R, 1);
  S().runCPM();
  const ctx = { ...ctxOf(), statusDate: '2026-09-07T12:00' };
  const strip = (b: Baseline): Baseline => ({ ...b, tasks: b.tasks.map(({ costCurve: _drop, ...row }) => row) });
  const legacy = { ...ctx, baseline: strip(ctx.baseline!) };
  near('ronde 8: huidig totaal 200', costsOf(ctx).total, 200);
  const saved = computeProgressCurve(ctx, costOptions(ctx));
  near('ronde 8: bewaarde verdeling eindigt op 50 %', endsAt100(saved.plannedCurve), 50);
  eq('ronde 8: bewaarde verdeling is geen schatting', saved.plannedEstimate, false);
  const old = computeProgressCurve(legacy, costOptions(legacy));
  near('ronde 8: schatting eindigt op 50 %', endsAt100(old.plannedCurve), 50);
  eq('ronde 8: schatting heet schatting', old.plannedEstimate, true);
  near('ronde 8: werkdagen houden de nieuwe taak in Gepland', endsAt100(computeProgressCurve(legacy).plannedCurve), 100);

  S().unassignResource(S().assignments.find(a => a.taskId === T)!.id);
  S().runCPM();
  const onlyNew = { ...ctxOf(), statusDate: '2026-09-07T12:00', baseline: strip(ctx.baseline!) };
  const r = computeProgressCurve(onlyNew, costOptions(onlyNew));
  near('ronde 8: alleen de nieuwe taak kost iets: Gepland blijft 0 %', endsAt100(r.plannedCurve), 0);
  eq('ronde 8: alleen de nieuwe taak kost iets: geen bewaarde lijn', r.plannedEstimate, true);
}

{
  freshProject('Reviewronde 9: kosten die elkaar opheffen blijven een bewaarde verdeling');
  setWorkWeek();
  const T = hourTask('T plus en min', 960);
  const R = rate('Timmerman', 10);
  const Q = rate('Korting', -10);
  S().assignResource(T, R, 1);
  S().assignResource(T, Q, 1);
  S().runCPM();
  near('ronde 9: netto nul bij het opslaan', costsOf(ctxOf()).byTask.get(T)?.total, 0);
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  const saved = S().baselines[0].tasks.find(row => row.taskId === T)!.costCurve;
  ok('ronde 9: de verdeling van nul is bewaard', saved !== undefined && saved.points.length > 0);
  ok('ronde 9: de validator neemt een verdeling van nul aan', isBaselineCostCurve(saved));
  eq('ronde 9: baseline telt als bewaard', baselineHasCosts(S().baselines[0]), true);
  const ifc = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  eq('ronde 9: IFC houdt de verdeling van nul', JSON.stringify(ifc.baselines?.[0].tasks[0].costCurve), JSON.stringify(saved));
  const ifcx = readIfcx(new TextEncoder().encode(writeIfcx(buildWriteIFCInput(S(), 'planOnly'))));
  eq('ronde 9: IFCX houdt de verdeling van nul', JSON.stringify(ifcx.baselines?.[0].tasks[0].costCurve), JSON.stringify(saved));
  S().unassignResource(S().assignments.find(a => a.resourceId === Q)!.id);
  S().runCPM();
  const r = computeProgressCurve(ctxOf(), costOptions(ctxOf()));
  near('ronde 9: zonder korting blijft Gepland op 0 %', endsAt100(r.plannedCurve), 0);
  eq('ronde 9: geen schatting', r.plannedEstimate, false);
  const U = hourTask('U zonder boekingen', 480);
  S().runCPM();
  S().saveBaseline('B1');
  eq('ronde 9: een taak zonder kostenboekingen krijgt geen verdeling', S().baselines[1].tasks.find(row => row.taskId === U)!.costCurve, undefined);
}

{
  freshProject('Reviewronde 9: schatting volgt de werkmaat van de taak');
  setWorkWeek(band(480, 720));
  const H = hourTask('H twaalf uur', 720);
  S().assignResource(H, rate('Timmerman', 12.5), 1);
  S().runCPM();
  S().saveBaseline('B0');
  S().setActiveBaseline(S().baselines[0].id);
  const at = '2026-09-07T12:00';
  const ctx = { ...ctxOf(), statusDate: at };
  const legacy = { ...ctx, baseline: { ...ctx.baseline!, tasks: ctx.baseline!.tasks.map(({ costCurve: _drop, ...row }) => row) } };
  near('ronde 9: totaal 150', costsOf(ctx).total, 150);
  const r = computeProgressCurve(legacy, costOptions(legacy));
  eq('ronde 9: schatting', r.plannedEstimate, true);
  near('ronde 9: na 4 van 12 werkuren 50 van 150', r.cost?.planned, 50);
  near('ronde 9: bewaarde verdeling geeft hetzelfde', computeProgressCurve(ctx, costOptions(ctx)).cost?.planned, 50);
  near('ronde 9: de curve naar duur telt werkminuten, 4 van 12 werkuren', computeProgressCurve(legacy).plannedPct, 33.3);
}

{
  freshProject('Reviewronde 9: mijlpaal in de schatting');
  setWorkWeek();
  const M = S().addTask({ name: 'M oplevering', isMilestone: true });
  const K = S().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
  S().assignResource(M, K, 1, undefined, 100);
  S().runCPM();
  const at = '2026-09-07T12:00';
  const base = ctxOf();
  const legacy: Baseline = { id: 'b', name: 'B0', createdAt: '2026-09-01T00:00:00Z', projectEnd: at, projectDuration: 0, tasks: [{ taskId: M, start: at, finish: at, duration: 0, isMilestone: true }] };
  const atMoment = { ...base, statusDate: at, baseline: legacy };
  const r = computeProgressCurve(atMoment, costOptions(atMoment));
  eq('ronde 9: mijlpaal-schatting', r.plannedEstimate, true);
  near('ronde 9: op het bewaarde moment telt het hele bedrag', r.cost?.planned, 100);
  const before = { ...atMoment, statusDate: '2026-09-07T11:59' };
  near('ronde 9: een minuut ervoor nog niets', computeProgressCurve(before, costOptions(before)).cost?.planned, 0);
}

{
  freshProject('Huidige curve = geboekte belasting');
  setWorkWeek();
  const T = hourTask('T contour met pauze', 1440);
  const U = hourTask('U achterbelast', 960);
  const R = rate('Timmerman', 10);
  const Q = rate('Monteur', 25);
  S().assignResource(T, R, 1);
  S().setAssignmentContour(S().assignments.find(a => a.taskId === T)!.id, workDaySlotsToPeriods([240, 720, 480], undefined, mpd));
  S().assignResource(U, Q, 1, 'BACK_LOADED');
  S().setTaskSplits(T, [work(300), gap(240), work(1140)]);
  S().runCPM();
  const load = S().resourceLoadResult!.load;
  const hpd = 8;
  const days = [...new Set([...Object.keys(load[R] ?? {}), ...Object.keys(load[Q] ?? {})])].sort();
  const bookedBy = (day: string) => days.filter(d => d <= day)
    .reduce((sum, d) => sum + (load[R]?.[d] ?? 0) * hpd * 10 + (load[Q]?.[d] ?? 0) * hpd * 25, 0);
  const ctx = ctxOf();
  const costs = costsOf(ctx);
  const end = (day: string) => parseDate(day).getTime() + MS_PER_DAY;
  for (const day of days) {
    const curve = [...costs.byTask.values()].reduce((sum, c) => sum + costCurveAt(c.cost, end(day)), 0);
    near(`geboekt: kosten t/m ${day} = belasting × tarief`, curve, bookedBy(day), 1e-6);
  }
  near('geboekt: totaal = resourcetabel', costs.total, tableTotal());
}

finish('voortgangscurve naar kosten');
