const BLOCK_SHIFT = 12;
const BLOCK_SIZE = 1 << BLOCK_SHIFT;
const BLOCK_MASK = BLOCK_SIZE - 1;
const RECORD_WIDTH = 7;
const UNTRIMMED = 0x80000000;
const POSITION_MASK = UNTRIMMED - 1;

export interface StepEntity {
  id: string;
  type: string;
  args: string[];
  raw?: string;
}

export type StepInstanceReader = (span: string, includeRaw: boolean) => StepEntity | undefined;

export class StepInstanceRecords {
  private readonly records: Uint32Array[] = [];
  private readonly arguments: Uint32Array[] = [];
  private count = 0;
  private argCount = 0;
  private allocated = 0;

  constructor(private readonly maxBytes: number) {}

  get length(): number { return this.count; }
  get argumentCount(): number { return this.argCount; }
  get bytes(): number { return this.allocated; }

  private block(blocks: Uint32Array[], index: number, width: number): Uint32Array | undefined {
    const existing = blocks[index];
    if (existing !== undefined) return existing;
    const size = BLOCK_SIZE * width;
    const bytes = size * Uint32Array.BYTES_PER_ELEMENT;
    if (this.allocated + bytes > this.maxBytes) return undefined;
    const block = new Uint32Array(size);
    this.allocated += bytes;
    blocks.push(block);
    return block;
  }

  appendArgument(end: number, untrimmed: boolean): boolean {
    const index = this.argCount;
    const block = this.block(this.arguments, index >>> BLOCK_SHIFT, 1);
    if (block === undefined) return false;
    block[index & BLOCK_MASK] = untrimmed ? end | UNTRIMMED : end;
    this.argCount++;
    return true;
  }

  rewindArguments(count: number): void {
    this.argCount = count;
  }

  append(start: number, end: number, idEnd: number, typeAt: number, firstArg: number, argFrom: number): boolean {
    const index = this.count;
    const block = this.block(this.records, index >>> BLOCK_SHIFT, RECORD_WIDTH);
    if (block === undefined) return false;
    const offset = (index & BLOCK_MASK) * RECORD_WIDTH;
    block[offset] = start;
    block[offset + 1] = end;
    block[offset + 2] = idEnd;
    block[offset + 3] = typeAt;
    block[offset + 4] = firstArg;
    block[offset + 5] = argFrom;
    block[offset + 6] = this.argCount;
    this.count++;
    return true;
  }

  private argumentsFor(text: string, start: number, from: number, to: number): string[] {
    const args = new Array<string>(to - from);
    for (let i = from; i < to; i++) {
      const position = this.arguments[i >>> BLOCK_SHIFT][i & BLOCK_MASK];
      const end = position & POSITION_MASK;
      const value = text.slice(start, end);
      args[i - from] = position >= UNTRIMMED ? value : value.trim();
      start = end + 1;
    }
    if (args[args.length - 1] === '') args.pop();
    return args;
  }

  take(text: string, read: StepInstanceReader, includeRaw: boolean): StepEntity[] {
    const finished = this.materialize(text, read, includeRaw, this.count).next();
    return finished.value as StepEntity[];
  }

  async takeInChunks(text: string, read: StepInstanceReader, includeRaw: boolean, yieldTurn: () => Promise<void>): Promise<StepEntity[]> {
    const parts = this.materialize(text, read, includeRaw, 4 * BLOCK_SIZE);
    let part = parts.next();
    while (!part.done) {
      await yieldTurn();
      part = parts.next();
    }
    return part.value;
  }

  private *materialize(text: string, read: StepInstanceReader, includeRaw: boolean, batch: number): Generator<void, StepEntity[]> {
    const entities = new Array<StepEntity>(this.count);
    const types = new Map<string, string>();
    let used = 0;
    for (let i = 0; i < this.count;) {
      const end = Math.min(i + batch, this.count);
      for (; i < end; i++) {
        const blockIndex = i >>> BLOCK_SHIFT;
        const block = this.records[blockIndex];
        const offset = (i & BLOCK_MASK) * RECORD_WIDTH;
        const start = block[offset];
        const firstArg = block[offset + 4];
        if (firstArg === 0) {
          const entity = read(text.slice(start, block[offset + 1]), includeRaw);
          if (entity !== undefined) entities[used++] = entity;
          continue;
        }
        const rawType = text.slice(block[offset + 3], firstArg - 1).trimEnd();
        let type = types.get(rawType);
        if (type === undefined) {
          type = rawType.toUpperCase();
          types.set(rawType, type);
        }
        const entity: StepEntity = {
          id: text.slice(start + 1, block[offset + 2]),
          type,
          args: this.argumentsFor(text, firstArg, block[offset + 5], block[offset + 6]),
        };
        if (includeRaw) entity.raw = text.slice(start, block[offset + 1]);
        entities[used++] = entity;
      }
      if (i < this.count) yield;
    }
    entities.length = used;
    return entities;
  }
}
