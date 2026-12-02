type RecoveryFlush = () => Promise<void>;
let registered: { flush: RecoveryFlush; warm?: () => void } | null = null;

export function registerRecoveryFlush(flush: RecoveryFlush, warm?: () => void): () => void {
  const entry = { flush, warm };
  registered = entry;
  return () => { if (registered === entry) registered = null; };
}

export async function flushRecoveryNow(): Promise<void> {
  if (registered) await registered.flush();
}

export function warmRecoverySerializer(): void {
  registered?.warm?.();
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
