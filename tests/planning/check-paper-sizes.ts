import './domStub';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_PAPER_SIZE, PAPER_PT, PAPER_SIZE_SPECS, PAPER_SIZES, isPaperSize, pagePt, type Orientation, type PaperSize,
} from '@/services/print/paperSizes';
import { computeTileLayout, DEFAULT_MARGIN_PT, PAGE_NUMBER_PT, printableWidthLogicalPx, printableWidthPt } from '@/services/print/tileLayout';
import { renderReport, type PrintOptions } from '@/services/print/printPreview';
import { ganttTileOptions } from '@/services/print/reportPaperModel';
import { makeTableRenderReport } from '@/services/pdf/pdfTable';
import { paginateVectorToPdfBytes, type ReportFontBytes } from '@/services/print/paginateVector';
import { DEFAULT_REPORT_SETTINGS, loadReportSettings, patchReportSettings } from '@/utils/reportSettings';
import { readIFC } from '@/services/ifc/ifcReader';
import type { Draw2D } from '@/services/pdf/draw2d';
import nlReport from '@/i18n/locales/nl/report.json';
import enReport from '@/i18n/locales/en/report.json';
import { checkVoltooid } from './checkKit';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg: string) => { console.log(`   XX ${msg}`); failures++; };
const ok = (cond: boolean, msg: string) => { if (!cond) fail(msg); };
const near = (a: number, b: number, eps = 0.005) => Math.abs(a - b) <= eps;

const ORIENTATIONS: readonly Orientation[] = ['portrait', 'landscape'];

console.log('── A. de tabel');
{
  const expectedPt: Record<PaperSize, [number, number]> = {
    A4: [595.28, 841.89],
    A3: [841.89, 1190.55],
    A2: [1190.55, 1683.78],
    A1: [1683.78, 2383.94],
    B4: [708.66, 1000.63],
    B3: [1000.63, 1417.32],
    Letter: [612, 792],
    Legal: [612, 1008],
    Tabloid: [792, 1224],
    'ANSI-C': [1224, 1584],
    'ANSI-D': [1584, 2448],
    'ANSI-E': [2448, 3168],
    'ARCH-A': [648, 864],
    'ARCH-B': [864, 1296],
    'ARCH-C': [1296, 1728],
    'ARCH-D': [1728, 2592],
    'ARCH-E1': [2160, 3024],
    'ARCH-E': [2592, 3456],
  };
  const ids = Object.keys(expectedPt);
  ok(PAPER_SIZES.length === ids.length && ids.every(id => (PAPER_SIZES as readonly string[]).includes(id)),
    `A1 de formaten zijn ${PAPER_SIZES.join(', ')}, verwacht ${ids.join(', ')}`);
  ok(new Set(PAPER_SIZES).size === PAPER_SIZES.length, 'A1 een id staat dubbel in de tabel');
  for (const id of PAPER_SIZES) {
    const [w, h] = expectedPt[id];
    ok(PAPER_PT[id].width === w && PAPER_PT[id].height === h,
      `A2 ${id} is ${PAPER_PT[id].width}×${PAPER_PT[id].height} pt, verwacht ${w}×${h}`);
    ok(/^[A-Za-z0-9-]+$/.test(id), `A3 id ${id} past niet in een attribuutkiezer zonder escape`);
  }
  ok(DEFAULT_PAPER_SIZE === 'A3' && DEFAULT_REPORT_SETTINGS.paperSize === 'A3', 'A4 de standaard is niet meer A3');

  const groupOrder = ['isoA', 'isoB', 'ansi', 'arch'];
  const ranks = PAPER_SIZE_SPECS.map(spec => groupOrder.indexOf(spec.group));
  ok(ranks.every((r, i) => r >= 0 && (i === 0 || r >= ranks[i - 1])), `A5 de groepen staan niet op volgorde: ${PAPER_SIZE_SPECS.map(s => s.group).join(', ')}`);
  ok(PAPER_SIZE_SPECS.slice(0, 4).map(s => s.id).join() === 'A4,A3,A2,A1', 'A5 de A-formaten staan niet meer vooraan in de oude volgorde');
  for (const group of groupOrder) {
    const nl = (nlReport.paperSize.group as Record<string, string>)[group];
    const en = (enReport.paperSize.group as Record<string, string>)[group];
    ok(typeof nl === 'string' && nl.length > 0 && typeof en === 'string' && en.length > 0, `A6 groep ${group} mist een naam in nl of en`);
  }

  ok(!isPaperSize('A0') && !isPaperSize('a4') && !isPaperSize('ARCH D') && !isPaperSize(4) && isPaperSize('ARCH-D'),
    'A7 isPaperSize laat een onbekende waarde door of weigert een bekende');
}

