import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { activeImportResult, type OpenedImport } from '@/services/importTypes';

export type Progress = 'unstarted' | 'started' | 'completed';

export interface OriginCase {
  name: string;
  manual: boolean;
  progress: Progress;
  startTime: '07:00' | '13:00';
  split: boolean;
  shape: 'front' | 'back';
  recordedEarlyStart: boolean;
}

export type Slot = [string, string, string, string];

export interface OriginObservation {
  recorded: boolean;
  fileWork: Record<string, number>;
  loadOpen: Record<string, number>;
  exportOpen: Slot[];
  exportReopen: Slot[];
  loadReopen: Record<string, number>;
  loadIfc: Record<string, number>;
  loadF5: Record<string, number>;
  exportF5: Slot[];
  exportF5Again: Slot[];
  startF5: string;
  finishF5: string;
  moved?: { start: string; load: Record<string, number> };
}

const S = () => useAppStore.getState();

export function originCases(): OriginCase[] {
  const cases: OriginCase[] = [];
  for (const manual of [false, true]) {
    for (const progress of ['unstarted', 'started', 'completed'] as const) {
      for (const startTime of ['07:00', '13:00'] as const) {
        for (const split of [false, true]) {
          for (const shape of ['front', 'back'] as const) {
            for (const recordedEarlyStart of [false, true]) {
              cases.push({
                name: [manual ? 'handmatig' : 'automatisch', progress, startTime, split ? 'split' : 'aaneen', shape,
                  recordedEarlyStart ? 'vroege-start-18' : 'start'].join('/'),
                manual, progress, startTime, split, shape, recordedEarlyStart,
              });
            }
          }
        }
      }
    }
  }
  return cases;
}

const DAY1 = '2026-03-03';
const DAY2 = '2026-03-04';
const DAY3 = '2026-03-05';

interface WorkItem { date: string; from: string; to: string; hours: number; actual: boolean }

function workItems(c: OriginCase): WorkItem[] {
  const firstHours = c.startTime === '07:00' ? (c.shape === 'front' ? 8 : 4) : (c.shape === 'front' ? 3 : 1);
  const secondHours = c.shape === 'front' ? 4 : 8;
  const second = c.split ? DAY3 : DAY2;
  return [
    { date: DAY1, from: c.startTime, to: '16:00', hours: firstHours, actual: c.progress !== 'unstarted' },
    { date: second, from: '07:00', to: '16:00', hours: secondHours, actual: c.progress === 'completed' },
  ];
}

const hoursValue = (h: number) => `PT${h}H0M0S`;

