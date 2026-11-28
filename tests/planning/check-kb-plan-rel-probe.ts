import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { Sequence } from '@/types/sequence';

const dayCal: WorkCalendar = { id: 'c', name: 'c', description: '', workDays: [1, 2, 3, 4, 5],
  workStartHour: 8, workEndHour: 16, hoursPerDay: 8, holidays: [] };
const band = [{ start: 480, end: 960 }];
const hourCal: WorkCalendar = { ...dayCal, workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } } };
const options = { schedulingOptions: effectiveSchedulingOptions({}), projectStartDate: '2026-06-01' };

function task(id: string, days: number, start = '2026-06-01T08:00'): Task {
  return {
    id, name: id, description: '', wbsCode: '', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: days === 0, priority: 500, parentId: null, childIds: [], resourceIds: [],
    time: createDefaultTaskTime(start, days),
  };
}
function hourTask(id: string, minutes: number, start = '2026-06-01T08:00'): Task {
  const t = task(id, 0, start);
  t.isMilestone = false;
  t.time = { ...createDefaultTaskTime(start, 0), durationUnit: 'hours', durationMinutes: minutes };
  return t;
}
const seq = (id: string, pred: string, succ: string, type: Sequence['type'], extra: Partial<Sequence> = {}): Sequence =>
  ({ id, predecessorId: pred, successorId: succ, type, lagDays: 0, ...extra });

function show(label: string, r: ReturnType<CPMSolver['solve']>) {
  const out: Record<string, unknown> = {};
  for (const [id, t] of r.tasks) {
    out[id] = { es: t.earlyStart, ef: t.earlyFinish, ls: t.lateStart, lf: t.lateFinish, tf: t.totalFloat, ff: t.freeFloat, crit: t.isCritical };
  }
  console.log(`PROBE ${label}: ${JSON.stringify(out)}`);
}

{
  const p = task('P', 1, '2026-06-01T08:00');
  p.time = { ...p.time, completion: 1, actualStart: '2026-06-01T08:00', actualFinish: '2026-06-03T18:00' };
  const s = hourTask('S', 120);
  show('kb231 FF+0eu vanaf voltooid einde buiten werktijd', new CPMSolver(
    [p, s], [seq('r', 'P', 'S', 'FINISH_FINISH', { lagUnit: 'ELAPSEDTIME', lagMinutes: 0 })], dayCal, [], options,
  ).solve());
  show('kb231b FF+0wt vanaf voltooid einde buiten werktijd', new CPMSolver(
    [p, s], [seq('r', 'P', 'S', 'FINISH_FINISH')], dayCal, [], options,
  ).solve());
}
{
  const t = hourTask('T', 480, '2026-06-03T18:00');
  t.time = { ...t.time, completion: 0.5, actualStart: '2026-06-03T18:00' };
  show('kb232 lopende taak start na werktijd', new CPMSolver(
    [t], [], hourCal, [], { ...options, dataDate: '2026-06-03T08:00' },
  ).solve());
}
{
  const nightBand = [{ start: 1320, end: 1440 }, { start: 0, end: 360 }];
  const nightCal: WorkCalendar = { id: 'n', name: 'n', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 22, workEndHour: 6, hoursPerDay: 8, holidays: [],
    workTime: { byWeekday: { 1: nightBand, 2: nightBand, 3: nightBand, 4: nightBand, 5: nightBand, 6: [], 7: [] } } };
  const a = task('A', 2, '2026-06-01T22:00');
  const b = task('B', 2, '2026-06-04T22:00');
  show('kb271 nachttaak za 06:00 speling', new CPMSolver(
    [a, b], [seq('r', 'A', 'B', 'FINISH_START', { lagDays: 1 })], nightCal, [], options,
  ).solve());
}
{
  const a = task('A', 1);
  const h = task('H', 2);
  h.isHammock = true;
  show('kb2308 SF naar hammock', new CPMSolver(
    [a, h], [seq('r', 'A', 'H', 'START_FINISH')], dayCal, [], options,
  ).solve());
}
{
  const a = task('A', 1);
  const b = hourTask('B', 480);
  b.time = { ...b.time, completion: 0.5, actualStart: '2026-06-01T08:00' };
  show('kb2309 lopende opvolger van SF', new CPMSolver(
    [a, b], [seq('r', 'A', 'B', 'START_FINISH')], hourCal, [], { ...options, dataDate: '2026-06-04T13:00' },
  ).solve());
}
{
  const m = { ...task('M', 0, '2026-06-01T16:00'), milestoneKind: 'FINISH' as const };
  const b = hourTask('B', 960);
  show('kb153 SF-opvolger van eindmijlpaal op blokeinde (uurtaak)', new CPMSolver(
    [m, b], [seq('r', 'M', 'B', 'START_FINISH')], hourCal, [], options,
  ).solve());
}
{
  const p = task('P', 1, '2026-06-01T07:00');
  const m = { ...task('M', 0, '2026-06-02T07:00'), milestoneKind: 'START' as const };
  m.constraint = { type: 'FNET', date: '2026-06-02T18:00' };
  const cal716: WorkCalendar = { id: 'c7', name: 'c7', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 9, holidays: [] };
  show('kb276 FNET buiten werktijd op START-mijlpaal', new CPMSolver(
    [p, m], [seq('r', 'P', 'M', 'FINISH_START')], cal716, [], options,
  ).solve());
}
{
  const band24 = [{ start: 0, end: 1440 }];
  const cal24: WorkCalendar = { id: 'c24', name: 'c24', description: '', workDays: [1, 2, 3, 4, 5, 6, 7],
    workStartHour: 0, workEndHour: 24, hoursPerDay: 24, holidays: [],
    workTime: { byWeekday: { 1: band24, 2: band24, 3: band24, 4: band24, 5: band24, 6: band24, 7: band24 } } };
  const p = task('P', 1, '2026-06-01T00:00');
  p.calendarId = 'c24';
  const m = { ...task('M', 0, '2026-06-02T00:00'), milestoneKind: 'START' as const };
  m.calendarId = 'c24';
  const r = task('R', 1, '2026-06-01T07:00');
  const cal716: WorkCalendar = { id: 'c7', name: 'c7', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 9, holidays: [] };
  show('kb277 24-uurskalender naast gewone kalender', new CPMSolver(
    [p, m, r], [seq('r1', 'P', 'M', 'FINISH_START')], cal716, [cal24, cal716], options,
  ).solve());
}
{
  const a = task('A', 1);
  const e = task('E', 1, '2026-06-02T00:00');
  e.time = { ...e.time, durationType: 'ELAPSEDTIME' };
  show('kb144 kalendertijdtaak einde in dagpad', new CPMSolver(
    [a, e], [seq('r', 'A', 'E', 'FINISH_START')], dayCal, [], options,
  ).solve());
}
