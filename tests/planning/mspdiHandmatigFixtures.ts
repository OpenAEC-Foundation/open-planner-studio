import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { activeImportResult, type OpenedImport } from '@/services/importTypes';
import type { Task } from '@/types/task';

const S = () => useAppStore.getState();

export const wrap = (inner: string, tail = '', statusDate = '2026-03-23T07:00:00') => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Handmatig</Name><StartDate>2026-03-02T07:00:00</StartDate><MinutesPerDay>480</MinutesPerDay>
  <StatusDate>${statusDate}</StatusDate>
  <Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type></Resource></Resources>
  <Tasks>${inner}</Tasks>${tail}
</Project>`;

export const task = (uid: number, name: string, start: string, finish: string, extra = '') =>
  `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name>
  <OutlineLevel>1</OutlineLevel><Start>${start}</Start><Finish>${finish}</Finish>
  <Duration>PT16H0M0S</Duration>${extra}</Task>`;

export const anchors = (start: string, finish: string) => `<Manual>1</Manual><ManualStart>${start}</ManualStart><ManualFinish>${finish}</ManualFinish>`;

export const timephased = (type: 1 | 2, date: string, from = '07:00', to = '16:00', value = 'PT8H0M0S') => `<TimephasedData><Type>${type}</Type><UID>1</UID>
  <Start>${date}T${from}:00</Start><Finish>${date}T${to}:00</Finish><Unit>2</Unit><Value>${value}</Value></TimephasedData>`;

export const assignment = (uid: number, taskUid: number, actual: string, remaining: string, periods: string) =>
  `<Assignment><UID>${uid}</UID><TaskUID>${taskUid}</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
  <ActualWork>${actual}</ActualWork><RemainingWork>${remaining}</RemainingWork><WorkContour>8</WorkContour>
  ${periods}</Assignment>`;

export const assignments = (...list: string[]) => `<Assignments>${list.join('')}</Assignments>`;

export const FALLBACK_FIXTURES: Record<string, string> = {
  automatic: wrap(
    task(1, 'Automatisch', '2026-03-09T07:00:00', '2026-03-10T16:00:00', '<ActualStart>2026-03-09T07:00:00</ActualStart><PercentComplete>50</PercentComplete>'),
    assignments(assignment(1, 1, 'PT8H0M0S', 'PT8H0M0S', `${timephased(2, '2026-03-09')}${timephased(1, '2026-03-10')}`)),
  ),
  started: wrap(
    task(1, 'Gestart', '2026-03-09T07:00:00', '2026-03-10T16:00:00',
      `${anchors('2026-03-09T07:00:00', '2026-03-10T16:00:00')}<ActualStart>2026-03-09T07:00:00</ActualStart><PercentComplete>50</PercentComplete>`),
    assignments(assignment(1, 1, 'PT8H0M0S', 'PT8H0M0S', `${timephased(2, '2026-03-09')}${timephased(1, '2026-03-10')}`)),
  ),
  workBeforeAnchor: wrap(
    task(1, 'Werk ervoor', '2026-03-10T07:00:00', '2026-03-11T16:00:00', anchors('2026-03-10T07:00:00', '2026-03-11T16:00:00')),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT16H0M0S', `${timephased(1, '2026-03-09')}${timephased(1, '2026-03-10')}`)),
  ),
  morningBeforeAfternoonAnchor: wrap(
    task(1, 'Ochtend', '2026-03-09T13:00:00', '2026-03-10T16:00:00', anchors('2026-03-09T13:00:00', '2026-03-10T16:00:00')),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT12H0M0S',
      `${timephased(1, '2026-03-09', '07:00', '12:00', 'PT4H0M0S')}${timephased(1, '2026-03-10')}`)),
  ),
  incompleteAnchors: wrap([
    task(1, 'Zonder anker', '2026-03-09T07:00:00', '2026-03-10T16:00:00', '<Manual>1</Manual>'),
    task(2, 'Half anker', '2026-03-09T07:00:00', '2026-03-10T16:00:00', '<Manual>1</Manual><ManualStart>2026-03-12T07:00:00</ManualStart>'),
    task(3, 'Omgekeerd', '2026-03-13T16:00:00', '2026-03-12T07:00:00', anchors('2026-03-13T16:00:00', '2026-03-12T07:00:00')),
    task(4, 'Onbestaand', '2026-03-09T07:00:00', '2026-03-10T16:00:00', anchors('2026-02-30T07:00:00', '2026-03-13T16:00:00')),
    task(5, 'NA', '2026-03-09T07:00:00', '2026-03-10T16:00:00', anchors('NA', 'NA')),
    task(6, 'Omgekeerd binnen de minuut', '2026-03-09T08:00:59', '2026-03-09T08:00:01',
      anchors('2026-03-09T08:00:59', '2026-03-09T08:00:01')),
  ].join('\n')),
  anchorsDifferFromSaved: wrap(
    task(1, 'Anker later', '2026-03-09T07:00:00', '2026-03-10T16:00:00', anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT16H0M0S', `${timephased(1, '2026-03-12')}${timephased(1, '2026-03-13')}`)),
  ),
  earlyDatesDiffer: wrap(
    task(1, 'Vroege datums anders', '2026-03-12T07:00:00', '2026-03-13T16:00:00',
      `${anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')}<EarlyStart>2026-03-09T07:00:00</EarlyStart><EarlyFinish>2026-03-10T16:00:00</EarlyFinish>`),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT16H0M0S', `${timephased(1, '2026-03-12')}${timephased(1, '2026-03-13')}`)),
  ),
};

