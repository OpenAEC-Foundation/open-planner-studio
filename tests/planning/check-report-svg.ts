import './domStub';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixedScaleStartDayWidth, renderReport, REPORT_MIN_DAY_WIDTH, type PrintOptions, type RenderReportResult } from '@/services/print/printPreview';
import { computeTileLayout, footerLayoutWidthFor, footerRelayoutWidth, pageWindows, reportTileInput } from '@/services/print/tileLayout';
import type { Draw2D, TextAlign, TextBaseline } from '@/services/pdf/draw2d';
import {
  clipOpToWindow, fontClassCss, opsInWindow, opsToSvg, opToSvg, REPORT_PAGE_TEXT_RULE, reportFontClass, reportFontRule,
  SvgRecordingDraw2D, type SvgOp, type SvgTextMetrics,
} from '@/services/pdf/svgDraw2d';
import { createReportPaperRecorder, ganttTileOptions, recordReportPaper } from '@/services/print/reportPaperModel';
import { hitPaperRegion, pageLabel, reportPageSvg, reportPaperRegions } from '@/services/print/reportPaper';
import { DEFAULT_REPORT_ZONES } from '@/utils/reportZones';
import { readIFC } from '@/services/ifc/ifcReader';
import { ARABIC_REPORT_UNICODE_RANGE, reportFontStack } from '@/services/pdf/reportFont';
import { layoutRuns } from '@/services/pdf/bidiShape';
import { fontkit } from '@/services/pdf/fontkit';
import {
  assembleReportMeasureFonts, createReportTextMetrics, fontVerticalMetrics, parseReportFont,
  type ReportFontFiles, type ReportFontkitFont, type ReportMeasureFonts,
} from '@/services/pdf/reportTextMeasure';
import { paginateVectorToPdfBytes } from '@/services/print/paginateVector';
import { buildPrintRows, measureTableColumnWidths, measureTaskNameColumnWidth, nameCellFont } from '@/services/print/printPreview';
import type { PdfVectorDraw2D } from '@/services/pdf/pdfVectorDraw2d';
import type { Task } from '@/types/task';
import { checkVoltooid } from './checkKit';
import { fixtureLogo } from './houseStyleFixture';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg: string) => { console.log(`   XX ${msg}`); failures++; };
const ok = (cond: boolean, msg: string) => { if (!cond) fail(msg); };
const near = (a: number, b: number, eps = 0.011) => Math.abs(a - b) <= eps;

const ttf = (rel: string) => new Uint8Array(readFileSync(join(ROOT, rel)));
const FONT_DIR = 'src/services/pdf/fonts';
const INTER: ReportFontFiles = { regular: ttf(`${FONT_DIR}/Inter-Regular.ttf`), bold: ttf(`${FONT_DIR}/Inter-Bold.ttf`) };
const CARLITO: ReportFontFiles = { regular: ttf(`${FONT_DIR}/Carlito-Regular.ttf`), bold: ttf(`${FONT_DIR}/Carlito-Bold.ttf`) };
const ARABIC: ReportFontFiles = { regular: ttf(`${FONT_DIR}/NotoSansArabic-Regular.ttf`), bold: ttf(`${FONT_DIR}/NotoSansArabic-Bold.ttf`) };
const fkCreate = (bytes: Uint8Array) => (fontkit as unknown as { create(b: Uint8Array): ReportFontkitFont }).create(bytes);
const interFonts: ReportMeasureFonts = assembleReportMeasureFonts(fkCreate, INTER, { arabic: ARABIC, baseDir: 'ltr' });
const carlitoFonts: ReportMeasureFonts = assembleReportMeasureFonts(fkCreate, CARLITO, { interFallback: INTER, arabic: ARABIC, baseDir: 'ltr' });
const metrics: SvgTextMetrics = createReportTextMetrics(interFonts);

type Expected =
  | { k: 'rect'; x: number; y: number; w: number; h: number; paint: string; lw?: number; dash: string }
  | { k: 'path'; bbox: [number, number, number, number]; paint: string; lw?: number; dash: string }
  | { k: 'text'; text: string; x: number; y: number; font: string; fill: string; align: TextAlign; baseline: TextBaseline }
  | { k: 'image'; x: number; y: number; w: number; h: number; data: string };

function expectedOps(run: (mk: (w: number, h: number) => Draw2D) => RenderReportResult) {
  const ops: Expected[] = [];
  const st = { font: '10px sans-serif', fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, textAlign: 'left' as TextAlign, textBaseline: 'alphabetic' as TextBaseline, dash: '' };
  let pts: { x: number; y: number }[] = [];
  const d2d: Draw2D = {
    drawImage(image, x, y, w, h) { ops.push({ k: 'image', x, y, w, h, data: image.data }); },
    get font() { return st.font; }, set font(v) { st.font = v; },
    get fillStyle() { return st.fillStyle; }, set fillStyle(v) { st.fillStyle = v; },
    get strokeStyle() { return st.strokeStyle; }, set strokeStyle(v) { st.strokeStyle = v; },
    get lineWidth() { return st.lineWidth; }, set lineWidth(v) { st.lineWidth = v; },
    get textAlign() { return st.textAlign; }, set textAlign(v) { st.textAlign = v; },
    get textBaseline() { return st.textBaseline; }, set textBaseline(v) { st.textBaseline = v; },
    setLineDash(d) { st.dash = d.length > 0 && d.some(s => s > 0) ? d.join(' ') : ''; },
    fillRect(x, y, w, h) {
      if (w === 0 || h === 0) return;
      ops.push({ k: 'rect', x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h), paint: `fill:${st.fillStyle}`, dash: '' });
    },
    strokeRect(x, y, w, h) {
      ops.push({ k: 'rect', x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h), paint: `stroke:${st.strokeStyle}`, lw: st.lineWidth, dash: st.dash });
    },
    beginPath() { pts = []; },
    moveTo(x, y) { pts.push({ x, y }); },
    lineTo(x, y) { pts.push({ x, y }); },
    closePath() {},
    fill() { if (pts.length) ops.push({ k: 'path', bbox: bbox(pts), paint: `fill:${st.fillStyle}`, dash: '' }); },
    stroke() { if (pts.length) ops.push({ k: 'path', bbox: bbox(pts), paint: `stroke:${st.strokeStyle}`, lw: st.lineWidth, dash: st.dash }); },
    roundRect(x, y, w, h) { if (w < 0) return; pts = [{ x, y }, { x: x + w, y: y + h }]; },
    fillText(text, x, y) {
      if (!text) return;
      ops.push({ k: 'text', text, x, y, font: st.font, fill: st.fillStyle, align: st.textAlign, baseline: st.textBaseline });
    },
    measureText(text) { return { width: metrics.measure(text, st.font) }; },
  };
  const result = run(() => d2d);
  return { ops, result };
}
function bbox(pts: { x: number; y: number }[]): [number, number, number, number] {
  return [Math.min(...pts.map(p => p.x)), Math.min(...pts.map(p => p.y)), Math.max(...pts.map(p => p.x)), Math.max(...pts.map(p => p.y))];
}

