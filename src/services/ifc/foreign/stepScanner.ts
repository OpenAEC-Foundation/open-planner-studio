import { ambiguousShiftEnd, isStepControl, skipStepComment, stepBody, stepStringEnd, stepText } from '../stepLexical';
import { isStepDigit, isStepNameChar, isStepSpaceChar } from '../stepCharClasses';

export const MAX_STEP_ID = 0x7fffffff;
export const IFC_FOREIGN_SCAN_MAX_BYTES = 300 * 1024 * 1024;

export const COMPLEX_TYPE = '(COMPLEX)';

type ChunkKind = 'kop' | 'data' | 'entiteit' | 'staart';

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
    if (stepCommentStar(b, i) >= 0) { i = skipQuotedOrComment(b, i); continue; }
    return i;
  }
}

export function stepCommentStar(b: Uint8Array, i: number): number {
  if (b[i] !== CH_SLASH) return -1;
  let star = i + 1;
  while (star < b.length && isStepControl(b[star])) star++;
  return b[star] === CH_STAR ? star : -1;
}

function stepCommentEnd(b: Uint8Array, star: number): number {
  const n = b.length;
  for (let j = star + 1; j < n; j++) {
    if (b[j] !== CH_STAR) continue;
    let slash = j + 1;
    while (slash < n && isStepControl(b[slash])) slash++;
    if (b[slash] === CH_SLASH) return slash + 1;
  }
  return -1;
}

