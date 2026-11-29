import { buildWriteIFCInput, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '@/state/ifcSaveInput';
import { documentSaveCompute, prepareIfcOutput, type IfcOutput, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import { outputFormat } from '@/state/ifcxGuard';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppStore } from '@/state/appStoreFactory';

type WriterJob = Extract<IfcSaveJob, { kind: 'writer' }>;

const CACHE_LIMIT = 3;
const PRECOMPUTE_DELAY_MS = 300;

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

export function cachedIfcSaveCompute(compute: IfcOutputCompute): IfcOutputCompute {
  const entries: { job: WriterJob; run: Promise<IfcOutput> }[] = [];
  return (job, stop) => {
    if (job.kind !== 'writer') return compute(job, stop);
    if (stop?.aborted) return Promise.reject(stop.reason);
    const hit = entries.find(entry => sameWriterJob(entry.job, job));
    if (hit) {
      console.error(`DBG cache-hit entries=${entries.length}`);
      return hit.run;
    }
    console.error(`DBG cache-miss entries=${entries.length} kind=${job.kind} format=${job.format} hash=${!!job.hashBytes} tasks=${job.input.tasks?.length}`);
    for (const entry of entries) {
      const a = entry.job.input as unknown as Record<string, unknown>;
      const b = job.input as unknown as Record<string, unknown>;
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      const diffs = [...keys].filter(key => a[key] !== b[key]);
      console.error(`DBG entry diff=[${diffs.join(',')}] fmt=${entry.job.format}/${job.format} hash=${!!entry.job.hashBytes}/${!!job.hashBytes} tasks=${(entry.job.input.tasks as unknown[]).length}`);
    }
    const run = compute(job, stop).catch((error: unknown) => {
      const at = entries.findIndex(entry => entry.run === run);
      if (at >= 0) entries.splice(at, 1);
      throw error;
    });
    entries.unshift({ job, run });
    if (entries.length > CACHE_LIMIT) entries.length = CACHE_LIMIT;
    return run;
  };
}

export function installSaveOutputPrecompute(store: AppStore, compute: IfcOutputCompute, enabled: () => boolean): () => void {
  if (typeof Worker === 'undefined') return () => undefined;
  let matches: ((current: IFCSaveSource) => boolean) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let frame = 0;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const precompute = () => {
    frame = 0;
    if (!enabled()) return;
    try {
      const state = store.getState();
      if (hasForeignContent(state.ifcSource)) return;
      const format = outputFormat(state, state.ui.featureFlags);
      const references = format === 'ifcx' ? state.ifcxReferences : null;
      const input = buildWriteIFCInput(state, 'merge');
      console.error(`DBG precompute format=${format} tasks=${input.tasks?.length} refs=${references ? 'ja' : 'nee'}`);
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
    timer = setTimeout(() => {
      timer = null;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(precompute);
      });
    }, PRECOMPUTE_DELAY_MS);
  };
  const unsubscribe = store.subscribe(schedule);
  schedule();
  return () => {
    cancel();
    unsubscribe();
  };
}
