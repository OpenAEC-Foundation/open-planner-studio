import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

async function collectedHeap(buffers: boolean): Promise<number> {
  await new Promise(resolve => setTimeout(resolve, 0));
  collect();
  collect();
  const usage = process.memoryUsage();
  return usage.heapUsed + (buffers ? usage.arrayBuffers : 0);
}

async function settledHeap(buffers: boolean): Promise<number> {
  let before = await collectedHeap(buffers);
  for (let round = 0; round < 20; round++) {
    const after = await collectedHeap(buffers);
    if (Math.abs(after - before) < 32_768) return after;
    before = after;
  }
  return before;
}

const readings = 5;

export async function retainedPerItem<T>(
  make: () => Promise<T>, ready: (item: T) => boolean, options: { buffers?: boolean } = {},
): Promise<{ retained: number; ready: boolean }> {
  const buffers = options.buffers ?? false;
  let least = Infinity;
  let allReady = true;
  for (let trial = 0; trial < 3; trial++) {
    let items: T[] | null = [];
    for (let n = 0; n < readings; n++) items.push(await make());
    allReady &&= items.every(ready);
    const held = await settledHeap(buffers);
    items = null;
    least = Math.min(least, (held - await settledHeap(buffers)) / readings);
  }
  return { retained: least, ready: allReady };
}
