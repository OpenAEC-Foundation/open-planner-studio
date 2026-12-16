import { buildImagePdf, type PdfImagePage } from '@/utils/miniPdf';
import { computeTileLayout, pageImprint, pageLabel, pageWindows, type TileLayoutInput } from './tileLayout';
import { DEFAULT_REPORT_FONT_STACK } from '@/services/pdf/reportFont';
import { dataUrlToBytes } from '@/utils/dataUrl';

export interface PaginateOptions extends TileLayoutInput {
  fontFamily?: string;
  quality?: number;
  supersample?: number;
}

function paginateCanvasToTile(
  canvas: HTMLCanvasElement,
  opts: PaginateOptions,
  pageIndex: number,
): HTMLCanvasElement | undefined {
  const layout = computeTileLayout(opts);
  const totalPages = layout.rows * layout.cols;
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= totalPages) return undefined;


  const srcScale = opts.logicalWidth > 0 ? canvas.width / opts.logicalWidth : 1;
  const pxPt = opts.supersample ?? SUPERSAMPLE;
  const pageCanvasW = Math.max(1, Math.round(layout.pageWidthPt * pxPt));
  const pageCanvasH = Math.max(1, Math.round(layout.pageHeightPt * pxPt));
  const pageCanvas = document.createElement('canvas');
  pageCanvas.width = pageCanvasW;
  pageCanvas.height = pageCanvasH;
  const ctx = pageCanvas.getContext('2d');
  if (!ctx) throw new Error('paginateCanvasToTile: kon 2D-context niet verkrijgen');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pageCanvasW, pageCanvasH);
  for (const win of pageWindows(layout, pageIndex)) {
    drawTile(ctx, canvas, srcScale, win.srcX, win.srcY, win.srcW, win.srcH,
      win.dstX * pxPt, win.dstY * pxPt, win.srcW * layout.scale * pxPt, win.srcH * layout.scale * pxPt);
  }
  const credit = pageImprint(layout);
  ctx.direction = 'ltr';
  ctx.fillStyle = '#777777';
  ctx.font = `${credit.size * pxPt}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(credit.text, credit.x * pxPt, credit.y * pxPt);
  ctx.font = `${8 * pxPt}px ${opts.fontFamily ?? DEFAULT_REPORT_FONT_STACK}`;
  const label = pageLabel(layout, pageIndex, layout.pageNumber ? text => ctx.measureText(text).width / pxPt : undefined);
  ctx.textAlign = label.align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label.text, label.x * pxPt, label.y * pxPt);
  return pageCanvas;
}

const SUPERSAMPLE = 2;

export function paginateCanvasToPdfBytes(canvas: HTMLCanvasElement, opts: PaginateOptions): Uint8Array {
  const quality = opts.quality ?? 0.9;
  const layout = computeTileLayout(opts);
  const totalPages = layout.rows * layout.cols;

  const pdfPages: PdfImagePage[] = [];
  for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
    const pageCanvas = paginateCanvasToTile(canvas, opts, pageIndex);
    if (!pageCanvas) continue;
    const dataUrl = pageCanvas.toDataURL('image/jpeg', quality);
    pdfPages.push({
      jpegBytes: dataUrlToBytes(dataUrl),
      widthPt: layout.pageWidthPt,
      heightPt: layout.pageHeightPt,
      imageWidthPx: pageCanvas.width,
      imageHeightPx: pageCanvas.height,
    });
    pageCanvas.width = 0;
    pageCanvas.height = 0;
  }

  return buildImagePdf(pdfPages);
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  srcScale: number,
  sx: number, sy: number, sw: number, sh: number,
  dx: number, dy: number, dw: number, dh: number,
): void {
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
  ctx.drawImage(src, sx * srcScale, sy * srcScale, sw * srcScale, sh * srcScale, dx, dy, dw, dh);
}