function compare(label: string, expected: Expected[], rec: SvgRecordingDraw2D): void {
  if (expected.length !== rec.ops.length) {
    fail(`${label}: ${expected.length} opdrachten verwacht, SVG nam er ${rec.ops.length} op`);
    return;
  }
  for (let i = 0; i < expected.length; i++) {
    const e = expected[i];
    const o: SvgOp = rec.ops[i];
    const where = `${label} #${i}`;
    if (e.k !== o.k) { fail(`${where}: soort ${e.k} ↔ ${o.k}`); return; }
    if (e.k === 'rect' && o.k === 'rect') {
      const paint = o.stroke !== undefined ? `stroke:${o.stroke}` : `fill:${o.fill}`;
      if (!(near(e.x, o.x) && near(e.y, o.y) && near(e.w, o.w) && near(e.h, o.h)) || paint !== e.paint
        || (e.lw !== undefined && e.lw !== o.lw) || (o.dash ?? '') !== e.dash) {
        fail(`${where}: rechthoek ${JSON.stringify(e)} ↔ ${JSON.stringify(o)}`); return;
      }
    } else if (e.k === 'path' && o.k === 'path') {
      const paint = o.stroke !== undefined ? `stroke:${o.stroke}` : `fill:${o.fill}`;
      const half = o.stroke !== undefined ? (o.lw ?? 1) / 2 : 0;
      const sameBox = near(e.bbox[0] - half, o.b[0]) && near(e.bbox[1] - half, o.b[1]) && near(e.bbox[2] + half, o.b[2]) && near(e.bbox[3] + half, o.b[3]);
      if (!sameBox || paint !== e.paint || (e.lw !== undefined && e.lw !== o.lw) || (o.dash ?? '') !== e.dash) {
        fail(`${where}: pad ${JSON.stringify(e)} ↔ ${JSON.stringify({ ...o, d: o.d.slice(0, 60) })}`); return;
      }
    } else if (e.k === 'text' && o.k === 'text') {
      const anchor = e.align === 'center' ? 'middle' : e.align === 'right' ? 'end' : 'start';
      const y = e.y + metrics.baselineShift(e.font, e.baseline);
      if (e.text !== o.text || !near(e.x, o.x) || !near(y, o.y) || anchor !== o.anchor || e.fill !== o.fill || rec.fonts[o.font] !== e.font) {
        fail(`${where}: tekst ${JSON.stringify(e)} ↔ ${JSON.stringify({ ...o, font: rec.fonts[o.font] })}`); return;
      }
    } else if (e.k === 'image' && o.k === 'image') {
      if (!(near(e.x, o.x) && near(e.y, o.y) && near(e.w, o.w) && near(e.h, o.h)) || !o.href.endsWith(e.data)) {
        fail(`${where}: afbeelding ${JSON.stringify({ ...e, data: e.data.slice(0, 12) })} ↔ ${JSON.stringify({ ...o, href: o.href.slice(0, 40) })}`); return;
      }
    }
  }
}

