import { pagePt, type Orientation, type PaperSize } from './paperSizes';

export type PaginateMode = 'fit-width' | 'actual';

export const DEFAULT_MARGIN_PT = 24;

export const LOGICAL_PX_TO_PT = 72 / 96;

export function printableWidthPt(
  paperSize: PaperSize,
  orientation: Orientation,
  marginPt = DEFAULT_MARGIN_PT,
): number {
  return Math.max(0, pagePt(paperSize, orientation).width - 2 * marginPt);
}

export function printableWidthLogicalPx(
  paperSize: PaperSize,
  orientation: Orientation,
  marginPt = DEFAULT_MARGIN_PT,
): number {
  return printableWidthPt(paperSize, orientation, marginPt) / LOGICAL_PX_TO_PT;
}

const MIN_TIMELINE_WIDTH_FRACTION = 0.2;
const MIN_TIMELINE_WIDTH_FLOOR_PX = 160;

export function minTimelineWidthPx(sheetWidthPx: number): number {
  return Math.max(MIN_TIMELINE_WIDTH_FLOOR_PX, sheetWidthPx * MIN_TIMELINE_WIDTH_FRACTION);
}

export function timelineFitsBesideTable(sheetWidthPx: number, tableWidthPx: number): boolean {
  return sheetWidthPx - tableWidthPx >= minTimelineWidthPx(sheetWidthPx);
}

export const PAGE_NUMBER_PT = 14;

export function pageImprint(layout: TileLayout) {
  return {
    text: 'Made with Open Planner Studio by OpenAEC Foundation',
    x: layout.marginPt,
    y: layout.pageHeightPt - Math.max(5, layout.marginPt * 0.5),
    size: 7,
  };
}

const MAX_TIMELINE_COLUMNS = 32;

export interface PageNumberAnchor {
  room: number;
  digitWidths: readonly number[];
  separatorWidth: number;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
}

export function pageLabel(layout: TileLayout, pageIndex: number, measure?: (text: string) => number) {
  const page = String(pageIndex + 1);
  const total = String(layout.rows * layout.cols);
  const text = `${page} / ${total}`;
  const anchor = layout.pageNumber;
  const width = measure ? measure(text) : anchor
    ? [...page, ...total].reduce((sum, digit) => sum + anchor.digitWidths[Number(digit)], anchor.separatorWidth)
    : 0;
  if (anchor && anchor.room * layout.scale >= width) {
    const win = pageWindows(layout, pageIndex).find(w => anchor.x >= w.srcX && anchor.x <= w.srcX + w.srcW
      && anchor.y >= w.srcY && anchor.y < w.srcY + w.srcH);
    if (win) return {
      text, width, align: anchor.align,
      x: win.dstX + (anchor.x - win.srcX) * layout.scale,
      y: win.dstY + (anchor.y - win.srcY) * layout.scale + 2.8,
    };
  }
  return { text, width, align: 'right' as const, x: layout.pageWidthPt - layout.marginPt, y: pageImprint(layout).y };
}

export interface TileLayoutInput {
  paperSize: PaperSize;
  orientation: Orientation;
  mode: PaginateMode;
  logicalWidth: number;
  logicalHeight: number;
  frozenColumnWidthPx?: number;
  repeatHeaderHeightPx?: number;
  repeatFooterHeightPx?: number;
  breakOffsetsPx?: readonly number[];
  forcedBreakOffsetsPx?: readonly number[];
  timelineColumns?: number;
  marginPt?: number;
  sheetBoundHeader?: boolean;
  projectHeaderHeightPx?: number;
  projectFooterHeightPx?: number;
  pageNumber?: PageNumberAnchor;
}

interface TileXWindow {
  srcX: number;
  srcW: number;
  pageX: number;
}

interface TileColumn {
  xWindows: TileXWindow[];
}

interface TileBodyRow {
  srcY: number;
  srcH: number;
}

type SheetWidthLayout = Pick<TileLayout, 'repeatFooterPx' | 'footerLayoutWidthPx' | 'cols' | 'sheetBoundHeader'>;

export function footerLayoutWidthFor(layout: SheetWidthLayout): number | undefined {
  return layout.repeatFooterPx > 0 || (layout.sheetBoundHeader && layout.cols > 1) ? layout.footerLayoutWidthPx : undefined;
}

