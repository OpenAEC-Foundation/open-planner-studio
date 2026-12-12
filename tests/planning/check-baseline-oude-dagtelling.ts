import './domStub';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppStoreContext } from '@/state/appStore';
import { parseOpenedFile } from '@/services/formatRegistry';
import { baselineHasOldDayCount, createBaselineOldDayCheck } from '@/engine/baselineOldDay';
import { engineForTaskCalendar } from '@/engine/scheduler/CPMSolver';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { createTaskGridAdapter } from '@/engine/taskGrid/taskGridAdapter';
import { baselineColumnId } from '@/engine/taskGrid/fieldIds';
import { effectiveCalendarOf, effHoursPerDay } from '@/utils/taskDuration';
import type { Baseline, BaselineTask } from '@/types/baseline';
import type { WorkCalendar, WorkTimeBands } from '@/types/calendar';
import type { Task } from '@/types/task';
import { computeVariance } from '@/engine/variance';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import type { OpenedImport } from '@/services/importTypes';
import { checkVoltooid } from './checkKit';

let checks = 0;
const failures: string[] = [];
function same(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${label}: kreeg ${JSON.stringify(got)}, verwacht ${JSON.stringify(want)}`);
}
const quiet = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  const w = console.warn; const l = console.log; const i = console.info;
  console.warn = () => {}; console.log = () => {}; console.info = () => {};
  try { return await fn(); } finally { console.warn = w; console.log = l; console.info = i; }
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const IFC = readFileSync(join(ROOT, 'tests', 'browser', 'fixtures', 'ifc', 'oude-baseline.ifc'), 'utf8');
const OPEN = { filePath: null, fileHandle: null, recompute: true, fit: false, linkedOpen: true } as const;
const ctx = createAppStoreContext();
await quiet(async () => ctx.store.getState().applyOpenedImport(
  await parseOpenedFile({ name: 'oude-baseline.ifc', text: IFC }) as OpenedImport, OPEN));
const S = () => ctx.store.getState();
const taskCoded = (code: string) => S().tasks.find((t) => t.wbsCode === code)!;
const A = taskCoded('A');
const D = taskCoded('D');
const oldBaseline = S().baselines.find((b) => b.name === 'Oud')!;
const snapshotOf = (taskId: string, baseline = oldBaseline): BaselineTask => baseline.tasks.find((t) => t.taskId === taskId)!;

same('testvoorwaarde: A is een urentaak van 187 d; de oude baseline zegt 233,75 d; de kalender 8 u/dag bij blokken van 10 u', {
  unit: A.time.durationUnit, sd: A.time.scheduleDuration, baseline: snapshotOf(A.id)?.duration,
  hpd: resolveCalendar(A.calendarId, S().calendars, S().calendar).hoursPerDay,
  eff: effHoursPerDay(resolveCalendar(A.calendarId, S().calendars, S().calendar)),
}, { unit: 'hours', sd: 187, baseline: 233.75, hpd: 8, eff: 10 });

const check = createBaselineOldDayCheck(S().calendar, S().calendars);
same('§1 oude telling: A met baseline 233,75 d ⇒ ⚠', check(A, snapshotOf(A.id)), true);
same('§1 dagtaak D ⇒ geen ⚠', check(D, snapshotOf(D.id)), false);

await quiet(() => S().saveBaseline('Nieuw'));
const newBaseline = S().baselines.find((b) => b.name === 'Nieuw')!;
same('§2 testvoorwaarde: de nieuwe baseline zegt 187 d, met dezelfde datums als de oude',
  [snapshotOf(A.id, newBaseline).duration, snapshotOf(A.id, newBaseline).start === snapshotOf(A.id).start,
    snapshotOf(A.id, newBaseline).finish === snapshotOf(A.id).finish], [187, true, true]);
same('§2 nieuwe telling ⇒ geen ⚠', check(A, snapshotOf(A.id, newBaseline)), false);

{
  const old = snapshotOf(A.id);
  const changed = { ...A, time: { ...A.time, durationMinutes: 120000 } };
  same('§3a gestarte taak: span 5 werkdagen (werkelijk begin tot einde), 233,75 d = 112200 min ÷ 480 ⇒ ⚠',
    check(A, { ...old, finish: '2026-08-07T17:00' }), true);
  same('§3a onderbreking (einde een week later), duur ongewijzigd ⇒ ⚠', check(A, { ...old, finish: '2027-04-27T17:00' }), true);
  same('§3a baseline zonder einde, duur ongewijzigd ⇒ ⚠', check(A, { ...old, finish: '' }), true);
  same('§3b duur gewijzigd (2000 u), span 187 werkdagen = 233,75 × 480 min ⇒ ⚠', check(changed, old), true);
  same('§3 duur gewijzigd én onderbreking ⇒ geen ⚠', check(changed, { ...old, finish: '2027-04-27T17:00' }), false);
  same('§3 een duur die bij geen van beide telt (200 d) ⇒ geen ⚠', check(A, { ...old, duration: 200 }), false);
  same('§3 nieuwe baseline, daarna duur × 0,8 (1496 u = 187 × 480 min): de span past bij de nieuwe telling ⇒ geen ⚠',
    check({ ...A, time: { ...A.time, durationMinutes: 89760 } }, snapshotOf(A.id, newBaseline)), false);
  same('§3 oude baseline, daarna duur × 1,25 (2337,5 u = 233,75 × 600 min): de span past bij de oude telling ⇒ ⚠',
    check({ ...A, time: { ...A.time, durationMinutes: 140250 } }, old), true);
  same('§3 nieuwe baseline van een gestarte taak (187 d, span 5 werkdagen) ⇒ geen ⚠',
    check(A, { ...snapshotOf(A.id, newBaseline), finish: '2026-08-07T17:00' }), false);
}

{
  const cal = resolveCalendar(A.calendarId, S().calendars, S().calendar);
  const same10 = { ...cal, hoursPerDay: 10 };
  const engine: CalendarEngine = engineForTaskCalendar(new Map(), same10);
  same('§4 opgeslagen 10 u/dag bij blokken van 10 u: de oude baseline 233,75 d ⇒ geen ⚠',
    baselineHasOldDayCount(A, snapshotOf(A.id), same10, engine), false);
  const almost = { ...cal, hoursPerDay: 10.005 };
  same('§4 opgeslagen 10,005 u/dag bij blokken van 10 u (0,3 min per dag): baseline 112200 ÷ (10,005 × 60) d ⇒ geen ⚠',
    baselineHasOldDayCount(A, { ...snapshotOf(A.id), duration: 112200 / (10.005 * 60) }, almost,
      engineForTaskCalendar(new Map(), almost)), false);
  same('§4 dezelfde kalender met 8 u/dag ⇒ wel ⚠ (controle van de opzet)',
    baselineHasOldDayCount(A, snapshotOf(A.id), cal, engineForTaskCalendar(new Map(), cal)), true);
}

{
  const s = S();
  const adapter = createTaskGridAdapter({
    projectId: s.project.id, tasks: s.tasks, sequences: s.sequences, cpmResult: s.cpmResult,
    assignments: s.assignments, resources: s.resources, baselines: s.baselines,
    activityCodeTypes: s.activityCodeTypes, customFieldDefs: s.customFieldDefs, customTaskTypes: s.customTaskTypes,
    scheduleStale: s.scheduleStale, wbsAutoNumber: false,
    effectiveHoursPerDay: (t) => effHoursPerDay(effectiveCalendarOf(t, s.calendar, s.calendars)),
    baselineOldDay: createBaselineOldDayCheck(s.calendar, s.calendars),
    labelForColumn: (k) => k,
    labelForText: (k) => ({ 'taskGrid.summary.baselineOldDay': 'UITLEG', 'duration.suffixDay': 'd' } as Record<string, string>)[k] ?? k,
    numberLocale: 'nl',
    surfaceId: 'full-task-grid', rows: s.viewRows, selectedTaskIds: [],
  });
  const rowOf = (id: string) => s.viewRows.find((r) => r.kind === 'task' && r.task.id === id)!;
  const warningOf = (taskId: string, baselineId: string, field: string) =>
    adapter.getCell(rowOf(taskId).rowKey, baselineColumnId(s.project.id, baselineId, field as never))?.warning ?? null;
  const W = { kind: 'baseline-old-day', text: 'UITLEG' };
  same('§5 "Oud", taak A: ⚠ in Baselineduur en Duurafwijking, niet in begin, einde en de datumafwijkingen',
    ['duration', 'varianceDuration', 'start', 'finish', 'varianceStart', 'varianceFinish'].map((f) => warningOf(A.id, oldBaseline.id, f)),
    [W, W, null, null, null, null]);
  same('§5 "Oud", dagtaak D: geen ⚠', [warningOf(D.id, oldBaseline.id, 'duration'), warningOf(D.id, oldBaseline.id, 'varianceDuration')], [null, null]);
  same('§5 "Nieuw", taak A: geen ⚠', [warningOf(A.id, newBaseline.id, 'duration'), warningOf(A.id, newBaseline.id, 'varianceDuration')], [null, null]);
  same('§5 de celtekst blijft het getal (alleen weergave): Baselineduur 233,75d, Duurafwijking −46,75d',
    [adapter.getCell(rowOf(A.id).rowKey, baselineColumnId(s.project.id, oldBaseline.id, 'duration'))?.text,
      adapter.copyCell(rowOf(A.id).rowKey, baselineColumnId(s.project.id, oldBaseline.id, 'varianceDuration'))],
    ['233,75d', '-46.75']);
}

{
  type Band = { start: number; end: number };
  const weekdays = (bands: Band[]): WorkTimeBands => ({ byWeekday: { 1: bands, 2: bands, 3: bands, 4: bands, 5: bands, 6: [], 7: [] } });
  function calendar(bands: Band[], hoursPerDay: number): WorkCalendar {
    return {
      id: 'cal', name: 'Kalender', description: '', workDays: [1, 2, 3, 4, 5],
      workStartHour: bands[0].start / 60, workEndHour: bands[bands.length - 1].end / 60, hoursPerDay,
      holidays: [], workTime: weekdays(bands),
    };
  }
  const EIGHT = calendar([{ start: 420, end: 720 }, { start: 780, end: 960 }], 8);
  const TEN = calendar([{ start: 420, end: 1020 }], 10);

  function task(id: string, start: string, finish: string): Task {
    return {
      id, wbsCode: id, name: id, childIds: [],
      time: { earlyStart: start, earlyFinish: finish, scheduleStart: start, scheduleFinish: finish, actualStart: '', actualFinish: '' },
    } as unknown as Task;
  }
  function baseline(rows: [string, string, string][], projectEnd = ''): Baseline {
    return {
      id: 'b', name: 'B', createdAt: '2026-08-01T00:00:00Z', projectEnd, projectDuration: 0,
      tasks: rows.map(([taskId, start, finish]) => ({ taskId, start, finish, duration: 1, isMilestone: false })),
    };
  }
  function row(cal: WorkCalendar, base: [string, string], current: [string, string]) {
    const r = computeVariance([task('T', ...current)], baseline([['T', ...base]]), new CalendarEngine(cal)).rows[0];
    return [r.deltaStart, r.deltaFinish, r.status];
  }

  same('§6.1 afwijking in werkminuten: projecteinde do 16:00 ⇒ vr 12:00: 5 werkuren = 0,625 d ⇒ +0,6 (niet +1)',
    computeVariance([], baseline([], '2026-09-03T16:00'), new CalendarEngine(EIGHT), '2026-09-04T12:00').projectEndDelta, 0.6);
  same('§6.2 afwijking in werkminuten: begin +3 u en einde +4 u op dezelfde dag ⇒ +0,4 / +0,5, later (niet 0/0 op schema)',
    row(EIGHT, ['2026-09-01T07:00', '2026-09-01T08:00'], ['2026-09-01T10:00', '2026-09-01T12:00']), [0.4, 0.5, 'late']);
  same('§6.3 afwijking in werkminuten: einde di 15:00 ⇒ wo 08:00: 2 werkuren = 0,25 d ⇒ +0,3 (niet +1)',
    row(EIGHT, ['2026-09-01T07:00', '2026-09-01T15:00'], ['2026-09-01T07:00', '2026-09-02T08:00']), [0, 0.3, 'late']);
  same('§6.4 afwijking in werkminuten: begin vr 16:00 ⇒ ma 07:00: geen werktijd ertussen ⇒ 0 (niet +1)',
    row(EIGHT, ['2026-09-04T16:00', '2026-09-07T12:00'], ['2026-09-07T07:00', '2026-09-07T12:00']), [0, 0, 'onSchedule']);
  same('§6.5 afwijking in werkminuten: eerder: einde 12:00 ⇒ 08:00 dezelfde dag = −4 werkuren ⇒ −0,5',
    row(EIGHT, ['2026-09-02T07:00', '2026-09-02T12:00'], ['2026-09-02T07:00', '2026-09-02T08:00']), [0, -0.5, 'early']);
  same('§6.6 afwijking in werkminuten: hele werkdagen blijven gehele getallen: ma 16:00 ⇒ do 16:00 = +3',
    row(EIGHT, ['2026-08-31T07:00', '2026-08-31T16:00'], ['2026-08-31T07:00', '2026-09-03T16:00']), [0, 3, 'late']);
  same('§6.7 afwijking in werkminuten: een weekend telt niet: vr 16:00 ⇒ ma 16:00 = +1',
    row(EIGHT, ['2026-09-04T07:00', '2026-09-04T16:00'], ['2026-09-04T07:00', '2026-09-07T16:00']), [0, 1, 'late']);

  same('§6.8 afwijking in werkminuten: baseline zonder tijd: begin = begin van de dag, einde = einde van de dag ⇒ 0 tegen 07:00 en 16:00',
    row(EIGHT, ['2026-09-01', '2026-09-01'], ['2026-09-01T07:00', '2026-09-01T16:00']), [0, 0, 'onSchedule']);
  same('§6.8b afwijking in werkminuten: baseline zonder tijd tegen een einde de dag erna om 12:00 ⇒ +5 werkuren = +0,6',
    row(EIGHT, ['2026-09-01', '2026-09-01'], ['2026-09-01T07:00', '2026-09-02T12:00']), [0, 0.6, 'late']);
  same('§6.8c afwijking in werkminuten: baseline zonder tijd tegen een begin om 13:00 dezelfde dag ⇒ +5 werkuren = +0,6',
    row(EIGHT, ['2026-09-01', '2026-09-02'], ['2026-09-01T13:00', '2026-09-02T16:00']), [0.6, 0, 'onSchedule']);
  same('§6.8d afwijking in werkminuten: een huidig einde zonder tijd telt ook als einde van de dag',
    computeVariance([], baseline([], '2026-09-01T16:00'), new CalendarEngine(EIGHT), '2026-09-02').projectEndDelta, 1);

  same('§6.9 afwijking in werkminuten: drempel: +23 min = 0,048 d ⇒ 0, op schema',
    row(EIGHT, ['2026-09-01T07:00', '2026-09-01T10:00'], ['2026-09-01T07:00', '2026-09-01T10:23']), [0, 0, 'onSchedule']);
  same('§6.9b afwijking in werkminuten: drempel: +24 min = 0,05 d ⇒ +0,1, later',
    row(EIGHT, ['2026-09-01T07:00', '2026-09-01T10:00'], ['2026-09-01T07:00', '2026-09-01T10:24']), [0, 0.1, 'late']);
  same('§6.9c afwijking in werkminuten: drempel: −24 min ⇒ −0,1, eerder (symmetrisch)',
    row(EIGHT, ['2026-09-01T07:00', '2026-09-01T10:24'], ['2026-09-01T07:00', '2026-09-01T10:00']), [0, -0.1, 'early']);

  same('§6.10 afwijking in werkminuten: de dag telt met de werkdag van de kalender: 5 werkuren bij 10 u/dag = +0,5',
    row(TEN, ['2026-09-01T07:00', '2026-09-01T12:00'], ['2026-09-01T07:00', '2026-09-01T17:00']), [0, 0.5, 'late']);

  const korteDinsdag: WorkCalendar = { ...calendar([{ start: 480, end: 960 }], 8),
    workTime: { byWeekday: { 1: [{ start: 480, end: 960 }], 2: [{ start: 480, end: 720 }], 3: [{ start: 480, end: 960 }], 4: [{ start: 480, end: 960 }], 5: [{ start: 480, end: 960 }], 6: [], 7: [] } } };
  const mijlpaalRij = (bt: Partial<BaselineTask>, current: [string, string]) => {
    const b: Baseline = { ...baseline([]), tasks: [{ taskId: 'M', start: '', finish: '', duration: 0, isMilestone: true, ...bt }] };
    const r = computeVariance([task('M', ...current)], b, new CalendarEngine(korteDinsdag)).rows[0];
    return [r.deltaStart, r.deltaFinish, r.status];
  };
  same('§6.11 mijlpaal met duur 1,5 d (START, ma–di zonder tijd) houdt twee randen, zoals de minutenmigratie: 0 tegen ma 08:00–di 12:00',
    mijlpaalRij({ start: '2026-09-07', finish: '2026-09-08', duration: 1.5, milestoneKind: 'START' }, ['2026-09-07T08:00', '2026-09-08T12:00']), [0, 0, 'onSchedule']);
  same('§6.11b mijlpaal met duur 0 (FINISH, ma zonder tijd) is één moment: het einde van de dag, voor beide afwijkingen',
    mijlpaalRij({ start: '2026-09-07', finish: '2026-09-07', milestoneKind: 'FINISH' }, ['2026-09-07T16:00', '2026-09-07T16:00']), [0, 0, 'onSchedule']);
}

if (failures.length > 0) {
  for (const f of failures) console.log(`XX  baseline-oude-dagtelling: ${f}`);
  console.log(`XX  baseline-oude-dagtelling: ${failures.length} van ${checks} checks rood`);
  process.exit(1);
}
console.log(`OK  baseline-oude-dagtelling: alle ${checks} checks groen`);
checkVoltooid();