const project = readIFC(readFileSync(join(ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'utf8'));
const baseOptions = (over: Partial<PrintOptions> = {}): PrintOptions => ({
  showCritical: true, showFloat: true, showDeps: true, showWeekends: true, showLegend: true,
  showTaskNames: true, showCompletion: true, autoFit: true, customZoom: 22,
  paperSize: 'A3', orientation: 'landscape', companyName: 'Bouw & <Co> "BV"',
  locale: 'nl', calendars: [project.calendar], resources: project.resources, assignments: project.assignments,
  projectStartDate: project.project.startDate, projectEndDate: project.project.endDate,
  statusLine: 'statusDate', statusDate: project.project.startDate,
  ...over,
});
const HOUSE_STYLE_CONTACT_LINES = ['Bouw BV · Bouwstraat 12 · 2611 AB Delft', '+31 15 123 45 67 · planning@voorbeeld.nl · https://voorbeeld.nl'];
const renderWith = (options: PrintOptions) => (mk: (w: number, h: number) => Draw2D) =>
  renderReport(mk, project.tasks, project.sequences, project.calendar, project.project.name, options);

const variants: [string, PrintOptions][] = [
  ['standaard', baseOptions()],
  ['A4 staand, vaste schaal', baseOptions({ paperSize: 'A4', orientation: 'portrait', autoFit: false, customZoom: 30 })],
  ['zonder tekst en relaties', baseOptions({ showTaskNames: false, showDeps: false, showLegend: false, statusLine: 'progress' })],
  ['met eigen kolom', baseOptions({ tableColumns: [
    { key: 'task.name', builtin: 'name' }, { key: 'x.kolom', header: 'Eigen <kop>', align: 'center', cells: new Map([[project.tasks[0].id, 'a & b']]) },
  ] })],
  ['letter Carlito', baseOptions({ fontFamily: reportFontStack('carlito') })],
  ['logo links, groot, met contact', baseOptions({
    logo: fixtureLogo('image/png'), logoPosition: 'left', logoSize: 'large', contactLines: HOUSE_STYLE_CONTACT_LINES,
  })],
  ['logo rechts, JPEG', baseOptions({ logo: fixtureLogo('image/jpeg'), logoPosition: 'right', logoSize: 'medium' })],
];
for (const [label, options] of variants) {
  let svg: SvgRecordingDraw2D | undefined;
  const svgResult = renderWith(options)((w, h) => { svg = new SvgRecordingDraw2D(w, h, metrics); return svg; });
  const { ops, result } = expectedOps(renderWith(options));
  ok(!!svg, `${label}: de render maakt een SVG-tekenvlak`);
  if (!svg) continue;
  ok(svg.width === result.width && svg.height === result.height, `${label}: tekenvlak even groot als de render`);
  ok(svgResult.width === result.width && svgResult.height === result.height && svgResult.tableWidth === result.tableWidth,
    `${label}: zelfde maten met beide backends`);
  ok(ops.length > 200, `${label}: genoeg opdrachten om te vergelijken (${ops.length})`);
  compare(label, ops, svg);
}

{
  const plain = expectedOps(renderWith(baseOptions()));
  const texts = (ops: Expected[]) => ops.filter((op): op is Extract<Expected, { k: 'text' }> => op.k === 'text').map(op => op.text);
  ok(!plain.ops.some(op => op.k === 'image'), 'huisstijl: zonder logo tekent de kop geen afbeelding');
  ok(!texts(plain.ops).includes('Open Planner Studio'), 'huisstijl: de Engelse vermelding in de marge is de enige merknaam');
  ok(plain.result.projectHeaderHeight === 64, `huisstijl: zonder logo blijft de kop 64 hoog (kreeg ${plain.result.projectHeaderHeight})`);
  const logo = fixtureLogo('image/png');
  const heights: number[] = [];
  for (const logoSize of ['small', 'medium', 'large'] as const) {
    const run = expectedOps(renderWith(baseOptions({ logo, logoSize, logoPosition: 'right' })));
    heights.push(run.result.projectHeaderHeight ?? 0);
    const images = run.ops.filter((op): op is Extract<Expected, { k: 'image' }> => op.k === 'image');
    ok(images.length === 1, `huisstijl ${logoSize}: één logo in de kop (kreeg ${images.length})`);
    const image = images[0];
    if (image) {
      ok(near(image.w / image.h, logo.width / logo.height), `huisstijl ${logoSize}: het logo houdt zijn verhouding`);
      ok(image.y >= 0 && image.y + image.h <= (run.result.projectHeaderHeight ?? 0), `huisstijl ${logoSize}: het logo past in de kop`);
      ok(near(image.x + image.w, run.result.width - 10, 1), `huisstijl ${logoSize}: rechts uitgelijnd op de kantlijn`);
    }
    ok(!texts(run.ops).slice(0, 4).includes('Open Planner Studio'), `huisstijl ${logoSize}: een logo rechts vervangt het merk in de kop`);
  }
  ok(heights[0] === 64 && heights[1] === 64 && heights[2] === 88, `huisstijl: alleen het grote logo laat de kop groeien (${heights.join(', ')})`);
  const left = expectedOps(renderWith(baseOptions({ logo, logoSize: 'large', logoPosition: 'left', contactLines: HOUSE_STYLE_CONTACT_LINES })));
  const leftImage = left.ops.find((op): op is Extract<Expected, { k: 'image' }> => op.k === 'image');
  const name = left.ops.find((op): op is Extract<Expected, { k: 'text' }> => op.k === 'text' && op.text !== 'Open Planner Studio');
  ok(!!leftImage && !!name && name.x >= leftImage.x + leftImage.w, 'huisstijl links: de projectnaam begint rechts van het logo');
  ok(!texts(left.ops).includes('Open Planner Studio'), 'huisstijl links: logo en contact krijgen geen dubbele merknaam');
  for (const line of HOUSE_STYLE_CONTACT_LINES) ok(texts(left.ops).includes(line), `huisstijl: contactregel in de voet (${line})`);

  const wide = baseOptions({ paperSize: 'A4', orientation: 'portrait', autoFit: false, customZoom: 30, logo, logoSize: 'large', logoPosition: 'right' });
  const firstPass = expectedOps(renderWith(wide)).result;
  const sheets = computeTileLayout(reportTileInput(firstPass, ganttTileOptions(wide, true, false)));
  const sheetWidth = footerRelayoutWidth(sheets, firstPass.width);
  ok(sheets.cols > 1 && sheetWidth !== undefined, `huisstijl over meer bladen: de kop krijgt de breedte van het eerste blad, ook zonder herhaalde voet (${sheets.cols} kolommen)`);
  if (sheetWidth !== undefined) {
    const narrowed = expectedOps(renderWith({ ...wide, footerLayoutWidth: sheetWidth }));
    const sheetImage = narrowed.ops.find((op): op is Extract<Expected, { k: 'image' }> => op.k === 'image');
    ok(!!sheetImage && near(sheetImage.x + sheetImage.w, sheetWidth - 10, 1) && sheetImage.x >= 0,
      `huisstijl over meer bladen: het logo staat rechts binnen het eerste blad (${sheetImage ? sheetImage.x + sheetImage.w : '-'} ≤ ${sheetWidth})`);
    ok(!!sheetImage && sheetImage.w <= sheetWidth * 0.4 + 1e-6, 'huisstijl over meer bladen: het logo is hoogstens 40% van het blad breed');
  }
  const plainSheets = computeTileLayout(reportTileInput(expectedOps(renderWith({ ...wide, logo: undefined })).result, ganttTileOptions(wide, true, false)));
  ok(footerLayoutWidthFor(plainSheets) === sheetWidth, 'ook zonder logo passen de kop en de eenmalige voet op één blad');

  const wideLogo = { ...fixtureLogo('image/png'), width: 700, height: 100 };
  const twoSheets = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name, baseOptions({
    paperSize: 'A4', orientation: 'portrait', autoFit: true, timelineColumns: 2, taskNameColumnWidth: 400,
    logo: wideLogo, logoPosition: 'right', logoSize: 'large',
  }), true, true, metrics);
  const logoBox = twoSheets.recording.ops.find(op => op.k === 'image')?.b;
  ok(twoSheets.layout.cols === 2 && !!logoBox, `huisstijl, twee tijdlijnbladen: één logo over ${twoSheets.layout.cols} bladen`);
  if (logoBox) {
    for (let sheet = 0; sheet < twoSheets.layout.cols; sheet++) {
      const touching = pageWindows(twoSheets.layout, sheet).filter(w => logoBox[2] > w.srcX && logoBox[0] < w.srcX + w.srcW
        && logoBox[3] > w.srcY && logoBox[1] < w.srcY + w.srcH);
      const whole = touching.filter(w => logoBox[0] >= w.srcX - 1e-6 && logoBox[2] <= w.srcX + w.srcW + 1e-6
        && logoBox[1] >= w.srcY - 1e-6 && logoBox[3] <= w.srcY + w.srcH + 1e-6);
      ok(touching.length === 1 && whole.length === 1,
        `huisstijl, twee tijdlijnbladen: blad ${sheet + 1} toont het hele logo één keer en geen stuk ervan (${touching.length} vensters raken het, ${whole.length} heel)`);
    }
  }

  for (const repeatFooter of [true, false]) {
    const paper = recordReportPaper(project.tasks, project.sequences, project.calendar, 'Project links', baseOptions({
      paperSize: 'A4', orientation: 'portrait', autoFit: true, timelineColumns: 2, logo: wideLogo, logoSize: 'large',
      projectAuthor: 'Planner rechts', reportTitle: 'Type midden', showLegend: false,
      zones: {
        header: { visible: true, left: 'projectName', center: 'reportType', right: 'author', cuts: [30, 70] },
        footer: { visible: true, left: 'logo', center: 'pageNumber', right: 'empty', cuts: [40, 65] },
      },
    }), true, repeatFooter, metrics);
    const { layout, recording } = paper;
    const total = layout.rows * layout.cols;
    for (let i = 0; i < total; i++) {
      const svg = reportPageSvg(recording, layout, i);
      const hasFooter = repeatFooter || i >= total - layout.cols;
      for (const label of ['Project links', 'Type midden', 'Planner rechts', `${i + 1} / ${total}`]) {
        ok(svg.split('>' + label + '</text>').length === 2, `blad ${i + 1} heeft precies één ${label}`);
      }
      ok((svg.match(/<image /g) ?? []).length === (hasFooter ? 1 : 0), `één heel logo op elk blad met voet (herhalen ${repeatFooter}, blad ${i + 1})`);
      const number = pageLabel(layout, i);
      ok(hasFooter ? number.align === 'center' && number.y < layout.pageHeightPt - layout.marginPt : number.align === 'right',
        `blad ${i + 1}: nummer in het gekozen vak of in de marge als de voet ontbreekt`);
    }
  }
  const numbered = (cuts: [number, number]) => recordReportPaper([project.tasks.find(t => !t.childIds.length)!], [], project.calendar, 'Project', baseOptions({
    paperSize: 'A4', orientation: 'landscape', autoFit: false, customZoom: 2, taskNameColumnWidth: 40,
    tableColumns: [{ key: 'task.name', builtin: 'name' }], timeWindow: { from: '2026-03-02', to: '2026-03-03' },
    projectAuthor: 'I', showLegend: false,
    zones: {
      header: { visible: false, left: 'empty', center: 'empty', right: 'empty', cuts: [33, 66] },
      footer: { visible: true, left: 'pageNumber', center: 'author', right: 'empty', cuts },
    },
  }), true, true, metrics);
  const fitting = numbered([56, 80]);
  const fitted = pageLabel(fitting.layout, 0);
  ok(fitted.align === 'left' && fitted.y < fitting.layout.pageHeightPt - fitting.layout.marginPt
    && reportPageSvg(fitting.recording, fitting.layout, 0).includes('>1 / 1</text>'), 'het smalle nummer 1 / 1 past in het gekozen linkervak');
  const narrow = numbered([12, 24]);
  const narrowNumber = pageLabel(narrow.layout, 0);
  ok(narrowNumber.align === 'right' && narrowNumber.y > narrow.layout.pageHeightPt - narrow.layout.marginPt
    && reportPageSvg(narrow.recording, narrow.layout, 0).includes('>1 / 1</text>'), 'paginanummer in de marge als het eigen vak te smal is');
  const annotated = recordReportPaper(project.tasks, project.sequences, project.calendar, 'Project', baseOptions({
    paperSize: 'A4', orientation: 'portrait', autoFit: true, timelineColumns: 2, logo: wideLogo, showLegend: true,
    zones: {
      header: {
        visible: true, left: 'logo', center: { kind: 'text', text: 'Ter controle\nA & B' },
        right: { kind: 'image', image: fixtureLogo('image/jpeg'), size: 'large' }, cuts: [30, 70],
      },
      footer: {
        visible: true, left: { kind: 'image', image: fixtureLogo('image/png'), size: 'small' },
        center: 'pageNumber', right: { kind: 'text', text: 'Revisie C\n<concept>' }, cuts: [35, 65],
      },
    },
  }), true, true, metrics);
  const annotatedSheets = annotated.layout.cols * annotated.layout.rows;
  for (let i = 0; i < annotatedSheets; i++) {
    const svg = reportPageSvg(annotated.recording, annotated.layout, i);
    ok((svg.match(/<image /g) ?? []).length === 3 && svg.includes('data:image/jpeg'),
      `eigen afbeeldingen en projectlogo passen op blad ${i + 1}`);
    for (const text of ['Ter controle', 'A &amp; B', 'Revisie C', '&lt;concept&gt;', `${i + 1} / ${annotatedSheets}`]) {
      ok(svg.split('>' + text + '</text>').length === 2, `eigen regels en bladnummer op blad ${i + 1} staan elk één keer op papier (${text})`);
    }
  }

  const hidden = recordReportPaper(project.tasks, project.sequences, project.calendar, 'Zonder kop', baseOptions({
    logo, showLegend: false, zones: {
      header: { ...DEFAULT_REPORT_ZONES.header, visible: false },
      footer: { ...DEFAULT_REPORT_ZONES.footer, visible: false },
    },
  }), true, true, metrics);
  const hiddenPage = reportPageSvg(hidden.recording, hidden.layout, 0);
  ok(!hiddenPage.includes('Zonder kop') && !hiddenPage.includes('<image ') && hiddenPage.includes('Made with Open Planner Studio')
    && hidden.result.headerHeight === 44 && hidden.result.footerHeight === 0, 'zonder kop en voet blijven tijdas en vermelding staan');

  const leftLogo = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name, baseOptions({
    paperSize: 'A4', orientation: 'portrait', autoFit: true, timelineColumns: 2, taskNameColumnWidth: 400,
    logo: wideLogo, logoPosition: 'left', logoSize: 'large',
    companyName: 'Bouwcombinatie Noordelijke Randstad Infrastructuur en Utiliteitsbouw B.V.',
  }), true, true, metrics);
  const headerPx = leftLogo.layout.projectHeaderPx;
  const headerTexts = leftLogo.recording.ops.filter((op): op is Extract<typeof op, { k: 'text' }> => op.k === 'text' && op.b[3] <= headerPx + 1e-6);
  const logoLeft = leftLogo.recording.ops.find(op => op.k === 'image');
  const company = headerTexts.find(op => op.text.startsWith('Bouwcombinatie'));
  ok(leftLogo.layout.cols === 2 && !!logoLeft && !!company, `logo links, twee tijdlijnbladen: logo en bedrijfsregel in de kop over ${leftLogo.layout.cols} bladen`);
  const shownWhole = (sheet: number, b: readonly number[]) => {
    const spans = pageWindows(leftLogo.layout, sheet).filter(w => b[3] > w.srcY && b[1] < w.srcY + w.srcH)
      .map(w => ({ from: w.srcX, to: w.srcX + w.srcW, page: w.dstX - w.srcX * leftLogo.layout.scale }))
      .sort((x, y) => x.from - y.from);
    const runs: { from: number; to: number; page: number }[] = [];
    for (const span of spans) {
      const last = runs[runs.length - 1];
      if (last && Math.abs(last.to - span.from) < 1e-6 && Math.abs(last.page - span.page) < 1e-6) last.to = span.to;
      else runs.push({ ...span });
    }
    return runs.some(run => b[0] >= run.from - 1e-6 && b[2] <= run.to + 1e-6);
  };
  for (let sheet = 0; sheet < leftLogo.layout.cols; sheet++) {
    for (const [label, op] of [['het logo', logoLeft], ['de bedrijfsregel', company]] as const) {
      if (op) ok(shownWhole(sheet, op.b), `logo links, twee tijdlijnbladen: blad ${sheet + 1} toont ${label} helemaal (${op.b[0].toFixed(0)}–${op.b[2].toFixed(0)})`);
    }
  }

  const longName = 'Nieuwbouw multifunctioneel gezondheidscentrum met parkeergarage en woningen, fase 2, aan de Rijksstraatweg te Wassenaar';
  const footerRun = expectedOps((mk) => renderReport(mk, project.tasks, project.sequences, project.calendar, longName,
    baseOptions({ paperSize: 'A4', orientation: 'portrait', contactLines: HOUSE_STYLE_CONTACT_LINES })));
  const footerTop = footerRun.result.height - footerRun.result.footerHeight;
  const footerTexts = footerRun.ops.filter((op): op is Extract<Expected, { k: 'text' }> => op.k === 'text' && op.y >= footerTop);
  const rows = new Map<number, typeof footerTexts>();
  for (const text of footerTexts) rows.set(Math.round(text.y), [...(rows.get(Math.round(text.y)) ?? []), text]);
  let overlaps = 0;
  for (const row of rows.values()) {
    const spans = row.map(text => {
      const width = metrics.measure(text.text, text.font);
      return { left: text.align === 'right' ? text.x - width : text.x, right: text.align === 'right' ? text.x : text.x + width };
    })
      .sort((a, b) => a.left - b.left);
    for (let i = 1; i < spans.length; i++) if (spans[i].left < spans[i - 1].right - 0.5) overlaps++;
  }
  ok(footerTexts.length >= 4 && overlaps === 0, `huisstijl: een lange projectnaam en het contact overlappen niet in de voet (${overlaps} overlappingen in ${footerTexts.length} teksten)`);
  ok(footerTexts.some(text => text.text.startsWith('Nieuwbouw') && text.text.endsWith('…')), 'huisstijl: de lange projectnaam in de voet wordt ingekort');
}

