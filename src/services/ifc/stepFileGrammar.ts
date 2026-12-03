import { StepStringState, isStepControl, stepString } from './stepLexical';
import { isStepDigit as isDigit, isUpper, toUpperAscii as upper } from './stepCharClasses';
import { IFC_BUILDING_MODEL_TYPES } from './ifcBuildingModelTypes';
import { MODEL_TYPE_FNV_OFFSET, MODEL_TYPE_FNV_PRIME, MODEL_TYPE_MAX_LENGTH, isModelTypeHash } from './stepModelTypes';
import { StepInstanceRecords, type StepEntity, type StepInstanceReader } from './stepInstanceRecords';
import {
  OPS_PSET_PREFIX, applicationKind, fileHasLiteralText, serializerKind, type ApplicationKind, type TextCodingEvidence,
} from './textCoding';

export type { StepEntity } from './stepInstanceRecords';

const QUOTE = 0x27;
const DQUOTE = 0x22;
const SLASH = 0x2f;
const STAR = 0x2a;
const BACKSLASH = 0x5c;
const SPACE = 0x20;
const LT = 0x3c;
const GT = 0x3e;
const SEMI = 0x3b;
const OPEN = 0x28;
const CLOSE = 0x29;
const COMMA = 0x2c;
const EQUALS = 0x3d;
const HASH = 0x23;
const AT = 0x40;
const DOT = 0x2e;
const DOLLAR = 0x24;
const BANG = 0x21;
const PLUS = 0x2b;
const MINUS = 0x2d;
const LETTER_E = 0x45;
const LETTER_N = 0x4e;
const LETTER_F = 0x46;

const BOM_BYTES = [0xef, 0xbb, 0xbf];
const isStepTokenChar = (u: number) => isUpper(u) || isDigit(u)
  || u === MINUS || u === PLUS || u === DOT || u === DOLLAR || u === STAR || u === HASH || u === AT || u === BANG;

