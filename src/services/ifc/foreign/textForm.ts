import { encodeStepText } from '../ifcPsets';
import { decodeStepText } from '../stepText';
import { skipStepComment, stepStringEnd, unescapeStepQuotes } from '../stepLexical';
import { stepFileGrammar } from '../stepFileGrammar';

function nextQuote(text: string, from: number): number {
  for (let k = from; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 0x27) return k;
    const end = c === 0x2f ? skipStepComment(text, k) : -1;
    if (end > k) k = end - 1;
  }
  return -1;
}

function mapStrings(text: string, literalSource: boolean, segmentOf: (raw: string) => string | undefined): string | undefined {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = nextQuote(text, i);
    if (open < 0) return out + text.slice(i);
    out += text.slice(i, open);
    const close = stepStringEnd(text, open, literalSource);
    if (close < 0) return undefined;
    const body = unescapeStepQuotes(text.slice(open + 1, close), literalSource);
    const segment = segmentOf(literalSource ? body : decodeStepText(body));
    if (segment === undefined) return undefined;
    out += segment;
    i = close + 1;
  }
  return out;
}

export function escapedStepForm(literalText: string): string {
  return mapStrings(literalText, true, raw => `'${encodeStepText(raw)}'`) ?? literalText;
}

export function literalStepForm(escapedText: string, fileLiteral: boolean): string | undefined {
  return mapStrings(escapedText, false, raw => {
    const segment = `'${raw.replace(/'/g, "''")}'`;
    const end = segment.length - 1;
    return stepStringEnd(segment, 0, true) === end && (fileLiteral || stepStringEnd(segment, 0, false) === end) ? segment : undefined;
  });
}

export function fileReadsLiteral(bytes: Uint8Array): boolean {
  const grammar = stepFileGrammar(new TextDecoder().decode(bytes));
  return grammar.failed || grammar.literalStrings;
}
