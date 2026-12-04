import { createTaskGridAdapter } from '@/engine/taskGrid/taskGridAdapter';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { builtInProfile, switchProfile } from '@/engine/scheduler/conventions/registry';
import { fitColumnsToHeaders, makeSectionedRenderReport, type PdfTableColumn } from '@/services/pdf/pdfTable';
import { computeTaskGridAutoFitWidth, taskGridAutoFitRows } from '@/engine/taskGrid/preferences';
import { computeTileLayout } from '@/services/print/tileLayout';
import { constraintMarkerDate, dateMarkerFor, dateMarkersShown, DATE_MARKER_GLYPHS, type DateMarker } from '@/utils/dateMarkers';
import { taskDateLabel } from '@/utils/taskDateLabel';
import type { Draw2D } from '@/services/pdf/draw2d';
import type { WorkCalendar } from '@/types/calendar';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { ConstraintType, Task, TaskConstraint } from '@/types/task';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}

function makeTask(id: string, patch: Partial<Task> = {}, time: Partial<Task['time']> = {}): Task {
  return {
    id, name: id, description: '', wbsCode: id, taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
    activityCodes: {}, customFields: {},
    ...patch,
    time: {
      durationType: 'WORKTIME', durationUnit: 'days', scheduleDuration: 5,
      scheduleStart: '2027-03-01T07:00', scheduleFinish: '2027-03-05T16:00',
      earlyStart: '2027-03-01T07:00', earlyFinish: '2027-03-05T16:00',
      lateStart: '2027-03-01T07:00', lateFinish: '2027-03-05T16:00',
      freeFloat: 0, totalFloat: 0, isCritical: false, completion: 0,
      ...time,
    },
  } as Task;
}

type Marks = [string | null, string | null];
function marks(task: Task): Marks {
  const glyph = (side: 'start' | 'finish') => {
    const marker = dateMarkerFor(task, side);
    return marker ? DATE_MARKER_GLYPHS[marker.kind] : null;
  };
  return [glyph('start'), glyph('finish')];
}
const constraint = (type: ConstraintType, date = '2027-03-12'): TaskConstraint => ({ type, date });

eq('tekens zijn A en *', DATE_MARKER_GLYPHS, { actual: 'A', constraint: '*' });

eq('geen voortgang, geen constraint: geen teken', marks(makeTask('t')), [null, null]);
eq('werkelijke start: A bij Start', marks(makeTask('t', {}, { actualStart: '2027-03-01T07:00', completion: 0.4 })), ['A', null]);
eq('voltooid: A bij Start en Einde',
  marks(makeTask('t', {}, { actualStart: '2027-03-01T07:00', actualFinish: '2027-03-05T16:00', completion: 1 })), ['A', 'A']);
eq('werkelijk einde zonder 100%: geen A bij Einde',
  marks(makeTask('t', {}, { actualStart: '2027-03-01T07:00', actualFinish: '2027-03-05T16:00', completion: 0.5 })), ['A', null]);

const perType: Record<ConstraintType, Marks> = {
  ASAP: [null, null],
  ALAP: [null, null],
  SNET: ['*', null],
  SNLT: ['*', null],
  MSO: ['*', null],
  FNET: [null, '*'],
  FNLT: [null, '*'],
  MFO: [null, '*'],
};
for (const [type, want] of Object.entries(perType) as [ConstraintType, Marks][]) {
  eq(`primaire constraint ${type}`, marks(makeTask('t', { constraint: constraint(type) })), want);
  eq(`secundaire constraint ${type}`, marks(makeTask('t', { constraint2: constraint(type) })), want);
}
eq('constraint zonder datum: geen teken', marks(makeTask('t', { constraint: { type: 'SNET' } })), [null, null]);
eq('start- en eindconstraint samen', marks(makeTask('t', { constraint: constraint('SNET'), constraint2: constraint('FNLT') })), ['*', '*']);
eq('werkelijke start wint van een startconstraint',
  marks(makeTask('t', { constraint: constraint('MSO') }, { actualStart: '2027-03-01T07:00', completion: 0.2 })), ['A', null]);
