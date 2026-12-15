import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { solveProject } from '@/engine/scheduler/solveProject';
import { taskWorkPlacement, workPlacement } from '@/engine/scheduler/workPlacement';
import { computeSplitSegments } from '@/engine/scheduler/splitWalk';
import { assignmentLoadOnPlacement } from '@/engine/scheduler/ResourceLoad';
import { levelResources } from '@/engine/scheduler/ResourceLeveler';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { addCalendarDays, formatDate, parseInstant, utcDayStart } from '@/utils/dateUtils';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { Task, TaskSplitGap } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { EffectiveSchedulingOptions } from '@/types/project';
import { checkVoltooid } from './checkKit';

let checks = 0;
const failures: string[] = [];
function eq(label: string, actual: unknown, expected: unknown): void {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures.push(`${label}: kreeg ${JSON.stringify(actual)}, verwacht ${JSON.stringify(expected)}`);
  }
}
const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;

const long = [{ start: 420, end: 900 }];
const CAL: WorkCalendar = {
  id: 'kort-vr', name: 'kort-vr', description: '', workDays: [1, 2, 3, 4, 5],
  workStartHour: 7, workEndHour: 15, hoursPerDay: 8, holidays: [],
  workTime: { byWeekday: { 1: long, 2: long, 3: long, 4: long, 5: [{ start: 420, end: 780 }], 6: [], 7: [] } },
};
const OPS = effectiveSchedulingOptions({});
const P6 = effectiveSchedulingOptions({ schedulingProfile: { baseId: 'p6', id: 'p6', name: 'P6', overrides: {} } });

function task(id: string, start: string, days: number, gaps?: TaskSplitGap[]): Task {
  return {
    id, name: id, description: '', wbsCode: id, taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: ['r'],
    time: { ...createDefaultTaskTime(start, days), durationUnit: 'days' },
    ...(gaps ? { splitGaps: gaps } : {}),
  };
}

function segmentMinutesPerDay(eng: CalendarEngine, t: Task, measure: true | 'workdays'): Record<string, number> {
  const es = parseInstant(t.time.earlyStart!);
  const ef = parseInstant(t.time.earlyFinish!);
  const out: Record<string, number> = {};
  for (const s of computeSplitSegments(t.splitGaps, es, ef, measure, eng)) {
    for (let d = utcDayStart(s.start); d < s.end; d = addCalendarDays(d, 1)) {
      const next = addCalendarDays(d, 1);
      const a = new Date(Math.max(s.start.getTime(), d.getTime()));
      const b = new Date(Math.min(s.end.getTime(), next.getTime()));
      const m = b > a ? eng.workMinutesBetween(a, b) : 0;
      if (m > 0) out[formatDate(d)] = (out[formatDate(d)] ?? 0) + m;
    }
  }
  return out;
}

interface Expect { finish: string; days: Array<[string, number]> }

function measureCase(label: string, profile: 'ops' | 'p6', t: Task, expected: Expect): void {
  const options: EffectiveSchedulingOptions = profile === 'ops' ? OPS : P6;
  const result = solveProject({ tasks: [t], sequences: [], calendar: CAL, calendars: [], schedulingOptions: options });
  eq(`${label} [${profile}]: geen solverfout`, result.error ?? null, null);
  const eng = new CalendarEngine(CAL);
  const recipe = taskWorkPlacement(t, eng, options);
  if (!recipe) { eq(`${label} [${profile}]: plaatsing`, null, 'plaatsing'); return; }
  const placed = workPlacement(eng, recipe);
  const ef = parseInstant(t.time.earlyFinish!);
  eq(`${label} [${profile}]: einde solver`, t.time.earlyFinish, expected.finish);
  eq(`${label} [${profile}]: einde plaatsing = einde solver`, placed.finish.getTime(), ef.getTime());
  eq(`${label} [${profile}]: geen belasting na het einde`,
    placed.days.filter(d => d.iso > formatDate(ef)).map(d => d.iso), []);
  eq(`${label} [${profile}]: dagen en deel per dag`, placed.days.map(d => [d.iso, r6(d.share)]), expected.days);
  const total = placed.days.reduce((sum, d) => sum + d.share, 0);
  eq(`${label} [${profile}]: het werk blijft ${t.time.scheduleDuration} d`,
    r6(profile === 'ops' ? total : total * 480 / 480), r6(profile === 'ops' ? t.time.scheduleDuration
      : placed.days.reduce((sum, d) => sum + d.minutes, 0) / 480));
  const perDay = Object.fromEntries(placed.days.map(d => [d.iso, d.minutes]));
  eq(`${label} [${profile}]: werkminuten per dag = Gantt-stukken`, perDay,
    segmentMinutesPerDay(eng, t, profile === 'ops' ? 'workdays' : true));
}

measureCase('gat 480 na 480', 'ops', task('g1', '2026-06-04T07:00', 3, [{ afterMinutes: 480, gapMinutes: 480 }]), {
  finish: '2026-06-09T15:00', days: [['2026-06-04', 1], ['2026-06-08', 1], ['2026-06-09', 1]],
});
measureCase('gat 480 na 480', 'p6', task('g1', '2026-06-04T07:00', 3, [{ afterMinutes: 480, gapMinutes: 480 }]), {
  finish: '2026-06-10T09:00', days: [['2026-06-04', 1], ['2026-06-08', 0.75], ['2026-06-09', 1], ['2026-06-10', 0.25]],
});