export function skipQuotedOrComment(b: Uint8Array, i: number, literal = false): number {
  const n = b.length;
  const c = b[i];
  if (c === CH_QUOTE) {
    const close = stepStringEnd(b, i, literal);
    return close < 0 ? n : close + 1;
  }
  const star = stepCommentStar(b, i);
  if (star >= 0) {
    const end = stepCommentEnd(b, star);
    return end < 0 ? n : end;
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
}

export let stepIndexDataForComparison: (index: StepIndex) => StepIndexData;
export let stepIndexData: (index: StepIndex, offset?: (position: number) => number) => StepIndexData;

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
  #planningArgs?: { classes: Uint8Array; tokens: (string[] | null | undefined)[] };
  #decodedGlobalIds: Map<number, string> | undefined;
  #nameCache: (string | null)[] | undefined;
  readonly #applicationCache = new Map<number, Readonly<ApplicationFields> | undefined>();

  readonly count: number;
  readonly entityCount: number;
  readonly lineEnding: '\r\n' | '\n';
  readonly danglingRefCount: number;

  /** @internal */
  constructor(parts: StepIndexData & { bytes: Uint8Array }) {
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
    this.count = parts.kind.length;
    let entities = 0;
    for (let i = 0; i < this.count; i++) if (parts.kind[i] === KIND_ENTITEIT) entities++;
    this.entityCount = entities;
    this.lineEnding = parts.lineEnding;
    this.danglingRefCount = parts.danglingRefCount;
  }

  static {
    stepIndexData = (index, offset) => ({
      kind: index.#kind, start: offset ? index.#start.map(offset) : index.#start,
      end: offset ? index.#end.map(offset) : index.#end, entStart: offset ? index.#entStart.map(offset) : index.#entStart,
      typeCode: index.#typeCode, typeNames: index.#typeNames, idNum: index.#idNum, byNum: index.#byNum,
      outOff: index.#outOff, outTarget: index.#outTarget, outArg: index.#outArg,
      inOff: index.#inOff, inSource: index.#inSource, inArg: index.#inArg,
      lineEnding: index.lineEnding, danglingRefCount: index.danglingRefCount,
    });
    if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__) {
      stepIndexDataForComparison = stepIndexData;
    }
  }

  kind(i: number): ChunkKind { return KIND_NAMES[this.#kind[i]]; }
  isEntity(i: number): boolean { return this.#kind[i] === KIND_ENTITEIT; }
  start(i: number): number { return this.#start[i]; }
  end(i: number): number { return this.#end[i]; }
  entityStart(i: number): number { return this.#entStart[i]; }
  type(i: number): string { return this.#typeNames[this.#typeCode[i]]; }
  id(i: number): string {
    const n = this.#idNum[i];
    return n >= 0 ? String(n) : '';
  }
  idLabel(i: number): string {
    const from = this.#entStart[i] + 1;
    if (from <= 0) return '';
    let to = from;
    while (to < this.#end[i] && isStepNameChar(this.#bytes[to])) to++;
    return String.fromCharCode(...this.#bytes.subarray(from, to));
  }
  chunkOf(id: string | number | undefined): number {
    if (typeof id === 'string') {
      if (!/^\d{1,10}$/.test(id)) return -1;
      id = Number(id);
    }
    return id !== undefined && Number.isInteger(id) && id >= 0 && id <= MAX_STEP_ID ? this.#lookupNum(id) : -1;
  }
  #lookupNum(n: number): number {
    const t = this.#byNum;
    if (t instanceof Int32Array) return n < t.length ? t[n] : -1;
    return t.get(n) ?? -1;
  }

  outStart(i: number): number { return this.#outOff[i]; }
  outEnd(i: number): number { return this.#outOff[i + 1]; }
  outTarget(k: number): number { return this.#outTarget[k]; }
  outArg(k: number): number { return this.#outArg[k]; }
  inStart(i: number): number { return this.#inOff[i]; }
  inEnd(i: number): number { return this.#inOff[i + 1]; }
  inSource(k: number): number { return this.#inSource[k]; }
  inArg(k: number): number { return this.#inArg[k]; }

  refsAt(i: number, arg: number): number[] {
    const out: number[] = [];
    for (let k = this.#outOff[i]; k < this.#outOff[i + 1]; k++) {
      if (this.#outArg[k] === arg && this.#outTarget[k] >= 0) out.push(this.#outTarget[k]);
    }
    return out;
  }
  refAt(i: number, arg: number): number {
    for (let k = this.#outOff[i]; k < this.#outOff[i + 1]; k++) {
      if (this.#outArg[k] === arg) return this.#outTarget[k];
    }
    return -1;
  }

  lastArgIsPlainRef(i: number): boolean {
    const args = this.#rawArgs(i);
    return args !== undefined && args.length > 1 && PLAIN_REF.test(args[args.length - 1]);
  }

  argCount(i: number): number { return this.#rawArgs(i)?.length ?? 0; }

  cachePlanningArgs(classes: Uint8Array): void { this.#planningArgs = { classes, tokens: [] }; }

  argTokens(i: number): string[] | undefined {
    const args = this.#rawArgs(i);
    return this.#planningArgs?.classes[i] === 1 ? args?.slice() : args;
  }


  globalId(i: number): string {
    const start = this.#firstQuotedArg(i);
    if (start < 0) return '';
    const bytes = this.#bytes, end = skipQuotedOrComment(bytes, start);
    let token = '';
    for (let k = start; k < end; k++) token += String.fromCharCode(bytes[k]);
    return stepBody(token);
  }

  decodedGlobalId(i: number): string {
    const cache = this.#decodedGlobalIds ??= new Map<number, string>();
    const cached = cache.get(i);
    if (cached !== undefined) return cached;
    const start = this.#firstQuotedArg(i);
    const id = start < 0 ? '' : this.#decodeGlobalId(i, start, skipQuotedOrComment(this.#bytes, start));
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
    for (let i = 0; i < this.count; i++) {
      const cached = this.#decodedGlobalIds?.get(i);
      if (cached !== undefined) {
        if (wanted.has(cached)) yield [i, cached];
        continue;
      }

      const start = this.#firstQuotedArg(i);
      if (start < 0) continue;
      const end = skipQuotedOrComment(bytes, start), length = end - start - 2;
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
    this.#nameCache ??= new Array<string | null>(this.count);
    const cached = this.#nameCache[i];
    if (cached !== undefined) return cached ?? undefined;
    const args = this.#rawArgs(i);
    const value = args ? stepText(args[pos]) : undefined;
    this.#nameCache[i] = value ?? null;
    return value;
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
      name: stepText(args[2]),
      creationDate: created.startsWith("'") ? stepText(created) : '',
    };
  }

  propertyValueKind(i: number): 'boolean' | 'number' | 'text' | 'absent' | 'unknown' | undefined {
    if (this.type(i) !== 'IFCPROPERTYSINGLEVALUE') return undefined;
    const b = this.#bytes, end = this.#end[i];
    let depth = 0, arg = 0, start = -1;
    for (let k = openParenOf(b, this.#entStart[i]) + 1; k < end;) {
      const c = b[k];
      if (c === CH_QUOTE) {
        const skip = skipQuotedOrComment(b, k);
        if (skip > end) return undefined;
        k = skip;
        continue;
      }
      if (c === CH_SLASH || c > 127) return undefined;
      if (c === CH_LPAREN) depth++;
      else if (c === CH_RPAREN && depth-- === 0) return arg === 2 ? valueKindAt(b, start, k) : undefined;
      else if (c === CH_COMMA && depth === 0 && ++arg >= 2) {
        if (arg === 3) return valueKindAt(b, start, k);
        start = k + 1;
      }
      k++;
    }
    return undefined;
  }

  propertyText(i: number): string | undefined {
    if (this.type(i) !== 'IFCPROPERTYSINGLEVALUE') return undefined;
    const v = this.#rawArgs(i)?.[2] ?? '';
    const m = /^IFC\w+\s*\(\s*('[\s\S]*')\s*\)$/i.exec(v);
    return m ? stepText(m[1]) : undefined;
  }

  enumValues(i: number): string[] | undefined {
    const t = this.type(i);
    const pos = t === 'IFCPROPERTYENUMERATEDVALUE' ? 2 : t === 'IFCPROPERTYENUMERATION' ? 1 : -1;
    if (pos < 0) return undefined;
    const list = (this.#rawArgs(i)?.[pos] ?? '').trim();
    if (!list.startsWith('(')) return [];
    const out: string[] = [];
    for (const item of splitStepArgs(list.slice(1, -1))) {
      const m = /^IFC\w+\s*\(\s*('[\s\S]*')\s*\)$/i.exec(item);
      if (m) out.push(stepText(m[1]));
    }
    return out;
  }

  application(i: number): ApplicationFields | undefined {
    if (this.type(i) !== 'IFCAPPLICATION') return undefined;
    if (this.#applicationCache.has(i)) return this.#applicationCache.get(i);
    const args = this.#rawArgs(i);
    const value = args ? Object.freeze({ identifier: stepText(args[3]), version: stepText(args[1]) }) : undefined;
    this.#applicationCache.set(i, value);
    return value;
  }

  #rawArgs(i: number): string[] | undefined {
    const cache = this.#planningArgs;
    if (cache?.classes[i] !== 1) return this.#parseArgs(i);
    const cached = cache.tokens[i];
    if (cached !== undefined) return cached ?? undefined;
    const parsed = this.#parseArgs(i);
    cache.tokens[i] = parsed ?? null;
    return parsed;
  }

  #parseArgs(i: number, literal = false): string[] | undefined {
    if (this.#kind[i] !== KIND_ENTITEIT || this.type(i) === COMPLEX_TYPE) return undefined;
    const b = this.#bytes;
    const p = openParenOf(b, this.#entStart[i]);
    const argsStart = p + 1;
    let depth = 0;
    let argsEnd = -1;
    for (let k = p; k < this.#end[i];) {
      const c = b[k];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrComment(b, k, literal);
        if (skip >= 0) { k = skip; continue; }
      }
      if (c === CH_LPAREN) depth++;
      else if (c === CH_RPAREN && --depth === 0) { argsEnd = k; break; }
      k++;
    }
    if (argsEnd < 0) return literal ? undefined : this.#parseArgs(i, true);
    const text = this.#utf8.decode(b.subarray(argsStart, argsEnd));
    return literal ? splitStepArgs(text, true) : splitStepArgs(stripComments(text));
  }

  #firstQuotedArg(i: number): number {
    if (this.#kind[i] !== KIND_ENTITEIT || this.type(i) === COMPLEX_TYPE) return -1;
    const b = this.#bytes;
    const p = skipBlank(b, openParenOf(b, this.#entStart[i]) + 1);
    return b[p] === CH_QUOTE ? p : -1;
  }

  #decodeGlobalId(i: number, start: number, end: number): string {
    const parsedToken = this.#planningArgs?.tokens[i]?.[0];
    const token = parsedToken ?? this.#utf8.decode(this.#bytes.subarray(start, end));
    return stepText(token);
  }
}

export const STEP_INDEX_FIELDS: ReadonlySet<string> = new Set([
  'count', 'entityCount', 'lineEnding', 'danglingRefCount',
  'kind', 'isEntity', 'start', 'end', 'entityStart', 'type', 'id', 'idLabel', 'chunkOf',
  'outStart', 'outEnd', 'outTarget', 'outArg', 'inStart', 'inEnd', 'inSource', 'inArg', 'refsAt', 'refAt',
  'argCount', 'lastArgIsPlainRef', 'globalId', 'decodedGlobalId', 'name', 'templateType', 'workControl', 'propertyValueKind', 'propertyText',
  'enumValues', 'application',
  'cachePlanningArgs', 'matchingGlobalIds',
  'argTokens',
]);

const PLAIN_REF = /^#\d+$/;

export const NAME_POSITION: Readonly<Record<string, number>> = {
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

const isAsciiBlank = (c: number) => c === 32 || (c >= 9 && c <= 13);
const isWordByte = (c: number) => (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122) || c === 95;

function valueKindAt(b: Uint8Array, start: number, end: number): 'boolean' | 'number' | 'text' | 'absent' | 'unknown' {
  while (start < end && isAsciiBlank(b[start])) start++;
  while (end > start && isAsciiBlank(b[end - 1])) end--;
  if (start === end || (end - start === 1 && b[start] === 36)) return 'absent';
  if ((b[start] | 32) !== 105 || (b[start + 1] | 32) !== 102 || (b[start + 2] | 32) !== 99 || !isWordByte(b[start + 3])) return 'unknown';
  let k = start + 4;
  while (k < end && isWordByte(b[k])) k++;
  while (k < end && isAsciiBlank(b[k])) k++;
  if (b[k] !== CH_LPAREN || b[end - 1] !== CH_RPAREN || k >= end - 1) return 'unknown';
  let a = k + 1, z = end - 1;
  while (a < z && isAsciiBlank(b[a])) a++;
  while (z > a && isAsciiBlank(b[z - 1])) z--;
  if (z - a === 1 && b[a] === 36) return 'absent';
  if (z - a === 3 && b[a] === 46 && (b[a + 1] === 84 || b[a + 1] === 70) && b[a + 2] === 46) return 'boolean';
  if (b[a] === CH_QUOTE) return 'text';
  let inner = '';
  for (let q = a; q < z; q++) inner += String.fromCharCode(b[q]);
  return Number.isFinite(parseFloat(inner)) ? 'number' : 'unknown';
}

function openParenOf(b: Uint8Array, at: number): number {
  let i = at + 1;
  while (isStepNameChar(b[i])) i++;
  i = skipBlank(b, i);
  i = skipBlank(b, i + 1);
  while (isStepNameChar(b[i])) i++;
  return skipBlank(b, i);
}

export function splitStepArgs(argsStr: string, literal = false): string[] {
  const args: string[] = [];
  let segStart = 0;
  let depth = 0;
  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === "'") {
      const close = stepStringEnd(argsStr, i, literal);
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

export function stripComments(text: string): string {
  if (text.indexOf('/') < 0) return text;
  let out = '';
  let from = 0;
  for (let i = 0; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === CH_QUOTE) {
      const close = stepStringEnd(text, i);
      i = close < 0 ? text.length : close + 1;
      continue;
    }
    const end = c === CH_SLASH ? skipStepComment(text, i) : -1;
    if (end >= 0) {
      out += text.slice(from, i);
      i = end;
      from = i;
      continue;
    }
    i++;
  }
  return out + text.slice(from);
}

export type StepScanReason =
  | 'geen-kop'
  | 'geen-einde'
  | 'tekst-zonder-einde'
  | 'commentaar-zonder-einde'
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

function skipQuotedOrCommentStrict(b: Uint8Array, i: number): number {
  const c = b[i];
  if (c === CH_QUOTE) {
    const close = stepStringEnd(b, i);
    if (close >= 0) return close + 1;
    throw new StepScanError('tekst-zonder-einde', 'Tekst zonder einde.', i);
  }
  const star = stepCommentStar(b, i);
  if (star >= 0) {
    const end = stepCommentEnd(b, star);
    if (end >= 0) return end;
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
    if (stepCommentStar(b, i) >= 0) { i = skipQuotedOrCommentStrict(b, i); continue; }
    return i;
  }
}

const S_BEGIN = 0;
const S_HEADER = 1;
const S_KOP = 2;
const S_TUSSEN = 3;
const S_DATA = 4;
const S_EINDE = 5;

export function scanStep(bytes: Uint8Array): StepIndex {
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
  outOff.push(0);
  const refRaw = new IntBuf(estimate * 3);
  const outArg = new IntBuf(estimate * 3);
  const typeNames: string[] = [''];
  const typeIndex = new Map<string, number>([['', 0]]);
  const typeCache = new Int32Array(256);

  const pushChunk = (k: number, s: number, e: number, es: number, tc: number, idn: number): number => {
    kind.push(k); start.push(s); end.push(e); entStart.push(es); typeCode.push(tc); idNum.push(idn);
    outOff.push(refRaw.length);
    return kind.length - 1;
  };
  const keywordIs = (from: number, to: number, word: string): boolean => {
    if (to - from !== word.length) return false;
    for (let k = 0; k < word.length; k++) if (b[from + k] !== word.charCodeAt(k)) return false;
    return true;
  };
  const internType = (from: number, to: number): number => {
    const length = to - from;
    const slot = (length * 31 + b[length > 3 ? from + 3 : from] + b[to - 1]) & 0xff;
    const cached = typeCache[slot];
    if (keywordIs(from, to, typeNames[cached])) return cached;

    let s = '';
    for (let k = from; k < to; k++) s += String.fromCharCode(b[k]);
    let code = typeIndex.get(s);
    if (code === undefined) {
      code = typeNames.length;
      typeNames.push(s);
      typeIndex.set(s, code);
    }
    typeCache[slot] = code;
    return code;
  };
  const complexCode = (() => {
    const code = typeNames.length;
    typeNames.push(COMPLEX_TYPE);
    typeIndex.set(COMPLEX_TYPE, code);
    return code;
  })();

  let lastId = -1;
  let lastType = 0;
  const readEntity = (at: number): number => {
    let i = at + 1;
    let idValue = 0;
    while (i < n && isStepDigit(b[i])) {
      if (idValue <= MAX_STEP_ID) idValue = idValue * 10 + (b[i] - 48);
      i++;
    }
    if (i === at + 1 || isStepNameChar(b[i])) return -1;
    lastId = idValue > MAX_STEP_ID ? -1 : idValue;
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
    let closed = false;
    while (i < n) {
      const c = b[i];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrComment(b, i);
        if (skip >= 0) {
          if (c === CH_QUOTE && ambiguousShiftEnd(b, i, skip - 1, skipBlank)) return -1;
          i = skip;
          continue;
        }
      }
      if (c === CH_LPAREN) depth++;
      else if (c === CH_RPAREN) {
        depth--;
        if (complex && depth === 1) arg++;
        if (depth === 0) { i++; closed = true; break; }
      } else if (c === CH_COMMA && depth === argDepth) arg++;
      else if (c === CH_SEMI) return -1;
      else if (c === CH_HASH) {
        let j = i + 1;
        let refValue = 0;
        while (j < n && isStepDigit(b[j])) {
          if (refValue <= MAX_STEP_ID) refValue = refValue * 10 + (b[j] - 48);
          j++;
        }
        if (j > i + 1 && lastId >= 0) {
          refRaw.push(refValue > MAX_STEP_ID ? -1 : refValue);
          outArg.push(arg);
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

  let lastSig = -1;
  const statementEnd = (from: number): number => {
    lastSig = -1;
    for (let i = from; i < n;) {
      const c = b[i];
      if (c === CH_QUOTE || c === CH_SLASH) {
        const skip = skipQuotedOrCommentStrict(b, i);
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

  let headIssue: StepScanError | undefined;
  let headerIssue: StepScanError | undefined;
  let sectionIssue: StepScanError | undefined;
  let state = S_BEGIN;
  let stateAtEnd = S_BEGIN;
  let statements = 0;
  let lastIsEnd = false;
  let pending = 0;
  let firstData = true;
  let i = utf8BomLength(b);
  for (;;) {
    i = skipBlankStrict(b, i);
    if (i >= n) break;
    const st = i;
    statements++;
    const skimming = headIssue !== undefined || headerIssue !== undefined || sectionIssue !== undefined;
    if (!skimming && state === S_DATA && b[i] === CH_HASH) {
      const refStart = refRaw.length;
      const next = readEntity(i);
      if (next > 0) {
        if (lastId < 0) {
          sectionIssue = new StepScanError('id-te-groot', 'Een #id is groter dan 2147483647.', st);
        } else {
          pushChunk(KIND_ENTITEIT, pending, next, i, lastType, lastId);
          pending = next;
        }
        i = next;
        lastIsEnd = false;
        continue;
      }
      refRaw.length = refStart;
      outArg.length = refStart;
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
  let danglingRefCount = 0;
  for (let k = 0; k < raw.length; k++) {
    const v = raw[k];
    const t = v >= 0 ? lookup(v) : -1;
    outTarget[k] = t;
    if (t < 0) danglingRefCount++;
  }
  const outOffArr = outOff.done();
  const outArgArr = outArg.done();

  const inOff = new Int32Array(total + 1);
  for (let k = 0; k < outTarget.length; k++) if (outTarget[k] >= 0) inOff[outTarget[k] + 1]++;
  for (let k = 0; k < total; k++) inOff[k + 1] += inOff[k];
  const fill = inOff.slice(0, total);
  const inSource = new Int32Array(inOff[total]);
  const inArg = new Int32Array(inOff[total]);
  for (let k = 0; k < total; k++) {
    for (let r = outOffArr[k]; r < outOffArr[k + 1]; r++) {
      const t = outTarget[r];
      if (t < 0) continue;
      const at = fill[t]++;
      inSource[at] = k;
      inArg[at] = outArgArr[r];
    }
  }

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
    lineEnding, danglingRefCount,
  });
}
