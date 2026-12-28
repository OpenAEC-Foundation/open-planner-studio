import hbSubsetWasmUrl from './vendor/hb-subset.wasm?url';
import resvgWasmUrl from '@resvg/resvg-wasm/index_bg.wasm?url';
import { HB_SUBSET_WASM, RESVG_WASM, type ReportAssets } from './reportAssets';

const WASM_URLS: Record<string, string> = { [HB_SUBSET_WASM]: hbSubsetWasmUrl, [RESVG_WASM]: resvgWasmUrl };
const FONT_URLS = import.meta.glob<string>('./fonts/*.ttf', { query: '?url', import: 'default', eager: true });

function assetUrl(name: string): string {
  const url = WASM_URLS[name] ?? FONT_URLS[`./fonts/${name}`];
  if (!url) throw new Error(`Gevendord bestand ontbreekt: ${name}`);
  return url;
}

export const viteReportAssets: ReportAssets = {
  async bytes(name) {
    const url = assetUrl(name);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Laden mislukt (${res.status}): ${url}`);
    return new Uint8Array(await res.arrayBuffer());
  },
  browser: { faceUrl: assetUrl },
};
