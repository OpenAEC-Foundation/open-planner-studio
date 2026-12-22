import './domStub';
import { useAppStore } from '@/state/appStore';
import { fixedScaleStartDayWidth, renderReport, type PrintOptions } from '@/services/print/printPreview';
import type { Draw2D } from '@/services/pdf/draw2d';
import type { TaskTime } from '@/types/task';
import type { Resource, ResourceAssignment } from '@/types/resource';
import { BAR_LABEL_DARK, BAR_LABEL_LIGHT, doneBarTones, PRINT_PALETTE } from '@/engine/renderer/themePalette';
import { computeTileLayout } from '@/services/print/tileLayout';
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

interface TextCall { text: string; x: number; y: number; align: string; color: string }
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
    fillText(text: string, x: number, y: number) { texts.push({ text: String(text), x, y, align: String(st.textAlign), color: String(st.fillStyle) }); },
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
  const bars = (row: number) => rects.filter(r => r.x >= result.tableWidth && r.y >= result.headerHeight && r.h > 8 && rowOf(r.y) === row);
  const bar = (row: number) => bars(row)[0];
  const span = (row: number): Rect | undefined => {
    const all = bars(row);
    if (all.length === 0) return undefined;
    const left = Math.min(...all.map(r => r.x));
    const right = Math.max(...all.map(r => r.x + r.w));
    return { x: left, y: all[0].y, w: right - left, h: all[0].h };
  };
  const table = texts.filter(t => t.x < result.tableWidth && t.y >= result.headerHeight);
  return { header: texts.filter(t => t.y < result.headerHeight), chart, table, inRow, bar, bars, span, tableWidth: result.tableWidth, width: result.width, dayWidth: result.dayWidth };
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
  const timeWindow = { from: '2026-06-02', to: '2026-06-19' };
  const { header } = renderPrint({ timeWindow, contractWeekStart: '2026-06-07', weekStartDay: 'sunday' });
  const first = header.find(t => t.text === 'C1');
  const weekend = renderPrint({
    timeWindow: { from: '2026-06-06', to: timeWindow.to }, compressNonWorkdays: true, contractWeekStart: '2026-06-01',
  }).header;
  ok('bij een verborgen weekend staat de contractweek van maandag vooraan', weekend.find(t => /^C\d+$/.test(t.text))?.text === 'C2');
  ok('zondag 7 juni begint contractweek 1 onder de juiste kalenderweek', header.some(t => t.text === 'W24' && t.x === first?.x && t.y < first.y));
  ok('de eerste gedeeltelijke week telt mee bij uitsnijden', renderPrint({ timeWindow, contractWeekStart: '2026-06-01' }).header.some(t => t.text === 'C1'));
  const p = renderPrint({});
  ok('standaard geen contractweken', !p.header.some(t => /^C\d+$/.test(t.text)));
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
    const zet = (completion: number) => S().updateTask(J, { time: { ...S().tasks.find(t => t.id === J)!.time, completion } });
    zet(0.5);
    const half = renderPrint({ showBarDates: true, autoFit: true, showCompletion: true });
    const hr = half.inRow(rij);
    const hbar = half.span(rij);
    const hnaam = hr.find(t => t.text === 'Jaarwerk');
    const hdatums = hr.find(t => / – /.test(t.text));
    const grijs = doneBarTones(PRINT_PALETTE.normal, false).text;
    ok(`jaar half klaar: de grens loopt tussen naam en datums, dus in de balk (${fmt(hr)})`,
      hbar !== undefined && hnaam !== undefined && near(hnaam.x, hbar.x + INSET));
    ok(`jaar half klaar: de naam in de kleur van het voltooide deel, de datums in die van de rest (${JSON.stringify(hr)})`,
      hnaam?.color === grijs && hdatums !== undefined && hdatums.color !== grijs);
    if (hbar) {
      zet((INSET + 2 * CHAR_W) / hbar.w);
      const door = renderPrint({ showBarDates: true, autoFit: true, showCompletion: true });
      const dr = door.inRow(rij);
      ok(`jaar: de grens loopt door de naam, dus alles achter de balk (${fmt(dr)})`,
        dr.some(t => t.text.startsWith('Jaar')) && dr.every(t => t.x >= hbar.x + hbar.w));
    }
    zet(0);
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
  const V = S().addTask({ name: 'Voortgang', time: { durationUnit: 'days', scheduleDuration: 20 } as TaskTime });
  S().runCPM();
  S().updateTask(V, { time: { ...S().tasks.find(t => t.id === V)!.time, completion: 0.8 } });
  const rij = S().tasks.findIndex(t => t.id === V);
  const p = renderPrint({ showBarDates: true, showCompletion: true, timeWindow: { from: '2026-05-25', to: '2026-06-12' } });
  const r = p.inRow(rij);
  const bar = p.bar(rij);
  const grijs = doneBarTones(PRINT_PALETTE.normal, false).text;
  ok(`tijdvak, voortgang voorbij het eind: het label in de balk (${fmt(r)})`,
    bar !== undefined && r.some(t => t.text === 'Voortgang' && near(t.x, bar.x + INSET)));
  ok(`tijdvak, voortgang voorbij het eind: alles in de kleur van het voltooide deel (${JSON.stringify(r)})`,
    r.length === 3 && r.every(t => t.color === grijs));
  S().deleteTask(V);
  S().runCPM();
}

