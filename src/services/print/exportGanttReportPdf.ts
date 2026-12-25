import type { Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { renderPrintCanvas, renderReport, type PrintOptions } from '@/services/print/printPreview';
import { paginateCanvasToPdfBytes } from '@/services/print/paginate';
import { computeTileLayout, footerLayoutWidthFor, reportTileInput } from '@/services/print/tileLayout';
import { computeHighResScale } from '@/utils/miniPdf';
import { ensureReportFontLoaded, getArabicFontBytes, getInterFontBytes, getReportFontBytes } from '@/services/pdf/fontLoader';
import type { ReportFontChoice } from '@/services/pdf/reportFont';
import { reportBrowser } from '@/services/pdf/reportAssets';
import { RTL_LOCALES, type Locale } from '@/i18n/locales';
import { REPORT_BANDS, ZONE_POSITIONS } from '@/utils/reportZones';
import { loadReportImage } from '@/services/pdf/reportImages';
import { ganttTileOptions } from '@/services/print/reportPaperModel';

export function describeVectorFallback(err: unknown): string {
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'VectorUnsupportedError') {
    const cps = (err as { codepoints?: number[] }).codepoints ?? [];
    const rtl = (err as { hasRtl?: boolean }).hasRtl ? ' (bevat RTL)' : '';
    const list = cps.map(cp => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0')).join(' ');
    return `ongedekte glyphs${rtl}: ${list}`;
  }
  return String(err);
}

export function windowlessFailure(err: unknown): string {
  if (!(err instanceof Error) || err.name !== 'VectorUnsupportedError') return `The PDF could not be made: ${String(err)}`;
  const codepoints = (err as { codepoints?: number[] }).codepoints ?? [];
  const shown = codepoints.slice(0, 8).map(cp => String.fromCodePoint(cp)).join(' ');
  return `The report fonts have no letters for ${codepoints.length} characters (${shown}${codepoints.length > 8 ? ' …' : ''}). `
    + 'The app makes such a report as an image; without a window it cannot. Choose another language, or make the report in the app.';
}

export async function loadVectorReportFonts(fontId: ReportFontChoice) {
  const [regular, bold, arabicRegular, arabicBold, fallbackFonts] = await Promise.all([
    getReportFontBytes(fontId, 400),
    getReportFontBytes(fontId, 700),
    getArabicFontBytes(400),
    getArabicFontBytes(700),
    fontId === 'inter'
      ? Promise.resolve([])
      : Promise.all([getInterFontBytes(400), getInterFontBytes(700)])
        .then(([interRegular, interBold]) => [{ id: 'inter', bytes: { regular: interRegular, bold: interBold } }]),
  ]);
  return { main: { regular, bold }, arabic: { regular: arabicRegular, bold: arabicBold }, fallbackFonts };
}

interface GanttReportPdfInput {
  tasks: Task[];
  sequences: Sequence[];
  calendar: WorkCalendar;
  projectName: string;
  options: PrintOptions;
  repeatHeader: boolean;
  repeatFooter: boolean;
  fontId?: ReportFontChoice;
}

export async function buildGanttReportPdf(input: GanttReportPdfInput): Promise<Uint8Array> {
  const { tasks, sequences, calendar, projectName, options, repeatHeader, repeatFooter, fontId = 'inter' } = input;
  const tile = ganttTileOptions(options, repeatHeader, repeatFooter);
  const exportBaseDir: 'ltr' | 'rtl' =
    RTL_LOCALES.includes((options.locale ?? '') as Locale) ? 'rtl' : 'ltr';

  await ensureReportFontLoaded(fontId);
  const images = [loadReportImage(options.logo)];
  for (const band of REPORT_BANDS) {
    const layout = options.zones?.[band];
    if (!layout?.visible) continue;
    for (const position of ZONE_POSITIONS) {
      const field = layout[position];
      if (typeof field !== 'string' && field.kind === 'image') images.push(loadReportImage(field.image));
    }
  }
  await Promise.all(images);

  const exportRaster = (): Uint8Array => {
    const exportCanvas = document.createElement('canvas');
    const first = renderPrintCanvas(exportCanvas, tasks, sequences, calendar, projectName, options, 1);
    const layout = computeTileLayout(reportTileInput(first, tile));
    const exportScale = computeHighResScale(first.width, first.height);
    const result = renderPrintCanvas(exportCanvas, tasks, sequences, calendar, projectName,
      { ...options, footerLayoutWidth: footerLayoutWidthFor(layout) }, exportScale);
    return paginateCanvasToPdfBytes(exportCanvas, { ...reportTileInput(result, tile), fontFamily: options.fontFamily });
  };

  try {
    const [{ paginateVectorToPdfBytes }, { subsetFont }, fonts] = await Promise.all([
      import('@/services/print/paginateVector'),
      import('@/services/pdf/hbSubset'),
      loadVectorReportFonts(fontId),
    ]);
    return await paginateVectorToPdfBytes(
      (make, footerLayoutWidth) => renderReport(make, tasks, sequences, calendar, projectName, { ...options, footerLayoutWidth }),
      {
        ...tile,
        baseDir: exportBaseDir,
        subsetFont,
        fallbackFonts: fonts.fallbackFonts,
      },
      fonts.main,
      fonts.arabic,
    );
  } catch (err) {
    if (!reportBrowser()) throw new Error(windowlessFailure(err));
    console.warn('[ReportPanel] Vector-PDF-export mislukt, terugval op raster:', describeVectorFallback(err));
    return exportRaster();
  }
}