eq('werkelijk einde wint van een eindconstraint',
  marks(makeTask('t', { constraint: constraint('MFO') }, { actualStart: '2027-03-01T07:00', actualFinish: '2027-03-05T16:00', completion: 1 })), ['A', 'A']);

const milestoneTime = { scheduleDuration: 0, scheduleFinish: '2027-03-01T07:00', earlyFinish: '2027-03-01T07:00' };
eq('mijlpaal zonder constraint', marks(makeTask('m', { isMilestone: true }, milestoneTime)), [null, null]);
eq('mijlpaal met startconstraint: beide datums', marks(makeTask('m', { isMilestone: true, constraint: constraint('SNET') }, milestoneTime)), ['*', '*']);
eq('mijlpaal met eindconstraint: beide datums', marks(makeTask('m', { isMilestone: true, constraint: constraint('MFO') }, milestoneTime)), ['*', '*']);
eq('mijlpaal met ALAP: geen teken', marks(makeTask('m', { isMilestone: true, constraint: { type: 'ALAP' } }, milestoneTime)), [null, null]);
eq('bereikte mijlpaal: A',
  marks(makeTask('m', { isMilestone: true, constraint: constraint('MSO') }, { ...milestoneTime, actualStart: '2027-03-01T07:00', actualFinish: '2027-03-01T07:00', completion: 1 })),
  ['A', 'A']);

const summaryProgress = { actualStart: '2027-03-01T07:00', actualFinish: '2027-03-05T16:00', completion: 1 };
eq('samenvatting: geen teken, ook niet met constraint of voortgang',
  marks(makeTask('s', { childIds: ['t'], isSummary: true, constraint: constraint('SNET') }, summaryProgress)), [null, null]);
eq('hammock: geen constrainteken', marks(makeTask('h', { isHammock: true, constraint: constraint('SNET') })), [null, null]);
eq('handmatig geplande taak: geen constrainteken', marks(makeTask('t', { manuallyScheduled: true, constraint: constraint('MSO') })), [null, null]);
eq('handmatig geplande taak met voortgang: wel A',
  marks(makeTask('t', { manuallyScheduled: true }, { actualStart: '2027-03-01T07:00', completion: 0.3 })), ['A', null]);

const p6 = builtInProfile('p6');
const custom = { ...switchProfile(undefined, 'p6'), id: 'eigen-p6', name: 'Eigen' };
eq('Automatisch: P6 aan', dateMarkersShown('auto', p6), true);
eq('Automatisch: eigen profiel op P6-basis aan', dateMarkersShown('auto', custom), true);
eq('Automatisch: MS Project uit', dateMarkersShown('auto', builtInProfile('msproject')), false);
eq('Automatisch: OPS uit', dateMarkersShown('auto', builtInProfile('ops')), false);
eq('Automatisch: geen profiel uit', dateMarkersShown('auto', undefined), false);
eq('Altijd aan: ook bij OPS', dateMarkersShown('on', builtInProfile('ops')), true);
eq('Uit: ook bij P6', dateMarkersShown('off', p6), false);