{
  const branch = Array.from({ length: 4 }, (_, i) => ({
    ...project.tasks.find(t => !t.isSummary && !t.isMilestone)!,
    id: String(i), name: `Taak ${i}`, isSummary: i < 3,
    parentId: i ? String(i - 1) : null, childIds: i < 3 ? [String(i + 1)] : [],
  }));
  branch[3].time = { ...branch[3].time, isCritical: true };
  const longName = 'Renovation of the north annex and link corridor of the main railway station';
  const extraRows = Array.from({ length: 60 }, (_, i) => ({ ...branch[3], id: `extra${i}`, parentId: null }));
  for (const [width, repeat, tasks] of [[380, false, branch], [140, false, branch],
    [140, false, [...branch, ...extraRows]], [140, true, [...branch, ...extraRows]]] as const) {
    const { layout, recording } = recordReportPaper([...tasks], [], project.calendar, longName, baseOptions({
      paperSize: 'A4', orientation: 'portrait', timelineColumns: 2, reportFontScale: 125,
      tableColumns: [{ key: 'task.name', builtin: 'name' }], taskNameColumnWidth: width,
      contactLines: HOUSE_STYLE_CONTACT_LINES, barColorSelection: { mode: 'wbsLevel' },
      barColorsLegendLabels: { criticalOutline: 'Kritiek pad (rand)', wbsLevel: level => `WBS-niveau ${level}` },
    }), true, repeat, metrics);
    const labels = ['Kritiek pad (rand)', 'Speling', ...branch.map((_, i) => `WBS-niveau ${i + 1}`)];
    const entries = recording.ops.filter(op => op.k === 'text' && labels.includes(op.text));
    ok(layout.cols === 2 && (tasks.length === 4 || layout.rows > 1), 'WBS: twee tijdlijnbladen naast elkaar en alle rijen');
    const total = layout.rows * layout.cols;
    for (let sheet = 0; sheet < total; sheet++) {
      const svg = reportPageSvg(recording, layout, sheet);
      const hasFooter = repeat || sheet >= total - layout.cols;
      const windows = pageWindows(layout, sheet);
      ok(labels.every(label => svg.split(label).length === (hasFooter ? 2 : 1))
        && (!hasFooter || entries.every(({ b }) => windows.some(w => b[0] >= w.srcX && b[2] <= w.srcX + w.srcW
          && b[1] >= w.srcY && b[3] <= w.srcY + w.srcH))),
      `WBS: niveaus, kritiek pad en speling volledig op de juiste bladen (breedte ${width}, herhalen ${repeat}, blad ${sheet + 1}/${total})`);
    }
  }
}

for (const [label, options, rh, rf] of [
  ['één kolom', baseOptions(), true, true],
  ['tijdlijn over 3', baseOptions({ timelineColumns: 3, paperSize: 'A4' }), true, true],
  ['zonder herhaling', baseOptions({ timelineColumns: 2 }), false, false],
] as [string, PrintOptions, boolean, boolean][]) {
  const paper = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name, options, rh, rf, metrics);
  const tile = ganttTileOptions(options, rh, rf);
  const firstPass = renderWith(options)(() => new SvgRecordingDraw2D(1, 1, metrics));
  let layout = computeTileLayout(reportTileInput(firstPass, tile));
  const flw = footerRelayoutWidth(layout, firstPass.width);
  let pdfDims = firstPass;
  if (flw !== undefined) {
    pdfDims = renderWith({ ...options, footerLayoutWidth: flw })(() => new SvgRecordingDraw2D(1, 1, metrics));
    layout = computeTileLayout(reportTileInput(pdfDims, tile));
  }
  ok(JSON.stringify(paper.layout) === JSON.stringify(layout), `${label}: papier en PDF hebben dezelfde bladindeling`);
  ok(paper.result.height === pdfDims.height && paper.result.footerHeight === pdfDims.footerHeight, `${label}: zelfde render (hoogte, voet)`);
  ok(paper.passes === (flw !== undefined ? 2 : 1), `${label}: tweede render alleen voor een smallere voet`);
  if (label === 'tijdlijn over 3') {
    ok(paper.layout.cols === 3, `tijdlijn over 3: drie bladen naast elkaar (kreeg ${paper.layout.cols})`);
    ok(footerLayoutWidthFor(paper.layout) !== undefined, 'tijdlijn over 3: de voet wordt binnen één blad gelegd');
  }
}

