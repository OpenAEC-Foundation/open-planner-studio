import { createWorkerTransport } from '@/services/workerTransport';
import type { SheetRequest, SheetReply } from './progressSheet.worker';
import { PROGRESS_IMPORT_LIMITS, type ProgressSheet, type RawDateCell, type RawProgressRow } from './types';

const unavailable = () => new Error('Progress sheet worker unavailable');

async function readInWorker(bytes: Uint8Array, stop: AbortSignal): Promise<ProgressSheet> {
  const reader = createWorkerTransport<SheetRequest, SheetReply>({
    port: new Worker(new URL('./progressSheet.worker.ts', import.meta.url), { type: 'module' }),
    startTimeoutMs: 5_000,
    hooks: {
      startTimeout: unavailable, requestTimeout: unavailable, load: unavailable,
      messageError: unavailable, postError: unavailable, mismatch: unavailable, contentError: () => null,
    },
  });
  const rawRows: RawProgressRow[] = [];
  const detectionCells: RawDateCell[] = [];
  try {
    let request: Omit<SheetRequest, 'id'> = { bytes };
    for (;;) {
      stop.throwIfAborted();
      const { part, done } = await reader.ask(request, reply => 'part' in reply ? reply : undefined, { limitMs: 60_000, stop });
      if (part.fileIssue) return part;
      rawRows.push(...part.rawRows);
      detectionCells.push(...part.detectionCells);
      if (done) return { rawRows, detectionCells };
      request = {};
    }
  } finally {
    reader.close(new Error('Progress sheet closed'));
  }
}

export async function readProgressSheet(bytes: Uint8Array, signal: AbortSignal): Promise<ProgressSheet> {
  signal.throwIfAborted();
  if (typeof Worker !== 'undefined' && bytes.byteLength <= PROGRESS_IMPORT_LIMITS.maxBytes) {
    try {
      return await readInWorker(bytes, signal);
    } catch {
      signal.throwIfAborted();
    }
  }
  const { parseProgressXlsx } = await import('./parseProgressXlsx');
  signal.throwIfAborted();
  return parseProgressXlsx(bytes);
}