{
  const H = S().addTask({ name: 'Hamer', time: { durationUnit: 'days', scheduleDuration: 20 } as TaskTime });
  S().runCPM();
  const rij = S().tasks.findIndex(t => t.id === H);
  const gewoon = renderPrint({ showBarDates: true });
  const gbar = gewoon.bar(rij);
  ok(`hamock-opzet: als gewone taak past het label in de balk (${fmt(gewoon.inRow(rij))})`,
    gbar !== undefined && gewoon.inRow(rij).some(t => t.text === 'Hamer' && near(t.x, gbar.x + INSET)));
  S().updateTask(H, { isHammock: true });
  const p = renderPrint({ showBarDates: true });
  const r = p.inRow(rij);
  const bar = p.bar(rij);
  ok(`hamock: naam en datums nooit in de balk, maar erachter (${fmt(r)})`,
    bar !== undefined && r.some(t => t.text === 'Hamer') && r.every(t => t.x >= bar.x + bar.w));
  S().deleteTask(H);
  S().runCPM();
}

{
  const G = S().addTask({ name: 'Gesplitst', time: { durationUnit: 'days', scheduleDuration: 20 } as TaskTime });
  S().runCPM();
  const rij = S().tasks.findIndex(t => t.id === G);
  S().updateTask(G, { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 * 18, source: 'user' }] });
  const p = renderPrint({ showBarDates: true });
  const r = p.inRow(rij);
  const stukken = p.bars(rij);
  const eerste = stukken[0];
  const laatste = stukken[stukken.length - 1];
  ok(`gesplitst: opzet, twee stukken met een smal eerste stuk (${JSON.stringify(stukken)})`,
    stukken.length === 2 && eerste.w < 40 && laatste.x > eerste.x + eerste.w + 200);
  ok(`gesplitst: niets in het gat, het label staat achter de balk (${fmt(r)})`,
    laatste !== undefined && r.some(t => t.text === 'Gesplitst') && r.every(t => t.x >= laatste.x + laatste.w));
  S().updateTask(G, { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 * 3, source: 'user' }] });
  const vak = renderPrint({ showBarDates: true, timeWindow: { from: '2026-06-03', to: '2026-07-31' } });
  const vr = vak.inRow(rij);
  const vstukken = vak.bars(rij);
  const zichtbaar = vstukken[0];
  ok(`gesplitst, tijdvak begint in de pauze: opzet, alleen het tweede stuk is getekend, rechts van de tabelrand (${JSON.stringify(vstukken)}, tabel ${vak.tableWidth})`,
    vstukken.length === 1 && zichtbaar.x > vak.tableWidth + 2 * INSET);
  ok(`gesplitst, tijdvak begint in de pauze: het label in het getekende stuk, niet in de pauze (${fmt(vr)})`,
    zichtbaar !== undefined && vr.some(t => t.text === 'Gesplitst' && near(t.x, zichtbaar.x + INSET))
    && vr.every(t => t.x >= zichtbaar.x && t.x + w(t.text) <= zichtbaar.x + zichtbaar.w));
  S().deleteTask(G);
  S().runCPM();
}

