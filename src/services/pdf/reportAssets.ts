export const HB_SUBSET_WASM = 'hb-subset.wasm';
export const RESVG_WASM = 'resvg.wasm';

export interface ReportBrowser {
  faceUrl(name: string): string;
}

export interface ReportAssets {
  bytes(name: string): Promise<Uint8Array<ArrayBuffer>>;
  browser?: ReportBrowser;
}

let installed: ReportAssets | null = null;

export function installReportAssets(assets: ReportAssets): void {
  installed = assets;
}

export function reportAssets(): ReportAssets {
  if (!installed) throw new Error('The report fonts are not available here.');
  return installed;
}

export function reportBrowser(): ReportBrowser | undefined {
  return installed?.browser;
}
