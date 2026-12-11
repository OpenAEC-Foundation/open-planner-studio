export interface LatestRequestGuard<K> {
  begin(key: K): number;
  isActive(key: K, token: number): boolean;
  end(key: K): void;
}

export function createLatestRequestGuard<K>(): LatestRequestGuard<K> {
  const active = new Map<K, number>();
  let counter = 0;
  return {
    begin(key: K): number {
      counter += 1;
      active.set(key, counter);
      return counter;
    },
    isActive(key: K, token: number): boolean {
      return active.get(key) === token;
    },
    end(key: K): void {
      active.delete(key);
    },
  };
}