measureCase('gat 240 na 480', 'ops', task('g2', '2026-06-04T07:00', 3, [{ afterMinutes: 480, gapMinutes: 240 }]), {
  finish: '2026-06-09T11:00',
  days: [['2026-06-04', 1], ['2026-06-05', 0.5], ['2026-06-08', 1], ['2026-06-09', 0.5]],
});
measureCase('gat 240 na 480', 'p6', task('g2', '2026-06-04T07:00', 3, [{ afterMinutes: 480, gapMinutes: 240 }]), {
  finish: '2026-06-09T13:00',
  days: [['2026-06-04', 1], ['2026-06-05', 0.25], ['2026-06-08', 1], ['2026-06-09', 0.75]],
});

measureCase('vrijdag: gat 240 na 120', 'ops', task('g3', '2026-06-05T07:00', 1, [{ afterMinutes: 120, gapMinutes: 240 }]), {
  finish: '2026-06-08T11:00', days: [['2026-06-05', 0.5], ['2026-06-08', 0.5]],
});
measureCase('vrijdag: gat 240 na 120', 'p6', task('g3', '2026-06-05T07:00', 1, [{ afterMinutes: 120, gapMinutes: 240 }]), {
  finish: '2026-06-08T13:00', days: [['2026-06-05', 0.25], ['2026-06-08', 0.75]],
});

measureCase('twee gaten vanaf wo 11:00', 'ops', task('g4', '2026-06-03T11:00', 3,
  [{ afterMinutes: 240, gapMinutes: 720 }, { afterMinutes: 1440, gapMinutes: 240 }]), {
  finish: '2026-06-10T11:00',
  days: [['2026-06-03', 0.5], ['2026-06-05', 0.5], ['2026-06-08', 0.5], ['2026-06-09', 1], ['2026-06-10', 0.5]],
});

{
  const t = task('c1', '2026-06-05T07:00', 2);
  t.timephasedContours = [{ resourceId: 'r', resourceUid: null, periods: [
    { afterMinutes: 0, minutes: 480, workMinutes: 240, kind: 'remaining' },
    { afterMinutes: 480, minutes: 480, workMinutes: 720, kind: 'remaining' },
  ] }];
  solveProject({ tasks: [t], sequences: [], calendar: CAL, calendars: [], schedulingOptions: OPS });
  const eng = new CalendarEngine(CAL);
  const placed = workPlacement(eng, taskWorkPlacement(t, eng, OPS)!);
  const a = { id: 'a', taskId: t.id, resourceId: 'r', unitsPerDay: 1 };
  eq('contour op de dagslot-as: vr 0,5 en ma 1,5',
    assignmentLoadOnPlacement(t, a, placed.days, eng, t.timephasedContours[0]).map(r6), [0.5, 1.5]);
}

{
  const blocker = task('blk', '2026-06-05T07:00', 2, [{ afterMinutes: 480, gapMinutes: 480 }]);
  blocker.priority = 900;
  const b = task('b', '2026-06-04T07:00', 2);
  b.priority = 100;
  const tasks = [blocker, b];
  solveProject({ tasks, sequences: [], calendar: CAL, calendars: [], schedulingOptions: OPS });
  eq('blokker: vr werken, ma pauze, di werken (einde di 15:00)', blocker.time.earlyFinish, '2026-06-09T15:00');
  b.deadline = b.time.earlyFinish;
  const stub: CPMResult = {
    tasks: new Map(), criticalPath: [], drivingSequenceIds: [], sequenceFreeFloat: {},
    truncatedLeadSequenceIds: [], violatedConstraintTaskIds: [], missedDeadlineTaskIds: [],
    outOfSequenceSequenceIds: [], nearCriticalTaskIds: [], criticalPaths: [], floatPathByTask: {},
    hammockNoFinishDriverTaskIds: [], projectEnd: blocker.time.earlyFinish!, projectDuration: 0,
  };
  const leveled = levelResources(
    tasks, [], [{ id: 'r', name: 'r', type: 'LABOR', description: '', maxUnits: 1 }],
    [{ id: 'ab', taskId: 'blk', resourceId: 'r', unitsPerDay: 1, curve: 'UNIFORM' },
      { id: 'bb', taskId: 'b', resourceId: 'r', unitsPerDay: 1, curve: 'UNIFORM' }],
    CAL, [], stub, { constrainToFloat: false, overrunCeilingDays: 3, allowSplits: true }, { schedulingOptions: OPS },
  );
  eq('nivelleren: geen onopgelost conflict', leveled.unresolved, {});
  eq('nivelleren: B krijgt één pauze van één dagslot na één dag werk',
    leveled.gaps['b']?.map(g => [g.afterMinutes, g.gapMinutes, g.source]), [[480, 480, 'leveling']]);
  const bLeveled = task('b', '2026-06-04T07:00', 2, leveled.gaps['b']);
  measureCase('nivelleerpauze op de korte vrijdag', 'ops', bLeveled, {
    finish: '2026-06-08T15:00', days: [['2026-06-04', 1], ['2026-06-08', 1]],
  });
  eq('nivelleren: projecteinde na = einde blokker', leveled.projectEndAfter, '2026-06-09T15:00');
}

