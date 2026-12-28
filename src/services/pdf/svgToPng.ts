import { RESVG_WASM, reportAssets } from './reportAssets';

export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
}

type Resvg = typeof import('@resvg/resvg-wasm');

let loading: Promise<Resvg> | null = null;

function loadResvg(): Promise<Resvg> {
  if (loading) return loading;
  loading = (async () => {
    const [resvg, wasm] = await Promise.all([import('@resvg/resvg-wasm'), reportAssets().bytes(RESVG_WASM)]);
    await resvg.initWasm(wasm);
    return resvg;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

function withLonghandFonts(css: string): string {
  return css.replace(/\bfont:(?:(bold|normal|\d00)\s+)?([\d.]+px)\s+([^;}"]+)/g,
    (_all, weight: string | undefined, size: string, family: string) => `font-weight:${weight ?? 'normal'};font-size:${size};font-family:${family}`);
}

function asResvgReadsIt(svg: string): string {
  return svg.replace('<svg ', '<svg xml:space="preserve" ').replace(/<style>[^<]*<\/style>|<text [^>]*>/g, withLonghandFonts);
}

export async function svgToPng(svg: string, width: number, fonts: Uint8Array[], defaultFamily: string): Promise<Picture> {
  const { Resvg } = await loadResvg();
  const drawing = new Resvg(asResvgReadsIt(svg), {
    fitTo: { mode: 'width', value: width },
    font: { fontBuffers: fonts, defaultFontFamily: defaultFamily, sansSerifFamily: defaultFamily },
  });
  try {
    const image = drawing.render();
    try {
      return { png: image.asPng(), width: image.width, height: image.height };
    } finally {
      image.free();
    }
  } finally {
    drawing.free();
  }
}
