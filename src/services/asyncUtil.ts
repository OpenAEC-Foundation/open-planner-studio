export interface SerialQueue {
  run<T>(task: () => Promise<T> | T): Promise<T>;
  isBusy(): boolean;
  idle(): Promise<unknown> | null;
}

export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  let busy = false;
  return {
    run(task) {
      busy = true;
      const result = tail.then(task, task);
      const settled = result.then(() => undefined, () => undefined);
      tail = settled;
      void settled.then(() => {
        if (tail === settled) busy = false;
      });
      return result;
    },
    isBusy: () => busy,
    idle: () => (busy ? tail : null),
  };
}

export function createTickQueue(round: () => Promise<void>, enabled: () => boolean): () => Promise<void> {
  const queue = createSerialQueue();
  let active: Promise<void> | null = null;
  let again = false;
  return () => {
    if (!enabled()) return Promise.resolve();
    if (active) {
      again = true;
      return active;
    }
    const run = queue.run(async () => {
      try {
        do {
          again = false;
          await round();
        } while (again && enabled());
      } finally {
        active = null;
      }
    });
    active = run;
    return active;
  };
}

export interface InFlightKeyed<K, V> {
  get(key: K): Promise<V> | undefined;
  run(key: K, task: () => Promise<V>): Promise<V>;
}

export function createInFlightKeyed<K, V>(): InFlightKeyed<K, V> {
  const inflight = new Map<K, Promise<V>>();
  return {
    get: (key) => inflight.get(key),
    run(key, task) {
      const existing = inflight.get(key);
      if (existing) return existing;
      const p = (async () => task())().finally(() => {
        inflight.delete(key);
      });
      inflight.set(key, p);
      return p;
    },
  };
}

export type YieldTurn = () => Promise<void>;

export const yieldTurn: YieldTurn = () => {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.yield === 'function') return scheduler.yield();
  return yieldToEvents();
};

export const yieldToEvents: YieldTurn = () => {
  const scheduler = (globalThis as { scheduler?: { postTask?: (task: () => void) => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.postTask === 'function') return scheduler.postTask(() => undefined);
  return new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
};