export function caseXml(c: OriginCase): string {
  const items = workItems(c);
  const start = `${DAY1}T${c.startTime}:00`;
  const finish = `${items[1].date}T16:00:00`;
  const firstDayHours = c.startTime === '07:00' ? 8 : 3;
  const durationHours = firstDayHours + 8;
  const work = items.reduce((s, it) => s + it.hours, 0);
  const actual = items.filter(it => it.actual).reduce((s, it) => s + it.hours, 0);
  const percent = c.progress === 'completed' ? 100 : c.progress === 'started' ? Math.round(100 * firstDayHours / durationHours) : 0;
  const taskExtra = [
    c.manual ? `<Manual>1</Manual><ManualStart>${start}</ManualStart><ManualFinish>${finish}</ManualFinish>` : '',
    c.progress !== 'unstarted' ? `<ActualStart>${start}</ActualStart>` : '',
    c.progress === 'completed' ? `<ActualFinish>${finish}</ActualFinish>` : '',
    `<PercentComplete>${percent}</PercentComplete>`,
    c.recordedEarlyStart ? `<EarlyStart>${DAY1}T18:00:00</EarlyStart><EarlyFinish>${finish}</EarlyFinish>` : '',
  ].join('');
  const periods = items.map(it => `<TimephasedData><Type>${it.actual ? 2 : 1}</Type><UID>1</UID>
    <Start>${it.date}T${it.from}:00</Start><Finish>${it.date}T${it.to}:00</Finish><Unit>2</Unit><Value>${hoursValue(it.hours)}</Value></TimephasedData>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Oorsprong</Name><StartDate>2026-03-02T07:00:00</StartDate><MinutesPerDay>480</MinutesPerDay>${c.progress === 'started' ? `<StatusDate>${DAY2}T07:00:00</StatusDate>` : ''}
  <Tasks><Task><UID>1</UID><ID>1</ID><Name>Werk</Name><OutlineLevel>1</OutlineLevel>
    <Start>${start}</Start><Finish>${finish}</Finish><Duration>${hoursValue(durationHours)}</Duration>${taskExtra}</Task></Tasks>
  <Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type></Resource></Resources>
  <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
    <Work>${hoursValue(work)}</Work><ActualWork>${hoursValue(actual)}</ActualWork><RemainingWork>${hoursValue(work - actual)}</RemainingWork>
    <WorkContour>8</WorkContour>${periods}</Assignment></Assignments>
</Project>`;
}

export function fileWorkByDay(c: OriginCase): Record<string, number> {
  return Object.fromEntries(workItems(c).map(it => [it.date, it.hours]));
}

export function fileSlots(c: OriginCase): Slot[] {
  return workItems(c).map(it => [`${it.date}T${it.from}`, `${it.date}T${it.to}`, it.actual ? 'actual' : 'remaining', hoursValue(it.hours)] as Slot);
}

export function fileStart(c: OriginCase): string {
  return `${DAY1}T${c.startTime}`;
}

export function slotsOf(xml: string): Slot[] {
  return [...xml.matchAll(/<TimephasedData>\s*<Type>(\d)<\/Type>[\s\S]*?<Start>([^<]*)<\/Start>\s*<Finish>([^<]*)<\/Finish>[\s\S]*?<Value>([^<]*)<\/Value>/g)]
    .filter(m => m[4] !== 'PT0H0M0S')
    .map(m => [m[2].slice(0, 16), m[3].slice(0, 16), m[1] === '2' ? 'actual' : 'remaining', m[4]] as Slot)
    .sort((a, b) => a[0].localeCompare(b[0]));
}

function loadOf(): Record<string, number> {
  S().recomputeResourceLoad();
  const resource = S().resources.find(r => r.name === 'Timmerman');
  const units = resource ? S().resourceLoadResult?.load[resource.id] ?? {} : {};
  return Object.fromEntries(Object.entries(units)
    .map(([iso, u]) => [iso, Math.round(u * S().calendar.hoursPerDay * 100) / 100] as [string, number])
    .filter(([, h]) => h !== 0));
}

function open(parsed: OpenedImport): void {
  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
}

function exportOf(parsed: OpenedImport): string {
  return writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources,
    S().assignments, activeImportResult(parsed).resourceCalendars ?? [], [], null, []);
}

export async function observe(c: OriginCase, editIfc: (ifc: string) => string = ifc => ifc): Promise<OriginObservation> {
  const parsed = await parseOpenedFile({ name: 'oorsprong.xml', text: caseXml(c) });
  open(parsed);
  const recorded = S().datesAsRecorded === true;
  const loadOpen = loadOf();
  const exported = exportOf(parsed);
  const ifc = editIfc(writeIFC(buildWriteIFCInput(S(), 'planOnly')));

  const reopened = await parseOpenedFile({ name: 'oorsprong-terug.xml', text: exported });
  open(reopened);
  const loadReopen = loadOf();
  const exportReopen = slotsOf(exportOf(reopened));

  open(await parseOpenedFile({ name: 'oorsprong.ifc', text: ifc }));
  const loadIfc = loadOf();

  open(parsed);
  S().runCPM();
  const loadF5 = loadOf();
  const startF5 = S().tasks.find(t => t.name === 'Werk')?.time.earlyStart ?? '';
  const finishF5 = S().tasks.find(t => t.name === 'Werk')?.time.earlyFinish ?? '';
  const exportedF5 = exportOf(parsed);
  const reopenedF5 = await parseOpenedFile({ name: 'oorsprong-f5.xml', text: exportedF5 });
  open(reopenedF5);
  S().runCPM();
  const exportF5Again = slotsOf(exportOf(reopenedF5));

  let moved: OriginObservation['moved'];
  if (!c.manual && c.progress === 'unstarted') {
    open(parsed);
    const id = S().tasks.find(t => t.name === 'Werk')!.id;
    S().updateTask(id, { constraint: { type: 'SNET', date: '2026-03-10T07:00' } });
    S().runCPM();
    moved = { start: S().tasks.find(t => t.id === id)?.time.earlyStart ?? '', load: loadOf() };
  }

  return {
    moved,
    recorded, fileWork: fileWorkByDay(c), loadOpen, exportOpen: slotsOf(exported), exportReopen, loadReopen, loadIfc,
    loadF5, exportF5: slotsOf(exportedF5), exportF5Again, startF5, finishF5,
  };
}
