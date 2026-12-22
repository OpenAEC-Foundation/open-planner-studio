import { paginateCanvasToPdfBytes } from '@/services/print/paginate';
import { computeTileLayout } from '@/services/print/tileLayout';
import { checkVoltooid } from './checkKit';

let failures = 0;
const fail = (msg: string) => { console.log(`   XX ${msg}`); failures++; };
const ok = (cond: boolean, msg: string) => { if (!cond) fail(msg); };

interface Tracker {
  created: number;
  alive: number;
  peakAlive: number;
  numbers?: string[];
}

function makeFakeCtx(): CanvasRenderingContext2D {
  const store: Record<string, unknown> = {};
  const noop = () => undefined;
  return new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      return noop;
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const FAKE_JPEG_B64 = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03]).toString('base64');

class FakeCanvas {
  private _w = 0;
  private _h = 0;
  constructor(private readonly tracker: Tracker) { tracker.created++; }
  get width(): number { return this._w; }
  set width(v: number) { this.resize(v, this._h); }
  get height(): number { return this._h; }
  set height(v: number) { this.resize(this._w, v); }
  private resize(w: number, h: number): void {
    const wasAlive = this._w > 0 && this._h > 0;
    this._w = w;
    this._h = h;
    const isAlive = this._w > 0 && this._h > 0;
    if (isAlive && !wasAlive) {
      this.tracker.alive++;
      if (this.tracker.alive > this.tracker.peakAlive) this.tracker.peakAlive = this.tracker.alive;
    } else if (!isAlive && wasAlive) {
      this.tracker.alive--;
    }
  }
  getContext(kind: string): CanvasRenderingContext2D | null {
    if (kind !== '2d') return null;
    const ctx = makeFakeCtx();
    ctx.measureText = () => ({ width: 2 * (ctx.font.includes('InterPDF') ? 13.89 : 18) }) as TextMetrics;
    ctx.fillText = text => {
      if (text === '1 / 1') this.tracker.numbers?.push(ctx.textAlign);
    };
    return ctx;
  }
  toDataURL(): string {
    return `data:image/jpeg;base64,${FAKE_JPEG_B64}`;
  }
}

const opts = {
  paperSize: 'A4' as const,
  orientation: 'portrait' as const,
  mode: 'actual' as const,
  logicalWidth: 2_000,
  logicalHeight: 2_500,
  frozenColumnWidthPx: 100,
};

const layout = computeTileLayout(opts);
ok(layout.rows >= 2, `testscenario tegelt verticaal over meerdere pagina's (got rows=${layout.rows})`);
ok(layout.cols >= 2, `testscenario tegelt horizontaal over meerdere pagina's (got cols=${layout.cols})`);
const expectedTotalPages = layout.rows * layout.cols;

{
  const tracker: Tracker = { created: 0, alive: 0, peakAlive: 0 };
  const originalDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document: { createElement: (tag: string) => unknown } }).document = {
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error(`onverwacht element: ${tag}`);
      return new FakeCanvas(tracker);
    },
  };

  const sourceCanvas = { width: opts.logicalWidth * 2 } as unknown as HTMLCanvasElement;

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = paginateCanvasToPdfBytes(sourceCanvas, opts);
  } finally {
    (globalThis as { document?: unknown }).document = originalDocument;
  }

  ok(tracker.created === expectedTotalPages,
    `elke pagina van het rooster wordt aangemaakt, geen paginalimiet (got created=${tracker.created}, verwacht ${expectedTotalPages})`);
  ok(tracker.peakAlive === 1,
    `nooit meer dan één pagina-canvas tegelijk in leven — dat is de kern van de streaming-fix (got peakAlive=${tracker.peakAlive})`);
  ok(tracker.alive === 0,
    `na afloop is de laatste pagina-canvas ook weer vrijgegeven (got alive=${tracker.alive})`);

  const asLatin1 = Buffer.from(pdfBytes).toString('latin1');
  const countMatch = /\/Count (\d+)/.exec(asLatin1);
  ok(countMatch !== null && Number(countMatch[1]) === expectedTotalPages,
    `de opgebouwde PDF bevat evenveel pagina's als het rooster (got ${countMatch?.[1] ?? 'geen /Count'}, verwacht ${expectedTotalPages})`);
}

{
  const tracker: Tracker = { created: 0, alive: 0, peakAlive: 0, numbers: [] };
  const original = globalThis.document;
  try {
    Object.assign(globalThis, { document: { createElement: () => new FakeCanvas(tracker) } });
    for (const fontFamily of ['InterPDF', 'OpsReportCarlito']) {
      const narrow = { ...opts, logicalWidth: 100, logicalHeight: 100, frozenColumnWidthPx: 0, fontFamily };
      const pageNumber = { x: 10, y: 80, align: 'left' as const, digitWidths: [], separatorWidth: 0,
        room: 15.13 / computeTileLayout(narrow).scale };
      paginateCanvasToPdfBytes({ width: 200 } as HTMLCanvasElement, { ...narrow, pageNumber });
    }
  } finally {
    globalThis.document = original;
  }
  ok(tracker.numbers?.join() === 'left,right', `paginanummer past alleen met de smalle rapportletter in het linkervak (${tracker.numbers})`);
}

{
  const wideOpts = {
    ...opts,
    mode: 'fit-width' as const,
    logicalWidth: 6_000,
    logicalHeight: 7_000,
    timelineColumns: 8,
  };
  const wideLayout = computeTileLayout(wideOpts);
  const widePages = wideLayout.rows * wideLayout.cols;
  ok(wideLayout.cols === 8,
    `fit-width met timelineColumns: 8 levert ook echt 8 kolommen (got cols=${wideLayout.cols})`);
  ok(widePages > expectedTotalPages,
    `groter testscenario heeft ook echt meer pagina's (got ${widePages}, vorige ${expectedTotalPages})`);

  const tracker: Tracker = { created: 0, alive: 0, peakAlive: 0 };
  const originalDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document: { createElement: (tag: string) => unknown } }).document = {
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error(`onverwacht element: ${tag}`);
      return new FakeCanvas(tracker);
    },
  };
  const sourceCanvas = { width: wideOpts.logicalWidth * 2 } as unknown as HTMLCanvasElement;
  try {
    paginateCanvasToPdfBytes(sourceCanvas, wideOpts);
  } finally {
    (globalThis as { document?: unknown }).document = originalDocument;
  }
  ok(tracker.created === widePages,
    `ook hier wordt elke pagina aangemaakt (got created=${tracker.created}, verwacht ${widePages})`);
  ok(tracker.peakAlive === 1,
    `piek blijft 1 canvas ook bij een groter rooster (got peakAlive=${tracker.peakAlive}, ${tracker.created} pagina's)`);
  ok(tracker.alive === 0,
    `en ook hier is na afloop alles vrijgegeven (got alive=${tracker.alive})`);
}

if (failures > 0) { console.log(`print-raster-export-streaming: ${failures} faalregels`); process.exit(1); }
console.log('print-raster-export-streaming: alles groen');
checkVoltooid();
