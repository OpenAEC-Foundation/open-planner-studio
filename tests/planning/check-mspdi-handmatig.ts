import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import type { ImportResult, OpenedImport } from '@/services/importTypes';
import type { Task } from '@/types/task';
import { activeImportResult, isMultiDocumentImport } from '@/services/importTypes';
import { msProjectImportNotice } from '@/state/msProjectImportNotice';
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

const timephased = (type: 1 | 2, date: string) => `<TimephasedData><Type>${type}</Type><UID>1</UID>
  <Start>${date}T07:00:00</Start><Finish>${date}T16:00:00</Finish><Unit>2</Unit><Value>PT8H0M0S</Value></TimephasedData>`;

const WORK_ON_SOURCE_DATES = `<Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type></Resource></Resources>
<Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
  <Work>PT16H0M0S</Work><ActualWork>PT8H0M0S</ActualWork><RemainingWork>PT8H0M0S</RemainingWork><WorkContour>8</WorkContour>
  ${timephased(2, '2026-03-02')}${timephased(1, '2026-03-03')}</Assignment></Assignments>`;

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
  eq('4a urenverdeling vóór het handmatige anker blijft bewaard', contourPeriods(workTask), [[0, 'actual', 480], [540, 'remaining', 480]]);
  eq('4b geen aparte oorsprong: de urenverdeling hangt aan de balk', workTask?.timephasedStartAnchor, undefined);
  eq('4c het handmatige anker blijft het rekenanker',
    [day(workTask?.time.scheduleStart), day(workTask?.time.scheduleFinish), day(workTask?.time.actualStart)],
    ['2026-03-09', '2026-03-10', '2026-03-02']);
  const workParsed = await parseOpenedFile({ name: 'werk.xml', text: workXml });
  openInApp(workParsed);
  eq('4d na F5 boekt de resourcebelasting het werk onder de balk', loadOf('Timmerman'), { '2026-03-09': 8, '2026-03-10': 8 });
  const workExport = exportApp(workParsed);
  eq('4e de export schrijft het werk op de dagen onder de balk',
    timephasedPeriods(workExport), [['2026-03-09', 'actual', 'PT8H0M0S'], ['2026-03-10', 'remaining', 'PT8H0M0S']]);
  const workBack = byName(readMSPDI(workExport), 'Gestart met werk');
  eq('4f opnieuw gelezen: werk, anker en werkelijke start blijven',
    [contourPeriods(workBack), day(workBack?.time.scheduleStart), day(workBack?.time.actualStart), workBack?.manuallyScheduled],
    [[[0, 'actual', 480], [540, 'remaining', 480]], '2026-03-09', '2026-03-02', true]);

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
  ].join('\n'));
  const PAIR_FALLBACKS = ['Alleen ManualStart', 'ManualFinish NA', 'Omgekeerd paar', '30 februari', 'Uur 25'];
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
  openInApp(equalParsed);
  eq('8a na openen en F5: acht uur op elke werkdag', loadOf('Timmerman'), { '2026-03-02': 8, '2026-03-03': 8 });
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
}

main().then(() => finish('mspdi-handmatig'), (error: unknown) => {
  console.log(`XX  mspdi-handmatig: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