const started = makeTask('started', { constraint: constraint('FNLT') }, { actualStart: '2027-03-01T07:00', completion: 0.4 });
const fixedStart = makeTask('fixed', { constraint: constraint('SNET') });
const tasks = [started, fixedStart];
const rows: ViewRow[] = tasks.map(task => ({ kind: 'task', rowKey: task.id, task, depth: 0, dimmed: false }));
const baseInput = {
  projectId: 'p', rows, tasks, sequences: [], cpmResult: null, assignments: [], resources: [],
  baselines: [], activityCodeTypes: [], customFieldDefs: [], scheduleStale: false,
  wbsAutoNumber: false, selectedTaskIds: [], labelForColumn: (key: string) => key,
  surfaceId: 'full-task-grid' as const, dateNotation: 'dmy' as const,
};
const plain = createTaskGridAdapter(baseInput);
const marked = createTaskGridAdapter({ ...baseInput, dateMarkers: { legend: 'A = werkelijke datum · * = constraint' } });
const start = taskColumnId('task.time.start');
const finish = taskColumnId('task.time.finish');
for (const task of tasks) {
  for (const column of [start, finish]) {
    const before = plain.getCell(task.id, column)!;
    const after = marked.getCell(task.id, column)!;
    const label = `${task.id} ${column}`;
    eq(`raster zonder tekens heeft geen marker: ${label}`, before.marker, undefined);
    eq(`celtekst blijft de datum: ${label}`, after.text, before.text);
    eq(`kopiëren blijft de datum: ${label}`, marked.copyCell(task.id, column), plain.copyCell(task.id, column));
    eq(`celeditor blijft de datum: ${label}`, marked.editCellText(task.id, column), plain.editCellText(task.id, column));
    eq(`plakken over de datum leest dezelfde tekst: ${label}`, marked.copyCell(task.id, column), plain.copyCell(task.id, column));
  }
}
eq('raster: A bij gestarte taak', marked.getCell('started', start)?.marker?.kind, 'actual');
eq('raster: * bij einde gestarte taak met FNLT', marked.getCell('started', finish)?.marker?.kind, 'constraint');
eq('raster: * bij start met SNET', marked.getCell('fixed', start)?.marker?.kind, 'constraint');
eq('raster: geen teken bij einde met alleen SNET', marked.getCell('fixed', finish)?.marker, undefined);
eq('raster: geen teken in andere kolom', marked.getCell('fixed', taskColumnId('task.time.scheduleStart'))?.marker, undefined);
eq('kolomkop Start legt de tekens uit',
  marked.availableColumns.find(c => c.id === start)?.headerTooltip, 'A = werkelijke datum · * = constraint');
eq('kolomkop Einde legt de tekens uit',
  marked.availableColumns.find(c => c.id === finish)?.headerTooltip, 'A = werkelijke datum · * = constraint');
eq('kolomkop zonder tekens heeft geen uitleg', plain.availableColumns.find(c => c.id === start)?.headerTooltip, undefined);

const measure = (text: string) => text.length * 6;
async function autoFit(trailingWidth: number): Promise<number> {
  return computeTaskGridAutoFitWidth({
    columnId: start, headerText: 'Start', includeHeader: false, cache: new Map(), measureText: measure,
    rows: [{ rowKey: 'r', valueVersion: 1, text: '12-03-2027 07:00', trailingWidth }],
  });
}
const fitWithout = await autoFit(0);
const fitWith = await autoFit(10);
eq('kolom passend maken telt het teken mee', fitWith - fitWithout, 10);

type Row = { text: string; glyph?: string };
const column: PdfTableColumn<Row> = {
  header: 'Start', width: 40, align: 'left', text: row => row.text,
  marker: row => (row.glyph ? { glyph: row.glyph } : undefined),
};
const pdfMeasure = (text: string) => text.length * 5;
const unmarked = fitColumnsToHeaders([column], pdfMeasure, 'Inter', [{ text: '12-03-2027' }])[0].width;
const withMarker = fitColumnsToHeaders([column], pdfMeasure, 'Inter', [{ text: '12-03-2027', glyph: 'A' }])[0].width;
eq('PDF: kolom zonder teken wordt niet breder dan de kop vraagt', unmarked, Math.ceil(5 * 5 + 16 + 1));
eq('PDF: kolom met teken past datum plus teken', withMarker, Math.ceil(50 + 2 + 5 + 16 + 1));
eq('PDF: celtekst bevat het teken niet', column.text({ text: '12-03-2027', glyph: 'A' }), '12-03-2027');
const wide = { ...column, width: 200 };
eq('PDF: een brede kolom blijft zoals ze is', fitColumnsToHeaders([wide], pdfMeasure, 'Inter', [{ text: '12-03-2027', glyph: '*' }])[0].width, 200);

eq('samenvatting zonder kinderen (lege WBS uit XER): geen constraintteken',
  marks(makeTask('s', { childIds: [], isSummary: true, constraint: constraint('SNET') })), [null, null]);

