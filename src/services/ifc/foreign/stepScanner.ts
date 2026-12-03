import { stepShiftApostropheAt, stepStringEnd, stepText, unquoteStepToken } from '../stepLexical';
import { isStepDigit, isStepNameChar, isStepSpaceChar } from '../stepCharClasses';

export const MAX_STEP_ID = 0x7fffffff;
export const IFC_FOREIGN_SCAN_MAX_BYTES = 300 * 1024 * 1024;

export const COMPLEX_TYPE = '(COMPLEX)';

type ChunkKind = 'kop' | 'data' | 'entiteit' | 'staart';

export interface StepChunkScope {
  readonly start: number;
  readonly end: number;
}
const KIND_KOP = 0;
const KIND_DATA = 1;
const KIND_ENTITEIT = 2;
const KIND_STAART = 3;
const KIND_NAMES: readonly ChunkKind[] = ['kop', 'data', 'entiteit', 'staart'];

const CH_LF = 10;
const CH_CR = 13;
const CH_HASH = 35;
const CH_QUOTE = 39;
const CH_LPAREN = 40;
const CH_RPAREN = 41;
const CH_STAR = 42;
const CH_COMMA = 44;
const CH_SLASH = 47;
const CH_SEMI = 59;
const CH_EQ = 61;
const CH_BACKSLASH = 92;
const COMPRESSED_GLOBAL_ID = /^[0-9A-Za-z_$]{22}$/;
const globalIdPrefix = (a: number, b: number, c: number, d: number) => (a << 24) | (b << 16) | (c << 8) | d;

function isUpperWord(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || c === 95;
}
export function skipBlank(b: Uint8Array, i: number): number {
  const n = b.length;
  for (;;) {
    while (i < n && isStepSpaceChar(b[i])) i++;
    if (b[i] === CH_SLASH && b[i + 1] === CH_STAR) { i = skipQuotedOrComment(b, i); continue; }
    return i;
  }
}

export function skipQuotedOrComment(b: Uint8Array, i: number, literalQuotes = false): number {
  const n = b.length;
  const c = b[i];
  if (c === CH_QUOTE) {
    const close = stepStringEnd(b, i, literalQuotes);
    return close < 0 ? n : close + 1;
  }
  if (c === CH_SLASH && b[i + 1] === CH_STAR) {
    for (let j = i + 2; j + 1 < n; j++) {
      if (b[j] === CH_STAR && b[j + 1] === CH_SLASH) return j + 2;
    }
    return n;
  }
  return -1;
}

class IntBuf {
  data: Int32Array;
  length = 0;
  constructor(capacity: number) { this.data = new Int32Array(Math.max(16, capacity)); }
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Int32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
  done(): Int32Array { return this.data.subarray(0, this.length); }
}

interface WorkControlFields {
  readonly slotTokens: readonly string[];
  readonly name: string;
  readonly creationDate: string;
}

interface ApplicationFields {
  readonly identifier: string;
  readonly version: string;
}

export interface StepIndexData {
  readonly kind: Uint8Array;
  readonly start: Int32Array;
  readonly end: Int32Array;
  readonly entStart: Int32Array;
  readonly typeCode: Int32Array;
  readonly typeNames: readonly string[];
  readonly idNum: Int32Array;
  readonly byNum: Int32Array | Map<number, number>;
  readonly outOff: Int32Array;
  readonly outTarget: Int32Array;
  readonly outArg: Int32Array;
  readonly inOff: Int32Array;
  readonly inSource: Int32Array;
  readonly inArg: Int32Array;
  readonly lineEnding: '\r\n' | '\n';
  readonly danglingRefCount: number;
  readonly literalQuotes: boolean;
  readonly entityQuoteModes?: ReadonlyMap<number, boolean>;
  readonly confirmedDialects?: ReadonlyMap<number, boolean>;
  readonly shiftApostrophes?: boolean;
}

export let stepIndexDataForComparison: (index: StepIndex) => StepIndexData;
export let stepIndexData: (index: StepIndex, offset?: (position: number) => number, unchangedBefore?: number) => StepIndexData;
export let stepTailData: (index: StepIndex) => Pick<StepIndexData, 'start' | 'idNum'>;
export let prepareStepTailSource: (index: StepIndex) => void;
export let hasStepGlobalIdToken: (index: StepIndex, part: number) => boolean;
export let retainedStepTargets: (index: StepIndex, start: number, end: number) => Iterable<number> | undefined;
export let retainedStepEdges: (index: StepIndex) => Iterable<readonly [number, InEdges]> | undefined;
export let writtenRootClaim: (index: StepIndex, part: number) => string | undefined;

type InEdges = readonly (readonly [source: number, argument: number])[];
interface ArgumentCuts { readonly offsets: Int32Array; readonly positions: Int32Array }
interface JoinedIncoming {
  readonly start: number;
  readonly end: number;
  readonly previous: number;
  readonly inherited: number;
  readonly extra: InEdges;
}

export class StepIndex {
  readonly #bytes: Uint8Array;
  readonly #kind: Uint8Array;
  readonly #start: Int32Array;
  readonly #end: Int32Array;
  readonly #entStart: Int32Array;
  readonly #typeCode: Int32Array;
  readonly #typeNames: readonly string[];
  readonly #idNum: Int32Array;
  readonly #byNum: Int32Array | Map<number, number>;
  readonly #outOff: Int32Array;
  readonly #outTarget: Int32Array;
  readonly #outArg: Int32Array;
  readonly #inOff: Int32Array;
  readonly #inSource: Int32Array;
  readonly #inArg: Int32Array;
  readonly #utf8 = new TextDecoder('utf-8');
  readonly #appendedArgs?: { from: number; end: number; tokens: (string[] | null | undefined)[] };
  readonly #entityQuoteModes: ReadonlyMap<number, boolean>;
  readonly #confirmedDialects?: ReadonlyMap<number, boolean>;
  readonly #shiftApostrophes: boolean;
  readonly #prefix?: StepIndex;
  readonly #first: number;
  readonly #byteOffset: number;
  readonly #sequentialId?: number;
  readonly #outBase: number;
  readonly #inBase: number;
  readonly #joinedAt: number;
  readonly #joinedIncoming = new Map<number, JoinedIncoming>();
  readonly #incomingByOffset: JoinedIncoming[] = [];
  readonly #tailArgs?: (string[] | null | undefined)[];
  readonly #argumentCuts?: ArgumentCuts;
  #flat?: StepIndexData;
  #planningArgs?: { classes: Uint8Array; tokens: (string[] | null | undefined)[] };
  #decodedGlobalIds: Map<number, string> | undefined;
  #literalCache: Int8Array | undefined;
  #fileCoding: { hasApplication: boolean; legacyLiteral: boolean } | undefined;
  #legacyApplication?: boolean;
  #names?: Map<number, string>;
  #applications?: Map<number, ApplicationFields>;

  readonly count: number;
  readonly entityCount: number;
  readonly lineEnding: '\r\n' | '\n';
  readonly danglingRefCount: number;
  readonly literalQuotes: boolean;

