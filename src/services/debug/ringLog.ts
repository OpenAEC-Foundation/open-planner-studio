export interface RingLog<T> {
  push(entry: T): void;
  snapshot(): T[];
  clear(): void;
  subscribe(fn: (entries: T[]) => void): () => void;
}

export function createRingLog<T>(cap: number, onListenerError?: (error: unknown) => void): RingLog<T> {
  let buffer: T[] = [];
  const listeners = new Set<(entries: T[]) => void>();
  const notify = (): void => {
    const snapshot = buffer.slice();
    for (const fn of listeners) {
      try {
        fn(snapshot);
      } catch (err) {
        onListenerError?.(err);
      }
    }
  };
  return {
    push(entry) {
      buffer.push(entry);
      if (buffer.length > cap) buffer.splice(0, buffer.length - cap);
      notify();
    },
    snapshot: () => buffer.slice(),
    clear() {
      buffer = [];
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
