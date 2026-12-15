type RecoveryFlush = (requireComplete: boolean) => Promise<void>;

export type RecoveryBlockedDocument = { id: string; name: string } & (
  { kind: 'missing-reference'; reference: string } | { kind: 'calendar-precision'; minutes: number }
);

export class IncompleteRecoveryFlushError extends Error {
  constructor(readonly documents: readonly RecoveryBlockedDocument[]) {
    super('Recovery did not persist every open document.');
    this.name = 'IncompleteRecoveryFlushError';
  }
}
let registered: { flush: RecoveryFlush; prepare?: (documentId: string) => void } | null = null;

export function registerRecoveryFlush(flush: RecoveryFlush, prepare?: (documentId: string) => void): () => void {
  const entry = { flush, prepare };
  registered = entry;
  return () => { if (registered === entry) registered = null; };
}

export async function flushRecoveryNow(requireComplete = false): Promise<void> {
  if (registered) await registered.flush(requireComplete);
}

export function prepareRecoveryForReplacement(documentId: string): void {
  registered?.prepare?.(documentId);
}

type RecoveryClear = () => Promise<void>;
let registeredClear: RecoveryClear | null = null;

export function registerRecoveryClear(clear: RecoveryClear): () => void {
  registeredClear = clear;
  return () => { if (registeredClear === clear) registeredClear = null; };
}

export function clearRecoveryNow(): Promise<void> | null {
  return registeredClear ? registeredClear() : null;
}
