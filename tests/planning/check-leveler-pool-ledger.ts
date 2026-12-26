import { levelResources, type LevelingPoolLedger } from '@/engine/scheduler/ResourceLeveler';
import type { WorkCalendar } from '@/types/calendar';
import { legacyCpmOptions } from './legacySolveOptions';
import { task, res, assign, stubCpmResult } from './resourceLevelingFixture';
import { createCheckKit } from './checkKit';

const { eq, ok, finish } = createCheckKit();

const PROJECT_CAL: WorkCalendar = {
  id: 'cal-project-leveler-pool', name: 'project', description: '', workDays: [1, 2, 3, 4, 5],
  workStartHour: 8, workEndHour: 16, hoursPerDay: 8, holidays: [],
};

function makeLedger(
  residualPerDay: number,
  poolOf: Record<string, string>,
  horizonIso: string | null = null,
): LevelingPoolLedger & { bookedOn(poolItemId: string, iso: string): number } {
  const booked: Record<string, Record<string, number>> = {};
  return {
    poolItemOf(resourceId: string): string | null {
      return poolOf[resourceId] ?? null;
    },
    residualOn(poolItemId: string, iso: string): number {
      const b = booked[poolItemId]?.[iso] ?? 0;
      return Math.max(0, residualPerDay - b);
    },
    book(poolItemId: string, iso: string, units: number): void {
      if (!booked[poolItemId]) booked[poolItemId] = {};
      booked[poolItemId][iso] = (booked[poolItemId][iso] ?? 0) + units;
    },
    horizonIso,
    bookedOn(poolItemId: string, iso: string): number {
      return booked[poolItemId]?.[iso] ?? 0;
    },
  };
}

console.log('-- leveler-pool-ledger: pool blokkeert waar het project ruimte heeft (geval 1) --');
{
  const taskA = task('a1', '2026-06-01', '2026-06-01', 1, { priority: 500 });
  const resourceR = res('r-pool1', 5);
  const assignments = [assign('a1-r', 'a1', 'r-pool1', 2)];
  const cpmResult = stubCpmResult('2026-06-01');
  const ledger = makeLedger(1, { 'r-pool1': 'P' });

  const r1 = levelResources(
    [taskA], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, poolLedger: ledger }, legacyCpmOptions(),
  );
  eq('pool blokkeert waar het project ruimte heeft: geen delay', r1.delays['a1'], undefined);
  ok('geen slot binnen de horizon', (r1.unresolved['a1']?.length ?? 0) > 0);
  eq('reden: restcapaciteit vol', r1.unresolvedReasons['a1'], 'RESIDUAL_FULL');
}

console.log('-- leveler-pool-ledger: projectinzet blokkeert (geval 2) --');
{
  const taskA = task('a2', '2026-06-01', '2026-06-01', 1, { priority: 900 });
  const taskB = task('b2', '2026-06-01', '2026-06-01', 1, { priority: 100, deadline: '2026-06-01' });
  const resourceR = res('r-pool2', 1);
  const assignments = [assign('a2-r', 'a2', 'r-pool2', 1), assign('b2-r', 'b2', 'r-pool2', 1)];
  const cpmResult = stubCpmResult('2026-06-01');
  const ledger = makeLedger(99, { 'r-pool2': 'P' });

  const r2 = levelResources(
    [taskA, taskB], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: true, poolLedger: ledger }, legacyCpmOptions(),
  );
  ok('B blijft onopgelost (geen ruimte om te wijken, float 0)', (r2.unresolved['b2']?.length ?? 0) > 0);
  eq('projectinzet blokkeert ⇒ gewone capaciteitsreden', r2.unresolvedReasons['b2'], 'INSUFFICIENT_CAPACITY');
}

console.log('-- leveler-pool-ledger: gedeeld grootboek, geen dubbeltelling (geval 3) --');
{
  const taskA = task('a3', '2026-06-01', '2026-06-01', 1, { priority: 900 });
  const taskB = task('b3', '2026-06-01', '2026-06-01', 1, { priority: 100 });
  const resourceR1 = res('r1-pool3', 10);
  const resourceR2 = res('r2-pool3', 10);
  const assignments = [assign('a3-r', 'a3', 'r1-pool3', 1), assign('b3-r', 'b3', 'r2-pool3', 1)];
  const cpmResult = stubCpmResult('2026-06-01');
  const ledger = makeLedger(1, { 'r1-pool3': 'P', 'r2-pool3': 'P' });

  const r3 = levelResources(
    [taskA, taskB], [], [resourceR1, resourceR2], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, poolLedger: ledger }, legacyCpmOptions(),
  );
  eq('A plaatst zonder delay (eerste in de rangorde, poolrest nog vol)', r3.delays['a3'], undefined);
  eq('gedeeld grootboek: geen dubbeltelling — B wijkt één dag', r3.delays['b3'], 1);
}

console.log('-- leveler-pool-ledger: geen boeking voor een niet-plaatsbare taak (geval 4) --');
{
  const taskA = task('a4', '2026-06-01', '2026-06-01', 1, { priority: 900 });
  const taskB = task('b4', '2026-06-01', '2026-06-01', 1, { priority: 100 });
  const resourceR = res('r-pool4', 10);
  const assignments = [assign('a4-r', 'a4', 'r-pool4', 1), assign('b4-r', 'b4', 'r-pool4', 5)];
  const cpmResult = stubCpmResult('2026-06-01');
  const ledger = makeLedger(1, { 'r-pool4': 'P' });

  const r4 = levelResources(
    [taskA, taskB], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, poolLedger: ledger }, legacyCpmOptions(),
  );
  eq('A plaatst zonder delay (past binnen het restprofiel)', r4.delays['a4'], undefined);
  ok('B blijft onopgelost (5/dag past nooit binnen restprofiel 1/dag)', (r4.unresolved['b4']?.length ?? 0) > 0);
  eq('geen boeking voor een niet-plaatsbare taak', ledger.bookedOn('P', '2026-06-01'), 1);
  ok('en dus geen negatief restprofiel', ledger.residualOn('P', '2026-06-01') >= 0);
}

finish('leveler-pool-ledger');
