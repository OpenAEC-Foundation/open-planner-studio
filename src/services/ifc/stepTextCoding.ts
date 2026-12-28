import { ambiguousShiftEnd, isStepControl, skipStepComment, skipStepQuotedOrComment, stepStringEnd } from './stepLexical';
import { isStepNameChar, isStepSpaceChar } from './stepCharClasses';
import { classicDataEnd, indexOfStepDataSection } from './stepDataSection';
import { encodeStepText } from './ifcPsets';
import { decodeStepText } from './stepText';
import { IFC_BUILDING_MODEL_TYPES } from './ifcBuildingModelTypes';
import type { StepFileGrammar } from './stepFileGrammar';

export type StepTextCoding = 'standaard' | 'ops-0.1' | 'gemengd';

export const readsLiteralText = (coding: StepTextCoding): boolean => coding === 'ops-0.1';

export const listsTextReadings = (coding: StepTextCoding): boolean => coding === 'gemengd';

export function foreignSourceTextCoding(src: StepSource): StepTextCoding {
  const coding = stepTextCoding(src);
  return readsLiteralText(coding) ? 'gemengd' : coding;
}

type StepSource = string | Uint8Array;

const APPLICATION = 'IFCAPPLICATION';
const OPS_01_HEADER_TAIL = "'Open Planner Studio 0.1','Open Planner Studio','');";
const OPS_01_ARGS = /^\(\s*#\d+\s*,\s*'0\.1'\s*,\s*'(?:[^']|'')*'\s*,\s*'OPS'\s*\)\s*;/;
const ARGS_PROBE = 512;
const QUOTE = 0x27;
const SLASH = 0x2f;
const BACKSLASH = 0x5c;
const STAR = 0x2a;
const HASH = 0x23;
const EQUALS = 0x3d;
const OPEN = 0x28;

const codeAt = (src: StepSource, i: number): number => (typeof src === 'string' ? src.charCodeAt(i) : src[i]);

const skipTables = new Map<string, Uint8Array>();

function skipTable(word: string): Uint8Array {
  let skips = skipTables.get(word);
  if (!skips) {
    skips = new Uint8Array(256).fill(word.length);
    for (let i = 0; i < word.length - 1; i++) skips[word.charCodeAt(i)] = word.length - 1 - i;
    skipTables.set(word, skips);
  }
  return skips;
}

function find(src: StepSource, word: string, from: number): number {
  if (typeof src === 'string') return src.indexOf(word, from);
  const last = word.length - 1;
  const end = word.charCodeAt(last);
  const skips = skipTable(word);
  for (let i = from + last; i < src.length; i += skips[src[i]]) {
    if (src[i] !== end) continue;
    let k = 1;
    while (k <= last && src[i - k] === word.charCodeAt(last - k)) k++;
    if (k > last) return i - last;
  }
  return -1;
}

function slice(src: StepSource, from: number, to: number): string {
  if (typeof src === 'string') return src.slice(from, to);
  return String.fromCharCode(...src.subarray(from, Math.min(to, src.length)));
}

interface ApplicationRecord {
  readonly at: number;
  readonly ops01: boolean;
}

function applicationAt(src: StepSource, at: number): ApplicationRecord | undefined {
  let i = at - 1;
  while (i >= 0 && isStepSpaceChar(codeAt(src, i))) i--;
  if (codeAt(src, i) !== EQUALS) return undefined;
  i--;
  while (i >= 0 && isStepSpaceChar(codeAt(src, i))) i--;
  const digitsEnd = i;
  while (i >= 0 && codeAt(src, i) >= 0x30 && codeAt(src, i) <= 0x39) i--;
  if (i === digitsEnd || codeAt(src, i) !== HASH) return undefined;
  let open = at + APPLICATION.length;
  if (isStepNameChar(codeAt(src, open))) return undefined;
  while (isStepSpaceChar(codeAt(src, open))) open++;
  if (codeAt(src, open) !== OPEN) return undefined;
  return { at: i, ops01: OPS_01_ARGS.test(slice(src, open, open + ARGS_PROBE)) };
}

function commentEnd(src: StepSource, at: number): number {
  for (let i = at + 2; i + 1 < src.length; i++) if (codeAt(src, i) === STAR && codeAt(src, i + 1) === SLASH) return i + 2;
  return src.length;
}

function skipGap(src: StepSource, i: number): number {
  for (;;) {
    const c = codeAt(src, i);
    if (isStepSpaceChar(c) || isStepControl(c)) i++;
    else if (c === SLASH && typeof src === 'string') {
      const end = skipStepComment(src, i);
      if (end < 0) return i;
      i = end;
    } else if (c === SLASH && codeAt(src, i + 1) === STAR) i = commentEnd(src, i);
    else return i;
  }
}

function recordType(src: StepSource, at: number): string | undefined {
  let i = at + 1;
  while (codeAt(src, i) >= 0x30 && codeAt(src, i) <= 0x39) i++;
  if (i === at + 1) return undefined;
  i = skipGap(src, i);
  if (codeAt(src, i) !== EQUALS) return undefined;
  i = skipGap(src, i + 1);
  if (codeAt(src, i) === OPEN) i = skipGap(src, i + 1);
  const typeAt = i;
  while (isStepNameChar(codeAt(src, i))) i++;
  const type = slice(src, typeAt, i);
  return codeAt(src, skipGap(src, i)) === OPEN && type ? type.toUpperCase() : undefined;
}

interface Lexed {
  readonly applications: ReadonlySet<number>;
  readonly model: boolean;
}

function literalStringEnd(text: string, at: number): number {
  for (let q = text.indexOf("'", at + 1); q >= 0; q = text.indexOf("'", q + 2)) if (text.charCodeAt(q + 1) !== QUOTE) return q;
  return -1;
}

function lex(text: string, from: number, literal: boolean, shared: boolean): Lexed | undefined {
  const applications = new Set<number>();
  let model = false;
  let backslash = shared ? text.indexOf('\\', from) : -1;
  let quote = text.indexOf("'", from), hash = text.indexOf('#', from), slash = text.indexOf('/', from);
  for (let i = from; i < text.length;) {
    if (quote >= 0 && quote < i) quote = text.indexOf("'", i);
    if (hash >= 0 && hash < i) hash = text.indexOf('#', i);
    if (slash >= 0 && slash < i) slash = text.indexOf('/', i);
    let at = quote;
    if (hash >= 0 && (at < 0 || hash < at)) at = hash;
    if (slash >= 0 && (at < 0 || slash < at)) at = slash;
    if (at < 0) break;
    const c = text.charCodeAt(at);
    if (c === QUOTE) {
      const close = literal ? literalStringEnd(text, at) : stepStringEnd(text, at);
      if (shared) {
        while (backslash >= 0 && backslash < at) backslash = text.indexOf('\\', backslash + 1);
        const escaped = backslash >= 0 && (close < 0 || backslash < close);
        if ((escaped || close < 0 || isStepControl(text.charCodeAt(close + 1))) && stepStringEnd(text, at) !== close) return undefined;
      }
      i = close < 0 ? text.length : close + 1;
      continue;
    }
    if (c === SLASH) {
      i = text.charCodeAt(at + 1) === STAR ? commentEnd(text, at) : at + 1;
      continue;
    }
    const type = recordType(text, at);
    if (type === APPLICATION) applications.add(at);
    else if (type !== undefined && IFC_BUILDING_MODEL_TYPES.has(type)) model = true;
    i = at + 1;
  }
  return { applications, model };
}

export const textCodingLexPasses = { count: 0 };

function lexBoth(src: StepSource, from: number): { readonly standard: Lexed; readonly literal: Lexed } {
  textCodingLexPasses.count++;
  const text = typeof src === 'string' ? src : new TextDecoder('latin1').decode(src);
  const shared = lex(text, from, true, true);
  if (shared) return { standard: shared, literal: shared };
  return { standard: lex(text, from, false, false)!, literal: lex(text, from, true, false)! };
}

const codedBytes = new WeakMap<Uint8Array, StepTextCoding>();
let codedText: { readonly text: string; readonly coding: StepTextCoding } | undefined;

export function stepTextCoding(src: StepSource, grammarFor?: () => StepFileGrammar): StepTextCoding {
  if (typeof src === 'string') {
    if (codedText?.text === src) return codedText.coding;
    const coding = textCoding(src, grammarFor);
    codedText = { text: src, coding };
    return coding;
  }
  let coding = codedBytes.get(src);
  if (coding === undefined) codedBytes.set(src, coding = textCoding(src));
  return coding;
}

const stringsAgree = (text: string, at: number): boolean => stepStringEnd(text, at) === stepStringEnd(text, at, true);

function factsRead(text: string, grammar: StepFileGrammar, from: number): Lexed | undefined {
  const facts = grammar.source === text ? grammar.textFacts : undefined;
  if (!facts || facts.oddAt >= from || (from > 0 && !facts.headerEnds.includes(from - 1))
    || !facts.marked.every(at => at < from || stringsAgree(text, at))) return undefined;
  return { applications: new Set(facts.applications), model: facts.recordModel };
}

export function readsLiterallyAsStandard(text: string, grammar: StepFileGrammar): boolean {
  const facts = grammar.source === text ? grammar.textFacts : undefined;
  return facts !== undefined && facts.oddAt < 0 && facts.marked.every(at => stringsAgree(text, at));
}

function applicationRecords(src: StepSource): ApplicationRecord[] {
  const records: ApplicationRecord[] = [];
  for (let at = find(src, APPLICATION, 0); at >= 0; at = find(src, APPLICATION, at + APPLICATION.length)) {
    const record = applicationAt(src, at);
    if (record) records.push(record);
  }
  return records;
}

interface CodingStart {
  readonly records: readonly ApplicationRecord[];
  readonly opsHeader: boolean;
  readonly from: number;
}

function codingStart(src: StepSource): CodingStart | undefined {
  const records = applicationRecords(src);
  if (!records.some(record => record.ops01)) return undefined;
  const tail = find(src, OPS_01_HEADER_TAIL, 0);
  const opsHeader = tail >= 0 && tail < records[0].at;
  return { records, opsHeader, from: opsHeader ? tail + OPS_01_HEADER_TAIL.length : 0 };
}

function codingOf(start: CodingStart, standard: Lexed, literal: Lexed): StepTextCoding {
  const applications = start.records.filter(record => standard.applications.has(record.at) || literal.applications.has(record.at));
  if (!applications.some(record => record.ops01)) return 'standaard';
  return start.opsHeader && applications.length === 1 && !literal.model ? 'ops-0.1' : 'gemengd';
}

function textCoding(src: StepSource, grammarFor?: () => StepFileGrammar): StepTextCoding {
  const start = codingStart(src);
  if (!start) return 'standaard';
  const grammar = typeof src === 'string' ? grammarFor?.() : undefined;
  const read = grammar && factsRead(src as string, grammar, start.from);
  const { standard, literal } = read ? { standard: read, literal: read } : lexBoth(src, start.from);
  return codingOf(start, standard, literal);
}

export function likelyStepTextCoding(src: StepSource): StepTextCoding {
  const start = codingStart(src);
  if (!start) return 'standaard';
  const records: Lexed = { applications: new Set(start.records.map(record => record.at)), model: false };
  return codingOf(start, records, records);
}

export function lexedStepTextCoding(src: StepSource): StepTextCoding {
  return textCoding(src);
}

export function grammarStepTextCoding(text: string, grammar: StepFileGrammar): StepTextCoding | undefined {
  const start = codingStart(text);
  if (!start) return 'standaard';
  const read = factsRead(text, grammar, start.from);
  return read && codingOf(start, read, read);
}

export function standardStepText(text: string): string {
  const dataAt = indexOfStepDataSection(text, true);
  if (dataAt < 0) return text;
  const parts = [text.slice(0, dataAt)];
  let from = dataAt;
  for (let i = dataAt; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === SLASH && text.charCodeAt(i + 1) === STAR) {
      i = commentEnd(text, i);
    } else if (c === QUOTE) {
      const close = stepStringEnd(text, i, true);
      if (close < 0) break;
      parts.push(text.slice(from, i), `'${encodeStepText(text.slice(i + 1, close).replace(/''/g, "'"))}'`);
      i = from = close + 1;
    } else {
      i++;
    }
  }
  parts.push(text.slice(from));
  return parts.join('');
}