interface ReportTileDims {
  width: number;
  height: number;
  tableWidth: number;
  headerHeight: number;
  footerHeight: number;
  breakOffsets?: readonly number[];
  forcedBreakOffsets?: readonly number[];
  sheetBoundHeader?: boolean;
  projectHeaderHeight?: number;
  pageNumber?: PageNumberAnchor;
}

export interface ReportTileOptions {
  paperSize: PaperSize;
  orientation: Orientation;
  mode: PaginateMode;
  repeatHeader: boolean;
  repeatFooter: boolean;
  timelineColumns?: number;
  marginPt?: number;
}

export function reportTileInput(dims: ReportTileDims, opts: ReportTileOptions): TileLayoutInput {
  return {
    paperSize: opts.paperSize,
    orientation: opts.orientation,
    mode: opts.mode,
    logicalWidth: dims.width,
    logicalHeight: dims.height,
    frozenColumnWidthPx: dims.tableWidth,
    repeatHeaderHeightPx: opts.repeatHeader ? dims.headerHeight : 0,
    repeatFooterHeightPx: opts.repeatFooter ? dims.footerHeight : 0,
    timelineColumns: opts.timelineColumns,
    marginPt: opts.marginPt,
    breakOffsetsPx: dims.breakOffsets,
    forcedBreakOffsetsPx: dims.forcedBreakOffsets,
    sheetBoundHeader: dims.sheetBoundHeader,
    projectHeaderHeightPx: dims.projectHeaderHeight,
    projectFooterHeightPx: dims.sheetBoundHeader ? dims.footerHeight : 0,
    pageNumber: dims.pageNumber,
  };
}

export function footerRelayoutWidth(layout: SheetWidthLayout, renderWidth: number): number | undefined {
  const width = footerLayoutWidthFor(layout);
  return width !== undefined && width < renderWidth - 0.5 ? width : undefined;
}

export interface TileLayout {
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt: number;
  printW: number;
  printH: number;
  scale: number;
  rows: number;
  cols: number;
  frozenPx: number;
  frozenPtW: number;
  repeatHeaderPx: number;
  repeatHeaderPtH: number;
  repeatFooterPx: number;
  repeatFooterPtH: number;
  repeatFooterSrcY: number;
  footerWindow: TileXWindow;
  footerLayoutWidthPx: number;
  sheetBoundHeader: boolean;
  projectHeaderPx: number;
  projectFooterTopPx: number;
  pageNumber?: PageNumberAnchor;
  footerTopPt: number;
  bodyTopPt: number;
  columns: TileColumn[];
  bodyRows: TileBodyRow[];
}

const MIN_BREAK_FILL = 0.5;

type SheetColumnInput = Pick<
  TileLayoutInput, 'paperSize' | 'orientation' | 'mode' | 'logicalWidth' | 'frozenColumnWidthPx' | 'timelineColumns' | 'marginPt'
>;

interface SheetColumns {
  marginPt: number;
  pageWidthPt: number;
  pageHeightPt: number;
  printW: number;
  cw: number;
  scale: number;
  frozenPx: number;
  frozenPtW: number;
  col0Bodypx: number;
  columns: TileColumn[];
}

