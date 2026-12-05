import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';
import { assignment, assignments, snapshotMspdi, task, timephased, wrap } from './mspdiHandmatigFixtures';

installDOMParser();
const { eq, finish } = createCheckKit();

async function main(): Promise<void> {
  const xml = wrap(
    task(1, 'Middagstart', '2026-03-09T13:00:00', '2026-03-10T16:00:00',
      '<ActualStart>2026-03-09T13:00:00</ActualStart><PercentComplete>27</PercentComplete>'),
    assignments(assignment(1, 1, 'PT3H0M0S', 'PT8H0M0S',
      `${timephased(2, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-10')}`)),
    '2026-03-09T16:00:00',
  );
  const snap = await snapshotMspdi(xml);
  const perDay = (rows: readonly (readonly [string, string, string, string])[]) =>
    rows.map(([start, , kind, value]) => [start.slice(0, 10), kind, value]);
  eq('export: 3 uur gedaan op 9 maart en 8 uur restwerk op 10 maart', perDay(snap.exported[0] ?? []), [
    ['2026-03-09', 'actual', 'PT3H0M0S'],
    ['2026-03-10', 'remaining', 'PT8H0M0S'],
  ]);
  eq('heropend: dezelfde verdeling als bij het eerste openen', snap.reopened.Middagstart, snap.read.Middagstart.contour);
  finish('check-mspdi-middagstart');
}

void main();