export const SUBSET_FIXTURES: Record<string, string> = {
  unstarted: wrap(
    task(1, 'Onbegonnen', '2026-03-12T07:00:00', '2026-03-13T16:00:00',
      `${anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')}<EarlyStart>2026-03-12T07:00:00</EarlyStart><EarlyFinish>2026-03-13T16:00:00</EarlyFinish>`),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT16H0M0S', `${timephased(1, '2026-03-12')}${timephased(1, '2026-03-13')}`)),
  ),
  afternoon: wrap(
    task(1, 'Middag', '2026-03-09T13:00:00', '2026-03-10T16:00:00', anchors('2026-03-09T13:00:00', '2026-03-10T16:00:00')),
    assignments(assignment(1, 1, 'PT0H0M0S', 'PT11H0M0S',
      `${timephased(1, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-10')}`)),
  ),
  withoutWork: wrap([
    task(1, 'Zonder werk', '2026-03-12T07:00:00', '2026-03-13T16:00:00', anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')),
    task(2, 'Met tekst', '2026-03-12T07:00:00', '2026-03-13T16:00:00',
      `${anchors('2026-03-12T07:00:00', '2026-03-13T16:00:00')}<StartText>Na de vergunning</StartText>`),
    task(3, 'Automatisch met anker', '2026-03-12T07:00:00', '2026-03-13T16:00:00',
      '<Manual>0</Manual><ManualStart>2026-03-12T07:00:00</ManualStart><ManualFinish>2026-03-13T16:00:00</ManualFinish>'),
  ].join('\n')),
};

const contourOf = (t: Task | undefined) => (t?.timephasedContours ?? []).flatMap(c => c.periods)
  .map(p => [p.afterMinutes, p.minutes, p.kind, p.workMinutes] as const);

const timephasedOf = (xml: string) => xml.split('<Assignment>').slice(1).map(part =>
  [...part.matchAll(/<TimephasedData>\s*<Type>(\d)<\/Type>[\s\S]*?<Start>([^<]*)<\/Start>\s*<Finish>([^<]*)<\/Finish>[\s\S]*?<Value>([^<]*)<\/Value>/g)]
    .map(m => [m[2], m[3], m[1] === '2' ? 'actual' : 'remaining', m[4]] as const));

function openInApp(parsed: OpenedImport): void {
  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
}

function exportApp(parsed: OpenedImport): string {
  return writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments,
    activeImportResult(parsed).resourceCalendars ?? [], [], null, []);
}

function load(): Record<string, number> {
  S().recomputeResourceLoad();
  const resource = S().resources.find(r => r.name === 'Timmerman');
  const units = resource ? S().resourceLoadResult?.load[resource.id] ?? {} : {};
  return Object.fromEntries(Object.entries(units).filter(([, u]) => u > 0)
    .map(([iso, u]) => [iso, Math.round(u * S().calendar.hoursPerDay * 100) / 100]));
}

const recorded = () => ({
  asRecorded: S().datesAsRecorded === true,
  shifted: (S().recordedDates?.shiftedTaskIds ?? []).map(id => S().tasks.find(t => t.id === id)?.name ?? id),
});

const dates = () => Object.fromEntries(S().tasks.map(t => [t.name, [t.time.earlyStart, t.time.earlyFinish]]));

export interface MspdiSnapshot {
  read: Record<string, { start: string; finish: string; contour: (readonly [number, number, string, number])[] }>;
  opened: Record<string, string[]>;
  recorded: { asRecorded: boolean; shifted: string[] };
  calculated: Record<string, string[]>;
  load: Record<string, number>;
  exported: (readonly [string, string, string, string])[][];
  reopened: Record<string, (readonly [number, number, string, number])[]>;
}

export async function snapshotMspdi(xml: string): Promise<MspdiSnapshot> {
  const parsed = await parseOpenedFile({ name: 'handmatig.xml', text: xml });
  const read = Object.fromEntries(activeImportResult(parsed).tasks.map(t => [t.name, {
    start: t.time.scheduleStart, finish: t.time.scheduleFinish, contour: contourOf(t),
  }]));
  openInApp(parsed);
  const opened = dates();
  const recordedOnOpen = recorded();
  S().runCPM();
  const calculated = dates();
  const loaded = load();
  const written = exportApp(parsed);
  const back = activeImportResult(await parseOpenedFile({ name: 'handmatig-terug.xml', text: written }));
  return {
    read, opened, recorded: recordedOnOpen, calculated, load: loaded, exported: timephasedOf(written),
    reopened: Object.fromEntries(back.tasks.map(t => [t.name, contourOf(t)])),
  };
}
