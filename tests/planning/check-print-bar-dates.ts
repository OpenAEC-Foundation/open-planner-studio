import './domStub';
import { useAppStore } from '@/state/appStore';
import { fixedScaleStartDayWidth, renderReport, type PrintOptions } from '@/services/print/printPreview';
import type { Draw2D } from '@/services/pdf/draw2d';
import type { TaskTime } from '@/types/task';
import { checkVoltooid } from './checkKit';

const S = () => useAppStore.getState();

let checks = 0;
const diffs: string[] = [];
function ok(label: string, cond: boolean): void {
  checks++;
  if (!cond) diffs.push(label);
}

const CHAR_W = 6;
const BAR_LABEL_GAP = 6 + 8;
const INSET = 4;
const GAP = 6;
const SEP = '|';
const w = (t: string) => t.length * CHAR_W;

interface TextCall { text: string; x: number; y: number; align: string }
interface Rect { x: number; y: number; w: number; h: number }
function renderPrint(extra: Partial<PrintOptions>) {
  const texts: TextCall[] = [];
  const rects: Rect[] = [];
  const st: Record<string, unknown> = { font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, textAlign: 'left', textBaseline: 'alphabetic' };
  const noop = () => {};
  const d2d = {
    get font() { return st.font; }, set font(v) { st.font = v; },
    get fillStyle() { return st.fillStyle; }, set fillStyle(v) { st.fillStyle = v; },
    get strokeStyle() { return st.strokeStyle; }, set strokeStyle(v) { st.strokeStyle = v; },
    get lineWidth() { return st.lineWidth; }, set lineWidth(v) { st.lineWidth = v; },
    get textAlign() { return st.textAlign; }, set textAlign(v) { st.textAlign = v; },
    get textBaseline() { return st.textBaseline; }, set textBaseline(v) { st.textBaseline = v; },
    setLineDash: noop, fillRect: noop, strokeRect: noop, closePath: noop, beginPath: noop, moveTo: noop,
    lineTo: noop, fill: noop, stroke: noop,
    fillText(text: string, x: number, y: number) { texts.push({ text: String(text), x, y, align: String(st.textAlign) }); },
    roundRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h }); },
    measureText: (t: string) => ({ width: String(t).length * CHAR_W }),
  } as unknown as Draw2D;
  const s = S();
  const result = renderReport(() => d2d, s.tasks, s.sequences, s.calendar, 'P', {
    showCritical: true, showFloat: false, showDeps: false, showWeekends: true, showLegend: false,
    showTaskNames: true, showCompletion: false, autoFit: false, customZoom: 24,
    paperSize: 'A3', orientation: 'landscape', companyName: '', barColorSelection: { mode: 'critical' },
    activityCodeTypes: [], customFieldDefs: [], dateNotation: 'dmy', timeNotation: '24h',
    ...extra,
  } as PrintOptions);
  const chart = texts.filter(t => t.x >= result.tableWidth && t.y >= result.headerHeight);
  const rowOf = (y: number) => Math.floor((y - result.headerHeight) / 24);
  const inRow = (row: number) => chart.filter(t => rowOf(t.y) === row);
  const bar = (row: number) => rects.find(r => r.x >= result.tableWidth && r.y >= result.headerHeight && r.h > 8 && rowOf(r.y) === row);
  const table = texts.filter(t => t.x < result.tableWidth && t.y >= result.headerHeight);
  return { chart, table, inRow, bar, tableWidth: result.tableWidth, width: result.width, dayWidth: result.dayWidth };
}
const fmt = (ts: TextCall[]) => JSON.stringify(ts.map(t => [t.text, Math.round(t.x * 10) / 10, t.align]));
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const DATE = /^\d{2}-\d{2}-\d{4}$/;

S().newProject();
S().setProject({ name: 'Datums op papier', startDate: '2026-06-01' });
const A = S().addTask({ name: 'Fundering', time: { durationUnit: 'days', scheduleDuration: 5 } as TaskTime });
const M = S().addTask({ name: 'Oplevering', isMilestone: true, time: { durationUnit: 'days', scheduleDuration: 0 } as TaskTime });
S().addSequence({ predecessorId: A, successorId: M, type: 'FINISH_START', lagDays: 0 });
S().runCPM();