  /** @internal */
  constructor(parts: StepIndexData & { bytes: Uint8Array }, appended?: { from: number; tokens: string[][] },
    prefix?: { index: StepIndex; offset: number; incoming: ReadonlyMap<number, InEdges>; argumentCuts: ArgumentCuts; sequentialId?: number }) {
    this.#bytes = parts.bytes;
    this.#kind = parts.kind;
    this.#start = parts.start;
    this.#end = parts.end;
    this.#entStart = parts.entStart;
    this.#typeCode = parts.typeCode;
    this.#typeNames = parts.typeNames;
    this.#idNum = parts.idNum;
    this.#byNum = parts.byNum;
    this.#outOff = parts.outOff;
    this.#outTarget = parts.outTarget;
    this.#outArg = parts.outArg;
    this.#inOff = parts.inOff;
    this.#inSource = parts.inSource;
    this.#inArg = parts.inArg;
    this.#prefix = prefix?.index;
    this.#argumentCuts = prefix?.argumentCuts;
    if (prefix) this.#tailArgs = [];
    this.#first = this.#prefix ? this.#prefix.count - 1 : 0;
    this.#byteOffset = prefix?.offset ?? 0;
    this.#sequentialId = prefix?.sequentialId;
    this.#outBase = this.#prefix?.outStart(this.#first) ?? 0;
    this.#inBase = this.#prefix?.inEnd(this.#first) ?? 0;
    this.#joinedAt = this.#inBase + (parts.inOff[parts.kind.length] ?? 0);
    this.count = this.#first + parts.kind.length;
    if (prefix) {
      let next = this.#joinedAt;
      for (const [part, extra] of prefix.incoming) {
        const previous = prefix.index.inStart(part), inherited = prefix.index.inEnd(part) - previous;
        const range = { start: next, end: next + inherited + extra.length, previous, inherited, extra };
        this.#joinedIncoming.set(part, range);
        this.#incomingByOffset.push(range);
        next = range.end;
      }
    }
    if (appended) this.#appendedArgs = { ...appended, end: this.count - 1 };
    let entities = 0;
    for (let i = 0; i < parts.kind.length; i++) if (parts.kind[i] === KIND_ENTITEIT) entities++;
    this.entityCount = entities + (this.#prefix?.entityCount ?? 0);
    this.lineEnding = parts.lineEnding;
    this.danglingRefCount = parts.danglingRefCount;
    this.literalQuotes = parts.literalQuotes;
    this.#entityQuoteModes = parts.entityQuoteModes ?? new Map();
    this.#confirmedDialects = parts.confirmedDialects;
    this.#shiftApostrophes = parts.shiftApostrophes ?? false;
  }

  static {
    stepTailData = index => ({ start: index.#start, idNum: index.#idNum });
    retainedStepTargets = (index, start, end) => index.#prefix && start === index.#first && end === index.count - 1
      ? index.#joinedIncoming.keys() : undefined;
    retainedStepEdges = index => index.#prefix ? Array.from(index.#joinedIncoming, ([target, edges]) => [target, edges.extra]) : undefined;
    writtenRootClaim = (index, part) => {
      const cuts = index.#argumentCuts;
      if (!cuts) return undefined;
      const { offsets, positions } = cuts;
      const row = part - index.#first;
      const first = offsets[row];
      if (offsets[row + 1] - first < 6) return undefined;
      const start = positions[first], end = positions[first + 1];
      if (end - start !== 24) return undefined;
      const bytes = index.#bytes;
      if (bytes[start] !== CH_QUOTE || bytes[end - 1] !== CH_QUOTE) return undefined;
      for (let at = start + 1; at < end - 1; at++) {
        const c = bytes[at];
        if (!(isStepDigit(c) || c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 95 || c === 36)) return undefined;
      }
      const owner = end + 1, ownerEnd = positions[first + 2];
      if (bytes[owner] === CH_HASH) {
        if (owner + 1 === ownerEnd) return undefined;
        for (let at = owner + 1; at < ownerEnd; at++) if (!isStepDigit(bytes[at])) return undefined;
      } else if (bytes[owner] !== 36 || owner + 1 !== ownerEnd) return undefined;
      return index.#utf8.decode(bytes.subarray(start, end));
    };
    prepareStepTailSource = index => { index.#fileCodingInfo(); index.#hasLegacyApplication(); };
    hasStepGlobalIdToken = (index, part) => {
      const start = index.#firstQuotedArg(part);
      const bytes = index.#bytes;
      if (start < 0 || bytes[start + 23] !== CH_QUOTE) return false;
      for (let at = start + 1; at < start + 23; at++) {
        const c = bytes[at];
        if (!(isStepDigit(c) || c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 95 || c === 36)) return false;
      }
      return true;
    };
    stepIndexData = (index, offset, unchangedBefore = 0) => {
      const positions = (values: Int32Array) => {
        if (!offset) return values;
        const shifted = values.slice();
        for (let i = unchangedBefore; i < values.length; i++) shifted[i] = offset(values[i]);
        return shifted;
      };
      const moveQuotes = (modes: ReadonlyMap<number, boolean> | undefined) =>
        offset && modes?.size ? new Map(Array.from(modes, ([at, mode]) => [offset(at), mode])) : modes;
      const data = index.#prefix ? index.#flat ??= index.#flatten() : {
        kind: index.#kind, start: index.#start, end: index.#end, entStart: index.#entStart,
        typeCode: index.#typeCode, typeNames: index.#typeNames, idNum: index.#idNum, byNum: index.#byNum,
        outOff: index.#outOff, outTarget: index.#outTarget, outArg: index.#outArg,
        inOff: index.#inOff, inSource: index.#inSource, inArg: index.#inArg,
        lineEnding: index.lineEnding, danglingRefCount: index.danglingRefCount,
        literalQuotes: index.literalQuotes, entityQuoteModes: index.#entityQuoteModes,
        confirmedDialects: index.#confirmedDialects,
        shiftApostrophes: index.#shiftApostrophes,
      };
      return offset ? { ...data, start: positions(data.start), end: positions(data.end), entStart: positions(data.entStart),
        entityQuoteModes: moveQuotes(data.entityQuoteModes), confirmedDialects: moveQuotes(data.confirmedDialects) } : data;
    };
    if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__) {
      stepIndexDataForComparison = stepIndexData;
    }
  }

  kind(i: number): ChunkKind { return i < this.#first && this.#prefix ? this.#prefix.kind(i) : KIND_NAMES[this.#kind[i - this.#first]]; }
  indexesBytes(bytes: Uint8Array): boolean { return this.#bytes === bytes; }
  isEntity(i: number): boolean { return i >= 0 && (i < this.#first ? this.#prefix!.isEntity(i) : this.#kind[i - this.#first] === KIND_ENTITEIT); }
  start(i: number): number { return i < this.#first && this.#prefix ? this.#prefix.start(i) : this.#start[i - this.#first] + this.#byteOffset; }
  end(i: number): number { return i < this.#first && this.#prefix ? this.#prefix.end(i) : this.#end[i - this.#first] + this.#byteOffset; }
  entityStart(i: number): number {
    if (i < this.#first) return this.#prefix?.entityStart(i) ?? -1;
    const local = this.#entStart[i - this.#first];
    return local < 0 ? local : local + this.#byteOffset;
  }
  entityLiteralQuotes(i: number): boolean {
    return i < this.#first ? this.#prefix?.entityLiteralQuotes(i) ?? this.literalQuotes
      : this.#entityQuoteModes.get(this.#entStart[i - this.#first]) ?? this.literalQuotes;
  }
  type(i: number): string { return i < this.#first && this.#prefix ? this.#prefix.type(i) : this.#typeNames[this.#typeCode[i - this.#first]]; }
  id(i: number): string {
    if (i < this.#first) return this.#prefix?.id(i) ?? '';
    const n = this.#idNum[i - this.#first];
    return n >= 0 ? String(n) : '';
  }
  idLabel(i: number): string {
    if (i < this.#first) return this.#prefix?.idLabel(i) ?? '';
    if (this.#isAppended(i)) return this.id(i);
    const from = this.#entStart[i - this.#first] + 1;
    if (from <= 0) return '';
    let to = from;
    while (to < this.#end[i - this.#first] && isStepNameChar(this.#bytes[to])) to++;
    return String.fromCharCode(...this.#bytes.subarray(from, to));
  }
  chunkOf(id: string | number | undefined): number {
    if (typeof id === 'string') {
      if (!/^\d{1,10}$/.test(id)) return -1;
      id = Number(id);
    }
    if (id === undefined || !Number.isInteger(id) || id < 0 || id > MAX_STEP_ID) return -1;
    const local = this.#lookupNum(id);
    return local >= 0 ? local + this.#first : this.#prefix?.chunkOf(id) ?? -1;
  }
  #lookupNum(n: number): number {
    if (this.#sequentialId !== undefined) {
      const local = n - this.#sequentialId;
      return local >= 0 && local < this.#idNum.length - 1 ? local : -1;
    }
    const t = this.#byNum;
    if (t instanceof Int32Array) return n < t.length ? t[n] : -1;
    return t.get(n) ?? -1;
  }

  outStart(i: number): number { return i < this.#first && this.#prefix ? this.#prefix.outStart(i) : this.#outBase + this.#outOff[i - this.#first]; }
  outEnd(i: number): number { return i < this.#first && this.#prefix ? this.#prefix.outEnd(i) : this.#outBase + this.#outOff[i - this.#first + 1]; }
  outTarget(k: number): number { return k < this.#outBase && this.#prefix ? this.#prefix.outTarget(k) : this.#outTarget[k - this.#outBase]; }
  outArg(k: number): number { return k < this.#outBase && this.#prefix ? this.#prefix.outArg(k) : this.#outArg[k - this.#outBase]; }
  inStart(i: number): number {
    return i < this.#first && this.#prefix
      ? this.#joinedIncoming.get(i)?.start ?? this.#prefix.inStart(i) : this.#inBase + this.#inOff[i - this.#first];
  }
  inEnd(i: number): number {
    return i < this.#first && this.#prefix
      ? this.#joinedIncoming.get(i)?.end ?? this.#prefix.inEnd(i) : this.#inBase + this.#inOff[i - this.#first + 1];
  }
  inSource(k: number): number {
    if (k < this.#inBase && this.#prefix) return this.#prefix.inSource(k);
    return k >= this.#joinedAt ? this.#joinedEdge(k, false) : this.#inSource[k - this.#inBase];
  }
  inArg(k: number): number {
    if (k < this.#inBase && this.#prefix) return this.#prefix.inArg(k);
    return k >= this.#joinedAt ? this.#joinedEdge(k, true) : this.#inArg[k - this.#inBase];
  }

  #joinedEdge(k: number, argument: boolean): number {
    let lo = 0, hi = this.#incomingByOffset.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, range = this.#incomingByOffset[mid];
      if (k >= range.end) { lo = mid + 1; continue; }
      if (k < range.start) { hi = mid; continue; }
      const offset = k - range.start;
      if (offset >= range.inherited) return range.extra[offset - range.inherited][argument ? 1 : 0];
      const original = range.previous + offset;
      return argument ? this.#prefix!.inArg(original) : this.#prefix!.inSource(original);
    }
    return this.#inSource[k - this.#inBase];
  }

  #flatten(): StepIndexData {
    const prefix = stepIndexData(this.#prefix!);
    const kind = new Uint8Array(this.count);
    const start = new Int32Array(this.count), end = new Int32Array(this.count), entStart = new Int32Array(this.count);
    const typeCode = new Int32Array(this.count), idNum = new Int32Array(this.count);
    const typeNames = [...prefix.typeNames];
    const types = new Map(typeNames.map((name, i) => [name, i]));
    const tailTypes = this.#typeNames.map(name => {
      const old = types.get(name);
      if (old !== undefined) return old;
      const next = typeNames.length;
      typeNames.push(name);
      return next;
    });
    const byNum = new Map<number, number>();
    const outOff = new Int32Array(this.count + 1), inOff = new Int32Array(this.count + 1);
    for (let part = 0; part < this.count; part++) {
      const tail = part - this.#first;
      kind[part] = tail < 0 ? prefix.kind[part] : this.#kind[tail];
      typeCode[part] = tail < 0 ? prefix.typeCode[part] : tailTypes[this.#typeCode[tail]];
      idNum[part] = tail < 0 ? prefix.idNum[part] : this.#idNum[tail];
      if (idNum[part] >= 0) byNum.set(idNum[part], part);
      start[part] = this.start(part);
      end[part] = this.end(part);
      entStart[part] = this.entityStart(part);
      outOff[part + 1] = this.outEnd(part);
      inOff[part + 1] = inOff[part] + this.inEnd(part) - this.inStart(part);
    }
    const outTarget = new Int32Array(outOff[this.count]), outArg = new Int32Array(outOff[this.count]);
    outTarget.set(prefix.outTarget.subarray(0, this.#outBase)); outTarget.set(this.#outTarget, this.#outBase);
    outArg.set(prefix.outArg.subarray(0, this.#outBase)); outArg.set(this.#outArg, this.#outBase);
    const inSource = new Int32Array(inOff[this.count]), inArg = new Int32Array(inOff[this.count]);
    for (let part = 0; part < this.count; part++) {
      let output = inOff[part];
      for (let at = this.inStart(part), limit = this.inEnd(part); at < limit; at++) {
        inSource[output] = this.inSource(at);
        inArg[output++] = this.inArg(at);
      }
    }
    return { kind, start, end, entStart, typeCode, typeNames, idNum, byNum, outOff, outTarget, outArg,
      inOff, inSource, inArg, lineEnding: this.lineEnding, danglingRefCount: this.danglingRefCount,
      literalQuotes: this.literalQuotes, entityQuoteModes: prefix.entityQuoteModes, confirmedDialects: prefix.confirmedDialects };
  }

  refsAt(i: number, arg: number): number[] {
    const out: number[] = [];
    for (let k = this.outStart(i), end = this.outEnd(i); k < end; k++) {
      if (this.outArg(k) === arg && this.outTarget(k) >= 0) out.push(this.outTarget(k));
    }
    return out;
  }
  refAt(i: number, arg: number): number {
    for (let k = this.outStart(i), end = this.outEnd(i); k < end; k++) {
      if (this.outArg(k) === arg) return this.outTarget(k);
    }
    return -1;
  }

  argCount(i: number): number { return this.#rawArgs(i)?.length ?? 0; }

  cachePlanningArgs(classes: Uint8Array): void {
    if (this.#planningArgs?.classes !== classes) this.#planningArgs = { classes, tokens: [] };
  }

  argTokens(i: number): string[] | undefined {
    const args = this.#rawArgs(i);
    return this.#planningArgs?.classes[i] === 1 || this.#isAppended(i) ? args?.slice() : args;
  }

  tokenText(i: number, token: string | undefined): string { return this.#text(i, token); }

  globalId(i: number): string {
    if (i < this.#first && this.#prefix) return this.#prefix.globalId(i);
    if (this.#appendedArgs && this.#isAppended(i)) return unquoteStepToken(this.#rawArgs(i)?.[0], this.entityLiteralQuotes(i));
    const start = this.#firstQuotedArg(i);
    if (start < 0) return '';
    const bytes = this.#bytes, end = skipQuotedOrComment(bytes, start, this.entityLiteralQuotes(i));
    let token = '';
    for (let k = start; k < end; k++) token += String.fromCharCode(bytes[k]);
    return unquoteStepToken(token, this.entityLiteralQuotes(i));
  }

  decodedGlobalId(i: number): string {
    if (i < this.#first && this.#prefix) return this.#prefix.decodedGlobalId(i);
    const cache = this.#decodedGlobalIds ??= new Map<number, string>();
    const cached = cache.get(i);
    if (cached !== undefined) return cached;
    const start = this.#isAppended(i) ? -1 : this.#firstQuotedArg(i);
    const id = this.#isAppended(i) ? this.#decodeGlobalId(i, 0, 0)
      : start < 0 ? '' : this.#decodeGlobalId(i, start, skipQuotedOrComment(this.#bytes, start, this.entityLiteralQuotes(i)));
    cache.set(i, id);
    return id;
  }

  *matchingGlobalIds(wanted: ReadonlySet<string>): Iterable<[number, string]> {
    if (wanted.size === 0) return;
    const compressed = [...wanted].every(id => COMPRESSED_GLOBAL_ID.test(id));
    const prefixes = new Set<number>();
    if (compressed) for (const id of wanted) {
      prefixes.add(globalIdPrefix(id.charCodeAt(0), id.charCodeAt(1), id.charCodeAt(2), id.charCodeAt(3)));
    }

    const bytes = this.#bytes;
    if (this.#prefix) yield* this.#prefix.matchingGlobalIds(wanted);
    for (let i = this.#first; i < this.count; i++) {
      if (this.#isAppended(i)) {
        const id = this.decodedGlobalId(i);
        if (wanted.has(id)) yield [i, id];
        continue;
      }
      const cached = this.#decodedGlobalIds?.get(i);
      if (cached !== undefined) {
        if (wanted.has(cached)) yield [i, cached];
        continue;
      }

      const start = this.#firstQuotedArg(i);
      if (start < 0) continue;
      const end = skipQuotedOrComment(bytes, start, this.entityLiteralQuotes(i)), length = end - start - 2;
      if (compressed && length < 22) continue;
      if (compressed && length === 22 && !prefixes.has(globalIdPrefix(
        bytes[start + 1], bytes[start + 2], bytes[start + 3], bytes[start + 4]))) continue;
      if (compressed && length > 22 && !bytes.subarray(start + 1, end - 1).includes(CH_BACKSLASH)) continue;

      const id = this.#decodeGlobalId(i, start, end);
      if (wanted.has(id)) {
        this.#decodedGlobalIds?.set(i, id);
        yield [i, id];
      }
    }
  }

  name(i: number): string | undefined {
    const pos = NAME_POSITION[this.type(i)];
    if (pos === undefined) return undefined;
    const names = this.#prefix ? this.#names ??= new Map<number, string>() : undefined;
    const prior = names?.get(i);
    if (prior !== undefined) return prior;
    const args = this.#rawArgs(i);
    if (!args) return undefined;
    const name = this.#text(i, args[pos]);
    names?.set(i, name);
    return name;
  }

  templateType(i: number): string {
    if (this.type(i) !== 'IFCSIMPLEPROPERTYTEMPLATE') return '';
    return (this.#rawArgs(i)?.[4] ?? '').replace(/\./g, '').trim();
  }

  workControl(i: number): WorkControlFields | undefined {
    const t = this.type(i);
    if (t !== 'IFCWORKSCHEDULE' && t !== 'IFCWORKPLAN') return undefined;
    const args = this.#rawArgs(i);
    if (!args) return undefined;
    const created = args[6] ?? '';
    return {
      slotTokens: args,
      name: this.#text(i, args[2]),
      creationDate: created.startsWith("'") ? this.#text(i, created) : '',
    };
  }

  propertyText(i: number): string | undefined {
    if (this.type(i) !== 'IFCPROPERTYSINGLEVALUE') return undefined;
    const v = this.#rawArgs(i)?.[2] ?? '';
    const m = /^IFC\w+\s*\(\s*('[\s\S]*')\s*\)$/i.exec(v);
    return m ? this.#text(i, m[1]) : undefined;
  }

  enumValues(i: number): string[] | undefined {
    const t = this.type(i);
    const pos = t === 'IFCPROPERTYENUMERATEDVALUE' ? 2 : t === 'IFCPROPERTYENUMERATION' ? 1 : -1;
    if (pos < 0) return undefined;
    const list = (this.#rawArgs(i)?.[pos] ?? '').trim();
    if (!list.startsWith('(')) return [];
    const out: string[] = [];
    for (const item of splitStepArgs(list.slice(1, -1), this.entityLiteralQuotes(i))) {
      const m = /^IFC\w+\s*\(\s*('[\s\S]*')\s*\)$/i.exec(item);
      if (m) out.push(this.#text(i, m[1]));
    }
    return out;
  }

  application(i: number): ApplicationFields | undefined {
    if (this.type(i) !== 'IFCAPPLICATION') return undefined;
    const applications = this.#applications ??= new Map<number, ApplicationFields>();
    const prior = applications.get(i);
    if (prior) return prior;
    const args = this.#rawArgs(i);
    if (!args) return undefined;
    const found = { identifier: this.#text(i, args[3]), version: this.#text(i, args[1]) };
    applications.set(i, found);
    return found;
  }

  literalText(i: number): boolean { return this.#literal(i); }

  #isAppended(i: number): boolean {
    if (this.#prefix && i >= this.#first && i < this.count - 1) return true;
    const range = this.#appendedArgs;
    return range !== undefined && i >= range.from && i < range.end;
  }

  #rawArgs(i: number): string[] | undefined {
    if (i < this.#first && this.#prefix) return this.#prefix.#rawArgs(i);
    const appended = this.#appendedArgs;
    const written = appended && i >= appended.from && i < appended.end;
    const planning = this.#planningArgs;
    const tokens = written ? appended.tokens : this.#tailArgs ?? (planning?.classes[i] === 1 ? planning.tokens : undefined);
    if (!tokens) return this.#parseArgs(i);
    const at = written ? i - appended.from : i - this.#first;
    const cached = tokens[at];
    if (cached !== undefined) return cached ?? undefined;
    const parsed = this.#parseArgs(i);
    tokens[at] = parsed ?? null;
    return parsed;
  }

  #parseArgs(i: number): string[] | undefined {
    if (!this.isEntity(i) || this.type(i) === COMPLEX_TYPE) return undefined;
    const local = i - this.#first;
    const b = this.#bytes;
    const cuts = this.#argumentCuts;
    if (cuts) {
      const { offsets, positions } = cuts;
      const first = offsets[local], last = offsets[local + 1] - 1;
      if (first < last) {
        const from = positions[first], length = positions[last] - from;
        const text = this.#utf8.decode(b.subarray(from, from + length));
        if (text.length === length) {
          const args: string[] = [];
          let start = 0;
          for (let at = first + 1; at <= last; at++) {
            const end = positions[at] - from;
            const token = text.slice(start, end).trim();
            if (at < last || token) args.push(token);
            start = end + 1;
          }
          return args;
        }
      }
    }
    const p = openParenOf(b, this.#entStart[local]);
    const argsStart = p + 1;
    const literalQuotes = this.entityLiteralQuotes(i);
    const last = this.#end[local] - 2;
    if (this.#prefix && b[last] === CH_RPAREN) {
      return splitStepArgs(stripComments(this.#utf8.decode(b.subarray(argsStart, last)), literalQuotes), literalQuotes);
    }
    let depth = 0;
    let argsEnd = -1;
    for (let k = p; k < this.#end[local];) {
      const c = b[k];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrComment(b, k, literalQuotes);
        if (skip >= 0) { k = skip; continue; }
      }
      if (c === CH_LPAREN) depth++;
      else if (c === CH_RPAREN && --depth === 0) { argsEnd = k; break; }
      k++;
    }
    if (argsEnd < 0) return undefined;
    return splitStepArgs(stripComments(this.#utf8.decode(b.subarray(argsStart, argsEnd)), literalQuotes), literalQuotes);
  }

  #firstQuotedArg(i: number): number {
    if (!this.isEntity(i) || this.type(i) === COMPLEX_TYPE) return -1;
    const b = this.#bytes;
    const p = skipBlank(b, openParenOf(b, this.#entStart[i - this.#first]) + 1);
    return b[p] === CH_QUOTE ? p : -1;
  }

  #decodeGlobalId(i: number, start: number, end: number): string {
    const parsedToken = this.#isAppended(i) ? this.#rawArgs(i)?.[0] : this.#planningArgs?.tokens[i]?.[0];
    const token = parsedToken ?? this.#utf8.decode(this.#bytes.subarray(start, end));
    return token.includes('\\') ? this.#text(i, token) : unquoteStepToken(token);
  }

  #text(i: number, token: string | undefined): string {
    return stepText(token, this.#literal(i), this.entityLiteralQuotes(i));
  }

  #literal(i: number): boolean {
    if (i < this.#first && this.#prefix) return this.#prefix.#literal(i);
    const confirmed = this.#confirmedDialects?.get(this.entityStart(i));
    if (confirmed !== undefined) return confirmed;
    const file = this.#fileCodingInfo();
    if (!file.hasApplication) return file.legacyLiteral;
    if (this.#prefix && !this.#hasLegacyApplication()) return false;
    if (!this.#literalCache) this.#literalCache = new Int8Array(this.count - this.#first).fill(-1);
    const cached = this.#literalCache[i - this.#first];
    if (cached >= 0) return cached === 1;
    let value = false;
    let cur = i;
    for (let depth = 0; depth < 4 && cur >= 0; depth++) {
      const oh = this.#ownerHistoryOf(cur);
      if (oh !== undefined) {
        value = oh >= 0 && this.#isLiteralOwnerHistory(oh);
        break;
      }
      const incoming = this.inStart(cur);
      cur = incoming < this.inEnd(cur) ? this.inSource(incoming) : -1;
    }
    this.#literalCache[i - this.#first] = value ? 1 : 0;
    return value;
  }

  #ownerHistoryOf(i: number, inScope?: (chunk: number) => boolean): number | undefined {
    if (!this.isEntity(i)) return undefined;
    const referenced = this.refAt(i, 1);
    const target = inScope && !inScope(referenced) ? -1 : referenced;
    if (target >= 0 && this.type(target) === 'IFCOWNERHISTORY') return target;
    if (target < 0 && isKnownRootType(this.type(i))) return -1;
    return undefined;
  }

  #applicationDialect(app: number): boolean | undefined {
    if (app < 0 || this.type(app) !== 'IFCAPPLICATION') return undefined;
    const args = this.#rawArgs(app);
    if (!args?.[3]?.startsWith("'") || !args[1]?.startsWith("'")) return undefined;
    return args[3] === "'OPS'" && args[1] === "'0.1'";
  }

  #isLiteralOwnerHistory(oh: number): boolean {
    return this.#applicationDialect(this.refAt(oh, 1)) === true;
  }

  #hasLegacyApplication(): boolean {
    if (this.#legacyApplication !== undefined) return this.#legacyApplication;
    if (this.#prefix && this.#prefix.#hasLegacyApplication()) return (this.#legacyApplication = true);
    for (let i = this.#first; i < this.count; i++) {
      if (this.#applicationDialect(i)) return (this.#legacyApplication = true);
    }
    return (this.#legacyApplication = false);
  }

  authoringDialect(i: number, fileDialect: boolean | undefined, scope?: StepChunkScope): boolean | undefined {
    let owned: boolean | undefined;
    const seen = new Set<number>();
    const inScope = (chunk: number) => !scope || (scope.start <= chunk && chunk < scope.end);
    const visit = (chunk: number, depth: number): boolean => {
      if (!inScope(chunk) || seen.has(chunk)) return true;
      seen.add(chunk);
      const type = this.type(chunk);
      const oh = this.#ownerHistoryOf(chunk, inScope);
      if (type === 'IFCAPPLICATION' || type === 'IFCOWNERHISTORY' || oh !== undefined
        || COMPRESSED_GLOBAL_ID.test(this.globalId(chunk))) {
        const ownerToken = oh !== undefined && oh >= 0 ? this.#rawArgs(chunk)?.[1] : undefined;
        const owner = type === 'IFCOWNERHISTORY' ? chunk
          : ownerToken?.startsWith('#') && this.chunkOf(ownerToken.slice(1)) === oh ? oh : undefined;
        const appToken = owner === undefined ? undefined : this.#rawArgs(owner)?.[1];
        const app = type === 'IFCAPPLICATION' ? chunk : appToken?.startsWith('#') ? this.chunkOf(appToken.slice(1)) : -1;
        const dialect = inScope(app) ? this.#applicationDialect(app) : undefined;
        if (dialect === undefined) return true;
        if (owned !== undefined && owned !== dialect) return false;
        owned = dialect;
        return true;
      }
      if (depth === 3) return true;
      for (let k = this.inStart(chunk), end = this.inEnd(chunk); k < end; k++) {
        if (!visit(this.inSource(k), depth + 1)) return false;
      }
      return true;
    };
    return visit(i, 0) ? owned ?? fileDialect : undefined;
  }

  fileDialect(scope?: StepChunkScope): boolean | undefined {
    let dialect: boolean | undefined;
    let hasApplication = false;
    for (let i = scope?.start ?? 0; i < (scope?.end ?? this.count); i++) {
      if (this.type(i) !== 'IFCAPPLICATION') continue;
      hasApplication = true;
      const next = this.#applicationDialect(i);
      if (next === undefined || (dialect !== undefined && dialect !== next)) return undefined;
      dialect = next;
    }
    return hasApplication ? dialect : this.#fileCodingInfo(scope).legacyLiteral || undefined;
  }

  #fileCodingInfo(scope?: StepChunkScope): { hasApplication: boolean; legacyLiteral: boolean } {
    if (!scope && this.#fileCoding) return this.#fileCoding;
    const start = scope?.start ?? this.#first;
    const end = scope?.end ?? this.count;
    const opening = !scope && this.#prefix ? this.#prefix.#fileCodingInfo() : undefined;
    let hasApplication = opening?.hasApplication ?? false;
    for (let i = start; i < end && !hasApplication; i++) hasApplication = this.type(i) === 'IFCAPPLICATION';
    let opsPset = opening?.legacyLiteral ?? false;
    for (let i = start; i < end && !hasApplication && !opsPset; i++) {
      if (this.type(i) === 'IFCPROPERTYSET') opsPset = (this.#rawArgs(i)?.[2] ?? '').trim().startsWith("'OPS_");
    }
    const info = { hasApplication, legacyLiteral: opsPset };
    if (!scope) this.#fileCoding = info;
    return info;
  }
}

export const STEP_INDEX_FIELDS: ReadonlySet<string> = new Set([
  'count', 'entityCount', 'lineEnding', 'danglingRefCount',
  'kind', 'indexesBytes', 'isEntity', 'start', 'end', 'entityStart', 'type', 'id', 'idLabel', 'chunkOf',
  'outStart', 'outEnd', 'outTarget', 'outArg', 'inStart', 'inEnd', 'inSource', 'inArg', 'refsAt', 'refAt',
  'argCount', 'globalId', 'decodedGlobalId', 'name', 'templateType', 'workControl', 'propertyText', 'enumValues', 'application',
  'cachePlanningArgs', 'matchingGlobalIds', 'literalText', 'literalQuotes', 'entityLiteralQuotes', 'authoringDialect', 'fileDialect',
  'argTokens', 'tokenText',
]);

const NAME_POSITION: Readonly<Record<string, number>> = {
  IFCPROPERTYSET: 2,
  IFCPROPERTYSETTEMPLATE: 2,
  IFCSIMPLEPROPERTYTEMPLATE: 2,
  IFCPROPERTYSINGLEVALUE: 0,
  IFCPROPERTYENUMERATEDVALUE: 0,
  IFCPROPERTYLISTVALUE: 0,
  IFCPROPERTYBOUNDEDVALUE: 0,
  IFCPROPERTYTABLEVALUE: 0,
  IFCPROPERTYREFERENCEVALUE: 0,
  IFCCOMPLEXPROPERTY: 0,
  IFCWORKSCHEDULE: 2,
  IFCWORKPLAN: 2,
};

const KNOWN_ROOT_TYPES: ReadonlySet<string> = new Set([
  'IFCPROJECT', 'IFCWORKPLAN', 'IFCWORKSCHEDULE', 'IFCWORKCALENDAR', 'IFCTASK',
  'IFCPROPERTYSET', 'IFCPROPERTYSETTEMPLATE', 'IFCSIMPLEPROPERTYTEMPLATE',
  'IFCRELNESTS', 'IFCRELASSIGNSTOCONTROL', 'IFCRELASSIGNSTOPROCESS', 'IFCRELAGGREGATES', 'IFCRELDECLARES',
  'IFCRELDEFINESBYPROPERTIES', 'IFCRELSEQUENCE',
  'IFCLABORRESOURCE', 'IFCCONSTRUCTIONEQUIPMENTRESOURCE', 'IFCCONSTRUCTIONMATERIALRESOURCE',
  'IFCCONSTRUCTIONPRODUCTRESOURCE', 'IFCSUBCONTRACTRESOURCE', 'IFCCREWRESOURCE',
]);

export const isKnownRootType = (type: string): boolean => KNOWN_ROOT_TYPES.has(type);

function openParenOf(b: Uint8Array, at: number): number {
  let i = at + 1;
  while (isStepNameChar(b[i])) i++;
  i = skipBlank(b, i);
  i = skipBlank(b, i + 1);
  while (isStepNameChar(b[i])) i++;
  return skipBlank(b, i);
}

export function splitStepArgs(argsStr: string, literalQuotes = false): string[] {
  const args: string[] = [];
  let segStart = 0;
  let depth = 0;
  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === "'") {
      const close = stepStringEnd(argsStr, i, literalQuotes);
      if (close < 0) break;
      i = close;
    } else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      args.push(argsStr.slice(segStart, i).trim());
      segStart = i + 1;
    }
  }
  const tail = argsStr.slice(segStart).trim();
  if (tail) args.push(tail);
  return args;
}

export function stripComments(text: string, literalQuotes = false): string {
  if (text.indexOf('/*') < 0) return text;
  let out = '';
  let from = 0;
  for (let i = 0; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === CH_QUOTE) {
      const close = stepStringEnd(text, i, literalQuotes);
      i = close < 0 ? text.length : close + 1;
      continue;
    }
    if (c === CH_SLASH && text.charCodeAt(i + 1) === CH_STAR) {
      out += text.slice(from, i);
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      from = i;
      continue;
    }
    i++;
  }
  return out + text.slice(from);
}

export const STEP_AMBIGUOUS_TEXT_BOUNDARIES = 'onduidelijke-tekstgrenzen';

export type StepScanReason =
  | 'geen-kop'
  | 'geen-einde'
  | 'tekst-zonder-einde'
  | 'commentaar-zonder-einde'
  | typeof STEP_AMBIGUOUS_TEXT_BOUNDARIES
  | 'statement-zonder-puntkomma'
  | 'sectievolgorde'
  | 'onbekend-statement'
  | 'dubbel-id'
  | 'id-te-groot'
  | 'geen-entiteiten';

export class StepScanError extends Error {
  readonly reason: StepScanReason;
  readonly at: number;
  constructor(reason: StepScanReason, message: string, at = -1) {
    super(message);
    this.name = 'StepScanError';
    this.reason = reason;
    this.at = at;
    Object.setPrototypeOf(this, StepScanError.prototype);
  }
}

function skipQuotedOrCommentStrict(b: Uint8Array, i: number, literalQuotes = false): number {
  const n = b.length;
  const c = b[i];
  if (c === CH_QUOTE) {
    const close = stepStringEnd(b, i, literalQuotes);
    if (close >= 0) return close + 1;
    throw new StepScanError('tekst-zonder-einde', 'Tekst zonder einde.', i);
  }
  if (c === CH_SLASH && b[i + 1] === CH_STAR) {
    for (let j = i + 2; j + 1 < n; j++) {
      if (b[j] === CH_STAR && b[j + 1] === CH_SLASH) return j + 2;
    }
    throw new StepScanError('commentaar-zonder-einde', 'Commentaar zonder einde.', i);
  }
  return -1;
}
export function utf8BomLength(b: Uint8Array): number {
  return b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
}

function skipBlankStrict(b: Uint8Array, i: number): number {
  const n = b.length;
  for (;;) {
    while (i < n && isStepSpaceChar(b[i])) i++;
    if (b[i] === CH_SLASH && b[i + 1] === CH_STAR) { i = skipQuotedOrCommentStrict(b, i); continue; }
    return i;
  }
}

const S_BEGIN = 0;
const S_HEADER = 1;
const S_KOP = 2;
const S_TUSSEN = 3;
const S_DATA = 4;
const S_EINDE = 5;

function shiftApostrophes(bytes: Uint8Array): number[] {
  const positions: number[] = [];
  for (let at = bytes.indexOf(0x5c); at >= 0; at = bytes.indexOf(0x5c, at + 1)) {
    if (stepShiftApostropheAt(bytes, at)) positions.push(at);
  }
  return positions;
}

function firstShiftAtOrAfter(positions: readonly number[], at: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (positions[mid] < at) low = mid + 1;
    else high = mid;
  }
  return low;
}

interface QuoteCandidates {
  readonly shifts: readonly number[];
  readonly resolved?: ReadonlyMap<number, boolean>;
  readonly ambiguous: Set<number>;
}

interface StepQuoteOptions {
  readonly scope: (index: StepIndex) => StepChunkScope;
  readonly preserveLegacyOpsText: boolean;
}

function firstOpsApplicationIsLiteral(index: StepIndex, scope: StepChunkScope): boolean {
  for (let chunk = scope.start; chunk < scope.end; chunk++) {
    if (index.type(chunk) !== 'IFCAPPLICATION') continue;
    const tokens = index.argTokens(chunk);
    if (tokens?.[3] === "'OPS'") return tokens[1] === "'0.1'";
  }
  return false;
}

function resolveEntityQuotes(index: StepIndex, candidates: QuoteCandidates, options?: StepQuoteOptions): Map<number, boolean> {
  const scope = options?.scope(index);
  const legacyOrdinaryReader = options?.preserveLegacyOpsText === true && scope !== undefined
    && firstOpsApplicationIsLiteral(index, scope);
  const resolved = new Map<number, boolean>();
  const fileDialect = index.fileDialect(scope);
  for (let chunk = scope?.start ?? 0; chunk < (scope?.end ?? index.count); chunk++) {
    const at = index.entityStart(chunk);
    if (!candidates.ambiguous.has(at)) continue;
    const dialect = index.authoringDialect(chunk, fileDialect, scope);
    if (dialect === undefined) {
      throw new StepScanError(STEP_AMBIGUOUS_TEXT_BOUNDARIES, 'De tekstgrenzen van een IFC-entiteit zijn niet eenduidig.', at);
    }
    resolved.set(at, legacyOrdinaryReader || dialect);
  }
  return resolved;
}

export function scanStep(bytes: Uint8Array, quoteOptions?: StepQuoteOptions): StepIndex {
  const shifts = shiftApostrophes(bytes);
  const candidates = shifts.length > 0 ? { shifts, ambiguous: new Set<number>() } : undefined;
  let index: StepIndex;
  try {
    index = scanStepWithQuotes(bytes, false, candidates);
  } catch (error) {
    if (!(error instanceof StepScanError) || !bytes.includes(0x5c)) throw error;
    candidates?.ambiguous.clear();
    index = scanStepWithQuotes(bytes, true, candidates);
  }
  if (!candidates) return index;
  const resolved = resolveEntityQuotes(index, candidates, quoteOptions);
  let rescan = false;
  for (let chunk = 0; !rescan && chunk < index.count; chunk++) {
    const chosen = resolved.get(index.entityStart(chunk));
    rescan = chosen !== undefined && (chosen !== index.entityLiteralQuotes(chunk) || chosen !== index.literalText(chunk));
  }
  if (rescan) {
    const finalCandidates = { shifts, ambiguous: new Set<number>(), resolved };
    let result: StepIndex;
    try {
      result = scanStepWithQuotes(bytes, index.literalQuotes, finalCandidates);
    } catch (error) {
      if (!(error instanceof StepScanError)) throw error;
      throw new StepScanError(STEP_AMBIGUOUS_TEXT_BOUNDARIES, 'De tekstgrenzen van een IFC-entiteit zijn niet eenduidig.', error.at);
    }
    const checked = resolveEntityQuotes(result, finalCandidates, quoteOptions);
    for (let chunk = 0; chunk < result.count; chunk++) {
      const at = result.entityStart(chunk);
      const chosen = checked.get(at);
      if (chosen !== undefined && chosen !== result.entityLiteralQuotes(chunk)) {
        throw new StepScanError(STEP_AMBIGUOUS_TEXT_BOUNDARIES, 'De tekstgrenzen van een IFC-entiteit zijn niet eenduidig.', at);
      }
    }
    return result;
  }
  return index;
}

export function scanStepTail(bytes: Uint8Array, source: StepIndex, offset: number): StepIndex {
  return scanStepWithQuotes(bytes, false, undefined, { source, offset });
}

export function createWrittenStepRows(source: StepIndex, firstId: number, estimatedRows: number) {
  const first = source.count - 1, lineEnding = source.lineEnding;
  const start = new IntBuf(estimatedRows), end = new IntBuf(estimatedRows), entStart = new IntBuf(estimatedRows);
  const ids = new IntBuf(estimatedRows), types = new IntBuf(estimatedRows), outOff = new IntBuf(estimatedRows);
  const cuts = new IntBuf(estimatedRows * 6), cutOffsets = new IntBuf(estimatedRows);
  const targets = new IntBuf(estimatedRows * 3), outArg = new IntBuf(estimatedRows * 3);
  const typeNames = [''], typeCodes = new Map<string, number>();
  const text: string[] = [];
  const retainedTargets = new Map<number, number>();
  const ascii = /^[\x20-\x7e]*$/;
  let length = 0, accepted = true;

  const record = (id: number, row: string): void => {
    if (!accepted) return;
    const header = `#${id}=`;
    const open = row.indexOf('(', header.length);
    if (id !== firstId + ids.length || id > MAX_STEP_ID || source.chunkOf(id) >= 0 || !row.startsWith(header) || open <= header.length
      || !row.endsWith(');') || !ascii.test(row)) { accepted = false; return; }
    const type = row.slice(header.length, open);
    let code = typeCodes.get(type);
    if (code === undefined) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(type)) { accepted = false; return; }
      code = typeNames.length;
      typeCodes.set(type, code);
      typeNames.push(type);
    }
    const at = length + lineEnding.length, close = row.length - 2;
    outOff.push(targets.length);
    cutOffsets.push(cuts.length);
    cuts.push(at + open + 1);
    let depth = 1, arg = 0;
    for (let k = open + 1; k < close; k++) {
      const ch = row.charCodeAt(k);
      if (ch === CH_QUOTE) {
        k = stepStringEnd(row, k);
        if (k < 0 || k >= close) { accepted = false; return; }
      } else if (ch === CH_LPAREN) depth++;
      else if (ch === CH_RPAREN) {
        if (--depth < 1) { accepted = false; return; }
      } else if (ch === CH_COMMA && depth === 1) {
        cuts.push(at + k);
        arg++;
      } else if (ch === CH_HASH) {
        let next = k + 1, target = 0;
        while (next < close && isStepDigit(row.charCodeAt(next))) {
          target = target * 10 + row.charCodeAt(next++) - 48;
          if (target > MAX_STEP_ID) { accepted = false; return; }
        }
        if (next === k + 1) { accepted = false; return; }
        let ordinal = target - firstId + first;
        if (target < firstId) {
          ordinal = retainedTargets.get(target) ?? source.chunkOf(target);
          if (ordinal < 0) { accepted = false; return; }
          retainedTargets.set(target, ordinal);
        }
        targets.push(ordinal);
        outArg.push(arg);
        k = next - 1;
      } else if (ch === CH_SLASH || ch === CH_SEMI) { accepted = false; return; }
    }
    if (depth !== 1) { accepted = false; return; }
    cuts.push(at + close);
    start.push(length);
    length = at + row.length;
    end.push(length);
    entStart.push(at);
    ids.push(id);
    types.push(code);
    text.push(row);
  };

  const finish = (bytes: Uint8Array): StepIndex | undefined => {
    if (!accepted || !ids.length || bytes.length <= length) return undefined;
    const last = first + ids.length;
    const outTarget = targets.done();
    for (const target of outTarget) if (target >= last) return undefined;
    start.push(length); end.push(bytes.length); entStart.push(-1); ids.push(-1); types.push(0);
    outOff.push(targets.length); outOff.push(targets.length);
    cutOffsets.push(cuts.length); cutOffsets.push(cuts.length);
    const total = ids.length, offsets = outOff.done(), args = outArg.done();
    const { inOff, inSource, inArg, incoming } = incomingStepRows(total, first, outTarget, offsets, args, true);
    const kind = new Uint8Array(total).fill(KIND_ENTITEIT);
    kind[total - 1] = KIND_STAART;
    return new StepIndex({ bytes, kind, start: start.done(), end: end.done(), entStart: entStart.done(),
      typeCode: types.done(), typeNames, idNum: ids.done(), byNum: new Int32Array(), outOff: offsets, outTarget, outArg: args,
      inOff, inSource, inArg, lineEnding, danglingRefCount: 0, literalQuotes: false }, undefined,
    { index: source, offset: source.start(first), incoming: incoming!, sequentialId: firstId,
      argumentCuts: { offsets: cutOffsets.done(), positions: cuts.done() } });
  };

  return { record, finish, text: text as readonly string[], get length() { return length; }, get accepted() { return accepted; } };
}

function incomingStepRows(total: number, first: number, outTarget: Int32Array, outOff: Int32Array, outArg: Int32Array, appended: boolean) {
  const inOff = new Int32Array(total + 1);
  for (let k = 0; k < outTarget.length; k++) if (outTarget[k] >= first) inOff[outTarget[k] - first + 1]++;
  for (let k = 0; k < total; k++) inOff[k + 1] += inOff[k];
  const fill = inOff.slice(0, total);
  const inSource = new Int32Array(inOff[total]);
  const inArg = new Int32Array(inOff[total]);
  const incoming = appended ? new Map<number, [number, number][]>() : undefined;
  for (let k = 0; k < total; k++) {
    for (let r = outOff[k]; r < outOff[k + 1]; r++) {
      const target = outTarget[r];
      if (target < 0) continue;
      if (target < first) {
        const refs = incoming!.get(target), edge: [number, number] = [first + k, outArg[r]];
        if (refs) refs.push(edge);
        else incoming!.set(target, [edge]);
      } else {
        const at = fill[target - first]++;
        inSource[at] = first + k;
        inArg[at] = outArg[r];
      }
    }
  }
  return { inOff, inSource, inArg, incoming };
}

function scanStepWithQuotes(bytes: Uint8Array, literalQuotes: boolean, candidates?: QuoteCandidates,
  append?: { source: StepIndex; offset: number }): StepIndex {
  const b = bytes;
  const n = b.length;
  const estimate = Math.max(64, Math.floor(n / 60));
  const kind = new IntBuf(estimate);
  const start = new IntBuf(estimate);
  const end = new IntBuf(estimate);
  const entStart = new IntBuf(estimate);
  const typeCode = new IntBuf(estimate);
  const idNum = new IntBuf(estimate);
  const outOff = new IntBuf(estimate + 1);
  const refRaw = new IntBuf(estimate * 3);
  const outArg = new IntBuf(estimate * 3);
  const cutOffsets = append ? new IntBuf(estimate + 1) : undefined;
  const cutPositions = append ? new IntBuf(estimate * 6) : undefined;
  const pendingCuts: number[] = [];
  let hasComments = false;
  const typeNames: string[] = [''];
  const typeIndex = new Map<string, number>([['', 0]]);

  const pushChunk = (k: number, s: number, e: number, es: number, tc: number, idn: number): number => {
    kind.push(k); start.push(s); end.push(e); entStart.push(es); typeCode.push(tc); idNum.push(idn);
    outOff.push(refRaw.length);
    if (cutOffsets && cutPositions) {
      cutOffsets.push(cutPositions.length);
      if (k === KIND_ENTITEIT && !hasComments) for (const pos of pendingCuts) cutPositions.push(pos);
    }
    return kind.length - 1;
  };
  const internType = (from: number, to: number): number => {
    let s = '';
    for (let k = from; k < to; k++) s += String.fromCharCode(b[k]);
    let code = typeIndex.get(s);
    if (code === undefined) {
      code = typeNames.length;
      typeNames.push(s);
      typeIndex.set(s, code);
    }
    return code;
  };
  const complexCode = (() => {
    const code = typeNames.length;
    typeNames.push(COMPLEX_TYPE);
    typeIndex.set(COMPLEX_TYPE, code);
    return code;
  })();

  const pendingRefs: number[] = [];
  const pendingArgs: number[] = [];
  let lastId = -1;
  let lastType = 0;
  let lastIdTooLarge = false;
  let competingQuote = false;
  let cleanQuoteSeparators = true;
  const entityQuoteModes = new Map<number, boolean>();
  const readEntity = (at: number, quoteMode: boolean): number => {
    competingQuote = false;
    cleanQuoteSeparators = true;
    const shifts = candidates?.shifts;
    let shift = shifts ? firstShiftAtOrAfter(shifts, at) : 0;
    pendingRefs.length = 0; pendingArgs.length = 0;
    if (append) { pendingCuts.length = 0; hasComments = false; }
    let i = at + 1;
    let idValue = 0;
    lastIdTooLarge = false;
    while (i < n && isStepDigit(b[i])) {
      if (idValue <= MAX_STEP_ID) idValue = idValue * 10 + (b[i] - 48);
      i++;
    }
    if (idValue > MAX_STEP_ID) { lastIdTooLarge = true; idValue = -1; }
    if (i === at + 1 || isStepNameChar(b[i]) || (append && i > at + 2 && b[at + 1] === 48)) return -1;
    lastId = idValue;
    i = skipBlank(b, i);
    if (b[i] !== CH_EQ) return -1;
    i = skipBlank(b, i + 1);
    let complex = false;
    if (b[i] === CH_LPAREN) {
      complex = true;
      lastType = complexCode;
    } else {
      const typeStart = i;
      while (i < n && isUpperWord(b[i])) i++;
      if (i === typeStart || isStepNameChar(b[i])) return -1;
      lastType = internType(typeStart, i);
      i = skipBlank(b, i);
      if (b[i] !== CH_LPAREN) return -1;
    }
    let depth = 0;
    let arg = 0;
    const argDepth = complex ? 2 : 1;
    const recordCuts = append !== undefined && !complex;
    if (recordCuts) pendingCuts.push(i + 1);
    let closed = false;
    while (i < n) {
      const c = b[i];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrComment(b, i, quoteMode);
        if (skip >= 0) {
          if (recordCuts && c === CH_SLASH) hasComments = true;
          if (c === CH_QUOTE && shifts) {
            while (shift < shifts.length && shifts[shift] < i) shift++;
            if (!competingQuote && shifts[shift] < skip) {
              competingQuote = skip !== skipQuotedOrComment(b, i, !quoteMode);
            }
            const following = b[skipBlank(b, skip)];
            if (following !== CH_COMMA && following !== CH_RPAREN) cleanQuoteSeparators = false;
          }
          i = skip;
          continue;
        }
      }
      if (c === CH_LPAREN) depth++;
      else if (c === CH_RPAREN) {
        depth--;
        if (complex && depth === 1) arg++;
        if (depth === 0) {
          if (recordCuts) pendingCuts.push(i);
          i++; closed = true; break;
        }
      } else if (c === CH_COMMA && depth === argDepth) {
        if (recordCuts) pendingCuts.push(i);
        arg++;
      }
      else if (c === CH_SEMI) return -1;
      else if (c === CH_HASH) {
        let j = i + 1;
        let refValue = 0;
        while (j < n && isStepDigit(b[j])) {
          if (refValue <= MAX_STEP_ID) refValue = refValue * 10 + (b[j] - 48);
          j++;
        }
        if (j > i + 1) {
          pendingRefs.push(refValue > MAX_STEP_ID ? -1 : refValue);
          pendingArgs.push(arg);
        }
        i = j;
        continue;
      }
      i++;
    }
    if (!closed) return -1;
    i = skipBlank(b, i);
    if (b[i] !== CH_SEMI) return -1;
    return i + 1;
  };

  const readEntityWithQuotes = (at: number): number => {
    const preferred = candidates?.resolved?.get(at) ?? literalQuotes;
    const first = readEntity(at, preferred);
    if (!competingQuote) {
      if (preferred !== literalQuotes) entityQuoteModes.set(at, preferred);
      return first;
    }
    const firstWellFormed = first > 0 && cleanQuoteSeparators;
    const refs = pendingRefs.slice();
    const args = pendingArgs.slice();
    const second = readEntity(at, !preferred);
    const secondWellFormed = second > 0 && cleanQuoteSeparators;
    if (firstWellFormed && secondWellFormed) candidates?.ambiguous.add(at);
    if (second > 0 && (!firstWellFormed && (first < 0 || secondWellFormed))) {
      const alternative = !preferred;
      if (alternative !== literalQuotes) entityQuoteModes.set(at, alternative);
      return second;
    }
    pendingRefs.length = 0;
    pendingArgs.length = 0;
    for (const ref of refs) pendingRefs.push(ref);
    for (const arg of args) pendingArgs.push(arg);
    if (preferred !== literalQuotes) entityQuoteModes.set(at, preferred);
    return first;
  };

  let lastSig = -1;
  const statementEnd = (from: number): number => {
    lastSig = -1;
    for (let i = from; i < n;) {
      const c = b[i];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrCommentStrict(b, i, literalQuotes);
        if (skip >= 0) { if (c === CH_QUOTE) lastSig = skip - 1; i = skip; continue; }
      }
      if (c === CH_SEMI) return i;
      if (!isStepSpaceChar(c)) lastSig = i;
      i++;
    }
    return -1;
  };
  const keywordEnd = (from: number): number => {
    let k = from;
    while (k < n && (isUpperWord(b[k]) || b[k] === 0x2d)) k++;
    return k;
  };
  const keywordIs = (from: number, to: number, word: string): boolean => {
    if (to - from !== word.length) return false;
    for (let k = 0; k < word.length; k++) if (b[from + k] !== word.charCodeAt(k)) return false;
    return true;
  };

  let headIssue: StepScanError | undefined;
  let headerIssue: StepScanError | undefined;
  let sectionIssue: StepScanError | undefined;
  let state = append ? S_DATA : S_BEGIN;
  let stateAtEnd = S_BEGIN;
  let statements = 0;
  let lastIsEnd = false;
  let pending = 0;
  let firstData = !append;
  let i = utf8BomLength(b);
  for (;;) {
    i = skipBlankStrict(b, i);
    if (i >= n) break;
    const st = i;
    statements++;
    const skimming = headIssue !== undefined || headerIssue !== undefined || sectionIssue !== undefined;
    if (!skimming && state === S_DATA && b[i] === CH_HASH) {
      const next = readEntityWithQuotes(i);
      if (next > 0 && lastIdTooLarge) {
        sectionIssue = new StepScanError('id-te-groot', 'Een #id is groter dan 2147483647.', st);
        i = next;
        lastIsEnd = false;
        continue;
      }
      if (next > 0) {
        pushChunk(KIND_ENTITEIT, pending, next, i, lastType, lastId);
        for (let k = 0; k < pendingRefs.length; k++) { refRaw.push(pendingRefs[k]); outArg.push(pendingArgs[k]); }
        pending = next;
        i = next;
        lastIsEnd = false;
        continue;
      }
    }
    const semi = statementEnd(st);
    if (semi < 0) {
      throw new StepScanError('statement-zonder-puntkomma', 'Het laatste statement heeft geen ;.', st);
    }
    const kwEnd = keywordEnd(st);
    const after = skipBlank(b, kwEnd);
    const bare = after === semi;
    const withParams = !bare && b[after] === CH_LPAREN && lastSig >= 0 && b[lastSig] === CH_RPAREN;
    const isEnd = bare && keywordIs(st, kwEnd, 'END-ISO-10303-21');
    lastIsEnd = isEnd;
    i = semi + 1;
    if (skimming) continue;
    const isData = keywordIs(st, kwEnd, 'DATA') && (bare || withParams);
    const isEndsec = bare && keywordIs(st, kwEnd, 'ENDSEC');
    switch (state) {
      case S_BEGIN:
        if (bare && keywordIs(st, kwEnd, 'ISO-10303-21')) state = S_HEADER;
        else headIssue = new StepScanError('geen-kop', 'Geen STEP-kop (ISO-10303-21;).', st);
        break;
      case S_HEADER:
        if (bare && keywordIs(st, kwEnd, 'HEADER')) state = S_KOP;
        else headerIssue = new StepScanError('geen-kop', 'Geen HEADER; na ISO-10303-21;.', st);
        break;
      case S_KOP: {
        if (isEndsec) { state = S_TUSSEN; break; }
        if (isEnd) { stateAtEnd = state; state = S_EINDE; break; }
        if ((bare && keywordIs(st, kwEnd, 'HEADER')) || isData) {
          sectionIssue = new StepScanError('sectievolgorde', 'HEADER zonder ENDSEC.', st);
          break;
        }
        let ok = withParams && b[st] >= 65 && b[st] <= 90;
        for (let k = st; ok && k < kwEnd; k++) if (b[k] === 0x2d) ok = false;
        if (!ok) sectionIssue = new StepScanError('onbekend-statement', 'Onbekend statement in HEADER.', st);
        break;
      }
      case S_TUSSEN:
        if (isData) {
          state = S_DATA;
          if (firstData) {
            pushChunk(KIND_KOP, 0, st, -1, 0, -1);
            pending = st;
            firstData = false;
          }
          pushChunk(KIND_DATA, pending, i, -1, 0, -1);
          pending = i;
        } else if (isEnd) { stateAtEnd = state; state = S_EINDE; }
        else sectionIssue = new StepScanError('sectievolgorde', 'Statement buiten een sectie.', st);
        break;
      case S_DATA:
        if (isEndsec) state = S_TUSSEN;
        else if (isEnd) { stateAtEnd = state; state = S_EINDE; }
        else sectionIssue = new StepScanError('onbekend-statement', 'Onbekend statement in DATA.', st);
        break;
      case S_EINDE:
        sectionIssue = stateAtEnd === S_KOP
          ? new StepScanError('sectievolgorde', 'HEADER zonder ENDSEC.', st)
          : stateAtEnd === S_DATA
            ? new StepScanError('onbekend-statement', 'Onbekend statement in DATA.', st)
            : new StepScanError('sectievolgorde', 'Statement buiten een sectie.', st);
        break;
    }
  }
  if (statements === 0) throw new StepScanError('geen-kop', 'Geen STEP-kop (ISO-10303-21;).');
  if (headIssue) throw headIssue;
  if (!lastIsEnd) throw new StepScanError('geen-einde', 'Geen END-ISO-10303-21;.');
  if (headerIssue) throw headerIssue;
  pushChunk(KIND_STAART, pending, n, -1, 0, -1);
  outOff.push(refRaw.length);
  if (cutOffsets && cutPositions) cutOffsets.push(cutPositions.length);

  const total = kind.length;
  const idNumArr = idNum.done();
  let maxId = 0;
  for (let k = 0; k < total; k++) if (idNumArr[k] > maxId) maxId = idNumArr[k];
  let firstDuplicate = -1;
  let byNum: Int32Array | Map<number, number>;
  if (maxId <= total * 8 + 1024) {
    const t = new Int32Array(maxId + 1).fill(-1);
    for (let k = 0; k < total && firstDuplicate < 0; k++) {
      const v = idNumArr[k];
      if (v < 0) continue;
      if (t[v] >= 0) firstDuplicate = k;
      else t[v] = k;
    }
    byNum = t;
  } else {
    const m = new Map<number, number>();
    for (let k = 0; k < total && firstDuplicate < 0; k++) {
      const v = idNumArr[k];
      if (v < 0) continue;
      if (m.has(v)) firstDuplicate = k;
      else m.set(v, k);
    }
    byNum = m;
  }
  const entStartArr = entStart.done();
  if (firstDuplicate >= 0) {
    throw new StepScanError('dubbel-id', `#${idNumArr[firstDuplicate]} komt twee keer voor.`, entStartArr[firstDuplicate]);
  }
  if (sectionIssue) throw sectionIssue;
  if (state === S_EINDE && stateAtEnd === S_KOP) throw new StepScanError('sectievolgorde', 'HEADER zonder ENDSEC.');
  if (state === S_EINDE && stateAtEnd === S_DATA) throw new StepScanError('sectievolgorde', 'DATA zonder ENDSEC.');
  let entityCount = 0;
  for (let k = 0; k < total; k++) if (idNumArr[k] >= 0) entityCount++;
  if (entityCount === 0) throw new StepScanError('geen-entiteiten', 'Het bestand heeft geen entiteiten.');

  const lookup = (v: number): number => (byNum instanceof Int32Array ? (v < byNum.length ? byNum[v] : -1) : (byNum.get(v) ?? -1));
  const raw = refRaw.done();
  const outTarget = new Int32Array(raw.length);
  const first = append ? append.source.count - 1 : 0;
  if (append) for (let k = 0; k < idNumArr.length - 1; k++) {
    if (idNumArr[k] >= 0 && append.source.chunkOf(idNumArr[k]) >= 0) {
      throw new StepScanError('dubbel-id', `#${idNumArr[k]} komt twee keer voor.`, entStartArr[k]);
    }
  }
  let danglingRefCount = 0;
  for (let k = 0; k < raw.length; k++) {
    const v = raw[k];
    const local = v >= 0 ? lookup(v) : -1;
    const t = local >= 0 ? first + local : append?.source.chunkOf(v) ?? -1;
    outTarget[k] = t;
    if (t < 0) danglingRefCount++;
  }
  const outOffArr = outOff.done();
  const outArgArr = outArg.done();

  const { inOff, inSource, inArg, incoming } = incomingStepRows(total, first, outTarget, outOffArr, outArgArr, !!append);

  let lineEnding: '\r\n' | '\n' = '\n';
  const lf = b.indexOf(CH_LF);
  if (lf > 0 && b[lf - 1] === CH_CR) lineEnding = '\r\n';

  const kindArr = new Uint8Array(total);
  const kinds = kind.done();
  for (let k = 0; k < total; k++) kindArr[k] = kinds[k];

  return new StepIndex({
    bytes: b, kind: kindArr, start: start.done(), end: end.done(), entStart: entStartArr,
    typeCode: typeCode.done(), typeNames, idNum: idNumArr, byNum,
    outOff: outOffArr, outTarget, outArg: outArgArr, inOff, inSource, inArg,
    lineEnding: append?.source.lineEnding ?? lineEnding, danglingRefCount, literalQuotes, entityQuoteModes, confirmedDialects: candidates?.resolved,
    shiftApostrophes: candidates !== undefined,
  }, undefined, append && {
    index: append.source, offset: append.offset, incoming: incoming!,
    argumentCuts: { offsets: cutOffsets!.done(), positions: cutPositions!.done() },
  });
}