export interface StandardStepBytes {
  readonly bytes: Uint8Array;
  readonly rawOffsets: (offsets: Uint32Array) => Uint32Array;
  readonly sameBoundaries: boolean;
}

const plainStepByte = (c: number): boolean => c >= 0x20 && c <= 0x7e && c !== BACKSLASH;

function nextByte(raw: Uint8Array, byte: number, from: number): number {
  const at = raw.indexOf(byte, from);
  return at < 0 ? raw.length : at;
}

export function standardStepBytesMapped(raw: Uint8Array): StandardStepBytes {
  const dataAt = indexOfStepDataSection(new TextDecoder('latin1').decode(raw), true);
  const pieces: Uint8Array[] = [];
  const stdEnds: number[] = [];
  const shifts: number[] = [];
  const utf8 = new TextDecoder('utf-8');
  let from = 0, size = 0, shift = 0, sameBoundaries = true, quote = -1, slash = -1;
  for (let i = Math.max(dataAt, 0); dataAt >= 0 && i < raw.length;) {
    if (quote < i) quote = nextByte(raw, QUOTE, i);
    if (slash < i) slash = nextByte(raw, SLASH, i);
    const at = Math.min(quote, slash);
    if (at === raw.length) break;
    if (raw[at] === SLASH) {
      i = raw[at + 1] === STAR ? commentEnd(raw, at) : at + 1;
      continue;
    }
    const close = stepStringEnd(raw, at, true);
    if (close < 0) break;
    let plain = true;
    for (let k = at + 1; k < close && plain; k++) plain = plainStepByte(raw[k]);
    if (sameBoundaries && (!plain || isStepControl(raw[close + 1]))) sameBoundaries = stepStringEnd(raw, at) === close;
    if (!plain) {
      const text = encodeStepText(utf8.decode(raw.subarray(at + 1, close)).replace(/''/g, "'"));
      const encoded = new Uint8Array(text.length);
      for (let k = 0; k < text.length; k++) encoded[k] = text.charCodeAt(k);
      pieces.push(raw.subarray(from, at + 1), encoded);
      size += at + 1 - from + encoded.length;
      shift += encoded.length - (close - at - 1);
      from = close;
      stdEnds.push(size);
      shifts.push(shift);
    }
    i = close + 1;
  }
  if (pieces.length === 0) return { bytes: raw, rawOffsets: offsets => offsets, sameBoundaries };
  pieces.push(raw.subarray(from));
  const bytes = new Uint8Array(size + raw.length - from);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return {
    bytes,
    rawOffsets: offsets => {
      const out = new Uint32Array(offsets.length);
      let k = -1;
      for (let j = 0; j < offsets.length; j++) {
        while (k + 1 < stdEnds.length && stdEnds[k + 1] <= offsets[j]) k++;
        out[j] = offsets[j] - (k < 0 ? 0 : shifts[k]);
      }
      return out;
    },
    sameBoundaries,
  };
}