const constraintTypes = (task: Task): [string | null, string | null] => {
  const type = (side: 'start' | 'finish') => {
    const marker = dateMarkerFor(task, side);
    return marker?.kind === 'constraint' ? marker.constraint.type : null;
  };
  return [type('start'), type('finish')];
};
eq('mijlpaal met SNET en FNLT: elke kant noemt haar eigen constraint',
  constraintTypes(makeTask('m', { isMilestone: true, constraint: constraint('SNET'), constraint2: constraint('FNLT') }, milestoneTime)),
  ['SNET', 'FNLT']);
eq('mijlpaal met FNLT als eerste en SNET als tweede: elke kant noemt haar eigen constraint',
  constraintTypes(makeTask('m', { isMilestone: true, constraint: constraint('FNLT'), constraint2: constraint('SNET') }, milestoneTime)),
  ['SNET', 'FNLT']);
eq('mijlpaal met alleen een eindconstraint: beide kanten noemen haar',
  constraintTypes(makeTask('m', { isMilestone: true, constraint: constraint('MFO') }, milestoneTime)), ['MFO', 'MFO']);
eq('mijlpaalvlag met duur (MSP-import): SNET tekent alleen Start',
  marks(makeTask('m', { isMilestone: true, constraint: constraint('SNET') })), ['*', null]);
eq('mijlpaalvlag met duur (MSP-import): FNLT tekent alleen Einde',
  marks(makeTask('m', { isMilestone: true, constraint: constraint('FNLT') })), [null, '*']);

const allDay: WorkCalendar = {
  id: '24u', name: '24u', description: '', workDays: [1, 2, 3, 4, 5, 6, 7], workStartHour: 0, workEndHour: 24, hoursPerDay: 24, holidays: [],
  workTime: { byWeekday: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(d => [d, [{ start: 0, end: 1440 }]])) as NonNullable<WorkCalendar['workTime']>['byWeekday'] },
};
const startMilestone = makeTask('m', {
  isMilestone: true, milestoneKind: 'START', constraint: { type: 'FNLT', date: '2027-03-13T00:00' },
}, { scheduleDuration: 0, scheduleStart: '2027-03-10T00:00', scheduleFinish: '2027-03-10T00:00', earlyStart: '2027-03-10T00:00', earlyFinish: '2027-03-10T00:00' });
const finishConstraintMarker = dateMarkerFor(startMilestone, 'start');
const tooltipDate = (marker: DateMarker | null) => {
  if (marker?.kind !== 'constraint') return null;
  const { value, side, options } = constraintMarkerDate(marker);
  return taskDateLabel(startMilestone, value, side, allDay, options);
};
eq('tooltip: eindconstraint op 12 maart (24-uurskalender) toont 12 maart bij een startmijlpaal, zoals de constraint-editor',
  tooltipDate(finishConstraintMarker), '2027-03-12');
eq('tooltip: de datum volgt de kant van de constraint, niet de mijlpaal',
  finishConstraintMarker?.kind === 'constraint' ? constraintMarkerDate(finishConstraintMarker) : null,
  { value: '2027-03-13T00:00', side: 'end', options: { milestoneOwn: false } });

const runA = makeTask('ma', { isMilestone: true }, { ...milestoneTime, scheduleStart: '2027-03-01T07:00', earlyStart: '2027-03-01T07:00' });
const runB = makeTask('mb', { isMilestone: true }, {
  ...milestoneTime, scheduleStart: '2027-02-22T07:00', earlyStart: '2027-02-22T07:00', scheduleFinish: '2027-02-22T07:00', earlyFinish: '2027-02-22T07:00',
  actualStart: '2027-02-22T07:00', actualFinish: '2027-02-22T07:00', completion: 1,
});
const plainTask = makeTask('plain', {}, { scheduleStart: '2027-02-15T07:00', earlyStart: '2027-02-15T07:00' });
const runRows: ViewRow[] = [
  { kind: 'task', rowKey: plainTask.id, task: plainTask, depth: 0, dimmed: false },
  { kind: 'milestones', rowKey: `milestones:${runA.id}`, tasks: [runA, runB], depth: 0, dimmed: false },
];
const runAdapter = createTaskGridAdapter({
  ...baseInput, rows: runRows, tasks: [plainTask, runA, runB], dateMarkers: { legend: 'A = werkelijke datum · * = constraint' },
});
eq('ingeklapte mijlpalenreeks toont A van de mijlpaal die de startdatum levert',
  runAdapter.getCell(`milestones:${runA.id}`, start)?.marker?.kind, 'actual');
