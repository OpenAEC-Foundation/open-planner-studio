export function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface WithRetryOptions<T> {
  retries: number;
  delayMs: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  shouldRetry?: (error: unknown) => boolean;
  retryOn?: (value: T) => boolean;
  onRetry?: (error: unknown) => void;
}

export async function withRetry<T>(fn: () => T | Promise<T>, opts: WithRetryOptions<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    let value: T | undefined;
    let thrown: unknown;
    let didThrow = false;
    try {
      value = await fn();
    } catch (error) {
      didThrow = true;
      thrown = error;
    }
    if (!didThrow && !(opts.retryOn && opts.retryOn(value as T))) return value as T;
    if (didThrow && opts.shouldRetry && !opts.shouldRetry(thrown)) throw thrown;
    if (attempt >= opts.retries) {
      if (didThrow) throw thrown;
      return value as T;
    }
    attempt += 1;
    opts.onRetry?.(didThrow ? thrown : undefined);
    const setTimer = opts.setTimer;
    if (setTimer) await new Promise<void>((resolve) => { setTimer(resolve, opts.delayMs); });
    else await delay(opts.delayMs);
  }
}

export function raceAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  makeAbortError: (alreadyAborted: boolean) => Error,
): Promise<T> {
  if (signal.aborted) return Promise.reject(makeAbortError(true));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeAbortError(false));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export async function withTimeout<T>(
  ms: number,
  makeTimeoutError: () => Error,
  work: (signal: AbortSignal, progress: () => void) => Promise<T>,
  idle = false,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer = setTimeout(abort, ms);
  const progress = idle
    ? () => {
      clearTimeout(timer);
      timer = setTimeout(abort, ms);
    }
    : () => {};
  const stopped = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('afgebroken')), { once: true });
  });
  try {
    return await Promise.race([work(controller.signal, progress), stopped]);
  } catch (err) {
    if (controller.signal.aborted) throw makeTimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
