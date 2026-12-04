import { useAppStore } from '@/state/appStore';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { detectXerExportLoss } from '@/services/xerExportLoss';
import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';
import { FALLBACK_FIXTURES, SUBSET_FIXTURES, snapshotMspdi } from './mspdiHandmatigFixtures';
import base from './mspdiHandmatigBase.json';

installDOMParser();
const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();
const frozenFallback = base.fallback as Record<string, unknown>;
const frozenSubset = base.subset as Record<string, { read: unknown; opened: unknown }>;

const manualFlags = (xml: string) => readMSPDI(xml).tasks.map(t => [t.name, t.manuallyScheduled === true]);
const lossInput = () => ({
  sourceArchive: null, importMetadata: null, project: S().project, tasks: S().tasks, sequences: S().sequences,
  assignments: S().assignments, calendar: S().calendar, resourceCalendars: S().calendars,
  activityCodeTypes: [], customFieldDefs: [], baselines: [], activeBaselineId: null,
});
const exportLoss = (format: 'mspdi' | 'csv' = 'mspdi') =>
  detectXerExportLoss(format, lossInput()).flatMap(w => w.categories).includes('manual-scheduling');
const exportNow = () => writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments, S().calendars);

async function main(): Promise<void> {
  for (const [name, xml] of Object.entries(FALLBACK_FIXTURES)) {
    eq(`1 ${name}: lezen, openen, vastgelegde datums, F5, belasting, export en heropenen zijn die van main`,
      await snapshotMspdi(xml), frozenFallback[name]);
    eq(`1 ${name}: geen taak handmatig`, manualFlags(xml).filter(([, manual]) => manual), []);
  }
  eq('1 elke terugvaltaak telt in het verslag',
    Object.fromEntries(Object.entries(FALLBACK_FIXTURES).map(([name, xml]) => [name, readMSPDI(xml).msProjectReport?.manualTasks])),
    {
      automatic: undefined, started: 1, workBeforeAnchor: 1, morningBeforeAfternoonAnchor: 1, incompleteAnchors: 6,
      anchorsDifferFromSaved: 1, earlyDatesDiffer: 1,
    });
  const reviewCase = frozenFallback.anchorsDifferFromSaved as { opened: unknown; recorded: unknown };
  eq('1 anker wijkt af van de opgeslagen datums: opent op 9-10 maart en ziet het verschil, zoals main',
    [reviewCase.opened, reviewCase.recorded],
    [{ 'Anker later': ['2026-03-09T07:00', '2026-03-10T16:00'] }, { asRecorded: true, shifted: ['Anker later'] }]);

  for (const [name, xml] of Object.entries(SUBSET_FIXTURES)) {
    const snap = await snapshotMspdi(xml);
    eq(`2 ${name}: lezen en openen zijn die van main`, { read: snap.read, opened: snap.opened }, frozenSubset[name]);
  }

  const unstarted = await snapshotMspdi(SUBSET_FIXTURES.unstarted);
  eq('3a onbegonnen handmatige taak: handmatig', manualFlags(SUBSET_FIXTURES.unstarted), [['Onbegonnen', true]]);
  eq('3b F5 houdt de opgeslagen datums, ook met een latere statusdatum',
    unstarted.calculated.Onbegonnen, ['2026-03-12T07:00', '2026-03-13T16:00']);
  eq('3c geen verschil met de vastgelegde datums', unstarted.recorded, { asRecorded: false, shifted: [] });
  eq('3d de belasting staat op de dagen uit het bestand', unstarted.load, { '2026-03-12': 8, '2026-03-13': 8 });
  eq('3e de export schrijft dezelfde perioden', unstarted.exported, [[
    ['2026-03-12T07:00:00', '2026-03-12T16:00:00', 'remaining', 'PT8H0M0S'],
    ['2026-03-13T07:00:00', '2026-03-13T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('3f heropend: dezelfde perioden', unstarted.reopened.Onbegonnen, unstarted.read.Onbegonnen.contour);
  eq('3g geen verslag', readMSPDI(SUBSET_FIXTURES.unstarted).msProjectReport, undefined);
  const written = exportNow();
  eq('3h de export schrijft <Manual> en het ankerpaar',
    [written.includes('<Manual>1</Manual>'), written.includes('<ManualStart>2026-03-12T07:00:00</ManualStart>'),
      written.includes('<ManualFinish>2026-03-13T16:00:00</ManualFinish>')], [true, true, true]);
  eq('3i heropend: handmatig', manualFlags(written), [['Onbegonnen', true]]);
  eq('3j de exportbelofte dekt de taak: geen verlies', exportLoss(), false);
  eq('3k csv belooft geen handmatige planning', exportLoss('csv'), true);

  useAppStore.setState(state => {
    state.tasks[0].time.scheduleStart = '2026-03-16T07:00';
    state.tasks[0].time.scheduleFinish = '2026-03-17T16:00';
  });
  eq('4a anker verzet zonder F5: verlies gemeld', exportLoss(), true);
  eq('4b en inderdaad: heropend niet meer handmatig', manualFlags(exportNow()), [['Onbegonnen', false]]);
  S().runCPM();
  eq('4c na F5 vallen anker en rekendatums samen: geen verlies', exportLoss(), false);
  eq('4d heropend: handmatig', manualFlags(exportNow()), [['Onbegonnen', true]]);
  useAppStore.setState(state => { state.tasks[0].time.actualStart = '2026-03-16T07:00'; });
  eq('4e gestart: verlies gemeld', exportLoss(), true);
  eq('4f en inderdaad: heropend automatisch, met de melding', (() => {
    const back = readMSPDI(exportNow());
    return [back.tasks[0]?.manuallyScheduled, back.msProjectReport?.manualTasks];
  })(), [undefined, 1]);

  const afternoon = await snapshotMspdi(SUBSET_FIXTURES.afternoon);
  eq('5a middaganker: handmatig gelezen', manualFlags(SUBSET_FIXTURES.afternoon), [['Middag', true]]);
  eq('5b middaganker: belasting op de dagen uit het bestand', afternoon.load, { '2026-03-09': 3, '2026-03-10': 8 });
  eq('5c middaganker: geen verlies en heropend handmatig op het anker',
    [exportLoss(), readMSPDI(exportNow()).tasks.map(t => [t.manuallyScheduled, t.time.scheduleStart])],
    [false, [[true, '2026-03-09T13:00']]]);

  const plain = readMSPDI(SUBSET_FIXTURES.withoutWork);
  eq('6a zonder werk: handmatig, met tekst ook, <Manual>0 niet', manualFlags(SUBSET_FIXTURES.withoutWork),
    [['Zonder werk', true], ['Met tekst', true], ['Automatisch met anker', false]]);
  eq('6b getypte tekst bij een gevolgde handmatige taak: in het verslag',
    [plain.msProjectReport?.manualScheduleTexts, plain.msProjectReport?.manualTasks], [1, 0]);

  finish('mspdi-handmatig');
}

void main();