{
  const K = S().addTask({ name: 'Kleuren', time: { durationUnit: 'days', scheduleDuration: 20 } as TaskTime });
  S().runCPM();
  const rij = S().tasks.findIndex(t => t.id === K);
  const resources: Resource[] = [
    { id: 'zwart', name: 'Zwart', type: 'LABOR', description: '', maxUnits: 1, color: '#111111' },
    { id: 'geel', name: 'Geel', type: 'LABOR', description: '', maxUnits: 1, color: '#FACC15' },
  ];
  const assignments: ResourceAssignment[] = [
    { id: 'a1', taskId: K, resourceId: 'zwart', unitsPerDay: 1 },
    { id: 'a2', taskId: K, resourceId: 'geel', unitsPerDay: 1 },
  ];
  const p = renderPrint({ showBarDates: true, resources, assignments, barColorSelection: { mode: 'category', field: { src: 'resource' } } });
  const r = p.inRow(rij);
  const naam = r.find(t => t.text === 'Kleuren');
  const datums = r.find(t => / – /.test(t.text));
  ok(`twee kleuren: de naam op zwart in licht (${JSON.stringify(r)})`, naam?.color === BAR_LABEL_LIGHT);
  ok(`twee kleuren: de datums op geel in donker (${JSON.stringify(r)})`, datums?.color === BAR_LABEL_DARK);
  S().deleteTask(K);
  S().runCPM();
}

{
  const T = S().addTask({ name: 'Uren', time: { durationUnit: 'days', scheduleDuration: 1 } as TaskTime });
  S().runCPM();
  const tijd = S().tasks.find(t => t.id === T)!.time;
  S().updateTask(T, { time: { ...tijd, scheduleStart: '2026-06-01T10:00', scheduleFinish: '2026-06-01T14:00', earlyStart: '2026-06-01T10:00', earlyFinish: '2026-06-01T14:00' } });
  const rij = S().tasks.findIndex(t => t.id === T);
  const r = renderPrint({ showBarDates: true }).inRow(rij);
  ok(`zelfde dag met tijden: één datum, beide tijden (${fmt(r)})`, r.some(t => t.text === '01-06-2026 10:00 – 14:00'));
  S().deleteTask(T);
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
  ok(`lange naam: past naam en datums niet samen, dan alleen de naam, nooit ingekort voor de datums (${fmt(r0)})`,
    !r0.some(t => t.text === '01-06-2026 – 05-06-2026' || t.text === SEP));
}

{
  S().updateTask(A, { name: 'Fundering' });
  const range = '01-06-2026 – 05-06-2026';
  const ruim = renderPrint({ showBarDates: true, timeWindow: { from: '2026-06-01', to: '2026-06-12' } });
  const bar = ruim.bar(0);
  const room = bar ? ruim.width - 10 - (bar.x + bar.w + BAR_LABEL_GAP) : 0;
  const r0 = ruim.inRow(0);
  ok(`krap papier: opzet, de datums passen wel, naam en scheiding niet (ruimte ${room})`,
    room >= w(range) && room < w(range) + 2 * GAP + w(SEP) + w('…'));
  ok(`krap papier: past het hele label niet, dan alleen de naam (${fmt(r0)})`,
    bar !== undefined && r0.some(t => t.text === 'Fundering' && near(t.x, bar.x + bar.w + BAR_LABEL_GAP)));
  ok(`krap papier: geen datums en geen scheiding zonder de naam (${fmt(r0)})`, !r0.some(t => t.text === range || t.text === SEP));
  const smal = renderPrint({ showBarDates: true, timeWindow: { from: '2026-06-01', to: '2026-06-09' } }).inRow(0);
  ok(`te krap voor de datums: dan alleen de naam (${fmt(smal)})`,
    smal.some(t => t.text === 'Fundering') && !smal.some(t => t.text === range || t.text === SEP));
}

