import { buildWriteIFCInput, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '@/state/ifcSaveInput';
import { documentSaveCompute, prepareIfcOutput, type IfcOutput, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import { outputFormat } from '@/state/ifcxGuard';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppStore } from '@/state/appStoreFactory';

type WriterJob = Extract<IfcSaveJob, { kind: 'writer' }>;

const CACHE_LIMIT = 3;
const IDLE_TIMEOUT_MS = 1000;

function sameWriterInput(a: IFCWriteInput, b: IFCWriteInput): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  const recordA = a as unknown as Record<string, unknown>;
  const recordB = b as unknown as Record<string, unknown>;
  return keysA.every(key => recordA[key] === recordB[key]);
}

function sameWriterJob(a: WriterJob, b: WriterJob): boolean {
  return !!a.hashBytes === !!b.hashBytes && a.format === b.format && sameWriterInput(a.input, b.input);
}

export interface SaveOutputCache {
  readonly compute: IfcOutputCompute;
  readonly backgroundCompute: IfcOutputCompute;
}

export function createSaveOutputCache(compute: IfcOutputCompute): SaveOutputCache {
  const entries: { job: WriterJob; run: Promise<IfcOutput>; abort: (() => void) | null }[] = [];
  const ask = (job: IfcSaveJob, stop: AbortSignal | undefined, background: boolean): Promise<IfcOutput> => {
    if (job.kind !== 'writer') return compute(job, stop);
    if (stop?.aborted) return Promise.reject(stop.reason);
    const hit = entries.find(entry => sameWriterJob(entry.job, job));
    if (hit) {
      console.error(`DBG hit t=${Math.round(performance.now())} entries=${entries.length}`);
      return hit.run;
    }
    console.error(`DBG miss t=${Math.round(performance.now())} entries=${entries.length} bg=${background} tasks=${job.input.tasks?.length} stack=${(new Error().stack ?? '').split('\n').slice(2, 6).join(' <- ')}`);
    for (const entry of entries) entry.abort?.();
    const controller = background ? new AbortController() : null;
    const run = compute(job, stop ?? controller?.signal).catch((error: unknown) => {
      const at = entries.findIndex(entry => entry.run === run);
      if (at >= 0) entries.splice(at, 1);
      throw error;
    });
    entries.unshift({ job, run, abort: controller ? () => controller.abort(new Error('vervangen door een recentere job')) : null });
    if (entries.length > CACHE_LIMIT) entries.length = CACHE_LIMIT;
    return run;
  };
  return {
    compute: (job, stop) => ask(job, stop, false),
    backgroundCompute: (job, stop) => ask(job, stop, true),
  };
}

export function installSaveOutputPrecompute(store: AppStore, compute: IfcOutputCompute, enabled: () => boolean): () => void {
  if (typeof Worker === 'undefined' || typeof requestIdleCallback !== 'function') return () => undefined;
  let matches: ((current: IFCSaveSource) => boolean) | null = null;
  let pending = 0;
  const cancel = () => {
    if (!pending) return;
    cancelIdleCallback(pending);
    pending = 0;
  };
  const precompute = () => {
    pending = 0;
    if (!enabled()) return;
    try {
      const state = store.getState();
      if (hasForeignContent(state.ifcSource)) return;
      const format = outputFormat(state, state.ui.featureFlags);
      const references = format === 'ifcx' ? state.ifcxReferences : null;
      const input = buildWriteIFCInput(state, 'merge');
      console.error(`DBG precompute t=${Math.round(performance.now())} format=${format} tasks=${input.tasks?.length}`);
      void prepareIfcOutput(state, references ? { ...input, ...references } : input, undefined,
        documentSaveCompute(state.ui.featureFlags, compute, format)).catch(() => undefined);
    } catch {
      void 0;
    }
  };
  const schedule = () => {
    const state = store.getState();
    if (matches && matches(state)) return;
    matches = unchangedSaveFields(state);
    cancel();
    pending = requestIdleCallback(precompute, { timeout: IDLE_TIMEOUT_MS });
  };
  const unsubscribe = store.subscribe(schedule);
  schedule();
  return () => {
    cancel();
    unsubscribe();
  };
}
