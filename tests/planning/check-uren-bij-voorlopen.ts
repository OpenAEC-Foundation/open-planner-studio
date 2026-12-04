import { useAppStore } from '@/state/appStore';
import { createCheckKit } from './checkKit';

const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();

const near = (label: string, got: number | undefined, want: number): void =>
  eq(label, got === undefined ? got : Math.round(got * 1000) / 1000, want);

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

finish('uren-bij-voorlopen');