{
  const p = renderPrint({});
  ok(`uit: geen datum in het chartgebied (${fmt(p.chart)})`, !p.chart.some(t => DATE.test(t.text)));
}

{
  const p = renderPrint({ showBarDates: true });
  const r0 = p.inRow(0);
  const bar0 = p.bar(0);
  ok('opzet: balk van A in rij 0', bar0 !== undefined);
  const range = '01-06-2026 – 05-06-2026';
  const naam = r0.find(t => t.text === 'Fundering');
  const sep = r0.find(t => t.text === SEP);
  const datums = r0.find(t => t.text === range);
  if (bar0) {
    ok(`taak: niets links van de balk (${fmt(r0)})`, r0.every(t => t.x >= bar0.x && t.align === 'left'));
    ok(`taak: naam rechts achter de balk (${fmt(r0)})`, naam !== undefined && near(naam.x, bar0.x + bar0.w + BAR_LABEL_GAP));
    ok(`taak: scheiding en datums na de naam (${fmt(r0)})`,
      naam !== undefined && sep !== undefined && datums !== undefined && near(sep.x, naam.x + w('Fundering') + GAP)
      && near(datums.x, sep.x + w(SEP) + GAP));
  }
  const r1 = p.inRow(1);
  const datums1 = r1.filter(t => DATE.test(t.text));
  const naam1 = r1.find(t => t.text === 'Oplevering');
  const tabel1 = p.table.filter(t => t.text.startsWith('08-06-'));
  ok(`mijlpaal: precies één datum (${fmt(r1)})`, datums1.length === 1 && datums1[0].text === '08-06-2026');
  ok(`mijlpaal: dezelfde datum als in de tabel (${fmt(tabel1)})`, tabel1.length >= 1);
  ok(`mijlpaal: eerst de naam, dan de datum (${fmt(r1)})`,
    datums1.length === 1 && naam1 !== undefined && near(datums1[0].x, naam1.x + w('Oplevering') + GAP + w(SEP) + GAP));
}

{
  const p = renderPrint({ showBarDates: true, barDateWords: { range: (a, b) => `${a} tot ${b}`, from: a => a, until: b => b } });
  ok(`woorden van de taal (${fmt(p.inRow(0))})`, p.inRow(0).some(t => t.text === '01-06-2026 tot 05-06-2026'));
}

{
  const p = renderPrint({ showBarDates: true, showTaskNames: false });
  const r0 = p.inRow(0);
  ok(`namen uit: datums blijven (${fmt(r0)})`, r0.some(t => t.text === '01-06-2026 – 05-06-2026'));
  ok(`namen uit: geen naam en geen scheiding (${fmt(r0)})`, !p.chart.some(t => t.text === 'Fundering' || t.text === 'Oplevering' || t.text === SEP));
}

{
  const p = renderPrint({ showBarDates: true, dateNotation: 'ymd' });
  const r0 = p.inRow(0);
  ok(`jaar-maand-dag (${fmt(r0)})`, r0.some(t => t.text === '2026-06-01 – 2026-06-05'));
}

{
  const B = S().addTask({ name: 'Parallel', time: { durationUnit: 'days', scheduleDuration: 1 } as TaskTime });
  S().runCPM();
  const p = renderPrint({ showBarDates: true, showFloat: true });
  const rij = S().tasks.findIndex(t => t.id === B);
  const r = p.inRow(rij);
  const bar = p.bar(rij);
  const naam = r.find(t => t.text === 'Parallel');
  ok(`spelingsband: label direct achter de balk (${fmt(r)})`,
    bar !== undefined && naam !== undefined && near(naam.x, bar.x + bar.w + BAR_LABEL_GAP));
  ok(`spelingsband: één dag is één datum (${fmt(r)})`, r.some(t => t.text === '01-06-2026'));
  S().deleteTask(B);
  S().runCPM();
}

{
  const p = renderPrint({ showBarDates: true, timeWindow: { from: '2026-05-25', to: '2026-06-03' } });
  const r0 = p.inRow(0);
  const bar0 = p.bar(0);
  ok(`rand: niets links van de balk (${fmt(r0)})`, bar0 !== undefined && r0.every(t => t.x >= bar0.x && t.align === 'left'));
  ok(`rand: niets over de papierrand (${fmt(r0)})`, r0.every(t => t.x + w(t.text) <= p.width));
}

