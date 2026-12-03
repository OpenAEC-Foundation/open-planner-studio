import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import type { ImportResult, OpenedImport } from '@/services/importTypes';
import type { Task } from '@/types/task';
import { activeImportResult, isMultiDocumentImport } from '@/services/importTypes';
import { msProjectImportNotice } from '@/state/msProjectImportNotice';
import i18next from 'i18next';
import enCommon from '@/i18n/locales/en/common.json';
import nlCommon from '@/i18n/locales/nl/common.json';
import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';

installDOMParser();
const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();
const day = (iso: string | undefined) => iso?.slice(0, 10);

const wrap = (inner: string, statusDate = '', tail = '') => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Handmatig</Name><StartDate>2026-03-02T07:00:00</StartDate><MinutesPerDay>480</MinutesPerDay>
  ${statusDate ? `<StatusDate>${statusDate}</StatusDate>` : ''}
  <Tasks>${inner}</Tasks>${tail}
</Project>`;

const MANUAL_ANCHORS = '<ManualStart>2026-03-09T07:00:00</ManualStart><ManualFinish>2026-03-10T16:00:00</ManualFinish>';

const timephased = (type: 1 | 2, date: string, from = '07:00', to = '16:00', value = 'PT8H0M0S') => `<TimephasedData><Type>${type}</Type><UID>1</UID>
  <Start>${date}T${from}:00</Start><Finish>${date}T${to}:00</Finish><Unit>2</Unit><Value>${value}</Value></TimephasedData>`;

const WORK_ON_SOURCE_DATES = `<Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type></Resource></Resources>
<Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
  <Work>PT16H0M0S</Work><ActualWork>PT8H0M0S</ActualWork><RemainingWork>PT8H0M0S</RemainingWork><WorkContour>8</WorkContour>
  ${timephased(2, '2026-03-02')}${timephased(1, '2026-03-03')}</Assignment></Assignments>`;

const workAssignment = (work: string, actual: string, remaining: string, periods: string) =>
  `<Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type></Resource></Resources>
<Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
  <Work>${work}</Work><ActualWork>${actual}</ActualWork><RemainingWork>${remaining}</RemainingWork><WorkContour>8</WorkContour>
  ${periods}</Assignment></Assignments>`;
const MORNING_WORK = workAssignment('PT12H0M0S', 'PT4H0M0S', 'PT8H0M0S',
  `${timephased(2, '2026-03-02', '07:00', '12:00', 'PT4H0M0S')}${timephased(1, '2026-03-03')}`);
const withoutManual = (xml: string) => xml.replace(/<Manual>[^<]*<\/Manual>|<ManualStart>[^<]*<\/ManualStart>|<ManualFinish>[^<]*<\/ManualFinish>/g, '');
const timephasedSlots = (xml: string): [string, string, string, string][] =>
  [...xml.matchAll(/<TimephasedData>\s*<Type>(\d)<\/Type>[\s\S]*?<Start>([^<]*)<\/Start>\s*<Finish>([^<]*)<\/Finish>[\s\S]*?<Value>([^<]*)<\/Value>/g)]
    .filter(m => m[4] !== 'PT0H0M0S').map(m => [m[2], m[3], m[1] === '2' ? 'actual' : 'remaining', m[4]] as [string, string, string, string])
    .sort((a, b) => a[0].localeCompare(b[0]));
const timephasedPeriods = (xml: string): [string, string, string][] =>
  [...xml.matchAll(/<TimephasedData>\s*<Type>(\d)<\/Type>[\s\S]*?<Start>(\d{4}-\d{2}-\d{2})T[\s\S]*?<Value>([^<]*)<\/Value>/g)]
    .filter(m => m[3] !== 'PT0H0M0S').map(m => [m[2], m[1] === '2' ? 'actual' : 'remaining', m[3]] as [string, string, string])
    .sort((a, b) => a[0].localeCompare(b[0]));
const contourPeriods = (t: Task | undefined): [number, string, number][] =>
  (t?.timephasedContours ?? []).flatMap(c => c.periods).filter(p => p.workMinutes > 0)
    .map(p => [p.afterMinutes, p.kind, p.workMinutes] as [number, string, number]);
const taskElement = (xml: string, name: string): string =>
  xml.split('<Task>').find(part => part.includes(`<Name>${name}</Name>`)) ?? '';

const task = (uid: number, name: string, start: string, finish: string, extra = '') =>
  `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name>
  <OutlineLevel>1</OutlineLevel><Start>${start}</Start><Finish>${finish}</Finish>
  <Duration>PT16H0M0S</Duration>${extra}</Task>`;

const byName = (result: ImportResult, name: string) => result.tasks.find(t => t.name === name);
const live = (name: string) => S().tasks.find(t => t.name === name);
const openInApp = (parsed: OpenedImport) => {
  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
  S().runCPM();
};
const exportApp = (parsed: OpenedImport) => writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources,
  S().assignments, activeImportResult(parsed).resourceCalendars ?? [], [], null, []);
const loadOf = (resourceName: string) => {
  S().recomputeResourceLoad();
  const resource = S().resources.find(r => r.name === resourceName);
  const units = resource ? S().resourceLoadResult?.load[resource.id] ?? {} : {};
  return Object.fromEntries(Object.entries(units).map(([iso, u]) => [iso, Math.round(u * S().calendar.hoursPerDay * 100) / 100]));
};
const resultsOf = (parsed: OpenedImport) => isMultiDocumentImport(parsed) ? parsed.results : [parsed];
const clearNotices = () => { for (const n of [...S().ui.notifications]) S().dismissNotification(n.id); };
const ignoredLines = () => S().ui.notifications.filter(n => n.messageKey === 'notifications.msProjectImportLoss')
  .flatMap(n => n.detailLines ?? []).filter(l => l.messageKey === 'notifications.msProjectIgnoredManualDates')
  .map(l => l.params?.count);

interface RoundTrip {
  read: [number, string, number][];
  dates: (string | undefined)[];
  manual: boolean | undefined;
  loadAfterF5: Record<string, number>;
  exported: [string, string, string, string][];
  reopened: [number, string, number][];
  loadReopened: Record<string, number>;
  exportedAgain: [string, string, string, string][];
}

async function roundTrip(name: string, xml: string): Promise<{ notice: unknown[]; steps: RoundTrip }> {
  const parsed = await parseOpenedFile({ name: 'werk.xml', text: xml });
  const first = activeImportResult(parsed).tasks[0];
  clearNotices();
  openInApp(parsed);
  const notice = ignoredLines();
  const loadAfterF5 = loadOf('Timmerman');
  const exported = exportApp(parsed);
  const reopenedParsed = await parseOpenedFile({ name: 'werk-terug.xml', text: exported });
  const reopenedTask = activeImportResult(reopenedParsed).tasks.find(t => t.name === name);
  openInApp(reopenedParsed);
  return { notice, steps: {
    read: contourPeriods(first),
    dates: [first?.time.scheduleStart, first?.time.scheduleFinish, first?.time.actualStart],
    manual: first?.manuallyScheduled,
    loadAfterF5,
    exported: timephasedSlots(exported),
    reopened: contourPeriods(reopenedTask),
    loadReopened: loadOf('Timmerman'),
    exportedAgain: timephasedSlots(exportApp(reopenedParsed)),
  } };
}

const MAIN_CROSS_DAY = {
  read: [[0, 'actual', 480], [540, 'remaining', 480]],
  dates: ['2026-03-02T07:00', '2026-03-03T16:00', '2026-03-02T07:00'],
  manual: undefined,
  loadAfterF5: { '2026-03-02': 16 },
  exported: [['2026-03-02T07:00:00', 'actual', 'PT8H0M0S'], ['2026-03-03T07:00:00', 'remaining', 'PT8H0M0S']],
  reopened: [[0, 'actual', 480], [540, 'remaining', 480]],
  loadReopened: { '2026-03-02': 16 },
  exportedAgain: [['2026-03-02T07:00:00', 'actual', 'PT8H0M0S'], ['2026-03-03T07:00:00', 'remaining', 'PT8H0M0S']],
};
const MAIN_MORNING = {
  read: [[0, 'actual', 240], [540, 'remaining', 480]],
  dates: ['2026-03-02T07:00', '2026-03-03T16:00', '2026-03-02T07:00'],
  manual: undefined,
  loadAfterF5: { '2026-03-02': 4, '2026-03-03': 8 },
  exported: [['2026-03-02T07:00:00', 'actual', 'PT4H0M0S'], ['2026-03-03T07:00:00', 'remaining', 'PT8H0M0S']],
  reopened: [[0, 'actual', 240], [540, 'remaining', 480]],
  loadReopened: { '2026-03-02': 4, '2026-03-03': 8 },
  exportedAgain: [['2026-03-02T07:00:00', 'actual', 'PT4H0M0S'], ['2026-03-03T07:00:00', 'remaining', 'PT8H0M0S']],
};
const startKindWork = (steps: RoundTrip) => ({
  ...steps,
  exported: steps.exported.map(([start, , kind, value]) => [start, kind, value]),
  exportedAgain: steps.exportedAgain.map(([start, , kind, value]) => [start, kind, value]),
});

async function main(): Promise<void> {
  const read = readMSPDI(wrap([
    task(1, 'Handmatig', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>1</Manual>'),
    task(2, 'Handmatig met anker', '2026-03-04T07:00:00', '2026-03-05T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-09T07:00:00</ManualStart><ManualFinish>2026-03-10T16:00:00</ManualFinish>'),
    task(3, 'Automatisch', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>0</Manual>'),
    task(4, 'Zonder element', '2026-03-02T07:00:00', '2026-03-03T16:00:00'),
    task(5, 'Automatisch met anker', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<ManualStart>2026-03-09T07:00:00</ManualStart><ManualFinish>2026-03-10T16:00:00</ManualFinish>'),
  ].join('\n')));
  eq('1a <Manual>1 ⇒ handmatig', byName(read, 'Handmatig')?.manuallyScheduled, true);
  eq('1b handmatig zonder ankerpaar: <Start>/<Finish>',
    [day(byName(read, 'Handmatig')?.time.scheduleStart), day(byName(read, 'Handmatig')?.time.scheduleFinish)],
    ['2026-03-02', '2026-03-03']);
  eq('1c handmatig met ankerpaar: het ankerpaar wint',
    [day(byName(read, 'Handmatig met anker')?.time.scheduleStart), day(byName(read, 'Handmatig met anker')?.time.scheduleFinish)],
    ['2026-03-09', '2026-03-10']);
  eq('1d <Manual>0 ⇒ automatisch', byName(read, 'Automatisch')?.manuallyScheduled, undefined);
  eq('1e geen <Manual> ⇒ automatisch', byName(read, 'Zonder element')?.manuallyScheduled, undefined);
  eq('1f automatisch: het ankerpaar telt niet',
    day(byName(read, 'Automatisch met anker')?.time.scheduleStart), '2026-03-02');
  eq('1g geen importverslag voor <Manual>', read.msProjectReport, undefined);

  const parsed = await parseOpenedFile({ name: 'statusdatum.xml', text: wrap([
    task(1, 'Handmatig', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>1</Manual><PercentComplete>0</PercentComplete>'),
    task(2, 'Automatisch', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<PercentComplete>0</PercentComplete>'),
  ].join('\n'), '2026-03-16T07:00:00') });
  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
  S().runCPM();
  eq('2a handmatige taak na F5 nog handmatig', live('Handmatig')?.manuallyScheduled, true);
  eq('2b handmatige taak houdt haar datums', [day(live('Handmatig')?.time.earlyStart), day(live('Handmatig')?.time.earlyFinish)],
    ['2026-03-02', '2026-03-03']);
  eq('2c automatische tweeling schuift naar de statusdatum', (day(live('Automatisch')?.time.earlyStart) ?? '') >= '2026-03-16', true);

  const source = activeImportResult(parsed);
  const tasks = S().tasks.map(t => structuredClone(t));
  const started = tasks.find(t => t.name === 'Handmatig')!;
  started.time.actualStart = '2026-03-04T07:00:00';
  started.time.completion = 0.25;
  const written = writeMSPDI(S().project, S().calendar, tasks, S().sequences, S().resources, S().assignments,
    source.resourceCalendars ?? [], [], null, []);
  eq('3a de export schrijft <Manual>1 één keer', written.split('<Manual>1</Manual>').length - 1, 1);
  eq('3b een automatische taak krijgt geen <Manual>', written.includes('<Manual>0</Manual>'), false);
  const back = readMSPDI(written);
  eq('3c terug gelezen: handmatig', [byName(back, 'Handmatig')?.manuallyScheduled, byName(back, 'Automatisch')?.manuallyScheduled],
    [true, undefined]);
  eq('3d terug gelezen: het anker, niet de werkelijke start',
    [day(byName(back, 'Handmatig')?.time.scheduleStart), day(byName(back, 'Handmatig')?.time.scheduleFinish)],
    [day(started.time.scheduleStart), day(started.time.scheduleFinish)]);
  eq('3e terug gelezen: de werkelijke start blijft', day(byName(back, 'Handmatig')?.time.actualStart), '2026-03-04');

  const workXml = wrap(task(1, 'Gestart met werk', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual>${MANUAL_ANCHORS}<ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>50</PercentComplete>`), '', WORK_ON_SOURCE_DATES);
  const workRead = readMSPDI(workXml);
  const workTask = byName(workRead, 'Gestart met werk');
  eq('4a werk vóór het anker: de taak opent als op main, automatisch met <Start>/<Finish>',
    [workTask?.manuallyScheduled, day(workTask?.time.scheduleStart), day(workTask?.time.scheduleFinish), day(workTask?.time.actualStart)],
    [undefined, '2026-03-02', '2026-03-03', '2026-03-02']);
  eq('4b het importverslag telt de taak', workRead.msProjectReport?.manualDatesIgnored, 1);
  const { notice: crossDayNotice, steps: crossDay } = await roundTrip('Gestart met werk', workXml);
  eq('4c na openen één melding: de handmatige datums van 1 taak genegeerd', crossDayNotice, [1]);
  eq('4d elke stap gelijk aan main (datums, soort en werk vastgelegd op origin/main)', startKindWork(crossDay), MAIN_CROSS_DAY);
  eq('4e de urenverdeling blijft op 2 en 3 maart', crossDay.read, [[0, 'actual', 480], [540, 'remaining', 480]]);
  eq('4f na F5 en na opnieuw openen: dezelfde belasting', crossDay.loadReopened, crossDay.loadAfterF5);
  eq('4g de export schrijft elke periode op haar dag, met soort en werk', crossDay.exported.map(([start, , kind, value]) => [start.slice(0, 10), kind, value]),
    [['2026-03-02', 'actual', 'PT8H0M0S'], ['2026-03-03', 'remaining', 'PT8H0M0S']]);
  eq('4h opnieuw geopend en geëxporteerd: dezelfde perioden', [crossDay.reopened, crossDay.exportedAgain], [crossDay.read, crossDay.exported]);

  const morningXml = wrap(task(1, 'Ochtendwerk', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T13:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>
    <ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>33</PercentComplete>`), '', MORNING_WORK);
  const morningParsed = await parseOpenedFile({ name: 'ochtend.xml', text: morningXml });
  eq('4i werk om 07:00 vóór een anker om 13:00 op dezelfde dag telt ook', activeImportResult(morningParsed).msProjectReport?.manualDatesIgnored, 1);
  eq('4j de openingsmelding noemt het', msProjectImportNotice(resultsOf(morningParsed))?.detailLines
    ?.filter(l => l.messageKey === 'notifications.msProjectIgnoredManualDates').map(l => l.params?.count), [1]);
  const { notice: morningNotice, steps: morning } = await roundTrip('Ochtendwerk', morningXml);
  eq('4k na openen de melding, en elke stap gelijk aan main (datums, soort en werk vastgelegd op origin/main)',
    [morningNotice, startKindWork(morning)], [[1], MAIN_MORNING]);
  eq('4l de ochtendperiode van vier uur blijft bewaard, ook na export en opnieuw openen',
    [morning.exported.filter(([, , kind]) => kind === 'actual').map(([start, , , value]) => [start.slice(0, 10), value]),
      morning.exportedAgain.filter(([, , kind]) => kind === 'actual').map(([start, , , value]) => [start.slice(0, 10), value])],
    [[['2026-03-02', 'PT4H0M0S']], [['2026-03-02', 'PT4H0M0S']]]);
  eq('4m het resterende werk blijft acht uur', morning.exported.filter(([, , kind]) => kind === 'remaining')
    .reduce((sum, [, , , value]) => sum + Number(/PT(\d+)H/.exec(value)?.[1] ?? 0), 0), 8);

  const pairXml = wrap([
    task(1, 'Alleen ManualStart', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-09T07:00:00</ManualStart>'),
    task(2, 'ManualFinish NA', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-02T07:00:00</ManualStart><ManualFinish>NA</ManualFinish>'),
    task(3, 'Omgekeerd paar', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-10T07:00:00</ManualStart><ManualFinish>2026-03-09T16:00:00</ManualFinish>'),
    task(4, '30 februari', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-02-30T07:00:00</ManualStart><ManualFinish>2026-03-04T16:00:00</ManualFinish>'),
    task(5, 'Uur 25', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-02T07:00:00</ManualStart><ManualFinish>2026-03-04T25:00:00</ManualFinish>'),
    task(6, 'Omgekeerd binnen de minuut', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      '<Manual>1</Manual><ManualStart>2026-03-09T08:00:59</ManualStart><ManualFinish>2026-03-09T08:00:01</ManualFinish>'),
  ].join('\n'));
  const PAIR_FALLBACKS = ['Alleen ManualStart', 'ManualFinish NA', 'Omgekeerd paar', '30 februari', 'Uur 25', 'Omgekeerd binnen de minuut'];
  const pairRead = readMSPDI(pairXml);
  for (const name of PAIR_FALLBACKS) {
    eq(`5a ${name}: de gewone datums`, [day(byName(pairRead, name)?.time.scheduleStart), day(byName(pairRead, name)?.time.scheduleFinish)],
      ['2026-03-02', '2026-03-03']);
  }
  S().newProject();
  S().applyOpenedImport(await parseOpenedFile({ name: 'paar.xml', text: pairXml }), { filePath: null, recompute: true, fit: false, linkedOpen: true });
  S().runCPM();
  for (const name of PAIR_FALLBACKS) {
    const t = S().tasks.find(x => x.name === name);
    eq(`5b ${name}: na F5 nog twee dagen`, [day(t?.time.earlyStart), day(t?.time.earlyFinish)], ['2026-03-02', '2026-03-03']);
  }

  const recordedRead = readMSPDI(wrap([
    task(1, 'Zonder EarlyStart', '2026-03-02T07:00:00', '2026-03-03T16:00:00', `<Manual>1</Manual>${MANUAL_ANCHORS}`),
    task(2, 'Met EarlyStart', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
      `<Manual>1</Manual>${MANUAL_ANCHORS}<EarlyStart>2026-03-04T07:00:00</EarlyStart><EarlyFinish>2026-03-05T16:00:00</EarlyFinish>`),
  ].join('\n')));
  const recordedOf = (name: string) => {
    const t = byName(recordedRead, name);
    const r = t ? recordedRead.recordedTimes?.[t.id] : undefined;
    return [day(r?.start), day(r?.finish), day(t?.time.scheduleStart)];
  };
  eq('6a vastgelegde datums vallen terug op <Start>/<Finish>, niet op het anker', recordedOf('Zonder EarlyStart'),
    ['2026-03-02', '2026-03-03', '2026-03-09']);
  eq('6b <EarlyStart>/<EarlyFinish> gaan voor', recordedOf('Met EarlyStart'), ['2026-03-04', '2026-03-05', '2026-03-09']);

  const textParsed = await parseOpenedFile({ name: 'tekst.xml', text: wrap([
    task(1, 'Getypte duur', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>1</Manual><DurationText>ca. twee weken</DurationText>'),
    task(2, 'Getypte start', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>1</Manual><StartText>na de vergunning</StartText><FinishText>?</FinishText>'),
    task(3, 'Zonder tekst', '2026-03-02T07:00:00', '2026-03-03T16:00:00', '<Manual>1</Manual><StartText></StartText>'),
  ].join('\n')) });
  eq('7a importverslag telt de getypte tekst per taak', activeImportResult(textParsed).msProjectReport?.manualScheduleTexts, 2);
  eq('7b de openingsmelding noemt het', msProjectImportNotice(resultsOf(textParsed))?.detailLines
    ?.filter(l => l.messageKey === 'notifications.msProjectLostManualScheduleTexts').map(l => l.params?.count), [2]);

  const equalXml = wrap(task(1, 'Anker gelijk', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T07:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>
    <ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>50</PercentComplete>`), '', WORK_ON_SOURCE_DATES);
  const equalParsed = await parseOpenedFile({ name: 'gelijk.xml', text: equalXml });
  clearNotices();
  openInApp(equalParsed);
  eq('8a na openen en F5: acht uur op elke werkdag', loadOf('Timmerman'), { '2026-03-02': 8, '2026-03-03': 8 });
  eq('8a werk vanaf het anker: handmatig, geen melding', [live('Anker gelijk')?.manuallyScheduled, ignoredLines()], [true, []]);
  eq('8b werkelijke start verschuiven lukt', S().setActualStart(live('Anker gelijk')!.id, '2026-03-03T07:00:00'), true);
  S().runCPM();
  eq('8c na F5: de balk blijft op het anker, de werkelijke start is 3 maart',
    [day(live('Anker gelijk')?.time.earlyStart), day(live('Anker gelijk')?.time.actualStart)], ['2026-03-02', '2026-03-03']);
  eq('8d na F5: de belasting blijft op 2 en 3 maart', loadOf('Timmerman'), { '2026-03-02': 8, '2026-03-03': 8 });
  const equalExport = exportApp(equalParsed);
  eq('8e de export schrijft elke periode met datum, soort en werk',
    timephasedPeriods(equalExport), [['2026-03-02', 'actual', 'PT8H0M0S'], ['2026-03-03', 'remaining', 'PT8H0M0S']]);
  const equalElement = taskElement(equalExport, 'Anker gelijk');
  eq('8f <Start> is de werkelijke start, <ManualStart> het anker',
    [equalElement.match(/<Start>(\d{4}-\d{2}-\d{2})/)?.[1], equalElement.match(/<ManualStart>(\d{4}-\d{2}-\d{2})/)?.[1]],
    ['2026-03-03', '2026-03-02']);
  const equalBack = byName(readMSPDI(equalExport), 'Anker gelijk');
  eq('8g opnieuw gelezen: alle 960 minuten op hun plek',
    [contourPeriods(equalBack), day(equalBack?.time.scheduleStart), day(equalBack?.time.actualStart)],
    [[[0, 'actual', 480], [540, 'remaining', 480]], '2026-03-02', '2026-03-03']);
  const reopened = await parseOpenedFile({ name: 'gelijk-terug.xml', text: equalExport });
  openInApp(reopened);
  eq('8h opnieuw geopend en F5: dezelfde belasting', loadOf('Timmerman'), { '2026-03-02': 8, '2026-03-03': 8 });
  eq('8i een tweede export schrijft hetzelfde werk', timephasedPeriods(exportApp(reopened)), timephasedPeriods(equalExport));

  const order = ['<Start>', '<Finish>', '<ManualStart>', '<ManualFinish>'].map(tag => equalElement.indexOf(tag));
  eq('9a de export volgt MSPDI: <Start>, <Finish>, dan <ManualStart>, <ManualFinish>',
    order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), true);

  const afternoonXml = wrap(task(1, 'Middaganker', '2026-03-02T13:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T13:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>
    <ActualStart>2026-03-02T13:00:00</ActualStart><PercentComplete>27</PercentComplete>`), '',
  workAssignment('PT11H0M0S', 'PT3H0M0S', 'PT8H0M0S',
    `${timephased(2, '2026-03-02', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`));
  const afternoonParsed = await parseOpenedFile({ name: 'middag.xml', text: afternoonXml });
  clearNotices();
  openInApp(afternoonParsed);
  eq('10a anker om 13:00 met werk vanaf 13:00: handmatig, geen melding',
    [live('Middaganker')?.manuallyScheduled, ignoredLines()], [true, []]);
  eq('10b werkelijke start naar 3 maart', S().setActualStart(live('Middaganker')!.id, '2026-03-03T07:00:00'), true);
  S().runCPM();
  const afternoonExport = exportApp(afternoonParsed);
  const afternoonActual = (xml: string) => timephasedSlots(xml).filter(([, , kind]) => kind === 'actual')
    .map(([start, , , value]) => [start.slice(0, 16), value]);
  eq('10c de export begint de middagperiode op het anker', afternoonActual(afternoonExport),
    [['2026-03-02T13:00', 'PT3H0M0S']]);
  const afternoonReopened = await parseOpenedFile({ name: 'middag-terug.xml', text: afternoonExport });
  clearNotices();
  openInApp(afternoonReopened);
  eq('10d opnieuw geopend: nog handmatig, geen melding, de middagperiode blijft',
    [live('Middaganker')?.manuallyScheduled, ignoredLines(), contourPeriods(live('Middaganker')).filter(([, kind]) => kind === 'actual')],
    [true, [], [[0, 'actual', 180]]]);
  const afternoonAgain = exportApp(afternoonReopened);
  eq('10e een tweede export schrijft dezelfde middagperiode', afternoonActual(afternoonAgain), afternoonActual(afternoonExport));
  const thirdOpen = readMSPDI(afternoonAgain);
  eq('10f na de tweede export: handmatig, geen genegeerde datums',
    [byName(thirdOpen, 'Middaganker')?.manuallyScheduled, thirdOpen.msProjectReport?.manualDatesIgnored ?? 0], [true, 0]);

  const earlierXml = wrap(task(1, 'Werk vóór middaganker', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T13:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>
    <ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>27</PercentComplete>`), '',
  workAssignment('PT11H0M0S', 'PT3H0M0S', 'PT8H0M0S',
    `${timephased(2, '2026-03-02', '07:00', '10:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`));
  eq('10g werk om 07:00 vóór een anker om 13:00 opent nog steeds als op main',
    readMSPDI(earlierXml).msProjectReport?.manualDatesIgnored, 1);

  const minuteSlots = (slots: [string, string, string, string][]) => slots.map(([start, end, kind, value]) => [start.slice(0, 16), end.slice(0, 16), kind, value]);
  const slotsOf = (xml: string) => minuteSlots(timephasedSlots(xml));
  const AFTERNOON_SLOTS = [
    ['2026-03-02T13:00', '2026-03-02T16:00', 'actual', 'PT3H0M0S'],
    ['2026-03-03T07:00', '2026-03-03T16:00', 'remaining', 'PT8H0M0S'],
  ];
  eq('10h na een verschoven werkelijke start: het resterende werk blijft op 3 maart, ook na opnieuw openen',
    [slotsOf(afternoonExport), slotsOf(afternoonAgain)], [AFTERNOON_SLOTS, AFTERNOON_SLOTS]);
  eq('10i opnieuw geopend: dezelfde perioden als bij het eerste openen',
    contourPeriods(live('Middaganker')), [[0, 'actual', 180], [180, 'remaining', 480]]);

  const { steps: automatic } = await roundTrip('Middaganker', withoutManual(afternoonXml));
  eq('11a automatische taak om 13:00: de urenverdeling volgt de werktijd van de eerste dag',
    automatic.read, [[0, 'actual', 180], [180, 'remaining', 480]]);
  eq('11b de export schrijft het resterende werk op 3 maart (#1541)', minuteSlots(automatic.exported), AFTERNOON_SLOTS);
  eq('11c opnieuw geopend en geëxporteerd: dezelfde perioden', [automatic.reopened, automatic.exportedAgain],
    [automatic.read, automatic.exported]);

  const malformedXml = wrap(task(1, 'Onleesbare periode', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T13:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>
    <ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>27</PercentComplete>`), '',
  workAssignment('PT11H0M0S', 'PT3H0M0S', 'PT8H0M0S',
    `<TimephasedData><Type>1</Type><UID>1</UID><Start>NA</Start><Finish>2026-03-03T16:00:00</Finish><Unit>2</Unit><Value>PT8H0M0S</Value></TimephasedData>
    ${timephased(2, '2026-03-02', '07:00', '10:00', 'PT3H0M0S')}`));
  const malformedRead = readMSPDI(malformedXml);
  eq('12a een periode met <Start>NA</Start> verbergt het ochtendwerk vóór het anker niet',
    [byName(malformedRead, 'Onleesbare periode')?.manuallyScheduled, malformedRead.msProjectReport?.manualDatesIgnored],
    [undefined, 1]);
  eq('12b de taak opent met <Start>/<Finish>', day(byName(malformedRead, 'Onleesbare periode')?.time.scheduleStart), '2026-03-02');

  const halfReadableRead = readMSPDI(wrap(task(1, 'Einde onleesbaar', '2026-03-02T13:00:00', '2026-03-03T16:00:00',
    `<Manual>1</Manual><ManualStart>2026-03-02T13:00:00</ManualStart><ManualFinish>2026-03-03T16:00:00</ManualFinish>`), '',
  workAssignment('PT11H0M0S', 'PT0H0M0S', 'PT11H0M0S',
    `<TimephasedData><Type>1</Type><UID>1</UID><Start>2026-03-02T07:00:00</Start><Finish>NA</Finish><Unit>2</Unit><Value>PT3H0M0S</Value></TimephasedData>
    ${timephased(1, '2026-03-02', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`)));
  eq('12c een periode met <Finish>NA</Finish> vóór het anker start de terugval niet',
    [byName(halfReadableRead, 'Einde onleesbaar')?.manuallyScheduled, halfReadableRead.msProjectReport?.manualDatesIgnored ?? 0], [true, 0]);

  const lateEarlyXml = wrap(task(1, 'Vroege start na werktijd', '2026-03-02T07:00:00', '2026-03-03T16:00:00',
    `<ActualStart>2026-03-02T07:00:00</ActualStart><PercentComplete>27</PercentComplete>
    <EarlyStart>2026-03-02T18:00:00</EarlyStart><EarlyFinish>2026-03-04T16:00:00</EarlyFinish>`), '',
  workAssignment('PT11H0M0S', 'PT3H0M0S', 'PT8H0M0S',
    `${timephased(2, '2026-03-02', '07:00', '10:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`));
  const openRecorded = async (name: string, text: string) => {
    const opened = await parseOpenedFile({ name, text });
    S().newProject();
    S().applyOpenedImport(opened, { filePath: null, recompute: true, fit: false, linkedOpen: true });
    return { opened, recorded: S().datesAsRecorded, periods: contourPeriods(live('Vroege start na werktijd')), xml: exportApp(opened) };
  };
  const lateFirst = await openRecorded('laat.xml', lateEarlyXml);
  const lateSecond = await openRecorded('laat-terug.xml', lateFirst.xml);
  const MORNING_SLOTS = [
    ['2026-03-02T07:00', '2026-03-02T10:00', 'actual', 'PT3H0M0S'],
    ['2026-03-03T07:00', '2026-03-03T16:00', 'remaining', 'PT8H0M0S'],
  ];
  eq('14a vastgelegde vroege start om 18:00: de export uit vastgelegde datums bewaart het ochtendwerk',
    [lateFirst.recorded, slotsOf(lateFirst.xml)], [true, MORNING_SLOTS]);
  eq('14b opnieuw geopend en geëxporteerd: dezelfde perioden',
    [lateSecond.periods, slotsOf(lateSecond.xml)], [lateFirst.periods, MORNING_SLOTS]);
  eq('14c elke geëxporteerde periode met werk heeft een begin vóór het einde',
    [...timephasedSlots(lateFirst.xml), ...timephasedSlots(afternoonExport), ...automatic.exported].every(([start, end]) => start < end), true);

  await i18next.init({ lng: 'en', fallbackLng: 'en', resources: { nl: { common: nlCommon }, en: { common: enCommon } } });
  const plural = (lng: string, key: string) => i18next.getFixedT(lng, 'common')(`notifications.${key}`, { count: 2 });
  eq('13a meervoud in het Engels', ['msProjectIgnoredManualDates', 'msProjectLostManualScheduleTexts']
    .map(key => plural('en', key).includes('2 manually scheduled tasks')), [true, true]);
  eq('13b meervoud in het Nederlands', ['msProjectIgnoredManualDates', 'msProjectLostManualScheduleTexts']
    .map(key => plural('nl', key).includes('2 handmatig geplande taken')), [true, true]);
}

main().then(() => finish('mspdi-handmatig'), (error: unknown) => {
  console.log(`XX  mspdi-handmatig: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
