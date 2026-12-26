import { levelResources } from '@/engine/scheduler/ResourceLeveler';
import type { WorkCalendar } from '@/types/calendar';
import { legacyCpmOptions } from './legacySolveOptions';
import { task, res, assign, stubCpmResult } from './resourceLevelingFixture';
import { createCheckKit } from './checkKit';

const { eq, ok, finish } = createCheckKit();

const PROJECT_CAL: WorkCalendar = {
  id: 'cal-project-leveler-ceiling', name: 'project', description: '', workDays: [1, 2, 3, 4, 5],
  workStartHour: 8, workEndHour: 16, hoursPerDay: 8, holidays: [],
};

console.log('-- leveler-ceiling: plafond 0 gedraagt zich als constrainToFloat (geval 1) --');
{
  const taskX = task('x', '2026-06-01', '2026-06-01', 1, { priority: 900 });
  const taskY = task('y', '2026-06-01', '2026-06-01', 1, { priority: 100 });
  const taskZ = task('z', '2026-06-01', '2026-06-05', 5, { priority: 500 });
  const resourceR = res('r-ceiling1', 1);
  const assignments = [assign('x-r', 'x', 'r-ceiling1', 1), assign('y-r', 'y', 'r-ceiling1', 1)];
  const cpmResult = stubCpmResult('2026-06-05');

  const rCeiling0 = levelResources(
    [taskX, taskY, taskZ], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, overrunCeilingDays: 0 }, legacyCpmOptions(),
  );
  const rConstrainFloat = levelResources(
    [taskX, taskY, taskZ], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: true }, legacyCpmOptions(),
  );

  ok('vooronderstelling: Y verschuift daadwerkelijk (geen triviale no-op)', rCeiling0.delays['y'] === 1);
  ok('vooronderstelling: geen onopgelost conflict (anders test dit geval de reden-taxonomie, niet de plaatsing)',
    Object.keys(rCeiling0.unresolved).length === 0);
  eq('plafond 0 gedraagt zich als constrainToFloat', JSON.stringify(rCeiling0), JSON.stringify(rConstrainFloat));
}

console.log('-- leveler-ceiling: plafond N laat precies N werkdagen uitloop toe (geval 2) --');
{
  const taskA = task('a2', '2026-06-01', '2026-06-03', 3, { priority: 900 });
  const taskB = task('b2', '2026-06-01', '2026-06-01', 1, { priority: 100, deadline: '2026-06-01' });
  const resourceR = res('r-ceiling2', 1);
  const assignments = [assign('a2-r', 'a2', 'r-ceiling2', 1), assign('b2-r', 'b2', 'r-ceiling2', 1)];
  const cpmResult = stubCpmResult('2026-06-03');

  const r2 = levelResources(
    [taskA, taskB], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, overrunCeilingDays: 2 }, legacyCpmOptions(),
  );
  ok('plafond 2 ⇒ B onopgelost', (r2.unresolved['b2']?.length ?? 0) > 0);
  eq('plafond 2 ⇒ reden CEILING_TOO_TIGHT', r2.unresolvedReasons['b2'], 'CEILING_TOO_TIGHT');

  const r3 = levelResources(
    [taskA, taskB], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, overrunCeilingDays: 3 }, legacyCpmOptions(),
  );
  eq('plafond 3 ⇒ B past precies (delay 3)', r3.delays['b2'], 3);
  ok('plafond 3 ⇒ geen onopgelost conflict', Object.keys(r3.unresolved).length === 0);
}

console.log('-- leveler-ceiling: onbereikbaar plafond door een deadline (geval 3) --');
{
  const taskD = task('d3', '2026-06-01', '2026-06-01', 1, { priority: 900 });
  const taskC = task('c3', '2026-06-01', '2026-06-01', 1, { priority: 100, deadline: '2026-04-01' });
  const resourceR = res('r-ceiling3', 1);
  const assignments = [assign('d3-r', 'd3', 'r-ceiling3', 1), assign('c3-r', 'c3', 'r-ceiling3', 1)];
  const cpmResult = stubCpmResult('2026-06-01');

  const r4 = levelResources(
    [taskD, taskC], [], [resourceR], assignments, PROJECT_CAL, [], cpmResult,
    { constrainToFloat: false, overrunCeilingDays: 5 }, legacyCpmOptions(),
  );
  eq('D (hoogste prioriteit) plaatst op haar eigen PF, geen delay', r4.delays['d3'], undefined);
  eq('onbereikbaar plafond door constraint ⇒ eigen reden', r4.unresolvedReasons['c3'], 'CEILING_UNREACHABLE');
}

finish('leveler-ceiling');