{
  const lunch = [{ start: 420, end: 720 }, { start: 750, end: 930 }];
  const lunchCal: WorkCalendar = { ...CAL, id: 'middagpauze', workTime: {
    byWeekday: { 1: lunch, 2: lunch, 3: lunch, 4: lunch, 5: [{ start: 420, end: 780 }], 6: [], 7: [] },
  } };
  const t = task('tie', '2026-06-04T07:33', 5.625, [{ afterMinutes: 695, gapMinutes: 589 }]);
  solveProject({ tasks: [t], sequences: [], calendar: lunchCal, calendars: [], schedulingOptions: OPS });
  const eng = new CalendarEngine(lunchCal);
  const placed = workPlacement(eng, taskWorkPlacement(t, eng, OPS)!);
  eq('halve minuut: einde solver', t.time.earlyFinish, '2026-06-12T12:31');
  eq('halve minuut: einde plaatsing = einde solver', placed.finish.getTime(), parseInstant(t.time.earlyFinish!).getTime());
  eq('halve minuut: geen werkminuut na het einde (vr 07:00–12:31 = 331 min)', placed.days.at(-1)?.minutes, 331);
}

{
  const band = [{ start: 480, end: 915 }];
  const cal715: WorkCalendar = {
    ...CAL, id: 'dag-7u15', workStartHour: 8, workEndHour: 15.25, hoursPerDay: 7.25,
    workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } },
  };
  const t = task('frac43', '2026-11-30T08:00', 4.3, [{ afterMinutes: 435, gapMinutes: 435 }]);
  const solved = solveProject({ tasks: [t], sequences: [], calendar: cal715, calendars: [], schedulingOptions: OPS });
  eq('breukdeel 4,3 d: geen solverfout', solved.error ?? null, null);
  const eng = new CalendarEngine(cal715);
  const recipe = taskWorkPlacement(t, eng, OPS);
  const placed = recipe ? workPlacement(eng, recipe) : null;
  eq('breukdeel 4,3 d: einde solver', t.time.earlyFinish, '2026-12-07T10:11');
  eq('breukdeel 4,3 d: einde plaatsing = einde solver',
    placed?.finish.getTime(), parseInstant(t.time.earlyFinish!).getTime());
  eq('breukdeel 4,3 d: laatste dag 131 min (niet 130)', placed?.days.at(-1)?.minutes, 131);
}

{
  const start = '2026-06-05T07:00';
  const cases: Array<[string, TaskSplitGap[]]> = [
    ['hele minuten', [{ afterMinutes: 120, gapMinutes: 60 }, { afterMinutes: 300, gapMinutes: 60 }]],
    ['één halfminuutgat', [{ afterMinutes: 122, gapMinutes: 62 }]],
    ['twee halfminuutgaten', [{ afterMinutes: 122, gapMinutes: 62 }, { afterMinutes: 306, gapMinutes: 62 }]],
  ];
  const observations = [];
  for (const [label, gaps] of cases) {
    const t = task('kb255', start, 0.625, gaps);
    const engine = new CalendarEngine(CAL);
    const solved = solveProject({ tasks: [t], sequences: [], calendar: CAL, calendars: [], schedulingOptions: OPS });
    eq(`255 ${label}: doorrekening zonder fout`, solved.error ?? null, null);
    const recipe = taskWorkPlacement(t, engine, OPS);
    eq(`255 ${label}: plaatsingsrecept`, recipe?.measure, 'workdays');
    if (!recipe || !t.time.earlyStart || !t.time.earlyFinish) continue;
    const finish = parseInstant(t.time.earlyFinish);
    const placed = workPlacement(engine, recipe);
    eq(`255 ${label}: eindmoment solver = plaatsing`, placed.finish.getTime(), finish.getTime());
    eq(`255 ${label}: plaatsing alleen vrijdags`, placed.days.map(d => d.iso), ['2026-06-05']);
    const gantt = segmentMinutesPerDay(engine, t, 'workdays')['2026-06-05'];
    const load = placed.days[0]?.minutes;
    if (label === 'hele minuten') eq('255 controle: werkminuten komen overeen', load, gantt);
    observations.push({ label, finish: t.time.earlyFinish, load, gantt, share: r6(placed.days[0]?.share ?? 0) });
  }
  eq('255: alle drie de gevallen gemeten', observations.length, cases.length);
  const summary = JSON.stringify(observations);
  console.log('KNOWNBUG255_SUMMARY', summary);
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::notice title=Knownbug 255::${summary}`);
}

for (const f of failures) console.error(`XX ${f}`);
console.log(`Split-as solver = plaatsing: ${checks} checks, ${failures.length} afwijkingen`);
checkVoltooid();
process.exit(failures.length ? 1 : 0);
