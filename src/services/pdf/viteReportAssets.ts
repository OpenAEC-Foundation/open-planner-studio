import hbSubsetWasmUrl from './vendor/hb-subset.wasm?url';
import { HB_SUBSET_WASM, type ReportAssets } from './reportAssets';

const FONT_URLS = import.meta.glob<string>('./fonts/*.ttf', { query: '?url', import: 'default', eager: true });

function assetUrl(name: string): string {
  const url = name === HB_SUBSET_WASM ? hbSubsetWasmUrl : FONT_URLS[`./fonts/${name}`];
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
