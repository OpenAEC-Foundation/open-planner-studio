export const SHA256_WORKER_TIMEOUT_MS = 10_000;

const isSha256Hex = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function sha256OffMain(bytes: Uint8Array, createWorker: () => Worker = defaultCreateWorker): Promise<string> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = createWorker(); } catch (error) { reject(error); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (settle: () => void) => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      settle();
    };
    timer = setTimeout(() => done(() => reject(new Error('De hashworker antwoordde niet op tijd.'))), SHA256_WORKER_TIMEOUT_MS);
    worker.onmessage = ({ data }: MessageEvent<unknown>) => done(() => (isSha256Hex(data) ? resolve(data) : reject(new Error('De hashworker gaf geen SHA-256.'))));
    worker.onerror = () => done(() => reject(new Error('De hashworker faalde.')));
    worker.onmessageerror = () => done(() => reject(new Error('De hashworker gaf een onleesbaar antwoord.')));
    try { worker.postMessage(bytes); } catch (error) { done(() => reject(error)); }
  });
}

function defaultCreateWorker(): Worker {
  if (typeof Worker === 'undefined') throw new Error('Geen Worker in deze omgeving.');
  return new Worker(new URL('./sha256.worker.ts', import.meta.url), { type: 'module' });
}
