const FIXED_NOW = Date.UTC(2026, 10, 9, 12, 0, 0);

/** Vaste klok en een vaste reeks voor `Math.random` (mulberry32). Geeft een functie die de reeks opnieuw start. Ook
 *  gebruikt door `check-ifc-foreign-open.ts`. */
export function installDeterminism(): (seed: number) => void {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(FIXED_NOW); else super(...(a as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  globalThis.Date = FixedDate as unknown as DateConstructor;
  let state = 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (seed) => { state = seed | 0; };
}

/** Een kale browseromgeving zoals `check-recent-open.ts`: geen Tauri, geen site, geheugenopslag. */
export function installBrowserStubs(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const win: Record<string, unknown> = {};
  win.parent = win;
  g.window = win;
  const mem = new Map<string, string>();
  const storage = {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => { mem.set(key, value); },
    removeItem: (key: string) => { mem.delete(key); },
    clear: () => { mem.clear(); },
  };
  g.localStorage = storage;
  g.sessionStorage = storage;
}
