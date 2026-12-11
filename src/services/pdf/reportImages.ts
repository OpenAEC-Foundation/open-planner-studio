import type { ReportImage } from './draw2d';

const decoded = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<void>>();

function keyOf(image: ReportImage): string {
  return `${image.mime};${image.data}`;
}

export function reportImageDataUrl(image: ReportImage): string {
  return `data:${image.mime};base64,${image.data}`;
}

export function decodedReportImage(image: ReportImage): HTMLImageElement | undefined {
  return decoded.get(keyOf(image));
}

export function loadReportImage(image: ReportImage | undefined): Promise<void> {
  if (!image || typeof Image === 'undefined') return Promise.resolve();
  const key = keyOf(image);
  if (decoded.has(key)) return Promise.resolve();
  let loading = pending.get(key);
  if (!loading) {
    loading = new Promise<void>(resolve => {
      const element = new Image();
      element.onload = () => { decoded.set(key, element); pending.delete(key); resolve(); };
      element.onerror = () => { pending.delete(key); resolve(); };
      element.src = reportImageDataUrl(image);
    });
    pending.set(key, loading);
  }
  return loading;
}
