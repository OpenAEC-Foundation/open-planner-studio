import { createCheckKit } from './checkKit';
import { installDOMParser } from './xmldom-shim';
import { SUBSET_FIXTURES, anchors, assignment, assignments, snapshotMspdi, timephased, wrap } from './mspdiHandmatigFixtures';

installDOMParser();
const { eq, finish } = createCheckKit();

const task = (name: string, start: string, finish: string, duration: string, extra = '') =>
  `<Task><UID>1</UID><ID>1</ID><Name>${name}</Name>
  <OutlineLevel>1</OutlineLevel><Start>${start}</Start><Finish>${finish}</Finish>
  <Duration>${duration}</Duration>${extra}</Task>`;

const STARTED_AFTERNOON = wrap(
  task('Middag gestart', '2026-03-02T13:00:00', '2026-03-03T16:00:00', 'PT11H0M0S',
    '<ActualStart>2026-03-02T13:00:00</ActualStart><PercentComplete>27</PercentComplete>'),
  assignments(assignment(1, 1, 'PT3H0M0S', 'PT8H0M0S',
    `${timephased(2, '2026-03-02', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`)),
  '2026-03-02T16:00:00',
);

const SPLIT_AFTERNOON = wrap(
  task('Middag met onderbreking', '2026-03-09T13:00:00', '2026-03-11T16:00:00', 'PT11H0M0S',
    anchors('2026-03-09T13:00:00', '2026-03-11T16:00:00')),
  assignments(assignment(1, 1, 'PT0H0M0S', 'PT11H0M0S',
    `${timephased(1, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-11')}`)),
);

async function main(): Promise<void> {
  const started = await snapshotMspdi(STARTED_AFTERNOON);
  eq('1a gestart om 13:00: de export houdt het werk op de dagen uit het bestand', started.exported, [[
    ['2026-03-02T13:00:00', '2026-03-02T16:00:00', 'actual', 'PT3H0M0S'],
    ['2026-03-03T07:00:00', '2026-03-03T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('1b heropend: dezelfde perioden', started.reopened['Middag gestart'], started.read['Middag gestart'].contour);
  eq('1c belasting op de dagen uit het bestand', started.load, { '2026-03-02': 3, '2026-03-03': 8 });

  const manual = await snapshotMspdi(SUBSET_FIXTURES.afternoon);
  eq('2a handmatig om 13:00: de export houdt het werk op de dagen uit het bestand', manual.exported, [[
    ['2026-03-09T13:00:00', '2026-03-09T16:00:00', 'remaining', 'PT3H0M0S'],
    ['2026-03-10T07:00:00', '2026-03-10T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('2b heropend: dezelfde perioden', manual.reopened.Middag, manual.read.Middag.contour);

  const split = await snapshotMspdi(SPLIT_AFTERNOON);
  eq('3a onderbreking na een middagstart: geen werk op de dag ertussen', split.exported, [[
    ['2026-03-09T13:00:00', '2026-03-09T16:00:00', 'remaining', 'PT3H0M0S'],
    ['2026-03-11T07:00:00', '2026-03-11T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('3b heropend: dezelfde perioden', split.reopened['Middag met onderbreking'], split.read['Middag met onderbreking'].contour);

  finish('mspdi-middagstart');
}

void main();