console.log('── B. oriëntatie en bladindeling');
for (const id of PAPER_SIZES) {
  for (const orientation of ORIENTATIONS) {
    const page = pagePt(id, orientation);
    const base = PAPER_PT[id];
    const want = orientation === 'landscape' ? { width: base.height, height: base.width } : base;
    ok(page.width === want.width && page.height === want.height, `B1 ${id} ${orientation} geeft ${page.width}×${page.height}`);
    ok(orientation === 'landscape' ? page.width > page.height : page.width < page.height, `B1 ${id} ${orientation} heeft de verkeerde stand`);
    ok(near(printableWidthPt(id, orientation), page.width - 2 * DEFAULT_MARGIN_PT, 1e-9), `B2 printableWidthPt ${id} ${orientation}`);
    ok(near(printableWidthLogicalPx(id, orientation), (page.width - 2 * DEFAULT_MARGIN_PT) * 96 / 72, 1e-9), `B2 printableWidthLogicalPx ${id} ${orientation}`);
    const layout = computeTileLayout({
      paperSize: id, orientation, mode: 'fit-width', logicalWidth: 1200, logicalHeight: 4000, frozenColumnWidthPx: 300,
    });
    ok(layout.pageWidthPt === page.width && layout.pageHeightPt === page.height, `B3 tegels ${id} ${orientation} op ${layout.pageWidthPt}×${layout.pageHeightPt}`);
    ok(near(layout.printW, page.width - 2 * DEFAULT_MARGIN_PT, 1e-9) && near(layout.printH, page.height - 2 * DEFAULT_MARGIN_PT - PAGE_NUMBER_PT, 1e-9),
      `B3 bedrukbaar vlak ${id} ${orientation}: ${layout.printW}×${layout.printH}`);
    ok(layout.rows >= 1 && layout.cols >= 1, `B3 ${id} ${orientation} geeft geen bladen`);
  }
}

console.log('── C. opslag');
{
  for (const id of PAPER_SIZES) {
    localStorage.setItem('ops-reportSettings', JSON.stringify({ paperSize: id, orientation: 'portrait' }));
    const loaded = await loadReportSettings();
    ok(loaded.paperSize === id && loaded.orientation === 'portrait', `C1 opgeslagen ${id} laadt als ${loaded.paperSize}`);
  }
  for (const raw of ['A0', 'a4', 'letter', 'ARCH D', 'B5', 42, null, { width: 1 }]) {
    localStorage.setItem('ops-reportSettings', JSON.stringify({ paperSize: raw, orientation: 'portrait', showLegend: false }));
    const loaded = await loadReportSettings();
    ok(loaded.paperSize === 'A3', `C2 onbekend formaat ${JSON.stringify(raw)} laadt als ${loaded.paperSize}, verwacht A3`);
    ok(loaded.orientation === 'portrait' && loaded.showLegend === false, `C2 onbekend formaat ${JSON.stringify(raw)} gooit andere keuzes weg`);
  }
  localStorage.removeItem('ops-reportSettings');
  patchReportSettings({ paperSize: 'Tabloid' });
  ok((await loadReportSettings()).paperSize === 'Tabloid', 'C3 Tabloid overleeft een schrijfronde niet');
}

