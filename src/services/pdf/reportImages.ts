import type { ReportImage } from './draw2d';

const decoded = new WeakMap<ReportImage, HTMLImageElement>();
const pending = new WeakMap<ReportImage, Promise<void>>();

export function reportImageDataUrl(image: ReportImage): string {
  return `data:${image.mime};base64,${image.data}`;
}

export function decodedReportImage(image: ReportImage): HTMLImageElement | undefined {
  return decoded.get(image);
}

export function loadReportImage(image: ReportImage | undefined): Promise<void> {
  if (!image || typeof Image === 'undefined') return Promise.resolve();
  if (decoded.has(image)) return Promise.resolve();
  let loading = pending.get(image);
  if (!loading) {
    loading = new Promise<void>(resolve => {
      const element = new Image();
      element.onload = () => { decoded.set(image, element); pending.delete(image); resolve(); };
      element.onerror = () => { pending.delete(image); resolve(); };
      element.src = reportImageDataUrl(image);
    });
    pending.set(image, loading);
  }
  return loading;
}
