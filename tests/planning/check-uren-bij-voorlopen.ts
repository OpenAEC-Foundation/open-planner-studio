import { useAppStore } from '@/state/appStore';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { contourDayModel, remainingMinutesOfRates } from '@/engine/contour/contourDays';
import { computeHistogramReport } from '@/engine/scheduler/ResourceLoad';
import { createCheckKit } from './checkKit';

const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();

const near = (label: string, got: number | undefined, want: number): void =>
  eq(label, got === undefined ? got : Math.round(got * 1000) / 1000, want);

const hoursBetween = (load: Record<string, number>, from: string, to: string): number =>
  Object.entries(load).filter(([day]) => day >= from && day <= to).reduce((sum, [, u]) => sum + u * 8, 0);

const setup = (days: number, curve?: 'FRONT_LOADED', units = 2): { id: string; r: string } => {
  S().newProject();
  S().setProject({ name: 'Voorlopen', startDate: '2026-09-14' });
  const id = S().addTask({ name: 'Metselwerk', parentId: null });
  const cur = S().tasks.find(t => t.id === id)!;
  S().updateTask(id, { time: { ...cur.time, scheduleDuration: days } });
  const r = S().addResource({ name: 'Metselaars', type: 'CREW', description: '', maxUnits: 2 });
  S().assignResource(id, r, units, curve);
  S().runCPM();
  return { id, r };
};

console.log('-- uren-bij-voorlopen: een lopende taak die voorloopt houdt haar werk (#1568) --');
{
  S().newProject();
  S().setProject({ name: 'Voorlopen', startDate: '2026-09-14' });
  const id = S().addTask({ name: 'Metselwerk', parentId: null });
  const cur = S().tasks.find(t => t.id === id)!;
  S().updateTask(id, { time: { ...cur.time, scheduleDuration: 10 } });
  const r = S().addResource({ name: 'Metselaars', type: 'CREW', description: '', maxUnits: 2 });
  S().assignResource(id, r, 2);
  S().runCPM();
  near('vooraf: 10 dagen × 2 × 8 u', S().resourceLoadResult?.hours[r], 160);

  S().setStatusDate('2026-09-16');
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0.25);
  S().runCPM();
  eq('na F5: de taak loopt voor en eindigt eerder', S().tasks.find(x => x.id === id)?.time.earlyFinish, '2026-09-25T11:00');
  near('na F5: het werk blijft 160 u', S().resourceLoadResult?.hours[r], 160);
  const load = S().resourceLoadResult?.load[r] ?? {};
  const booked = Object.values(load).reduce((sum, u) => sum + u, 0) * 8;
  near('na F5: het histogram boekt 160 u', booked, 160);
  near('het gedane werk (40 u) staat op de twee dagen vóór de statusdatum', (load['2026-09-14'] + load['2026-09-15']) * 8, 40);
  near('het restwerk houdt 2 × 8 u per dag', load['2026-09-16'] * 8, 16);
}

console.log('-- een voorladende curve houdt haar restwerk en splitst gedaan en rest apart --');
{
  const { id, r } = setup(2, 'FRONT_LOADED', 1);
  S().setStatusDate('2026-09-17');
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0);
  S().runCPM();
  const load = S().resourceLoadResult?.load[r] ?? {};
  near('niets gedaan: het restwerk blijft 16 u', S().resourceLoadResult?.hours[r], 16);
  near('niets gedaan: het restwerk staat vanaf de statusdatum', hoursBetween(load, '2026-09-17', '2026-12-31'), 16);
}
{
  const { id, r } = setup(10, 'FRONT_LOADED');
  S().setStatusDate('2026-09-16');
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0.25);
  S().runCPM();
  const load = S().resourceLoadResult?.load[r] ?? {};
  near('25%: 40 u vóór de statusdatum', hoursBetween(load, '2026-09-01', '2026-09-15'), 40);
  near('25%: 120 u vanaf de statusdatum', hoursBetween(load, '2026-09-16', '2026-12-31'), 120);
}