const WORD_MAX = 1 << 20;
const WORD_TEXT_CHUNK = 1 << 13;
const DEPTH_MAX = 4096;
const PLAIN_STRING_BODY = /[^'\\]*'/y;
const PLAIN_VALUE_WORD = /[+-]?[0-9]+(?:\.[0-9]*(?:[Ee][+-]?[0-9]+)?)?|\.[A-Za-z_][A-Za-z_0-9]*\./y;
const HEADER_ENTITIES: readonly (readonly [string, number])[] = [['FILE_DESCRIPTION', 2], ['FILE_NAME', 7], ['FILE_SCHEMA', 1]];

const enum Lex { Code, Word, Str, BinFirst, Bin, Uri, Slash, Comment, CommentStar, Back, BackLetter }
const enum Sec { Start, Pre, Header, Between, Anchor, Reference, Data, End }
const enum P {
  Stmt,
  Semi,
  HeadOpen,
  Params,
  HeadSemi,
  DataHead,
  InstEq,
  InstVal,
  RecOpen,
  SimpleSemi,
  ComplexNext,
  ComplexSemi,
  AnchorEq,
  AnchorVal,
  RefVal,
}
const enum X { ValueOrClose, Value, AfterKeyword, Sep }
const enum Ctx { Record, List, Typed }
const enum W { Keyword, Name, Enum, Number, Dollar, Star, Bad }

type StepGrammarState = 'running' | 'valid' | 'failed';
export type StepGrammarRunMode = 'fast' | 'step';
type StepSectionEndTest = (keywordAt: number, semicolonAt: number) => boolean;
type StepMetadataField = 'version' | 'identifier' | 'pset' | 'preprocessor' | 'originating';
const CAPTURE_MAX = 40;

interface StepInstanceRecording {
  dataAt: number;
  budget: number;
  read: StepInstanceReader;
  endsReading: StepSectionEndTest;
}

function digitsValue(text: string, from: number, to: number): number {
  let n = 0;
  for (let k = from; k < to; k++) n = n * 10 + text.charCodeAt(k) - 0x30;
  return n;
}

function capturedText(captured: string): string {
  if (captured === '') return '';
  return captured.length < CAPTURE_MAX && captured.endsWith("'") ? captured.slice(0, -1).replace(/''/g, "'") : `${captured}\u0000`;
}

function skipSpaces(text: string, at: number): number {
  while (text.charCodeAt(at) === SPACE) at++;
  return at;
}

function plainValueEnd(text: string, at: number, c: number): number {
  let end = at + 1;
  if (c === HASH) {
    while (isDigit(text.charCodeAt(end))) end++;
    if (end === at + 1) return -1;
  } else if (c === QUOTE) {
    PLAIN_STRING_BODY.lastIndex = end;
    if (!PLAIN_STRING_BODY.test(text)) return -1;
    return PLAIN_STRING_BODY.lastIndex;
  } else if (c !== DOLLAR && c !== STAR) {
    if (c !== DOT && c !== PLUS && c !== MINUS && !isDigit(c)) return -1;
    PLAIN_VALUE_WORD.lastIndex = at;
    if (!PLAIN_VALUE_WORD.test(text)) return -1;
    end = PLAIN_VALUE_WORD.lastIndex;
  }
  return end - at <= WORD_MAX ? end : -1;
}

function plainTypedValueEnd(text: string, at: number): number {
  let typeEnd = at + 1;
  let c = upper(text.charCodeAt(typeEnd));
  while (isUpper(c) || isDigit(c)) c = upper(text.charCodeAt(++typeEnd));
  const open = c === SPACE ? skipSpaces(text, typeEnd + 1) : typeEnd;
  if (text.charCodeAt(open) !== OPEN || typeEnd - at > WORD_MAX) return -1;
  const valueAt = skipSpaces(text, open + 1);
  const end = plainValueEnd(text, valueAt, text.charCodeAt(valueAt));
  if (end < 0) return -1;
  const close = skipSpaces(text, end);
  return text.charCodeAt(close) === CLOSE ? close + 1 : -1;
}

export class StepFileGrammar {
  dataSections = 0;
  model = false;
  failedAt = -1;
  private instanceRecords: StepInstanceRecords | undefined;
  private collecting = false;
  private sectionTokenAt = -1;
  private text = '';
  private instStart = -1;
  private instIdEnd = -1;
  private instTypeAt = -1;
  private instFirstArg = -1;
  private instArgStart = -1;
  private instArgFrom = 0;
  private instComplex = false;
  private instExotic = false;
  private wordGap = false;
  private uriInData = false;

  private meta: 'application' | 'pset' | 'history' | 'fileName' | undefined;
  private capture: StepMetadataField | undefined;
  private captured = '';
  private appVersion = '';
  private appIdentifier = '';
  private instNumber = -1;
  private firstString = false;
  private secondRef = -1;
  private readonly applications = new Map<number, ApplicationKind>();
  private readonly histories = new Map<number, number>();
  private readonly ownerRefs = new Set<number>();
  private opsPset = false;
  private preprocessor = '';
  private originating = '';
  private application = false;
  get textCoding(): TextCodingEvidence {
    const owners = new Set<ApplicationKind>();
    for (const ref of this.ownerRefs) {
      const app = this.histories.get(ref);
      const kind = app === undefined ? undefined : this.applications.get(app);
      if (kind !== undefined) owners.add(kind);
    }
    const serializer = serializerKind(capturedText(this.preprocessor), capturedText(this.originating));
    const legacyApplication = [...this.applications.values()].includes('ops-legacy');
    return { serializer, application: this.application, legacyApplication, opsPset: this.opsPset, owners };
  }
  get literalStrings(): boolean { return fileHasLiteralText(this.textCoding); }

  private result: StepGrammarState = 'running';
  private lex = Lex.Code;
  private stringState = StepStringState.Text;
  private p = P.Stmt;
  private x = X.ValueOrClose;
  private word = new Uint16Array(128);
  private wordLength = 0;
  private wordAt = -1;
  private wordHash = MODEL_TYPE_FNV_OFFSET;
  private lexBack = Lex.Code;
  private nextSec = Sec.Start;
  private headerIndex = 0;
  private headerParams = -1;
  private params = 0;
  private stack = new Uint8Array(64);
  private depth = 0;
  private complexParts = 0;
  private dataHeadK = 0;
  private anchorDepth = 0;
  private anchorTag = false;
  private stage = 0;
  private bom = 0;
  private sec = Sec.Start;

  constructor(private readonly utf8: boolean, private readonly recording?: StepInstanceRecording) {}

  get state(): StepGrammarState { return this.result; }
  get readsInstances(): boolean { return this.recording !== undefined; }
  get source(): string { return this.text; }
  get failed(): boolean { return this.result === 'failed'; }

  step(c: number, at: number): void {
    if (this.result === 'failed') return;
    if (this.bom >= 0) {
      if (!this.utf8 && at === 0 && c === 0xfeff) { this.bom = -1; return; }
      if (this.utf8 && at === this.bom && c === BOM_BYTES[this.bom % 3]) { if (++this.bom === 6) this.bom = -1; return; }
      if (this.utf8 && this.bom % 3 !== 0) { this.fail(at); return; }
      this.bom = -1;
    }
    if (isStepControl(c)) {
      if (this.lex === Lex.Word) this.wordGap = true;
      else if (this.instStart >= 0 && this.lex !== Lex.Str) this.instExotic = true;
      if (this.capture && this.stringState !== StepStringState.Quote && this.captured.length < CAPTURE_MAX) {
        this.captured += String.fromCharCode(c);
      }
      return;
    }
    this.lexStep(c, at);
  }

  run(content: string, mode: StepGrammarRunMode = 'fast'): void {
    this.text = content;
    if (mode === 'step') {
      for (let i = 0; i < content.length && !this.failed; i++) this.step(content.charCodeAt(i), i);
      return;
    }
    const n = content.length;
    for (let i = 0; i < n; i++) {
      if (this.result === 'failed') return;
      const lex = this.lex;
      if (lex === Lex.Str) {
        if (this.stringState === StepStringState.Text && !this.capture) {
          let c = content.charCodeAt(i);
          while (c !== QUOTE && c !== BACKSLASH && ++i < n) c = content.charCodeAt(i);
          if (i === n) return;
          if (c === QUOTE && i + 1 < n) {
            const d = content.charCodeAt(i + 1);
            if (d === QUOTE) { i++; continue; }
            if (d >= 0x20 && d !== 0x7f) { this.lex = Lex.Code; this.stringState = StepStringState.End; continue; }
          }
        }
        this.step(content.charCodeAt(i), i);
      } else if (lex === Lex.Comment) {
        const j = content.indexOf('*', i);
        if (j < 0) return;
        i = j;
        this.step(content.charCodeAt(i), i);
      } else if (lex === Lex.Word) {
        let word = this.word;
        let length = this.wordLength;
        let hash = this.wordHash;
        let c = 0;
        for (;;) {
          c = content.charCodeAt(i);
          if (c < 0x20 || c === 0x7f) {
            this.wordGap = true;
          } else {
            const u = upper(c);
            if (!isStepTokenChar(u)) break;
            if (length === word.length) {
              this.wordLength = length;
              this.wordHash = hash;
              this.wordChar(u, i);
              if (this.failed) return;
              word = this.word;
              length = this.wordLength;
              hash = this.wordHash;
            } else {
              word[length++] = u;
              hash = Math.imul(hash ^ u, MODEL_TYPE_FNV_PRIME);
            }
          }
          if (++i >= n) {
            this.wordLength = length;
            this.wordHash = hash;
            return;
          }
        }
        this.wordLength = length;
        this.wordHash = hash;
        this.lex = Lex.Code;
        this.wordDone();
        if (this.failed) return;
        this.step(c, i);
      } else if (lex === Lex.Code) {
        const c = content.charCodeAt(i);
        if (this.bom >= 0 || c < 0x20 || c === 0x7f) { this.step(c, i); continue; }
        if (c === 0x20) continue;
        if (this.sec === Sec.End && this.p === P.Stmt && c !== SLASH && c !== BACKSLASH) { this.fail(i); return; }
        if (this.p === P.Params && (this.x === X.Value || this.x === X.ValueOrClose)) {
          const next = this.plainParameters(content, i);
          if (next !== i) { i = next - 1; continue; }
        } else if (c === HASH && this.sec === Sec.Data && this.p === P.Stmt) {
          const open = this.plainInstanceHead(content, i);
          if (open >= 0) { i = this.plainParameters(content, open + 1) - 1; continue; }
        }
        const u = upper(c);
        if (isStepTokenChar(u)) {
          this.lex = Lex.Word;
          this.wordLength = 0;
          this.wordAt = i;
          this.wordHash = MODEL_TYPE_FNV_OFFSET;
          this.wordGap = false;
          this.wordChar(u, i);
          if (this.failed) return;
          continue;
        }
        switch (c) {
          case QUOTE: this.lex = Lex.Str; this.stringState = StepStringState.Text; this.atom(i); continue;
          case DQUOTE: this.lex = Lex.BinFirst; this.atom(i); continue;
          case LT:
            this.noteUri();
            this.lex = Lex.Uri;
            this.atom(i);
            continue;
          case SLASH:
            if (this.instStart >= 0) this.instExotic = true;
            this.lexBack = Lex.Code;
            this.lex = Lex.Slash;
            continue;
          case BACKSLASH:
            if (this.instStart >= 0) this.instExotic = true;
            this.lexBack = Lex.Code;
            this.lex = Lex.Back;
            continue;
          case COMMA:
            if (this.p === P.Params && this.x === X.Sep && this.stack[this.depth - 1] !== Ctx.Typed) {
              this.paramComma(i);
              continue;
            }
            this.punct(c, i);
            continue;
          case OPEN: case CLOSE: case SEMI: case EQUALS: this.punct(c, i); continue;
          default: this.step(c, i); continue;
        }
      } else {
        this.step(content.charCodeAt(i), i);
      }
    }
  }

  end(at: number): StepGrammarState {
    if (this.result === 'failed') return this.result;
    if (this.lex === Lex.Word) this.wordDone();
    if (this.failed) return 'failed';
    if (this.sec !== Sec.End || this.p !== P.Stmt || this.lex !== Lex.Code) return this.fail(at);
    this.result = 'valid';
    if (this.literalStrings) this.stopCollecting();
    return this.result;
  }

  private fail(at: number): 'failed' {
    if (this.failedAt < 0) this.failedAt = at;
    this.result = 'failed';
    this.stopCollecting();
    return 'failed';
  }

  private lexStep(c: number, at: number): void {
    switch (this.lex) {
      case Lex.Str:
        this.stringState = stepString(this.stringState, c);
        if (this.stringState !== StepStringState.End) {
          if (this.capture && this.captured.length < CAPTURE_MAX) this.captured += String.fromCharCode(c);
          return;
        }
        if (this.capture === 'version') this.appVersion = this.captured;
        if (this.capture === 'identifier') this.appIdentifier = this.captured;
        if (this.capture === 'preprocessor') this.preprocessor = this.captured;
        if (this.capture === 'originating') this.originating = this.captured;
        if (this.capture === 'pset' && this.captured.startsWith(OPS_PSET_PREFIX)) this.opsPset = true;
        this.capture = undefined;
        this.lex = Lex.Code;
        break;
      case Lex.BinFirst:
        if (c < 0x30 || c > 0x33) { this.fail(at); return; }
        this.lex = Lex.Bin;
        return;
      case Lex.Bin:
        if (c === DQUOTE) { this.lex = Lex.Code; return; }
        if (!isDigit(c) && (c < 0x41 || c > 0x46)) this.fail(at);
        return;
      case Lex.Uri:
        if (c === GT) this.lex = Lex.Code;
        return;
      case Lex.Slash:
        if (c === STAR) { this.lex = Lex.Comment; return; }
        this.fail(at - 1);
        return;
      case Lex.Comment:
        if (c === STAR) this.lex = Lex.CommentStar;
        return;
      case Lex.CommentStar:
        if (c === SLASH) this.lex = this.lexBack;
        else if (c !== STAR) this.lex = Lex.Comment;
        return;
      case Lex.Back:
        if (c !== LETTER_N && c !== LETTER_F) { this.fail(at); return; }
        this.lex = Lex.BackLetter;
        return;
      case Lex.BackLetter:
        if (c !== BACKSLASH) { this.fail(at); return; }
        this.lex = this.lexBack;
        return;
      case Lex.Word: {
        const u = upper(c);
        if (isStepTokenChar(u)) { this.wordChar(u, at); return; }
        this.lex = Lex.Code;
        this.wordDone();
        if (this.result === 'failed') return;
        break;
      }
      case Lex.Code:
        break;
    }
    if (this.sec === Sec.End && this.p === P.Stmt && c !== SPACE && c !== SLASH && c !== BACKSLASH) {
      this.fail(at);
      return;
    }
    const u = upper(c);
    if (isStepTokenChar(u)) {
      this.lex = Lex.Word;
      this.wordLength = 0;
      this.wordAt = at;
      this.wordHash = MODEL_TYPE_FNV_OFFSET;
      this.wordGap = false;
      this.wordChar(u, at);
      return;
    }
    switch (c) {
      case SPACE: return;
      case SLASH:
        if (this.instStart >= 0) this.instExotic = true;
        this.lexBack = Lex.Code;
        this.lex = Lex.Slash;
        return;
      case BACKSLASH:
        if (this.instStart >= 0) this.instExotic = true;
        this.lexBack = Lex.Code;
        this.lex = Lex.Back;
        return;
      case QUOTE: this.lex = Lex.Str; this.stringState = StepStringState.Text; this.atom(at); return;
      case DQUOTE: this.lex = Lex.BinFirst; this.atom(at); return;
      case LT:
        this.noteUri();
        this.lex = Lex.Uri;
        this.atom(at);
        return;
      case OPEN: case CLOSE: case COMMA: case SEMI: case EQUALS: this.punct(c, at); return;
      case 0x7b: case 0x7d: case 0x3a:
        if (this.sec !== Sec.Anchor || this.p !== P.AnchorVal) { this.fail(at); return; }
        if (c === 0x7b) this.anchorTag = true;
        return;
      default: this.fail(at);
    }
  }

  private wordChar(u: number, at: number): void {
    if (this.wordLength === this.word.length) {
      if (this.wordLength === WORD_MAX) { this.fail(at); return; }
      const grown = new Uint16Array(this.word.length * 2);
      grown.set(this.word);
      this.word = grown;
    }
    this.word[this.wordLength++] = u;
    this.wordHash = Math.imul(this.wordHash ^ u, MODEL_TYPE_FNV_PRIME);
  }

  private wordText(): string {
    let text = '';
    for (let k = 0; k < this.wordLength; k += WORD_TEXT_CHUNK) {
      text += String.fromCharCode.apply(null, this.word.subarray(k, Math.min(k + WORD_TEXT_CHUNK, this.wordLength)) as unknown as number[]);
    }
    return text;
  }

  private wordKind(): W {
    const w = this.word;
    const n = this.wordLength;
    const c0 = w[0];
    if (n === 1 && c0 === DOLLAR) return W.Dollar;
    if (n === 1 && c0 === STAR) return W.Star;
    if (c0 === HASH || c0 === AT) {
      if (n < 2) return W.Bad;
      for (let k = 1; k < n; k++) if (!isDigit(w[k])) return W.Bad;
      return W.Name;
    }
    if (isUpper(c0) || c0 === BANG) {
      let k = c0 === BANG ? 1 : 0;
      if (k === 1 && (n < 2 || !isUpper(w[1]))) return W.Bad;
      for (; k < n; k++) if (!isUpper(w[k]) && !isDigit(w[k]) && w[k] !== MINUS) return W.Bad;
      return W.Keyword;
    }
    if (c0 === DOT) {
      if (n < 3 || w[n - 1] !== DOT || !isUpper(w[1])) return W.Bad;
      for (let k = 2; k < n - 1; k++) if (!isUpper(w[k]) && !isDigit(w[k])) return W.Bad;
      return W.Enum;
    }
    let k = c0 === PLUS || c0 === MINUS ? 1 : 0;
    const digits = k;
    while (k < n && isDigit(w[k])) k++;
    if (k === digits) return W.Bad;
    if (k === n) return W.Number;
    if (w[k] !== DOT) return W.Bad;
    k++;
    while (k < n && isDigit(w[k])) k++;
    if (k === n) return W.Number;
    if (w[k] !== LETTER_E) return W.Bad;
    k++;
    if (k < n && (w[k] === PLUS || w[k] === MINUS)) k++;
    const exp = k;
    while (k < n && isDigit(w[k])) k++;
    return k === n && k > exp ? W.Number : W.Bad;
  }

  private wordIs(text: string): boolean {
    if (this.wordLength !== text.length) return false;
    for (let k = 0; k < text.length; k++) if (this.word[k] !== text.charCodeAt(k)) return false;
    return true;
  }

  private wordNumber(): number {
    let n = 0;
    for (let k = 1; k < this.wordLength; k++) n = n * 10 + this.word[k] - 0x30;
    return n;
  }

  private isModelWord(): boolean {
    if (this.wordLength > MODEL_TYPE_MAX_LENGTH || !isModelTypeHash(this.wordHash)) return false;
    return IFC_BUILDING_MODEL_TYPES.has(this.wordText());
  }

  private beginInstance(at: number, idEnd: number, exotic: boolean): void {
    if (!this.collecting) return;
    this.instStart = at;
    this.instIdEnd = idEnd;
    this.instTypeAt = -1;
    this.instFirstArg = -1;
    this.instArgStart = -1;
    this.instComplex = false;
    this.instExotic = exotic;
  }

  private plainParameters(text: string, from: number): number {
    let at = from;
    const depth = this.depth;
    const metaAtTop = depth === 1 && this.meta !== undefined;
    const typed = this.stack[depth - 1] === Ctx.Typed;
    let params = this.params;
    while (at < text.length) {
      const c = text.charCodeAt(at);
      if (c === QUOTE && metaAtTop && this.metadataField(params) !== undefined) break;
      const end = depth < DEPTH_MAX && isUpper(upper(c)) ? plainTypedValueEnd(text, at) : plainValueEnd(text, at, c);
      if (end < 0) break;
      if (depth === 1 && params === 0) this.firstString = c === QUOTE;
      else if (depth === 1 && params === 2 && c === HASH && (this.firstString || this.meta === 'history')) this.secondRef = digitsValue(text, at + 1, end);
      let delimiterAt = end;
      let delimiter = text.charCodeAt(end);
      if (delimiter === SPACE) {
        delimiterAt = skipSpaces(text, end + 1);
        delimiter = text.charCodeAt(delimiterAt);
      }
      const plainStart = delimiterAt === end ? at : -1;
      if (delimiter === COMMA && !typed) {
        if (depth === 1) {
          params = Math.max(params, 1) + 1;
          this.recordArgument(delimiterAt, false, plainStart);
        }
        at = delimiterAt + 1;
        continue;
      }
      if (delimiter === CLOSE) {
        this.params = params;
        this.value();
        this.x = X.Sep;
        this.close(delimiterAt, plainStart);
        if (this.p === P.SimpleSemi && text.charCodeAt(delimiterAt + 1) === SEMI) {
          this.endInstance(delimiterAt + 1);
          return delimiterAt + 2;
        }
        return delimiterAt + 1;
      }
      break;
    }
    if (at !== from) {
      this.params = params;
      this.x = X.Value;
    }
    return at;
  }

  private plainInstanceHead(text: string, at: number): number {
    let idEnd = at + 1;
    while (isDigit(text.charCodeAt(idEnd))) idEnd++;
    if (idEnd === at + 1 || idEnd - at > WORD_MAX) return -1;
    const equalsAt = skipSpaces(text, idEnd);
    if (text.charCodeAt(equalsAt) !== EQUALS) return -1;
    const typeAt = skipSpaces(text, equalsAt + 1);
    if (!isUpper(text.charCodeAt(typeAt))) return -1;
    let typeEnd = typeAt + 1;
    let c = text.charCodeAt(typeEnd);
    while (isUpper(c) || isDigit(c)) c = text.charCodeAt(++typeEnd);
    const open = c === SPACE ? skipSpaces(text, typeEnd + 1) : typeEnd;
    if (text.charCodeAt(open) !== OPEN || typeEnd - typeAt > WORD_MAX) return -1;

    this.beginInstance(at, idEnd, false);
    const type = text.slice(typeAt, typeEnd);
    if (!this.model && type.length <= MODEL_TYPE_MAX_LENGTH && IFC_BUILDING_MODEL_TYPES.has(type)) {
      this.model = true;
      this.stopCollecting();
    }
    this.instTypeAt = typeAt;
    this.meta = this.dataSections !== 1 ? undefined : type === 'IFCAPPLICATION' ? 'application'
      : type === 'IFCPROPERTYSET' ? 'pset' : type === 'IFCOWNERHISTORY' ? 'history' : undefined;
    this.instNumber = this.meta === undefined ? -1 : digitsValue(text, at + 1, idEnd);
    this.appVersion = '';
    this.appIdentifier = '';
    this.complexParts = -1;
    this.openRecord(open);
    return open;
  }

  private wordDone(): void {
    const at = this.wordAt;
    const kind = this.wordKind();
    if (kind === W.Bad) { this.fail(at); return; }
    if (this.wordGap && this.instStart >= 0) this.instExotic = true;
    switch (this.p) {
      case P.Stmt:
        if (kind === W.Keyword) { this.statementKeyword(at); return; }
        if (kind === W.Name && this.word[0] === HASH && this.sec === Sec.Data) {
          this.instNumber = this.wordNumber();
          this.beginInstance(at, at + this.wordLength, this.wordGap);
          this.p = P.InstEq;
          return;
        }
        if (kind === W.Name && this.sec === Sec.Reference) { this.p = P.AnchorEq; return; }
        this.fail(at);
        return;
      case P.Params:
        this.paramWord(kind, at);
        return;
      case P.InstVal:
      case P.ComplexNext:
        if (kind !== W.Keyword) { this.fail(at); return; }
        if (this.p === P.InstVal && this.instStart >= 0) {
          this.instTypeAt = at;
          for (let k = 0; k < this.wordLength; k++) {
            const w = this.word[k];
            if (!(w >= 0x30 && w <= 0x39) && !(w >= 0x41 && w <= 0x5a) && w !== 0x5f) { this.instExotic = true; break; }
          }
        }
        this.meta = this.p !== P.InstVal || this.dataSections !== 1 ? undefined : this.wordIs('IFCAPPLICATION') ? 'application'
          : this.wordIs('IFCPROPERTYSET') ? 'pset' : this.wordIs('IFCOWNERHISTORY') ? 'history' : undefined;
        this.appVersion = '';
        this.appIdentifier = '';
        if (!this.model && this.isModelWord()) {
          this.model = true;
          this.stopCollecting();
        }
        if (this.p === P.ComplexNext) this.complexParts++;
        else this.complexParts = -1;
        this.p = P.RecOpen;
        return;
      case P.AnchorVal:
        if (kind === W.Keyword) {
          if (!this.anchorTag) { this.fail(at); return; }
          this.anchorTag = false;
        }
        return;
      default:
        this.fail(at);
    }
  }

  private statementKeyword(at: number): void {
    switch (this.sec) {
      case Sec.Start:
        if (this.wordIs('ISO-10303-21')) { this.semi(Sec.Pre); return; }
        break;
      case Sec.Pre:
        if (this.wordIs('HEADER')) { this.semi(Sec.Header); return; }
        break;
      case Sec.Header:
        if (this.wordIs('ENDSEC')) {
          if (this.headerIndex < HEADER_ENTITIES.length) break;
          this.semi(Sec.Between);
          return;
        }
        if (this.headerIndex < HEADER_ENTITIES.length) {
          const [name, count] = HEADER_ENTITIES[this.headerIndex];
          if (!this.wordIs(name)) break;
          this.headerParams = count;
          this.meta = name === 'FILE_NAME' ? 'fileName' : undefined;
        } else {
          this.headerParams = -1;
          this.meta = undefined;
        }
        this.headerIndex++;
        this.p = P.HeadOpen;
        return;
      case Sec.Between:
        if (this.wordIs('DATA')) {
          this.sectionTokenAt = at;
          this.stage = 3;
          this.p = P.DataHead;
          this.dataHeadK = -1;
          return;
        }
        if (this.wordIs('ANCHOR') && this.stage === 0) { this.stage = 1; this.semi(Sec.Anchor); return; }
        if (this.wordIs('REFERENCE') && this.stage <= 1) { this.stage = 2; this.semi(Sec.Reference); return; }
        if (this.wordIs('END-ISO-10303-21')) { this.semi(Sec.End); return; }
        break;
      case Sec.Anchor:
      case Sec.Reference:
      case Sec.Data:
        if (this.wordIs('ENDSEC')) {
          if (this.sec === Sec.Data) this.sectionTokenAt = at;
          this.semi(Sec.Between);
          return;
        }
        break;
      case Sec.End:
        break;
    }
    this.fail(at);
  }

  private semi(next: Sec): void {
    this.p = P.Semi;
    this.nextSec = next;
  }

  private metadataField(params: number): StepMetadataField | undefined {
    if (this.meta === 'application') return params === 2 ? 'version' : params === 4 ? 'identifier' : undefined;
    if (this.meta === 'fileName') return params === 5 ? 'preprocessor' : params === 6 ? 'originating' : undefined;
    return this.meta === 'pset' && params === 3 ? 'pset' : undefined;
  }

  private atom(at: number): void {
    switch (this.p) {
      case P.Params:
        if (this.lex === Lex.Str && this.depth === 1) {
          if (this.params === 0) this.firstString = true;
          this.capture = this.metadataField(this.params);
          this.captured = '';
        }
        if (this.lex === Lex.Uri) break;
        if (this.x === X.Value || this.x === X.ValueOrClose) { this.value(); this.x = X.Sep; return; }
        break;
      case P.DataHead:
        if ((this.dataHeadK === 0 || this.dataHeadK === 3) && this.lex === Lex.Str) { this.dataHeadK = this.dataHeadK === 0 ? 1 : 4; return; }
        break;
      case P.Stmt:
        if (this.sec === Sec.Anchor && this.lex === Lex.Uri) { this.p = P.AnchorEq; return; }
        break;
      case P.AnchorVal:
        if (this.anchorTag) break;
        return;
      case P.RefVal:
        if (this.lex !== Lex.Uri) break;
        this.p = P.HeadSemi;
        return;
      default:
        break;
    }
    this.fail(at);
  }

  private value(): void {
    if (this.depth === 1 && this.params === 0) this.params = 1;
  }

  private push(ctx: Ctx, at: number): void {
    if (this.depth === DEPTH_MAX) { this.fail(at); return; }
    if (this.depth === this.stack.length) {
      const grown = new Uint8Array(this.stack.length * 2);
      grown.set(this.stack);
      this.stack = grown;
    }
    this.stack[this.depth++] = ctx;
  }

  private paramWord(kind: W, at: number): void {
    if (this.x !== X.Value && this.x !== X.ValueOrClose) { this.fail(at); return; }
    if (kind === W.Name && this.word[0] === HASH && this.depth === 1 && this.params === 2 && (this.firstString || this.meta === 'history')) {
      this.secondRef = this.wordNumber();
    }
    this.value();
    this.x = kind === W.Keyword ? X.AfterKeyword : X.Sep;
  }

  private openRecord(at: number): void {
    if (this.instStart >= 0 && !this.instComplex && this.instanceRecords !== undefined) {
      this.instFirstArg = at + 1;
      this.instArgStart = at + 1;
      this.instArgFrom = this.instanceRecords.argumentCount;
    }
    this.p = P.Params;
    this.x = X.ValueOrClose;
    this.stack[0] = Ctx.Record;
    this.depth = 1;
    this.params = 0;
    this.firstString = false;
    this.secondRef = -1;
  }

  private endInstance(at: number): void {
    if (this.instStart >= 0) {
      if (this.p === P.SimpleSemi) this.recordInstance(at);
      this.instStart = -1;
      this.instArgStart = -1;
    }
    if (this.meta === 'application') {
      this.application = true;
      this.applications.set(this.instNumber, applicationKind(capturedText(this.appIdentifier), capturedText(this.appVersion)));
    } else if (this.meta === 'history') {
      if (this.secondRef >= 0) this.histories.set(this.instNumber, this.secondRef);
    } else if (this.firstString && this.secondRef >= 0 && this.p === P.SimpleSemi && this.dataSections === 1) {
      this.ownerRefs.add(this.secondRef);
    }
    this.meta = undefined;
    this.p = P.Stmt;
  }

  private punct(c: number, at: number): void {
    switch (this.p) {
      case P.Semi:
        if (c !== SEMI) break;
        if (this.sec === Sec.Data && this.collecting && this.recording?.endsReading(this.sectionTokenAt, at)) {
          this.collecting = false;
        }
        this.sec = this.nextSec;
        this.p = P.Stmt;
        return;
      case P.HeadOpen:
      case P.RecOpen:
        if (c !== OPEN) break;
        this.openRecord(at);
        return;
      case P.Params:
        this.paramPunct(c, at);
        return;
      case P.HeadSemi:
        if (c !== SEMI) break;
        this.p = P.Stmt;
        return;
      case P.DataHead:
        this.dataHeadPunct(c, at);
        return;
      case P.InstEq:
        if (c !== EQUALS) break;
        this.p = P.InstVal;
        return;
      case P.InstVal:
        if (c !== OPEN) break;
        if (this.instStart >= 0) this.instComplex = true;
        this.p = P.ComplexNext;
        this.complexParts = 0;
        return;
      case P.SimpleSemi:
      case P.ComplexSemi:
        if (c !== SEMI) break;
        this.endInstance(at);
        return;
      case P.ComplexNext:
        if (c !== CLOSE || this.complexParts === 0) break;
        this.p = P.ComplexSemi;
        return;
      case P.AnchorEq:
        if (c !== EQUALS) break;
        this.p = this.sec === Sec.Reference ? P.RefVal : P.AnchorVal;
        this.anchorDepth = 0;
        this.anchorTag = false;
        return;
      case P.AnchorVal:
        if (c === OPEN) this.anchorDepth++;
        else if (c === CLOSE) { if (--this.anchorDepth < 0) break; }
        else if (c === SEMI) { if (this.anchorDepth !== 0) break; this.p = P.Stmt; }
        return;
      default:
        break;
    }
    this.fail(at);
  }

  private paramPunct(c: number, at: number): void {
    const top = this.stack[this.depth - 1];
    switch (this.x) {
      case X.AfterKeyword:
        if (c !== OPEN) break;
        this.push(Ctx.Typed, at);
        this.x = X.Value;
        return;
      case X.ValueOrClose:
      case X.Value:
        if (c === OPEN) { this.value(); this.push(Ctx.List, at); this.x = X.ValueOrClose; return; }
        if (c === CLOSE && this.x === X.ValueOrClose && top !== Ctx.Typed) { this.close(at); return; }
        break;
      case X.Sep:
        if (c === COMMA && top !== Ctx.Typed) { this.paramComma(at); return; }
        if (c === CLOSE) { this.close(at); return; }
        break;
    }
    this.fail(at);
  }

  private paramComma(at: number): void {
    if (this.depth === 1) {
      this.params++;
      this.recordArgument(at, false, -1);
    }
    this.x = X.Value;
  }

  private close(at: number, plainStart = -1): void {
    this.depth--;
    if (this.depth > 0) { this.x = X.Sep; return; }
    if (this.sec === Sec.Header) {
      if (this.headerParams >= 0 && this.params !== this.headerParams) { this.fail(at); return; }
      this.meta = undefined;
      this.p = P.HeadSemi;
      return;
    }
    this.recordArgument(at, true, plainStart);
    this.p = this.complexParts < 0 ? P.SimpleSemi : P.ComplexNext;
  }

  private recordArgument(at: number, last: boolean, plainStart: number): void {
    if (this.instArgStart < 0 || this.instExotic || (last && this.instArgStart === at)) return;
    if (!this.instanceRecords?.appendArgument(at, plainStart === this.instArgStart)) { this.stopCollecting(); return; }
    this.instArgStart = at + 1;
  }

  private dataHeadPunct(c: number, at: number): void {
    switch (this.dataHeadK) {
      case -1:
        if (c === SEMI) { this.dataHeadDone(); return; }
        if (c === OPEN) { this.dataHeadK = 0; return; }
        break;
      case 1:
        if (c === COMMA) { this.dataHeadK = 2; return; }
        break;
      case 2:
        if (c === OPEN) { this.dataHeadK = 3; return; }
        break;
      case 4:
        if (c === COMMA) { this.dataHeadK = 3; return; }
        if (c === CLOSE) { this.dataHeadK = 5; return; }
        break;
      case 5:
        if (c === CLOSE) { this.dataHeadK = 6; return; }
        break;
      case 6:
        if (c === SEMI) { this.dataHeadDone(); return; }
        break;
      default:
        break;
    }
    this.fail(at);
  }

  private recordInstance(at: number): void {
    const records = this.instanceRecords;
    if (records === undefined) return;
    if (this.instExotic) {
      records.rewindArguments(this.instArgFrom);
      if (!records.append(this.instStart, at + 1, 0, 0, 0, 0)) this.stopCollecting();
    } else if (!records.append(this.instStart, at + 1, this.instIdEnd, this.instTypeAt, this.instFirstArg, this.instArgFrom)) {
      this.stopCollecting();
    }
  }

  takeInstances(includeRaw: boolean): StepEntity[] | undefined {
    if (this.result !== 'valid') return undefined;
    const records = this.instanceRecords;
    this.stopCollecting();
    return this.recording === undefined ? undefined : records?.take(this.text, this.recording.read, includeRaw);
  }

  releaseInstances(): void {
    this.stopCollecting();
  }

  private stopCollecting(): void {
    this.collecting = false;
    this.instStart = -1;
    this.instArgStart = -1;
    this.instanceRecords = undefined;
  }

  private noteUri(): void {
    if (this.sec !== Sec.Data || this.uriInData) return;
    this.uriInData = true;
    this.stopCollecting();
  }

  private dataHeadDone(): void {
    this.dataSections++;
    this.sec = Sec.Data;
    this.p = P.Stmt;
    const recording = this.recording;
    if (recording?.dataAt === this.sectionTokenAt && recording.budget > 0 && !this.model && !this.uriInData) {
      this.collecting = true;
      this.instanceRecords = new StepInstanceRecords(recording.budget);
    }
  }
}

export function stepFileGrammar(content: string, recording?: StepInstanceRecording, mode?: StepGrammarRunMode): StepFileGrammar {
  const grammar = new StepFileGrammar(false, recording);
  grammar.run(content, mode);
  grammar.end(content.length);
  return grammar;
}