{
  const vrij = renderPrint({ showBarDates: true }).inRow(1).find(t => t.text === 'Oplevering');
  ok('mijlpaal op papier, naam eerst: opzet', vrij !== undefined);
  const heel = w('Oplevering') + GAP + w(SEP) + GAP + w('08-06-2026');
  const staart = GAP + w(SEP) + GAP + w('08-06-2026');
  let gevonden = false;
  for (const to of ['2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14', '2026-06-15']) {
    if (!vrij) break;
    const p = renderPrint({ showBarDates: true, timeWindow: { from: '2026-05-25', to } });
    const room = p.width - 10 - vrij.x;
    if (room < staart + w('…') || room >= heel) continue;
    gevonden = true;
    const r1 = p.inRow(1);
    ok(`mijlpaal op papier, ruimte ${room}: de hele naam, nooit ingekort (${fmt(r1)})`,
      r1.some(t => t.text === 'Oplevering') && !r1.some(t => t.text.endsWith('…')));
    ok(`mijlpaal op papier, ruimte ${room}: zonder datum (${fmt(r1)})`, !r1.some(t => DATE.test(t.text) || t.text === SEP));
  }
  ok('mijlpaal op papier, naam eerst: opzet, een krappe ruimte gevonden', gevonden);
}

{
  S().newProject();
  S().setProject({ name: 'Vellen', startDate: '2026-06-01' });
  const AANTAL = 45;
  for (let d = 1; d <= AANTAL; d++) S().addTask({ name: `Taak ${d}`, time: { durationUnit: 'days', scheduleDuration: d } as TaskTime });
  S().runCPM();
  const p = renderPrint({ showBarDates: true, paperSize: 'A4', orientation: 'landscape', autoFit: false });
  const layout = computeTileLayout({
    paperSize: 'A4', orientation: 'landscape', mode: 'actual',
    logicalWidth: p.width, logicalHeight: 10_000, frozenColumnWidthPx: p.tableWidth,
  });
  const vellen = layout.columns.map((c, i) => {
    const venster = c.xWindows[c.xWindows.length - 1];
    return { left: i === 0 ? p.tableWidth : venster.srcX, right: venster.srcX + venster.srcW };
  });
  ok(`vellen: opzet, de tijdbalk loopt over meer vellen (${JSON.stringify(vellen)})`, vellen.length >= 2);
  const grens = vellen[0].right;
  let overDeGrens = 0;
  let metDatums = 0;
  for (let rij = 0; rij < AANTAL; rij++) {
    const r = p.inRow(rij);
    const span = p.span(rij);
    const stukken = r.filter(t => t.text === SEP || / – /.test(t.text) || t.text.startsWith('Taak'));
    if (!r.some(t => / – /.test(t.text))) continue;
    metDatums++;
    if (span && span.x < grens && span.x + span.w + BAR_LABEL_GAP + 60 > grens) overDeGrens++;
    const links = Math.min(...stukken.map(t => t.x));
    const vel = vellen.find(v => links >= v.left && links < v.right);
    ok(`vellen, rij ${rij}: naam, scheiding en datums op één vel (${fmt(stukken)}, vellen ${JSON.stringify(vellen)})`,
      vel !== undefined && stukken.every(t => t.x + w(t.text) <= vel.right));
  }
  ok(`vellen: opzet, rijen met datums rond de grens van het eerste vel (${overDeGrens} van ${metDatums})`, overDeGrens > 0);
}

