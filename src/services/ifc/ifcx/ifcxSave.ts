export interface IfcxSave {
  save(opened: string, base: string, ours: string): string;
  saveCopy(opened: string, base: string, ours: string): string;
  saveOnto(current: string, opened: string, base: string, ours: string, separate?: readonly string[]): string;
}

interface IfcxSaveExports {
  readonly memory: WebAssembly.Memory;
  ifcx_save_alloc(size: number): number;
  ifcx_save_free(pointer: number, size: number): void;
  ifcx_save_call(pointer: number, size: number): number;
}

export class IfcxSaveRefusedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'IfcxSaveRefusedError';
  }
}

async function bundledModule(): Promise<ArrayBuffer> {
  const response = await fetch(new URL('./vendor/ifcx-save.wasm', import.meta.url));
  if (!response.ok) throw new Error(`ifcx-save.wasm niet geladen (${response.status})`);
  return response.arrayBuffer();
}

let moduleBytes: () => Promise<BufferSource> = bundledModule;
let loaded: Promise<IfcxSave> | null = null;

export function provideIfcxSaveModule(bytes: () => Promise<BufferSource>): void {
  moduleBytes = bytes;
  loaded = null;
}

export function loadIfcxSave(): Promise<IfcxSave> {
  loaded ??= moduleBytes().then(instantiate).catch((error: unknown) => {
    loaded = null;
    throw error;
  });
  return loaded;
}

async function instantiate(bytes: BufferSource): Promise<IfcxSave> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports as unknown as IfcxSaveExports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const call = (...texts: string[]): string => {
    const parts = texts.map(text => encoder.encode(text));
    const size = parts.reduce((sum, part) => sum + 4 + part.length, 0);
    const pointer = exports.ifcx_save_alloc(size) >>> 0;
    let at = pointer;
    for (const part of parts) {
      new DataView(exports.memory.buffer).setUint32(at, part.length, true);
      new Uint8Array(exports.memory.buffer).set(part, at + 4);
      at += 4 + part.length;
    }
    const block = exports.ifcx_save_call(pointer, size) >>> 0;
    exports.ifcx_save_free(pointer, size);
    const length = new DataView(exports.memory.buffer).getUint32(block, true);
    const answer = new Uint8Array(exports.memory.buffer, block + 4, length);
    const failed = answer[0] === 1;
    const text = decoder.decode(answer.slice(1));
    exports.ifcx_save_free(block, 4 + length);
    if (failed) throw new IfcxSaveRefusedError(text);
    return text;
  };
  return {
    save: (opened, base, ours) => call('save', opened, base, ours),
    saveCopy: (opened, base, ours) => call('save_copy', opened, base, ours),
    saveOnto: (current, opened, base, ours, separate = []) => call('save_onto', current, opened, base, ours, JSON.stringify(separate)),
  };
}