{
  const carlito = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name,
    baseOptions({ fontFamily: reportFontStack('carlito') }), true, true, metrics);
  ok(carlito.recording.fonts.length > 0 && carlito.recording.fonts.every(f => f.includes('"OpsReportCarlito", InterPDF')),
    `letter: elke tekst op het papier in de gekozen letter, met Inter als terugval (${carlito.recording.fonts.join(' | ')})`);
  const options = baseOptions({ timelineColumns: 2, paperSize: 'A4' });
  const paper = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name, options, true, true, metrics);
  const { layout, recording } = paper;
  const total = layout.rows * layout.cols;
  ok(total >= 2, `blad: meer dan één blad (${total})`);
  const svg0 = reportPageSvg(recording, layout, 0, { pageLabelFont: '8px InterPDF, sans-serif' });
  const r2 = (v: number) => Math.round(v * 100) / 100;
  ok(svg0.startsWith('<svg') && svg0.includes(`viewBox="0 0 ${r2(layout.pageWidthPt)} ${r2(layout.pageHeightPt)}"`), 'blad: wortel-svg met viewBox in punten');
  const windows = pageWindows(layout, 0);
  const nested = (svg0.match(/<svg /g) ?? []).length - 1;
  ok(nested === windows.length, `blad: één geneste svg per venster (${nested} ↔ ${windows.length})`);
  ok(windows.length === 3, `blad: kop, body en voet als venster (kreeg ${windows.length})`);
  const label = pageLabel(layout, 0);
  for (const page of [0, total - 1]) {
    const sheet = reportPageSvg(recording, layout, page, { rtl: true });
    ok(sheet.split('Made with Open Planner Studio by OpenAEC Foundation').length === 2,
      `blad ${page + 1}: één Engelse vermelding, ook bij een rechts-naar-linksrapport`);
  }
  ok(label.text === `1 / ${total}` && svg0.includes(`>1 / ${total}</text>`), 'blad: paginanummer zoals de PDF');
  ok(svg0.includes('Bouw &amp; &lt;Co&gt; "BV"') && !svg0.includes('<Co>'), 'blad: tekst ge-escapet');
  ok(svg0.includes(`<rect width="${r2(layout.pageWidthPt)}" height="${r2(layout.pageHeightPt)}" fill="#ffffff"/>`), 'blad: wit papier, ook in donker thema');
  const bare = reportPageSvg(recording, layout, 0, { pageLabelFont: '8px InterPDF, sans-serif', embedFontStyle: false });
  ok(svg0.includes('<style>') && !bare.includes('<style>') && bare === svg0.replace(/<style>[^<]*<\/style>/, ''),
    'blad: zonder eigen <style> verder gelijk');
  ok(svg0.includes(`class="${reportFontClass(recording.fonts[0])}"`), 'blad: tekst met de letterklasse van de letter zelf');
  const windowCache = new Map<string, string[]>();
  const cached = [0, 0, 1].map(i => reportPageSvg(recording, layout, i, { pageLabelFont: '8px InterPDF, sans-serif', windowCache }));
  ok(cached[0] === svg0 && cached[1] === svg0 && cached[2] === reportPageSvg(recording, layout, 1, { pageLabelFont: '8px InterPDF, sans-serif' }) && windowCache.size > 0,
    `blad: met bewaarde vensters dezelfde bladen (${windowCache.size} vensters bewaard)`);

  const body0 = windows.find(w => w.srcY > 0 && w.dstY === layout.bodyTopPt)!;
  const inBody = opsInWindow(recording, body0.srcX, body0.srcY, body0.srcX + body0.srcW, body0.srcY + body0.srcH);
  const brute = recording.ops.map((op, i) => [op, i] as const)
    .filter(([op]) => op.b[2] >= body0.srcX && op.b[0] <= body0.srcX + body0.srcW && op.b[3] >= body0.srcY && op.b[1] <= body0.srcY + body0.srcH)
    .map(([, i]) => i);
  ok(JSON.stringify(inBody) === JSON.stringify(brute), `index: zelfde opdrachten als lineair zoeken (${inBody.length} ↔ ${brute.length})`);
  ok(inBody.length < recording.ops.length, 'index: een venster bevat niet alle opdrachten');
  const svg1 = reportPageSvg(recording, layout, 1, {});
  ok(svg1 !== svg0 && svg1.includes(`>2 / ${total}</text>`), 'blad 2: eigen inhoud en nummer');
  ok(!reportPageSvg(recording, layout, total, {}).includes('<svg x='), 'blad buiten bereik: geen vensters');

  const textOp: SvgOp = { k: 'text', x: 1, y: 2, text: 'a', font: 0, fill: '#000', anchor: 'start', b: [0, 0, 1, 1] };
  ok(opToSvg(textOp, 'f', true).includes('text-anchor="end"') && !opToSvg(textOp, 'f', false).includes('text-anchor'), 'rtl: start wordt end');
  ok(opToSvg({ ...textOp, anchor: 'middle' }, 'f', true).includes('text-anchor="middle"'), 'rtl: midden blijft midden');

  const line = (d: string, stroke = '#cccccc', lw = 1): SvgOp => ({ k: 'path', d, stroke, lw, b: [0, 0, 1, 1] });
  const box = (x: number, w: number, fill = '#ff0000'): SvgOp => ({ k: 'rect', x, y: 0, w, h: 2, fill, b: [0, 0, 1, 1] });
  const merged = opsToSvg([line('M0 0L1 0'), line('M0 1L1 1'), line('M0 2L1 2', '#000000'), textOp, box(0, 1), box(1, 1)], 'f');
  ok(merged.length === 4, `samenvoegen: 2 lijnen + 1 lijn + tekst + 2 vlakken = 4 elementen (kreeg ${merged.length})`);
  ok(merged[0] === '<path d="M0 0L1 0M0 1L1 1" fill="none" stroke="#cccccc" stroke-width="1"/>', `samenvoegen: lijnen achter elkaar in één pad (${merged[0]})`);
  ok(merged[2].startsWith('<text'), 'samenvoegen: tekst houdt zijn plek in de volgorde');
  ok(merged[3] === '<path d="M0 0h1v2h-1ZM1 0h1v2h-1Z" fill="#ff0000"/>', `samenvoegen: vlakken als subpaden met de klok mee (${merged[3]})`);
  ok(opsToSvg([line('M0 0L1 0', 'rgba(0,0,0,0.5)'), line('M0 1L1 1', 'rgba(0,0,0,0.5)')], 'f').length === 2,
    'samenvoegen: doorzichtige lijnen blijven los (overlap zou donkerder worden)');
  ok(opsToSvg([line('M0 0L1 0', '#cccccc', 1), line('M0 1L1 1', '#cccccc', 2)], 'f').length === 2, 'samenvoegen: andere lijndikte blijft los');
  const run = opsToSvg([line('M0 0L1 0', '#cccccc', 1), line('M0 1L1 1', '#cccccc', 2), line('M0 2L1 2', '#cccccc', 1), textOp,
    line('M0 3L1 3', '#cccccc', 1)], 'f');
  ok(run.length === 4 && run[0].startsWith('<path d="M0 0L1 0M0 2L1 2"') && run[1].includes('stroke-width="2"') && run[2].startsWith('<text'),
    `samenvoegen: één kleurreeks, één pad per dikte; tekst breekt de reeks (${run.length}: ${run[0]})`);

  {
    const clip = (op: SvgOp) => clipOpToWindow(op, 0, 0, 100, 50);
    const rect = clip({ k: 'rect', x: -100, y: 10, w: 300, h: 10, fill: '#ff0000', b: [-100, 10, 200, 20] });
    ok(rect?.k === 'rect' && rect.x === -4 && rect.w === 108 && rect.y === 10 && rect.h === 10,
      `afknippen: rechthoek tot het venster plus 4 px marge (${JSON.stringify(rect)})`);
    ok(clip({ k: 'rect', x: 200, y: 0, w: 10, h: 10, fill: '#ff0000', b: [200, 0, 210, 10] }) === null, 'afknippen: rechthoek buiten het venster valt weg');
    const dashedRect: SvgOp = { k: 'rect', x: -100, y: 0, w: 300, h: 10, stroke: '#000000', lw: 1, dash: '4 2', b: [-100.5, -0.5, 200.5, 10.5] };
    ok(clip(dashedRect) === dashedRect, 'afknippen: gestreepte rand blijft heel (de strepen lopen rondom)');
    const filled: SvgOp = { k: 'path', d: 'M-100 0L200 0L200 10Z', fill: '#0000ff', b: [-100, 0, 200, 10] };
    ok(clip(filled) === filled, 'afknippen: gevuld pad blijft heel');
    const inside: SvgOp = { k: 'path', d: 'M10 10L20 10', stroke: '#cccccc', lw: 1, b: [10, 9.5, 20, 10.5], pts: [[10, 10, 20, 10]] };
    ok(clip(inside) === inside, 'afknippen: een lijn binnen het venster blijft dezelfde opdracht');
    const grid = clip({ k: 'path', d: 'M50 -5000L50 5000', stroke: '#cccccc', lw: 1, b: [49.5, -5000, 50.5, 5000], pts: [[50, -5000, 50, 5000]] });
    ok(grid?.k === 'path' && grid.d === 'M50 -5L50 55', `afknippen: rasterlijn over 10.000 px ingekort tot het venster (${grid?.k === 'path' ? grid.d : grid})`);
    ok(clip({ k: 'path', d: 'M50 -100L50 0', stroke: '#cccccc', lw: 1, b: [49.5, -100, 50.5, 0], pts: [[50, -100, 50, 0]] }) === null,
      'afknippen: een lijn die alleen de bovenrand raakt, valt weg (platte uiteinden tekenen daar niets)');
    const dep = clip({ k: 'path', d: 'M-1000 10L50 10L50 1000', stroke: '#000000', lw: 1, dash: '6 4', b: [-1000.5, 9.5, 50.5, 1000], pts: [[-1000, 10, 50, 10, 50, 1000]] });
    const depD = dep?.k === 'path' ? dep.d : '';
    const startX = Number(/^M(-?[\d.]+) /.exec(depD)?.[1]);
    ok(depD.includes('L50 10') && Number.isFinite(startX) && startX <= -5 && startX > -16 && (startX + 1000) % 10 === 0 && /L50 5[0-9](\.\d+)?$/.test(depD),
      `afknippen: streeplijn begint op een hele periode (fase gelijk), de hoek blijft, het eind valt weg (${depD})`);
    ok(dep?.k === 'path' && dep.pts === undefined, 'afknippen: een afgeknipte lijn draagt geen oude punten meer');
  }

  {
    const font = 'bold 9px InterPDF, sans-serif';
    ok(reportFontClass(font) === reportFontClass(font) && reportFontClass(font) !== reportFontClass('9px InterPDF, sans-serif'),
      'letterklasse: volgt uit de letter zelf');
    ok(/^rf[0-9a-z]+$/.test(reportFontClass(font)), `letterklasse: geldige CSS-naam (${reportFontClass(font)})`);
    ok(reportFontRule(font) === `.${reportFontClass(font)}{font:${font}}`, 'letterregel: de canvas-letter als CSS-font');
    ok(fontClassCss([font]).endsWith(REPORT_PAGE_TEXT_RULE), 'lettercss: met de vaste tekstregel');
  }
  const stubMetrics: SvgTextMetrics = { measure: () => 1, baselineShift: () => 0 };
  const rec = new SvgRecordingDraw2D(10, 10, stubMetrics);
  rec.fillStyle = '#ff0000';
  rec.fillRect(2, 0, -1, 2);
  const negRect = rec.ops[0];
  ok(negRect?.k === 'rect' && negRect.x === 1 && negRect.w === 1, 'samenvoegen: de opname zet een negatieve breedte recht (geen gat door de draairichting)');

  const regions = reportPaperRegions(paper.result, layout, 0);
  const ids = regions.regions.map(r => r.id);
  ok(['header', 'columns', 'chart', 'footer'].every(id => ids.includes(id as never)), `delen: kop, kolommen, balken en voet op blad 1 (${ids.join(',')})`);
  const header = regions.regions.find(r => r.id === 'header')!.rects[0];
  ok(near(header.y, layout.marginPt, 0.5), 'delen: de kop begint bij de bovenmarge');
  const centre = (r: { x: number; y: number; w: number; h: number }) => [r.x + r.w / 2, r.y + r.h / 2] as const;
  const [hx, hy] = centre(header);
  ok(hitPaperRegion(regions, hx, hy)?.id === 'header', 'klik in de kop ⇒ kop');
  const col = regions.columns.find(c => c.key === 'start');
  ok(!!col, 'delen: kolom Start op blad 1');
  if (col) {
    const [cx] = centre(col);
    const bodyCols = regions.regions.find(r => r.id === 'columns')!.rects.find(r => r.y >= layout.bodyTopPt - 0.01)!;
    const hit = hitPaperRegion(regions, cx, bodyCols.y + 5);
    ok(hit?.id === 'columns' && hit.column === 'start', `klik in de tabel ⇒ kolom start (kreeg ${JSON.stringify(hit)})`);
  }
  const chart = regions.regions.find(r => r.id === 'chart')!.rects.find(r => r.y >= layout.bodyTopPt - 0.01)!;
  ok(hitPaperRegion(regions, chart.x + chart.w / 2, chart.y + 10)?.id === 'chart', 'klik in de balken ⇒ balken en tijdlijn');
  const footer = regions.regions.find(r => r.id === 'footer')!.rects[0];
  ok(near(footer.y, layout.footerTopPt, 0.5), 'delen: de voet staat waar de PDF hem zet');
  ok(hitPaperRegion(regions, 2, 2) === null, 'klik in de marge ⇒ geen deel (stap Pagina)');
  const regions1 = reportPaperRegions(paper.result, layout, 1);
  ok(!regions1.regions.some(r => r.id === 'chart' && r.rects.some(rr => rr.x < layout.marginPt + 1 && rr.w > layout.pageWidthPt / 2)),
    'blad 2: de balken beginnen na de herhaalde tabelstrook');
}