{
  S().newProject();
  S().setProject({ name: 'Vellen, lange namen', startDate: '2026-06-01' });
  const LANG = 'Lange naam '.repeat(5).trim();
  const AANTAL = 45;
  const soorten = ['taak', 'fase', 'hamer', 'mijlpaal'] as const;
  type Soort = typeof soorten[number];
  const soortVan = new Map<string, Soort>();
  for (let d = 1; d <= AANTAL; d++) {
    const soort = soorten[d % soorten.length];
    const rij = soort === 'mijlpaal' ? 'taak' : soort;
    const naam = `${rij} ${d} ${LANG}`;
    soortVan.set(naam, rij);
    const id = S().addTask({ name: naam, time: { durationUnit: 'days', scheduleDuration: d } as TaskTime });
    if (soort === 'fase') {
      const kind = S().addTask({ name: `kind ${d}`, time: { durationUnit: 'days', scheduleDuration: d } as TaskTime });
      S().moveTask(kind, id);
    }
    if (soort === 'hamer') {
      const voor = S().addTask({ name: `voor ${d}`, time: { durationUnit: 'days', scheduleDuration: 1 } as TaskTime });
      const na = S().addTask({ name: `na ${d}`, time: { durationUnit: 'days', scheduleDuration: d } as TaskTime });
      S().updateTask(id, { isHammock: true });
      S().addSequence({ predecessorId: voor, successorId: id, type: 'START_START', lagDays: 0 });
      S().addSequence({ predecessorId: na, successorId: id, type: 'FINISH_FINISH', lagDays: 0 });
    }
    if (soort === 'mijlpaal') {
      const m = S().addTask({ name: `mijlpaal ${d}m ${LANG}`, isMilestone: true, time: { durationUnit: 'days', scheduleDuration: 0 } as TaskTime });
      soortVan.set(`mijlpaal ${d}m ${LANG}`, 'mijlpaal');
      S().addSequence({ predecessorId: id, successorId: m, type: 'FINISH_START', lagDays: 0 });
    }
  }
  S().runCPM();
  const kap = (soort: Soort) => (soort === 'mijlpaal' ? 200 : 260);
  for (const rtl of [false, true]) {
    const p = renderPrint({ showBarDates: true, paperSize: 'A4', orientation: 'landscape', autoFit: false, rtl });
    const layout = computeTileLayout({
      paperSize: 'A4', orientation: 'landscape', mode: 'actual',
      logicalWidth: p.width, logicalHeight: 10_000, frozenColumnWidthPx: p.tableWidth,
    });
    const vellen = layout.columns.map((c, i) => {
      const venster = c.xWindows[c.xWindows.length - 1];
      return { left: i === 0 ? p.tableWidth : venster.srcX, right: venster.srcX + venster.srcW };
    });
    const grens = vellen[0].right;
    const overDeGrens = new Set<Soort>();
    for (let rij = 0; rij < S().tasks.length; rij++) {
      const r = p.inRow(rij);
      if (r.some(t => t.text === SEP)) continue;
      const naam = r.find(t => /^(taak|fase|hamer|mijlpaal) /.test(t.text));
      if (!naam) continue;
      const vol = [...soortVan.keys()].find(k => k.startsWith(naam.text.replace(/…$/, '')));
      const soort = vol ? soortVan.get(vol)! : 'taak';
      if (vol && naam.x < grens && naam.x + w(vol) > grens) overDeGrens.add(soort);
      const vel = vellen.find(v => naam.x >= v.left && naam.x < v.right);
      ok(`lange namen${rtl ? ' rtl' : ''}, rij ${rij} (${soort}): alleen de naam blijft op het vel waar hij begint (${fmt([naam])}, vellen ${JSON.stringify(vellen)})`,
        vel !== undefined && naam.x + w(naam.text) <= vel.right);
      ok(`lange namen${rtl ? ' rtl' : ''}, rij ${rij} (${soort}): alleen de naam houdt zijn grens van ${kap(soort)} px (${fmt([naam])})`,
        w(naam.text) <= kap(soort));
    }
    ok(`lange namen${rtl ? ' rtl' : ''}: opzet, elke soort heeft een naam die over de grens van het eerste vel zou lopen (${[...overDeGrens].join(', ')})`,
      soorten.every(s => overDeGrens.has(s)));
  }
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-print-bar-dates: ${diffs.length} van ${checks} checks ROOD`);
  process.exit(1);
}
console.log(`check-print-bar-dates: alle ${checks} checks groen`);
checkVoltooid();