function sheetColumns(input: SheetColumnInput): SheetColumns {
  const marginPt = input.marginPt ?? DEFAULT_MARGIN_PT;
  const frozenRequestedPx = Math.max(0, input.frozenColumnWidthPx ?? 0);
  const { width: pageWidthPt, height: pageHeightPt } = pagePt(input.paperSize, input.orientation);
  const printW = pageWidthPt - 2 * marginPt;
  const cw = Number.isFinite(input.logicalWidth) ? Math.max(0, input.logicalWidth) : 0;

  const requestedCols = input.timelineColumns ?? 1;
  const timelineCols = Number.isFinite(requestedCols)
    ? Math.min(MAX_TIMELINE_COLUMNS, Math.max(1, Math.floor(requestedCols)))
    : 1;

  let scale: number;
  if (input.mode === 'fit-width') {
    const virtualWidth = cw + (timelineCols - 1) * frozenRequestedPx;
    scale = virtualWidth > 0 ? (printW * timelineCols) / virtualWidth : 1;
  } else {
    scale = LOGICAL_PX_TO_PT;
  }

  const col0Bodypx = printW / scale;
  const repeatsFrozen = input.mode === 'actual'
    ? timelineFitsBesideTable(col0Bodypx, frozenRequestedPx)
    : timelineCols > 1;
  const frozenPx = repeatsFrozen ? frozenRequestedPx : 0;
  const frozenPtW = frozenPx * scale;

  const laterColBodypx = (printW - frozenPtW) / scale;

  let cols: number;
  if (input.mode === 'fit-width') {
    cols = timelineCols;
  } else if (cw > col0Bodypx) {
    cols = 1 + Math.ceil((cw - col0Bodypx) / laterColBodypx);
  } else {
    cols = 1;
  }
  cols = Math.max(1, cols);

  const columns: TileColumn[] = [];
  for (let c = 0; c < cols; c++) {
    if (c === 0) {
      columns.push({ xWindows: [{ srcX: 0, srcW: Math.min(col0Bodypx, cw), pageX: marginPt }] });
      continue;
    }
    const xWindows: TileXWindow[] = [];
    if (frozenPx > 0 && frozenPtW > 0) {
      xWindows.push({ srcX: 0, srcW: frozenPx, pageX: marginPt });
    }
    const bodySrcX = col0Bodypx + (c - 1) * laterColBodypx;
    xWindows.push({
      srcX: bodySrcX,
      srcW: Math.min(laterColBodypx, cw - bodySrcX),
      pageX: marginPt + frozenPtW,
    });
    columns.push({ xWindows });
  }
  return { marginPt, pageWidthPt, pageHeightPt, printW, cw, scale, frozenPx, frozenPtW, col0Bodypx, columns };
}

export function timelineSheetWindows(input: SheetColumnInput): { left: number; right: number }[] {
  const frozen = Math.max(0, input.frozenColumnWidthPx ?? 0);
  return sheetColumns(input).columns.flatMap(column => {
    const body = column.xWindows[column.xWindows.length - 1];
    const left = Math.max(body.srcX, frozen);
    const right = body.srcX + body.srcW;
    return right > left ? [{ left, right }] : [];
  });
}