{
  interface DrawnText { text: string; font: string }
  const noteTexts = <T extends object>(target: T, notes: DrawnText[]): T => new Proxy(target, {
    get(t, prop) {
      if (prop === 'fillText') {
        return (text: string, x: number, y: number) => {
          if (text) notes.push({ text, font: (t as unknown as Draw2D).font });
          (t as unknown as Draw2D).fillText(text, x, y);
        };
      }
      const v = Reflect.get(t, prop, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
    set(t, prop, value) { return Reflect.set(t, prop, value, t); },
  });

  const studioOptions = (fonts: ReportMeasureFonts, tasks: Task[], over: Partial<PrintOptions>, fullNames: boolean): PrintOptions => {
    const m = createReportTextMetrics(fonts);
    const options = baseOptions(over);
    const rows = buildPrintRows(tasks, undefined);
    const columnWidths = measureTableColumnWidths(rows, {
      showCompletion: options.showCompletion ?? false, numberLocale: 'nl', calendar: project.calendar, calendars: [project.calendar],
      fontFamily: options.fontFamily, tableColumns: options.tableColumns,
    }, (text, font) => m.measure(text, font));
    const taskNameColumnWidth = fullNames
      ? measureTaskNameColumnWidth(rows, (text, bold) => m.measure(text, nameCellFont(bold, options.fontFamily)))
      : 130;
    return { ...options, columnWidths, taskNameColumnWidth };
  };

  const carlitoMissing = [0x2300, 0x2316, 0x2192, 0x2264, 0x2713].find(cp => !carlitoFonts.regular.hasGlyphForCodePoint(cp) && interFonts.regular.hasGlyphForCodePoint(cp));
  const leaves = project.tasks.filter(t => t.childIds.length === 0);
  const renamed = new Map<string, string>([
    [leaves[1].id, 'Stakeholder management en afstemming met de gemeente over de bouwlogistiek'],
    [leaves[2].id, 'Afstemming -> opdrachtgever'],
    [leaves[3].id, `Peil ${String.fromCodePoint(carlitoMissing ?? 0x2264)} 0,00 controleren`],
    [leaves[4].id, 'تسليم المفتاح'],
  ]);
  const tasks: Task[] = project.tasks.map(t => (renamed.has(t.id) ? { ...t, name: renamed.get(t.id)! } : t));
  ok(carlitoMissing !== undefined, 'fixture: een teken dat Carlito mist en Inter heeft');

  const variants: [string, ReportMeasureFonts, ReportFontFiles, Partial<PrintOptions>, boolean, boolean][] = [
    ['standaard (A3 liggend, namen afkappen)', interFonts, INTER, {}, false, true],
    ['namen volledig', interFonts, INTER, {}, true, true],
    ['A4 staand, tijdlijn over 2', interFonts, INTER, { paperSize: 'A4', orientation: 'portrait', timelineColumns: 2 }, false, true],
    ['vaste schaal, zonder herhaling', interFonts, INTER, { autoFit: false, customZoom: 18 }, false, false],
    ['Carlito met Inter als terugval', carlitoFonts, CARLITO, { fontFamily: reportFontStack('carlito') }, true, true],
    ['huisstijl: logo groot, contact, tijdlijn over 2', interFonts, INTER, {
      logo: fixtureLogo('image/jpeg'), logoPosition: 'right', logoSize: 'large', contactLines: HOUSE_STYLE_CONTACT_LINES,
      paperSize: 'A4', timelineColumns: 2,
    }, false, true],
  ];
  const subsetFont = async (bytes: Uint8Array) => bytes;
  for (const [label, fonts, files, over, fullNames, repeat] of variants) {
    const options = studioOptions(fonts, tasks, over, fullNames);
    const m = createReportTextMetrics(fonts);
    const paper = recordReportPaper(tasks, project.sequences, project.calendar, project.project.name, options, repeat, repeat, m);
    const svgTexts = paper.recording.ops.filter((op): op is Extract<SvgOp, { k: 'text' }> => op.k === 'text');

    const passes: { notes: DrawnText[]; d2d?: PdfVectorDraw2D }[] = [];
    const pdfBytes = await paginateVectorToPdfBytes(
      (make, footerLayoutWidth) => {
        const pass: { notes: DrawnText[]; d2d?: PdfVectorDraw2D } = { notes: [] };
        passes.push(pass);
        return renderReport((w, h) => {
          const d2d = make(w, h) as PdfVectorDraw2D;
          pass.d2d = d2d;
          return noteTexts(d2d, pass.notes);
        }, tasks, project.sequences, project.calendar, project.project.name, { ...options, footerLayoutWidth });
      },
      { ...ganttTileOptions(options, repeat, repeat), baseDir: 'ltr', subsetFont, fallbackFonts: files === INTER ? [] : [{ id: 'inter', bytes: INTER }] },
      files,
      ARABIC,
    );
    const last = passes[passes.length - 1];
    const placements = last?.d2d?.texts ?? [];
    ok(!!last && last.notes.length === placements.length, `${label}: PDF-meting heeft voor elke tekst één plaatsing (${last?.notes.length} ↔ ${placements.length})`);
    ok(svgTexts.length === last.notes.length, `${label}: papier en PDF tekenen evenveel teksten (${svgTexts.length} ↔ ${last.notes.length})`);
    const n = Math.min(svgTexts.length, last.notes.length);
    let textDiffs = 0;
    let placeDiffs = 0;
    const textExamples: string[] = [];
    const placeExamples: string[] = [];
    for (let i = 0; i < n; i++) {
      const svg = svgTexts[i];
      const pdf = last.notes[i];
      const place = placements[i];
      if (svg.text !== pdf.text) {
        textDiffs++;
        if (textExamples.length < 4) textExamples.push(`"${svg.text}" ↔ "${pdf.text}"`);
        continue;
      }
      if (!place) continue;
      const { bold, size } = parseReportFont(pdf.font);
      const baseline = place.y0 + fontVerticalMetrics(bold ? fonts.bold : fonts.regular).ascentEm * size;
      if (!near(svg.b[0], place.x0) || !near(svg.b[2], place.x1) || !near(svg.y, baseline)) {
        placeDiffs++;
        if (placeExamples.length < 4) placeExamples.push(`"${svg.text}" x ${svg.b[0].toFixed(3)}–${svg.b[2].toFixed(3)} y ${svg.y.toFixed(3)} ↔ x ${place.x0.toFixed(3)}–${place.x1.toFixed(3)} y ${baseline.toFixed(3)}`);
      }
    }
    ok(textDiffs === 0, `${label}: ${textDiffs} tekst(en) anders afgekapt op papier dan in de PDF: ${textExamples.join(' · ')}`);
    ok(placeDiffs === 0, `${label}: ${placeDiffs} tekst(en) op een andere plek of basislijn: ${placeExamples.join(' · ')}`);
    const cutDates = last.notes.filter(t => /^\d{2}-\d{2}-/.test(t.text) && t.text.endsWith('…'));
    ok(cutDates.length === 0, `${label}: ${cutDates.length} afgekapte datum(s) in de PDF (${cutDates.slice(0, 3).map(t => t.text).join(', ')})`);
    if (label.startsWith('standaard')) {
      ok(svgTexts.some(t => t.text.startsWith('Stakeholder') && t.text.endsWith('…')), 'standaard: de lange naam wordt afgekapt (op papier en dus ook in de PDF)');
      ok(svgTexts.some(t => /^\d{2}-\d{2}-\d{4}/.test(t.text)), 'standaard: er staan datums in de tabel');
    }
    if (fullNames) ok(svgTexts.some(t => t.text === renamed.get(leaves[1].id)), `${label}: met "Volledig" staat de lange naam er heel`);
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    const embeddedImages = (pdfText.match(/\/Subtype\s*\/Image/g) ?? []).length;
    if (!options.logo) {
      ok(embeddedImages === 0, `${label}: zonder logo geen afbeelding in de PDF (${embeddedImages})`);
      continue;
    }
    ok(embeddedImages === 1, `${label}: het logo staat één keer in de PDF, ook over meer bladen (${embeddedImages})`);
    const svgImages = paper.recording.ops.filter((op): op is Extract<SvgOp, { k: 'image' }> => op.k === 'image');
    const pdfOps = last?.d2d?.operators ?? [];
    const drawn = pdfOps.flatMap((op, i) => {
      if (op.toString().trim() !== '/IM0 Do') return [];
      const [w, , , h, x, y] = pdfOps[i - 1].toString().trim().split(/\s+/).slice(0, 6).map(Number);
      return [{ x, y: paper.result.height - y - h, w, h }];
    });
    ok(svgImages.length === 1 && drawn.length === 1, `${label}: één logo op papier en in de PDF (${svgImages.length} ↔ ${drawn.length})`);
    if (svgImages[0] && drawn[0]) {
      const [a, b] = [svgImages[0], drawn[0]];
      ok(near(a.x, b.x, 0.01) && near(a.y, b.y, 0.01) && near(a.w, b.w, 0.01) && near(a.h, b.h, 0.01),
        `${label}: het logo staat op papier en in de PDF op dezelfde plek (${[a.x, a.y, a.w, a.h].join(',')} ↔ ${[b.x, b.y, b.w, b.h].join(',')})`);
    }
    for (const line of HOUSE_STYLE_CONTACT_LINES) ok(last.notes.some(t => t.text === line), `${label}: contactregel in de PDF (${line})`);
  }
}

{
  const copies = 6;
  const bigTasks: Task[] = [];
  const bigSequences = [];
  for (let k = 0; k < copies; k++) {
    const id = (v: string) => `${v}~${k}`;
    for (const t of project.tasks) {
      bigTasks.push({ ...t, id: id(t.id), parentId: t.parentId ? id(t.parentId) : null, childIds: t.childIds.map(id), name: `${t.name} ${k + 1}` });
    }
    for (const q of project.sequences) bigSequences.push({ ...q, id: id(q.id), predecessorId: id(q.predecessorId), successorId: id(q.successorId) });
  }
  bigSequences.push({ ...project.sequences[0], id: 'lang', predecessorId: bigTasks[1].id, successorId: bigTasks[bigTasks.length - 1].id });
  const cases: [string, PrintOptions, boolean][] = [
    ['A3 liggend', baseOptions(), true],
    ['A4 staand, tijdlijn over 3', baseOptions({ paperSize: 'A4', orientation: 'portrait', timelineColumns: 3 }), true],
    ['vaste schaal, voortgangslijn, zonder herhaling', baseOptions({ autoFit: false, customZoom: 14, statusLine: 'progress' }), false],
  ];
  for (const [label, options, repeat] of cases) {
    const full = recordReportPaper(bigTasks, bigSequences, project.calendar, project.project.name, options, repeat, repeat, metrics);
    const total = full.layout.rows * full.layout.cols;
    const middle = Math.floor(full.layout.rows / 2) * full.layout.cols;
    const rec = createReportPaperRecorder(bigTasks, bigSequences, project.calendar, project.project.name, options, repeat, repeat, metrics, [middle]);
    ok(total >= 6, `${label}: genoeg bladen om te vergelijken (${total})`);
    ok(JSON.stringify(rec.layout) === JSON.stringify(full.layout), `${label}: dezelfde bladindeling als de volledige opname`);
    ok(rec.passes === full.passes, `${label}: evenveel renders voor de maten (${rec.passes} ↔ ${full.passes})`);
    ok(JSON.stringify(rec.result) === JSON.stringify(full.result), `${label}: dezelfde maten als de volledige opname`);
    const partOps = rec.recordingFor([middle]).ops.length;
    ok(partOps < full.recording.ops.length * 0.6, `${label}: de eerste opname tekent alleen de rijen in beeld (${partOps} van ${full.recording.ops.length} opdrachten)`);
    let diffs = 0;
    const firstDiff: string[] = [];
    for (let page = 0; page < total; page++) {
      const want = reportPageSvg(full.recording, full.layout, page, { pageLabelFont: '8px InterPDF, sans-serif' });
      const got = reportPageSvg(rec.recordingFor([page]), rec.layout, page, { pageLabelFont: '8px InterPDF, sans-serif' });
      if (want !== got) {
        diffs++;
        if (firstDiff.length === 0) {
          let at = 0;
          while (at < want.length && want[at] === got[at]) at++;
          firstDiff.push(`blad ${page + 1}: vanaf teken ${at}: "${want.slice(at, at + 90)}" ↔ "${got.slice(at, at + 90)}"`);
        }
      }
    }
    ok(diffs === 0, `${label}: ${diffs} van ${total} bladen anders dan in de volledige opname. ${firstDiff.join('')}`);
    const fresh = createReportPaperRecorder(bigTasks, bigSequences, project.calendar, project.project.name, options, repeat, repeat, metrics, [0]);
    const secondRow = fresh.layout.cols;
    ok(fresh.layout.rows >= 3, `${label}: de proef heeft minstens drie bladrijen (${fresh.layout.rows})`);
    const batch = fresh.recordingFor([secondRow, total - 1]);
    ok(
      fresh.recordingFor([total - 1]) === batch && fresh.recordingFor([secondRow]) === batch && fresh.recordingFor([secondRow + fresh.layout.cols]) === batch,
      `${label}: een blad uit een eerdere opname rekent niet opnieuw`,
    );
  }
}

{
  const cases: [string, PrintOptions][] = [
    ['A4 staand', baseOptions({ paperSize: 'A4', orientation: 'portrait' })],
    ['A4 staand, tijdlijn over 2', baseOptions({ paperSize: 'A4', orientation: 'portrait', timelineColumns: 2 })],
    ['A3 liggend', baseOptions()],
    ['A3 liggend, tijdlijn over 3', baseOptions({ timelineColumns: 3 })],
  ];
  for (const [label, options] of cases) {
    const fit = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name, options, true, true, metrics);
    const dayWidth = fit.result.dayWidth ?? 0;
    const start = fixedScaleStartDayWidth(dayWidth);
    const scale = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name,
      { ...options, autoFit: false, customZoom: start }, true, true, metrics);
    ok(dayWidth > 0 && Math.abs(start - dayWidth) < dayWidth * 1e-6, `${label}: vaste schaal begint op de passende breedte (${dayWidth} → ${start})`);
    ok(scale.layout.cols === fit.layout.cols && scale.layout.rows === fit.layout.rows,
      `${label}: zelfde bladen na de wissel (${fit.layout.rows}×${fit.layout.cols} → ${scale.layout.rows}×${scale.layout.cols})`);
    if (label === 'A4 staand') {
      ok(dayWidth < 1, `A4 staand: de passende breedte ligt onder 1 px per dag (${dayWidth}), dus de proef dekt de oude klem`);
      const clamped = recordReportPaper(project.tasks, project.sequences, project.calendar, project.project.name,
        { ...options, autoFit: false, customZoom: Math.max(1, Math.floor(dayWidth)) }, true, true, metrics);
      ok(clamped.layout.cols > fit.layout.cols, `A4 staand: met de oude klem op 1 px meer bladen naast elkaar (${clamped.layout.cols}), de proef is gevoelig`);
    }
  }
  ok(fixedScaleStartDayWidth(0.000_1) === REPORT_MIN_DAY_WIDTH, 'vaste schaal: nooit onder de kleinste breedte per dag');
}

