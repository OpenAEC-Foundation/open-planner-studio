import { afterStepControls, isStepControl, stepHexDigit } from './stepCharClasses';
import { decodeStepText } from './stepText';

export { isStepControl } from './stepCharClasses';

export const enum StepStringState {
  Text, Quote, Back, BackS, Shift, BackP, Page, BackX, Width, Hex, HexBack, HexBackX, HexEnd, End,
}

export function stepString(state: StepStringState, c: number, literal = false): StepStringState {
  if (literal) return state === StepStringState.Quote
    ? (c === 0x27 ? StepStringState.Text : StepStringState.End)
    : (c === 0x27 ? StepStringState.Quote : StepStringState.Text);
  if (isStepControl(c)) return state;
  switch (state) {
    case StepStringState.Text:
      return c === 0x27 ? StepStringState.Quote : c === 0x5c ? StepStringState.Back : state;
    case StepStringState.Quote:
      return c === 0x27 ? StepStringState.Text : StepStringState.End;
    case StepStringState.Back:
      if (c === 0x5c) return StepStringState.Text;
      if (c === 0x53) return StepStringState.BackS;
      if (c === 0x50) return StepStringState.BackP;
      if (c === 0x58) return StepStringState.BackX;
      break;
    case StepStringState.BackS:
      if (c === 0x5c) return StepStringState.Shift;
      break;
    case StepStringState.Shift:
      return StepStringState.Text;
    case StepStringState.BackP:
      if (c >= 0x41 && c <= 0x49) return StepStringState.Page;
      break;
    case StepStringState.BackX:
      if (c === 0x32 || c === 0x34) return StepStringState.Width;
      break;
    case StepStringState.Width:
      if (c === 0x5c) return StepStringState.Hex;
      break;
    case StepStringState.Hex:
      if (stepHexDigit(c) >= 0) return state;
      if (c === 0x5c) return StepStringState.HexBack;
      break;
    case StepStringState.HexBack:
      return c === 0x58 ? StepStringState.HexBackX : stepString(StepStringState.Back, c);
    case StepStringState.HexBackX:
      return c === 0x30 ? StepStringState.HexEnd : stepString(StepStringState.BackX, c);
    case StepStringState.Page:
    case StepStringState.HexEnd:
      if (c === 0x5c) return StepStringState.Text;
      break;
    case StepStringState.End:
      return state;
  }
  return stepString(StepStringState.Text, c);
}

const codeAt = (text: string | Uint8Array, i: number): number => typeof text === 'string' ? text.charCodeAt(i) : text[i];

export function ambiguousShiftEnd<T extends string | Uint8Array>(
  text: T, open: number, close: number, skipGap: (text: T, at: number) => number,
): boolean {
  let start = close;
  for (let i = 0; i < 3; i++) {
    let c = codeAt(text, --start);
    while (isStepControl(c)) c = codeAt(text, --start);
    if (c !== (i === 1 ? 0x53 : 0x5c)) return false;
  }
  const next = codeAt(text, skipGap(text, close + 1));
  if (next !== 0x2c && next !== 0x29) return true;
  let before = StepStringState.Text;
  for (let i = open + 1; i < start; i++) before = stepString(before, codeAt(text, i));
  return before !== StepStringState.Back && before !== StepStringState.HexBack;
}

export function stepStringEnd(text: string | Uint8Array, at: number, literal = false): number {
  let from = at + 1;
  for (;;) {
    const quote = typeof text === 'string' ? text.indexOf("'", from) : text.indexOf(0x27, from);
    if (quote < 0) return -1;
    const before = codeAt(text, quote - 1);
    const after = codeAt(text, quote + 1);
    if (!literal) {
      if (isStepControl(before) || isStepControl(after)) break;
      if (before === 0x5c) {
        const letter = codeAt(text, quote - 2);
        if (letter === 0x53 || isStepControl(letter)) break;
      }
    }
    if (after !== 0x27) return quote;
    from = quote + 2;
    while (codeAt(text, from) === 0x27 && codeAt(text, from + 1) === 0x27) from += 2;
  }

  let state = StepStringState.Text;
  let quote = -1;
  for (let i = from; i < text.length; i++) {
    const next = stepString(state, codeAt(text, i), literal);
    if (next === StepStringState.End) return quote;
    if (state !== StepStringState.Quote && next === StepStringState.Quote) quote = i;
    state = next;
  }
  return state === StepStringState.Quote ? quote : -1;
}

