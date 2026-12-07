type RecoveryFlush = () => Promise<void>;
let registered: { flush: RecoveryFlush; prepare?: (documentId: string) => void } | null = null;

export function registerRecoveryFlush(flush: RecoveryFlush, prepare?: (documentId: string) => void): () => void {
  const entry = { flush, prepare };
  registered = entry;
  return () => { if (registered === entry) registered = null; };
}

export async function flushRecoveryNow(): Promise<void> {
  if (registered) await registered.flush();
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