{
  const ranges = ARABIC_REPORT_UNICODE_RANGE.split(',')
    .map(r => r.trim().replace(/^U\+/i, '').split('-').map(h => parseInt(h, 16)));
  const inNotoRange = (cp: number) => ranges.some(([a, b = a]) => cp >= a && cp <= b);
  const names = [
    'Fase 1 أعمال البناء en afstemming met de gemeente over de bouwlogistiek en bereikbaarheid van de bouwplaats',
    'Fase 2.3 – أعمال (البناء) 50% \u201Cgereed\u201D\u00A0…',
    'أعمال البناء والتشييد وإدارة الموارد ومتابعة التنفيذ',
  ];
  for (const [label, fonts] of [['Inter', interFonts], ['Carlito', carlitoFonts]] as const) {
    const noto = fonts.shaping!.arabicRegular;
    for (const baseDir of ['ltr', 'rtl'] as const) {
      for (const name of names) {
        const wrong: string[] = [];
        for (const run of layoutRuns(name, baseDir, fonts.shaping!, false, 9)) {
          for (const ch of run.text) {
            const cp = ch.codePointAt(0)!;
            const browserNoto = inNotoRange(cp) && noto.hasGlyphForCodePoint!(cp);
            if (browserNoto !== (run.fontKey === 'F2')) wrong.push(`${ch === ' ' ? 'spatie' : ch} (U+${cp.toString(16)}) in ${run.fontKey}`);
          }
        }
        ok(wrong.length === 0, `letter per teken, ${label} ${baseDir}, "${name.slice(0, 24)}…": anders dan de browser: ${wrong.slice(0, 5).join(', ')}`);
      }
    }
  }
}

if (failures > 0) {
  console.log(`XX report-svg: ${failures} afwijking(en)`);
  process.exit(1);
}
console.log('OK report-svg: SVG-papier = zelfde tekenopdrachten en bladen als de PDF; delen klikbaar');
checkVoltooid();