const MARKER_WIDTH = 9;
const fitRows = taskGridAutoFitRows({
  rows: runRows,
  cell: rowKey => runAdapter.getCell(rowKey, start),
  leadingWidth: () => 0,
  markerWidth: () => MARKER_WIDTH,
  valueVersion: (value, text) => JSON.stringify([value, text]),
});
eq('kolom passend maken meet ook de ingeklapte mijlpalenreeks', fitRows.map(row => row.rowKey), [plainTask.id, `milestones:${runA.id}`]);
eq('de reeks telt haar teken mee', fitRows.map(row => row.trailingWidth), [0, MARKER_WIDTH]);
eq('de reeks meet de datum die het raster toont',
  fitRows[1]?.text, runAdapter.getCell(`milestones:${runA.id}`, start)?.text);
const fitPlainOnly = await computeTaskGridAutoFitWidth({
  columnId: start, headerText: 'Start', includeHeader: false, cache: new Map(), measureText: measure, rows: fitRows.slice(0, 1),
});
const fitWithRun = await computeTaskGridAutoFitWidth({
  columnId: start, headerText: 'Start', includeHeader: false, cache: new Map(), measureText: measure, rows: fitRows,
});
eq('even brede datum met teken in de reeks maakt de kolom breder', fitWithRun - fitPlainOnly, MARKER_WIDTH);

function pdfTexts(rowCount: number, footnote: string | undefined): { texts: { text: string; y: number }[]; dims: ReturnType<ReturnType<typeof makeSectionedRenderReport>> } {
  const texts: { text: string; y: number }[] = [];
  const st: Record<string, unknown> = {};
  const d2d = new Proxy({} as Draw2D, {
    get: (_target, key: string) => {
      if (key === 'fillText') return (text: string, _x: number, y: number) => { texts.push({ text, y }); };
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 });
      if (key in st) return st[key];
      return () => {};
    },
    set: (_target, key: string, value) => { st[key] = value; return true; },
  });
  const rows = Array.from({ length: rowCount }, (_, i) => ({ name: `rij-${i + 1}` }));
  const dims = makeSectionedRenderReport({
    title: 'Look-ahead', notes: ['Voorlopig'], summary: [],
    sections: [{ columns: [{ header: 'Naam', width: 400, align: 'left', text: (row: { name: string }) => row.name }], rows }],
    ...(footnote ? { footnote } : {}),
  })(() => d2d);
  return { texts, dims };
}
let legendAlone = 0;
let legendCases = 0;
for (let rowCount = 1; rowCount <= 80; rowCount++) {
  const { texts, dims } = pdfTexts(rowCount, 'A = actual date · * = constraint');
  const layout = computeTileLayout({
    paperSize: 'A4', orientation: 'landscape', mode: 'fit-width',
    logicalWidth: dims.width, logicalHeight: dims.height, frozenColumnWidthPx: 0, breakOffsetsPx: dims.breakOffsets,
  });
  const lastRowY = texts.find(t => t.text === `rij-${rowCount}`)!.y;
  const lastPage = layout.bodyRows[layout.bodyRows.length - 1];
  legendCases++;
  if (lastPage.srcY > lastRowY) legendAlone++;
}
eq('PDF: de legenda staat nooit alleen op een extra pagina, de laatste rij gaat mee', { legendAlone, legendCases }, { legendAlone: 0, legendCases: 80 });
const withoutLegend = pdfTexts(30, undefined).dims.breakOffsets;
const withLegend = pdfTexts(30, 'legenda').dims.breakOffsets;
eq('PDF: met legenda vervallen alleen de breekpunten na de laatste rij', withLegend, withoutLegend?.slice(0, -2));

if (diffs.length) {
  console.error(`FAIL date-markers: ${diffs.length}/${checks}`);
  for (const diff of diffs) console.error(` - ${diff}`);
  process.exit(1);
}
console.log(`OK  date-markers: ${checks}/${checks}`);
checkVoltooid();