console.log('── D. de Gantt-afdruk en de PDF');
const project = readIFC(readFileSync(join(ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'utf8'));
const noopDraw = (): Draw2D => ({
  drawImage() {},
  font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: 'left', textBaseline: 'alphabetic',
  setLineDash() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
  closePath() {}, fill() {}, stroke() {}, roundRect() {}, fillText() {},
  measureText(t: string) { return { width: t.length * 6 }; },
});
const ganttOptions = (paperSize: PaperSize, orientation: Orientation): PrintOptions => ({
  showCritical: true, showFloat: true, showDeps: true, showWeekends: true, showLegend: true,
  showTaskNames: true, showCompletion: true, autoFit: true, customZoom: 22,
  paperSize, orientation, companyName: 'Bouwbedrijf',
  locale: 'nl', calendars: [project.calendar], resources: project.resources, assignments: project.assignments,
  projectStartDate: project.project.startDate, projectEndDate: project.project.endDate,
});
{
  const widths = new Map<string, number>();
  for (const id of PAPER_SIZES) {
    for (const orientation of ORIENTATIONS) {
      const options = ganttOptions(id, orientation);
      const result = renderReport(noopDraw, project.tasks, project.sequences, project.calendar, project.project.name, options);
      ok(result.width > 0 && result.height > 0, `D1 Gantt op ${id} ${orientation} heeft geen maat`);
      widths.set(`${id} ${orientation}`, result.width);
      const tile = ganttTileOptions(options, true, true);
      ok(tile.paperSize === id && tile.orientation === orientation, `D2 ganttTileOptions geeft ${tile.paperSize} ${tile.orientation} voor ${id} ${orientation}`);
    }
  }
  ok((widths.get('ARCH-E landscape') ?? 0) > (widths.get('Letter portrait') ?? Infinity),
    'D1 de Gantt op ARCH-E liggend is niet breder dan op Letter staand: het formaat komt niet aan');
}
{
  const ttf = (rel: string) => new Uint8Array(readFileSync(join(ROOT, rel)));
  const INTER: ReportFontBytes = { regular: ttf('src/services/pdf/fonts/Inter-Regular.ttf'), bold: ttf('src/services/pdf/fonts/Inter-Bold.ttf') };
  const ARABIC: ReportFontBytes = { regular: ttf('src/services/pdf/fonts/NotoSansArabic-Regular.ttf'), bold: ttf('src/services/pdf/fonts/NotoSansArabic-Bold.ttf') };
  const subsetFont = async (bytes: Uint8Array) => bytes;
  const table = makeTableRenderReport({
    title: 'Papier',
    columns: [{ header: 'Naam', width: 220, align: 'left', text: (r: { n: string }) => r.n }],
    rows: project.tasks.slice(0, 8).map(t => ({ n: t.name })),
  });
  for (const id of PAPER_SIZES) {
    for (const orientation of ORIENTATIONS) {
      const pdf = await paginateVectorToPdfBytes(table, { paperSize: id, orientation, mode: 'fit-width', subsetFont }, INTER, ARABIC);
      const doc = await PDFDocument.load(pdf);
      const want = pagePt(id, orientation);
      const pages = doc.getPages();
      ok(pages.length >= 1, `D3 PDF op ${id} ${orientation} heeft geen pagina`);
      for (const p of pages) {
        const { width, height } = p.getSize();
        ok(near(width, want.width, 0.01) && near(height, want.height, 0.01),
          `D3 PDF-pagina op ${id} ${orientation} is ${width}×${height} pt, verwacht ${want.width}×${want.height}`);
      }
    }
  }
}

if (failures > 0) {
  console.log(`XX paper-sizes: ${failures} afwijking(en)`);
  process.exit(1);
}
console.log('OK paper-sizes: elk formaat, beide standen, opslag en elke consument');
checkVoltooid();