export function computeTileLayout(input: TileLayoutInput): TileLayout {
  const {
    marginPt, pageWidthPt, pageHeightPt, printW, cw, scale, frozenPx, frozenPtW, col0Bodypx, columns,
  } = sheetColumns(input);
  const printH = pageHeightPt - 2 * marginPt - PAGE_NUMBER_PT;
  const ch = Number.isFinite(input.logicalHeight) ? Math.max(0, input.logicalHeight) : 0;
  const cols = columns.length;

  const pageSrcHpx = printH / scale;
  const repeatRequestedPx = Math.max(0, input.repeatHeaderHeightPx ?? 0);
  const repeatHeaderPx = repeatRequestedPx > 0 && repeatRequestedPx < pageSrcHpx && repeatRequestedPx < ch
    ? repeatRequestedPx
    : 0;
  const repeatHeaderPtH = repeatHeaderPx * scale;
  const footerRequestedPx = Math.max(0, input.repeatFooterHeightPx ?? 0);
  const forcesSecondPage = (input.forcedBreakOffsetsPx ?? [])
    .some(y => Number.isFinite(y) && y > repeatHeaderPx && y < ch - footerRequestedPx);
  const multiPage = ch > pageSrcHpx || cols > 1 || forcesSecondPage;
  const repeatFooterPx = footerRequestedPx > 0
    && multiPage
    && repeatHeaderPx + footerRequestedPx < pageSrcHpx
    && repeatHeaderPx + footerRequestedPx < ch
    ? footerRequestedPx
    : 0;
  const repeatFooterPtH = repeatFooterPx * scale;
  const repeatFooterSrcY = ch - repeatFooterPx;
  const bodyEnd = repeatFooterSrcY;
  const bodyRowHpx = pageSrcHpx - repeatHeaderPx - repeatFooterPx;
  const bodyRows: TileBodyRow[] = [];
  const inBody = (y: number) => Number.isFinite(y) && y > repeatHeaderPx && y < bodyEnd;
  const breaks = (input.breakOffsetsPx ?? []).filter(inBody).sort((x, y) => x - y);
  const forced = (input.forcedBreakOffsetsPx ?? []).filter(inBody).sort((x, y) => x - y);
  const allowed = forced.length > 0 ? [...new Set([...breaks, ...forced])].sort((x, y) => x - y) : breaks;
  let srcY = repeatHeaderPx;
  let fi = 0;
  let ai = 0;
  while (srcY < bodyEnd || bodyRows.length === 0) {
    const maxEnd = Math.min(bodyEnd, srcY + bodyRowHpx);
    let end = maxEnd;
    while (fi < forced.length && forced[fi] <= srcY) fi++;
    const nextForced = forced[fi];
    if (nextForced !== undefined && nextForced <= maxEnd) {
      end = nextForced;
    } else if (allowed.length > 0 && maxEnd < bodyEnd) {
      while (ai < allowed.length && allowed[ai] <= srcY) ai++;
      let best = -1;
      for (let i = ai; i < allowed.length; i++) {
        const y = allowed[i];
        if (y > maxEnd) break;
        best = y;
      }
      if (best > srcY && best - srcY >= MIN_BREAK_FILL * bodyRowHpx) end = best;
    }
    bodyRows.push({ srcY, srcH: end - srcY });
    if (end <= srcY) break;
    srcY = end;
  }
  const rows = bodyRows.length;

  return {
    pageWidthPt,
    pageHeightPt,
    marginPt,
    printW,
    printH,
    scale,
    rows,
    cols,
    frozenPx,
    frozenPtW,
    repeatHeaderPx,
    repeatHeaderPtH,
    repeatFooterPx,
    repeatFooterPtH,
    repeatFooterSrcY,
    footerWindow: { srcX: 0, srcW: Math.min(col0Bodypx, cw), pageX: marginPt },
    footerLayoutWidthPx: col0Bodypx,
    sheetBoundHeader: input.sheetBoundHeader === true,
    projectHeaderPx: Math.min(Math.max(0, input.projectHeaderHeightPx ?? 0), ch),
    projectFooterTopPx: Math.max(0, ch - Math.max(0, input.projectFooterHeightPx ?? 0)),
    pageNumber: input.pageNumber,
    bodyTopPt: marginPt + repeatHeaderPtH,
    footerTopPt: marginPt + printH - repeatFooterPtH,
    columns,
    bodyRows,
  };
}

export interface PageWindow {
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  dstX: number;
  dstY: number;
}

export function pageWindows(layout: TileLayout, pageIndex: number): PageWindow[] {
  const total = layout.rows * layout.cols;
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= total) return [];
  const columnIndex = pageIndex % layout.cols;
  const row = layout.bodyRows[Math.floor(pageIndex / layout.cols)];
  const column = layout.columns[columnIndex];
  if (!row || !column) return [];
  const windows: PageWindow[] = [];
  const push = (win: TileXWindow, srcY: number, srcH: number, dstY: number) => {
    if (win.srcW > 0 && srcH > 0) windows.push({ srcX: win.srcX, srcY, srcW: win.srcW, srcH, dstX: win.pageX, dstY });
  };
  const ownHeaderEnd = columnIndex > 0 && layout.sheetBoundHeader ? layout.projectHeaderPx : 0;
  const band = (y0: number, y1: number, dstY: number) => {
    const split = Math.min(Math.max(ownHeaderEnd, y0), y1);
    if (split > y0) push(layout.footerWindow, y0, split - y0, dstY);
    const foot = columnIndex > 0 ? Math.max(split, Math.min(y1, layout.projectFooterTopPx)) : y1;
    for (const win of column.xWindows) push(win, split, foot - split, dstY + (split - y0) * layout.scale);
    if (foot < y1) push(layout.footerWindow, foot, y1 - foot, dstY + (foot - y0) * layout.scale);
  };
  if (layout.repeatHeaderPx > 0) band(0, layout.repeatHeaderPx, layout.marginPt);
  band(row.srcY, row.srcY + row.srcH, layout.bodyTopPt);
  if (layout.repeatFooterPx > 0) push(layout.footerWindow, layout.repeatFooterSrcY, layout.repeatFooterPx, layout.footerTopPt);
  return windows;
}
