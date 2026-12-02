import type { FileDigestRequest, FileDigestResponse } from './fileDigest.worker';

export interface FileDigestWorker {
  postMessage(message: FileDigestRequest): void;
  onmessage: ((event: MessageEvent<FileDigestResponse>) => void) | null;
  onerror: ((event: Event) => void) | null;
  terminate(): void;
}

export const FILE_DIGEST_START_TIMEOUT_MS = 3_000;

function defaultCreateWorker(): FileDigestWorker | null {
  if (typeof Worker === 'undefined' || !Function.prototype.toString.call(Worker).includes('[native code]')) return null;
  return new Worker(new URL('./fileDigest.worker.ts', import.meta.url), { type: 'module' }) as unknown as FileDigestWorker;
}

let createWorker: () => FileDigestWorker | null = defaultCreateWorker;
let worker: FileDigestWorker | null | undefined;
let startTimer: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;
const waiting = new Map<number, (hex: string | null) => void>();
const sources = new WeakMap<Uint8Array, Blob | Promise<string | null>>();

function stop(): void {
  clearTimeout(startTimer);
  worker?.terminate();
  worker = null;
  for (const done of waiting.values()) done(null);
  waiting.clear();
}

function started(): FileDigestWorker | null {
  if (worker !== undefined) return worker;
  try {
    worker = createWorker();
  } catch {
    worker = null;
  }
  if (!worker) return null;
  startTimer = setTimeout(stop, FILE_DIGEST_START_TIMEOUT_MS);
  worker.onmessage = ({ data }) => {
    if ('ready' in data) { clearTimeout(startTimer); return; }
    const done = waiting.get(data.id);
    waiting.delete(data.id);
    done?.(typeof data.hex === 'string' ? data.hex : null);
  };
  worker.onerror = stop;
  return worker;
}

function digestOfFile(file: Blob): Promise<string | null> {
  const target = started();
  if (!target) return Promise.resolve(null);
  const id = ++nextId;
  return new Promise(resolve => {
    waiting.set(id, resolve);
    try {
      target.postMessage({ id, file });
    } catch {
      waiting.delete(id);
      resolve(null);
    }
  });
}

export function prepareFileDigest(): void {
  started();
}

export function digestFromFile(bytes: Uint8Array, file: Blob): Uint8Array {
  if (file.size === bytes.byteLength) sources.set(bytes, file);
  return bytes;
}

export function digestElsewhere(bytes: Uint8Array): Promise<string | null> | null {
  const source = sources.get(bytes);
  if (source === undefined) return null;
  if (source instanceof Promise) return source;
  const digest = digestOfFile(source);
  sources.set(bytes, digest);
  return digest;
}

export function setFileDigestWorkerForTests(create: (() => FileDigestWorker | null) | null): void {
  stop();
  worker = undefined;
  createWorker = create ?? defaultCreateWorker;
}
