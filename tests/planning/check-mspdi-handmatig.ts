import { useAppStore } from '@/state/appStore';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { detectXerExportLoss } from '@/services/xerExportLoss';
import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';
import {
  FALLBACK_FIXTURES, anchors, assignment, assignments, snapshotMspdi, task, timephased, wrap,
} from './mspdiHandmatigFixtures';
import base from './mspdiHandmatigBase.json';

installDOMParser();
const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();
const frozen = base.fixtures as Record<string, unknown>;

const UNSTARTED = wrap(
  task(1, 'Anker later', '2026-03-09T07:00:00', '2026-03-10T16:00:00', anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')),
  assignments(assignment(1, 1, 'PT0H0M0S', 'PT16H0M0S', `${timephased(1, '2026-03-12')}${timephased(1, '2026-03-13')}`)),
);
const AFTERNOON = wrap(
  task(1, 'Middag', '2026-03-09T13:00:00', '2026-03-10T16:00:00', anchors('2026-03-09T13:00:00', '2026-03-10T16:00:00')),
  assignments(assignment(1, 1, 'PT0H0M0S', 'PT11H0M0S',
    `${timephased(1, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-10')}`)),
);
const WITHOUT_WORK = wrap([
  task(1, 'Zonder werk', '2026-03-09T07:00:00', '2026-03-10T16:00:00', anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')),
  task(2, 'Met tekst', '2026-03-09T07:00:00', '2026-03-10T16:00:00',
    `${anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')}<StartText>Na de vergunning</StartText>`),
  task(3, 'Automatisch met anker', '2026-03-09T07:00:00', '2026-03-10T16:00:00',
    '<Manual>0</Manual><ManualStart>2026-03-12T07:00:00</ManualStart><ManualFinish>2026-03-13T16:00:00</ManualFinish>'),
].join('\n'));

const manualFlags = (xml: string) => readMSPDI(xml).tasks.map(t => [t.name, t.manuallyScheduled === true]);
const exportLoss = () => detectXerExportLoss('mspdi', {
  sourceArchive: null, importMetadata: null, project: S().project, tasks: S().tasks, sequences: S().sequences,
  assignments: S().assignments, calendar: S().calendar, resourceCalendars: S().calendars,
  activityCodeTypes: [], customFieldDefs: [], baselines: [], activeBaselineId: null,
}).flatMap(w => w.categories).includes('manual-scheduling');
const exportNow = () => writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments, S().calendars);

async function main(): Promise<void> {
  for (const [name, xml] of Object.entries(FALLBACK_FIXTURES)) {
    eq(`1 ${name}: lezen, openen, F5, belasting, export en heropenen zijn die van main`, await snapshotMspdi(xml), frozen[name]);
    eq(`1 ${name}: geen taak handmatig`, manualFlags(xml).filter(([, manual]) => manual), []);
  }
  eq('1 gestart, werk vóór het anker, ochtendwerk: elk één taak in het verslag',
    ['started', 'workBeforeAnchor', 'morningBeforeAfternoonAnchor'].map(n => readMSPDI(FALLBACK_FIXTURES[n]).msProjectReport?.manualTasks),
    [1, 1, 1]);
  eq('1 onvolledige of ongeldige ankers: vijf taken in het verslag', readMSPDI(FALLBACK_FIXTURES.incompleteAnchors).msProjectReport?.manualTasks, 5);
  eq('1 automatische taak: geen verslag', readMSPDI(FALLBACK_FIXTURES.automatic).msProjectReport, undefined);

  const unstarted = await snapshotMspdi(UNSTARTED);
  eq('2a onbegonnen handmatige taak: het ankerpaar wordt de planning',
    unstarted.read['Anker later'], {
      start: '2026-03-12T07:00', finish: '2026-03-13T16:00',
      contour: [[0, 540, 'remaining', 480], [540, 540, 'remaining', 480]],
    });
  eq('2b openen toont het anker, niet <Start>', unstarted.opened['Anker later'], ['2026-03-12T07:00', '2026-03-13T16:00']);
  eq('2c F5 houdt het anker, ook met een latere statusdatum', unstarted.calculated['Anker later'], ['2026-03-12T07:00', '2026-03-13T16:00']);
  eq('2d de belasting staat op de dagen uit het bestand', unstarted.load, { '2026-03-12': 8, '2026-03-13': 8 });
  eq('2e de export schrijft dezelfde perioden', unstarted.exported, [[
    ['2026-03-12T07:00:00', '2026-03-12T16:00:00', 'remaining', 'PT8H0M0S'],
    ['2026-03-13T07:00:00', '2026-03-13T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('2f heropend: dezelfde perioden', unstarted.reopened['Anker later'], unstarted.read['Anker later'].contour);
  eq('2g geen verslag', readMSPDI(UNSTARTED).msProjectReport, undefined);
  const written = exportNow();
  eq('2h de export schrijft <Manual> en het ankerpaar',
    [written.includes('<Manual>1</Manual>'), written.includes('<ManualStart>2026-03-12T07:00:00</ManualStart>'),
      written.includes('<ManualFinish>2026-03-13T16:00:00</ManualFinish>')], [true, true, true]);
  eq('2i heropend: handmatig', manualFlags(written), [['Anker later', true]]);
  eq('2j de exportbelofte dekt de taak: geen verlies', exportLoss(), false);
  eq('2k csv belooft geen handmatige planning', detectXerExportLoss('csv', {
    sourceArchive: null, importMetadata: null, project: S().project, tasks: S().tasks, sequences: [], assignments: S().assignments,
    calendar: S().calendar, resourceCalendars: S().calendars, activityCodeTypes: [], customFieldDefs: [], baselines: [], activeBaselineId: null,
  }).flatMap(w => w.categories).includes('manual-scheduling'), true);

  useAppStore.setState(state => {
    state.tasks[0].time.scheduleStart = '2026-03-16T07:00';
    state.tasks[0].time.scheduleFinish = '2026-03-17T16:00';
  });
  eq('3a anker verzet zonder F5, met urenverdeling: verlies gemeld', exportLoss(), true);
  eq('3b en inderdaad: heropend niet meer handmatig', manualFlags(exportNow()), [['Anker later', false]]);
  S().runCPM();
  eq('3c na F5 telt het nieuwe anker: geen verlies', exportLoss(), false);
  eq('3d heropend: handmatig', manualFlags(exportNow()), [['Anker later', true]]);
  useAppStore.setState(state => { state.tasks[0].time.actualStart = '2026-03-16T07:00'; });
  eq('3e gestart: verlies gemeld', exportLoss(), true);
  eq('3f en inderdaad: heropend automatisch, met de melding', (() => {
    const back = readMSPDI(exportNow());
    return [back.tasks[0]?.manuallyScheduled, back.msProjectReport?.manualTasks];
  })(), [undefined, 1]);

  const afternoon = await snapshotMspdi(AFTERNOON);
  eq('4a middaganker: handmatig gelezen', manualFlags(AFTERNOON), [['Middag', true]]);
  eq('4b middaganker: belasting op de dagen uit het bestand', afternoon.load, { '2026-03-09': 3, '2026-03-10': 8 });
  eq('4c middaganker: geen verlies en heropend handmatig op het anker',
    [exportLoss(), readMSPDI(exportNow()).tasks.map(t => [t.manuallyScheduled, t.time.scheduleStart])],
    [false, [[true, '2026-03-09T13:00']]]);

  const plain = readMSPDI(WITHOUT_WORK);
  eq('5a zonder werk: handmatig, met tekst ook, <Manual>0 niet', manualFlags(WITHOUT_WORK),
    [['Zonder werk', true], ['Met tekst', true], ['Automatisch met anker', false]]);
  eq('5b <Manual>0: het ankerpaar telt niet', plain.tasks[2]?.time.scheduleStart, '2026-03-09T07:00');
  eq('5c getypte tekst bij een gevolgde handmatige taak: in het verslag',
    [plain.msProjectReport?.manualScheduleTexts, plain.msProjectReport?.manualTasks], [1, 0]);

  finish('mspdi-handmatig');
}

void main();