function nextDataSection(text: string, from: number): number {
  for (let i = from; i < text.length;) {
    const skip = skipStepQuotedOrComment(text, i, true);
    if (skip >= 0) { i = skip; continue; }
    if ((text[i] === 'D' || text[i] === 'd') && !isStepNameChar(text.charCodeAt(i - 1)) &&
        text.slice(i, i + 4).toUpperCase() === 'DATA') {
      const after = skipGap(text, i + 4);
      if (text[after] === ';' || text[after] === '(') return after + 1;
    }
    i++;
  }
  return text.length;
}

export function literalBoundaries(text: string): { text: string; shifted: boolean } {
  const dataAt = indexOfStepDataSection(text, true);
  let shifted = false;
  if (dataAt < 0) return { text, shifted };
  const parts: string[] = [];
  let from = 0;
  for (let i = dataAt + 'DATA;'.length; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === 0x45) {
      const end = classicDataEnd(text, i);
      if (end >= 0) { i = nextDataSection(text, end); continue; }
    }
    if (c === SLASH) {
      const end = skipStepComment(text, i);
      i = end < 0 ? i + 1 : end;
    } else if (c === QUOTE) {
      const close = stepStringEnd(text, i, true);
      if (close < 0) break;
      if (stepStringEnd(text, i) !== close) {
        parts.push(text.slice(from, i), `'${encodeStepText(decodeStepText(text.slice(i + 1, close).replace(/''/g, "'")))}'`);
        from = close + 1;
      } else if (ambiguousShiftEnd(text, i, close, skipGap)) {
        shifted = true;
      }
      i = close + 1;
    } else {
      i++;
    }
  }
  if (from === 0) return { text, shifted };
  parts.push(text.slice(from));
  return { text: parts.join(''), shifted };
}

export function literalBoundaryScanBytes(bytes: Uint8Array): Uint8Array | undefined {
  let safe: Uint8Array | undefined;
  for (let i = 0; i < bytes.length;) {
    const c = bytes[i];
    if (c === SLASH && bytes[i + 1] === STAR) {
      i = commentEnd(bytes, i);
    } else if (c === QUOTE) {
      const close = stepStringEnd(bytes, i, true);
      if (close < 0) break;
      if (stepStringEnd(bytes, i) !== close) {
        safe ??= new Uint8Array(bytes);
        for (let k = i + 1; k < close; k++) if (safe[k] === BACKSLASH) safe[k] = SLASH;
      }
      i = close + 1;
    } else {
      i++;
    }
  }
  return safe;
}

export function standardStepBytes(bytes: Uint8Array): Uint8Array {
  if (!readsLiteralText(stepTextCoding(bytes))) return bytes;
  return new TextEncoder().encode(standardStepText(new TextDecoder('utf-8').decode(bytes)));
}