console.log('-- wachten op een voorganger boekt geen werk in het wachten --');
const waitFor = (label: string, statusDate: string, profile?: 'p6'): void => {
  S().newProject();
  S().setProject({ name: 'Voorlopen', startDate: '2026-09-14' });
  const pred = S().addTask({ name: 'Fundering', parentId: null });
  S().updateTask(pred, { time: { ...S().tasks.find(t => t.id === pred)!.time, scheduleDuration: 6 } });
  const id = S().addTask({ name: 'Metselwerk', parentId: null });
  S().updateTask(id, { time: { ...S().tasks.find(t => t.id === id)!.time, scheduleDuration: 10 } });
  S().addSequence({ predecessorId: pred, successorId: id, type: 'FINISH_START', lagDays: 0 });
  const r = S().addResource({ name: 'Metselaars', type: 'CREW', description: '', maxUnits: 2 });
  S().assignResource(id, r, 2);
  if (profile) {
    S().applySchedulingSettings({ profile: { id: profile, baseId: profile, name: '', overrides: {} }, options: S().project.schedulingOptions });
  }
  S().runCPM();
  S().setStatusDate(statusDate);
  S().setActualStart(pred, '2026-09-14');
  S().setTaskProgress(pred, 2 / 6);
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0.75);
  S().runCPM();
  const load = S().resourceLoadResult?.load[r] ?? {};
  near(`${label}: het werk blijft 160 u`, S().resourceLoadResult?.hours[r], 160);
  near(`${label}: het gedane werk (120 u) staat vóór de statusdatum`, hoursBetween(load, '2026-09-01', '2026-09-15'), 120);
  near(`${label}: geen werk terwijl de voorganger loopt`, hoursBetween(load, '2026-09-16', '2026-09-21'), 0);
  near(`${label}: het restwerk (40 u) staat vanaf de hervatting`, hoursBetween(load, '2026-09-22', '2026-12-31'), 40);
  const report = computeHistogramReport({
    tasks: S().tasks, sequences: S().sequences, assignments: S().assignments, resources: S().resources,
    calendar: S().calendar, calendars: S().calendars, cpmResult: S().cpmResult, bucket: 'dag',
    schedulingOptions: effectiveSchedulingOptions(S().project), statusDate: S().project.statusDate,
  });
  const buckets = Object.fromEntries((report.resources.find(x => x.resourceId === r)?.buckets ?? []).map(b => [b.start.slice(0, 10), b.load]));
  near(`${label}: het histogramrapport zet 120 u gedaan werk vóór de statusdatum`, hoursBetween(buckets, '2026-09-01', '2026-09-15'), 120);
  near(`${label}: het histogramrapport laat het wachten leeg`, hoursBetween(buckets, '2026-09-16', '2026-09-21'), 0);
  near(`${label}: het histogramrapport zet 40 u restwerk vanaf de hervatting`, hoursBetween(buckets, '2026-09-22', '2026-12-31'), 40);
};
waitFor('wachten', '2026-09-16');
waitFor('wachten met P6', '2026-09-16', 'p6');
waitFor('wachten met statustijd 07:00', '2026-09-16T07:00');

console.log('-- begonnen op de statusdatum: het gedane werk blijft staan --');
{
  const { id, r } = setup(10);
  S().setStatusDate('2026-09-16');
  S().setActualStart(id, '2026-09-16');
  S().setTaskProgress(id, 0.25);
  S().runCPM();
  const load = S().resourceLoadResult?.load[r] ?? {};
  near('zelfde dag: het werk blijft 160 u', S().resourceLoadResult?.hours[r], 160);
  near('zelfde dag: het histogram boekt 160 u', hoursBetween(load, '2026-09-01', '2026-12-31'), 160);
}

console.log('-- een handmatige taak houdt de last van haar vaste periode --');
{
  const { id, r } = setup(10);
  S().setTasksManuallyScheduled([id], true);
  const cur = S().tasks.find(t => t.id === id)!;
  S().updateTask(id, { time: { ...cur.time, scheduleFinish: '2026-09-28T17:00' } });
  S().runCPM();
  const before = S().resourceLoadResult?.hours[r];
  S().setStatusDate('2026-09-16');
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0.25);
  S().runCPM();
  near('handmatig: de voortgang verandert de uren niet', S().resourceLoadResult?.hours[r], before ?? -1);
}

console.log('-- het contourvenster verdeelt het bestaande totaal --');
{
  const { id, r } = setup(10);
  S().setStatusDate('2026-09-16');
  S().setActualStart(id, '2026-09-14');
  S().setTaskProgress(id, 0.25);
  S().runCPM();
  const task = S().tasks.find(t => t.id === id)!;
  const assignment = S().assignments.find(a => a.taskId === id && a.resourceId === r)!;
  const engine = new CalendarEngine(S().calendar);
  const model = contourDayModel(task, assignment, null, engine, effectiveSchedulingOptions(S().project));
  near('contourvenster: de plaatsing blijft 9,5 dagen', model.shares.reduce((sum, share) => sum + share, 0), 9.5);
  near('contourvenster: van de 160 uur is 40 uur gedaan', model.actualMinutes.reduce((sum, m) => sum + m, 0) / 60, 40);
  near('contourvenster: de overige 120 uur zijn bewerkbaar',
    remainingMinutesOfRates(model.remainingRates, model.shares, model.mpd) / 60, 120);
}

finish('uren-bij-voorlopen');
