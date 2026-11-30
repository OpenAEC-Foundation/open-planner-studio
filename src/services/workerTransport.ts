export type WorkerPort = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

export interface WorkerWireResponse {
  readonly started?: unknown;
  readonly id?: unknown;
}

export type WorkerRequestBody<TRequest> = TRequest extends unknown ? Omit<TRequest, 'id'> : never;

export interface WorkerTransportHooks<TResponse extends WorkerWireResponse> {
  startTimeout(): Error;
  requestTimeout(limitMs: number): Error;
  load(message: string, started: boolean): Error;
  messageError(): Error;
  postError(error: unknown): Error;
  mismatch(): Error;
  contentError(data: TResponse): Error | null;
}

export interface WorkerTransportOptions<TResponse extends WorkerWireResponse> {
  port: WorkerPort;
  startTimeoutMs: number;
  hooks: WorkerTransportHooks<TResponse>;
  listenWhileIdle?: boolean;
  nextId?: () => number;
  onStarted?: () => void;
  onAbort?: (stop: AbortSignal) => void;
}

export interface WorkerAskOptions {
  limitMs: number;
  stop?: AbortSignal;
}

export interface WorkerTransport<TRequest extends { readonly id: number }, TResponse extends WorkerWireResponse> {
  readonly started: boolean;
  ask<T>(body: WorkerRequestBody<TRequest>, fits: (data: TResponse) => T | undefined, opts: WorkerAskOptions): Promise<T>;
  interrupt(error: Error): void;
  close(): void;
}

export function createWorkerTransport<TRequest extends { readonly id: number }, TResponse extends WorkerWireResponse>(
  options: WorkerTransportOptions<TResponse>,
): WorkerTransport<TRequest, TResponse> {
  const { port, startTimeoutMs, hooks } = options;
  let started = false;
  let lastId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let broken: Error | null = null;
  let pending: {
    id: number;
    limitMs: number;
    reject: (error: Error) => void;
    settle: (data: TResponse) => void;
  } | null = null;
  const fail = (error: Error) => {
    broken ??= error;
    clearTimeout(timer);
    const current = pending;
    pending = null;
    current?.reject(broken);
  };
  const arm = (limitMs: number) => {
    clearTimeout(timer);
    timer = started
      ? setTimeout(() => fail(hooks.requestTimeout(limitMs)), limitMs)
      : setTimeout(() => fail(hooks.startTimeout()), startTimeoutMs);
  };
  const onMessage = ({ data }: MessageEvent<TResponse>) => {
    if ('started' in data) {
      if (!started) {
        started = true;
        options.onStarted?.();
        if (pending) arm(pending.limitMs);
      }
      return;
    }
    const current = pending;
    if (!current || data.id !== current.id) return;
    current.settle(data);
  };
  const onError = (event: ErrorEvent) => { event.preventDefault(); fail(hooks.load(event.message, started)); };
  const onMessageError = () => fail(hooks.messageError());
  const attach = () => {
    port.onmessage = onMessage;
    port.onerror = onError;
    port.onmessageerror = onMessageError;
  };
  const detach = () => {
    port.onmessage = null;
    port.onerror = null;
    port.onmessageerror = null;
  };
  if (options.listenWhileIdle) attach();
  const transport: WorkerTransport<TRequest, TResponse> = {
    get started() { return started; },
    ask<T>(body: WorkerRequestBody<TRequest>, fits: (data: TResponse) => T | undefined, askOpts: WorkerAskOptions): Promise<T> {
      if (broken) return Promise.reject(broken);
      const { limitMs, stop } = askOpts;
      let onStop: (() => void) | undefined;
      const run = new Promise<T>((resolve, reject) => {
        if (!options.listenWhileIdle) attach();
        const id = options.nextId ? options.nextId() : ++lastId;
        pending = {
          id,
          limitMs,
          reject,
          settle: (data) => {
            clearTimeout(timer);
            pending = null;
            const content = hooks.contentError(data);
            if (content) reject(content);
            else {
              const value = fits(data);
              if (value !== undefined) resolve(value);
              else {
                const error = hooks.mismatch();
                broken ??= error;
                reject(error);
              }
            }
          },
        };
        if (stop) {
          onStop = () => {
            options.onAbort?.(stop);
            clearTimeout(timer);
            pending = null;
            reject(stop.reason);
          };
          stop.addEventListener('abort', onStop, { once: true });
        }
        arm(limitMs);
        try {
          port.postMessage({ id, ...body });
        } catch (error) {
          fail(hooks.postError(error));
        }
      });
      return run.finally(() => {
        if (!options.listenWhileIdle) detach();
        if (onStop && stop) stop.removeEventListener('abort', onStop);
      });
    },
    interrupt(error) {
      clearTimeout(timer);
      const current = pending;
      pending = null;
      current?.reject(error);
    },
    close() {
      clearTimeout(timer);
      detach();
      port.terminate();
      started = false;
    },
  };
  return transport;
}
