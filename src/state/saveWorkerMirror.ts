import { buildWriteIFCInput, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '@/state/ifcSaveInput';
import { outputFormat } from '@/state/ifcxGuard';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppStore } from '@/state/appStoreFactory';

export const MIRROR_STEP_ELEMENTS = 1000;
export const MIRROR_STEP_IDLE_MS = 25;

export type MirrorInput = (input: IFCWriteInput, budget: number) => Promise<boolean>;

export function saveWorkerInput(state: ReturnType<AppStore['getState']>): IFCWriteInput | null {
  if (hasForeignContent(state.ifcSource)) return null;
  const input = buildWriteIFCInput(state, 'merge');
  const references = outputFormat(state, state.ui.featureFlags) === 'ifcx' ? state.ifcxReferences : null;
  return references ? { ...input, ...references } : input;
}

export function keepSaveWorkerMirrored(store: AppStore, mirrorInput: MirrorInput): () => void {
  if (typeof requestIdleCallback !== 'function') return () => undefined;
  let matches: ((current: IFCSaveSource) => boolean) | null = null;
  let pending = 0;
  let running = false;
  let again = false;
  let stopped = false;
  const schedule = () => {
    if (stopped || pending) return;
    if (running) { again = true; return; }
    pending = requestIdleCallback(step);
  };
  const step = (deadline: IdleDeadline) => {
    pending = 0;
    if (deadline.timeRemaining() < MIRROR_STEP_IDLE_MS) {
      schedule();
      return;
    }
    const input = saveWorkerInput(store.getState());
    if (!input) return;
    running = true;
    again = false;
    const settle = (current: boolean) => {
      running = false;
      if (!current || again) schedule();
    };
    mirrorInput(input, MIRROR_STEP_ELEMENTS).then(settle, () => { running = false; });
  };
  const onChange = () => {
    const state = store.getState();
    if (matches?.(state)) return;
    matches = unchangedSaveFields(state);
    schedule();
  };
  const unsubscribe = store.subscribe(onChange);
  onChange();
  return () => {
    stopped = true;
    if (pending) cancelIdleCallback(pending);
    unsubscribe();
  };
}