{
  const J = S().addTask({ name: 'Jaarwerk', time: { durationUnit: 'days', scheduleDuration: 260 } as TaskTime });
  S().runCPM();
  const p = renderPrint({ showBarDates: true, autoFit: true });
  const rij = S().tasks.findIndex(t => t.id === J);
  const r = p.inRow(rij);
  const bar = p.bar(rij);
  const jaarRange = r.find(t => / – /.test(t.text));
  const jaarNaam = r.find(t => t.text === 'Jaarwerk');
  ok(`jaar: past in de balk, naam links (${fmt(r)})`, bar !== undefined && jaarNaam !== undefined && near(jaarNaam.x, bar.x + INSET));
  ok(`jaar: datums rechts in de balk (${fmt(r)})`,
    bar !== undefined && jaarRange !== undefined && near(jaarRange.x + w(jaarRange.text), bar.x + bar.w - INSET));
  {
    S().updateTask(J, { time: { ...S().tasks.find(t => t.id === J)!.time, completion: 0.5 } });
    const half = renderPrint({ showBarDates: true, autoFit: true, showCompletion: true });
    const hr = half.inRow(rij);
    const hbar = half.bar(rij);
    const hnaam = hr.find(t => t.text === 'Jaarwerk');
    ok(`jaar half klaar: de grens loopt door het label, dus alles achter de balk (${fmt(hr)})`,
      hbar !== undefined && hnaam !== undefined && hr.every(t => t.x >= hbar.x + hbar.w));
    S().updateTask(J, { time: { ...S().tasks.find(t => t.id === J)!.time, completion: 0 } });
  }
  for (const compressNonWorkdays of [false, true]) {
    const fit = renderPrint({ showBarDates: true, autoFit: true, compressNonWorkdays });
    const vast = renderPrint({ showBarDates: true, autoFit: false, customZoom: fixedScaleStartDayWidth(fit.dayWidth ?? 0), compressNonWorkdays });
    ok(`jaar${compressNonWorkdays ? ' (werkdagas)' : ''}: vaste schaal niet breder dan passen (${fit.width} → ${vast.width})`,
      vast.width <= fit.width + 1e-6 && vast.width > fit.width - 1);
  }
  for (const reportFontScale of [1, 1.25]) {
    const smal: Partial<PrintOptions> = { autoFit: true, paperSize: 'A4', orientation: 'portrait', taskNameColumnWidth: 400, showCompletion: true, columnWidths: { start: 80, end: 80, complete: 60, duration: 60, wbs: 60 }, reportFontScale };
    const aan = renderPrint({ ...smal, showBarDates: true });
    const uit = renderPrint({ ...smal, showBarDates: false });
    ok(`A4 staand, letters ${reportFontScale * 100}%: eindige maten (${aan.width}, ${aan.dayWidth})`,
      Number.isFinite(aan.width) && Number.isFinite(aan.dayWidth ?? NaN) && (aan.dayWidth ?? 0) > 0);
    ok(`A4 staand, letters ${reportFontScale * 100}%: de tijdas groeit niet uit tot jaren (dagbreedte ${aan.dayWidth} tegen ${uit.dayWidth} zonder datums)`,
      (aan.dayWidth ?? 0) >= (uit.dayWidth ?? 0) * 0.5);
  }
  S().deleteTask(J);
  S().runCPM();
}

{
  S().updateTask(A, { name: 'Fundering '.repeat(60).trim() });
  const p = renderPrint({ showBarDates: true });
  const r0 = p.inRow(0);
  const bar0 = p.bar(0);
  const naam = r0.find(t => t.text.startsWith('Fundering'));
  ok(`lange naam: afgekapt met een ellips (${fmt(r0)})`, naam !== undefined && naam.text.endsWith('…'));
  ok(`lange naam: rechts van de balk, niet links (${fmt(r0)})`,
    naam !== undefined && bar0 !== undefined && naam.align === 'left' && naam.x > bar0.x + bar0.w);
  ok(`lange naam: datums blijven heel (${fmt(r0)})`, r0.some(t => t.text === '01-06-2026 – 05-06-2026'));
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-print-bar-dates: ${diffs.length} van ${checks} checks ROOD`);
  process.exit(1);
}
console.log(`check-print-bar-dates: alle ${checks} checks groen`);
checkVoltooid();