export function skipStepComment(text: string, at: number): number {
  if (text.charCodeAt(at) !== 0x2f) return -1;
  const star = afterStepControls(text, at + 1);
  if (text.charCodeAt(star) !== 0x2a) return -1;
  for (let i = star + 1; i < text.length; i++) {
    if (text.charCodeAt(i) !== 0x2a) continue;
    const slash = afterStepControls(text, i + 1);
    if (text.charCodeAt(slash) === 0x2f) return slash + 1;
  }
  return text.length;
}

export function skipStepQuotedOrComment(text: string, at: number, literal = false): number {
  if (text.charCodeAt(at) === 0x27) {
    const end = stepStringEnd(text, at, literal);
    return end < 0 ? text.length : end + 1;
  }
  return skipStepComment(text, at);
}

export function stripStepComments(text: string, literal = false): string {
  if (text.indexOf('/') < 0) return text;
  let out = '';
  let copiedFrom = 0;
  for (let i = 0; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === 0x27) { i = skipStepQuotedOrComment(text, i, literal); continue; }
    const commentEnd = c === 0x2f ? skipStepComment(text, i) : -1;
    if (commentEnd >= 0) {
      out += text.slice(copiedFrom, i);
      i = commentEnd;
      copiedFrom = i;
      continue;
    }
    i++;
  }
  return out + text.slice(copiedFrom);
}

function quotedBody(token: string | undefined): string | undefined {
  const t = (token ?? '').trim();
  return t.length < 2 || t.charCodeAt(0) !== 0x27 || t.charCodeAt(t.length - 1) !== 0x27 ? undefined : t.slice(1, -1);
}

export function unquoteStepToken(token: string | undefined): string {
  const body = quotedBody(token) ?? '';
  return body.includes("'") ? unescapeStepQuotes(body, { decoded: true }) : body;
}

export function stepBody(token: string | undefined): string {
  const body = quotedBody(token);
  if (body === undefined) return '';
  return body.includes("'") ? unescapeStepQuotes(body) : body;
}

export function stepText(token: string | undefined): string {
  return decodeStepText(stepBody(token));
}

export function unescapeStepQuotes(body: string, { offsets, decoded }: { offsets?: number[]; decoded?: boolean } = {}): string {
  let out = '';
  let state = StepStringState.Text;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    offsets?.push(i);
    const c = body.charCodeAt(i);
    state = stepString(state, c, decoded);
    if (c !== 0x27 || state !== StepStringState.Quote) continue;
    const second = afterStepControls(body, i + 1);
    if (body.charCodeAt(second) !== 0x27) continue;
    out += body.slice(start, i + 1);
    start = second + 1;
    i = second;
    state = StepStringState.Text;
  }
  offsets?.push(body.length);
  return out + body.slice(start);
}

export function decodeQuotedSegments(arg: string): string {
  let out = '';
  let i = 0;
  while (i < arg.length) {
    const open = arg.indexOf("'", i);
    if (open < 0) { out += arg.slice(i); break; }
    out += arg.slice(i, open + 1);
    const close = stepStringEnd(arg, open);
    const j = close < 0 ? arg.length : close;
    const body = arg.slice(open + 1, j);
    out += body.indexOf('\\') >= 0
      ? decodeStepText(unescapeStepQuotes(body)).replace(/'/g, "''")
      : body;
    if (j < arg.length) out += "'";
    i = j + 1;
  }
  return out;
}
