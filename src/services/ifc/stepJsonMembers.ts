import { jsonMembers, type JsonMember } from './jsonMembers';
import { StepStringState, stepString, unescapeStepQuotes } from './stepLexical';
import { decodeStepText } from './stepText';

export interface StepJsonMember extends JsonMember {
  readonly raw: string;
}

const ESCAPE = /\\(?:\\|X2\\(?:[0-9A-Fa-f]{4})*\\X0\\|X4\\(?:[0-9A-Fa-f]{8})*\\X0\\|X\\[0-9A-Fa-f]{2}|S\\[\s\S]|P[A-I]\\)/y;

function unquoted(body: string): { text: string; bodyAt: number[] } | undefined {
  let text = '';
  const bodyAt: number[] = [];
  let state = StepStringState.Text;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (!(state === StepStringState.Quote && c === 0x27)) {
      bodyAt.push(i);
      text += body[i];
    }
    state = stepString(state, c);
  }
  bodyAt.push(body.length);
  return text === unescapeStepQuotes(body) ? { text, bodyAt } : undefined;
}

function decoded(u: string): { text: string; bound: Map<number, number> } | undefined {
  let text = '';
  const bound = new Map<number, number>();
  for (let i = 0; i < u.length;) {
    bound.set(text.length, i);
    let end = i + 1;
    if (u.charCodeAt(i) === 0x5c) {
      ESCAPE.lastIndex = i;
      if (ESCAPE.test(u)) end = ESCAPE.lastIndex;
    }
    text += decodeStepText(u.slice(i, end));
    i = end;
  }
  bound.set(text.length, u.length);
  return text === decodeStepText(u) ? { text, bound } : undefined;
}

export function stepJsonMembers(body: string): StepJsonMember[] | undefined {
  const quotes = unquoted(body);
  const units = quotes && decoded(quotes.text);
  const members = units && jsonMembers(units.text);
  if (!quotes || !units || !members) return undefined;
  const out: StepJsonMember[] = [];
  let from = 0;
  for (const member of members) {
    const start = units.text.indexOf(member.text, from);
    const end = start + member.text.length;
    const a = units.bound.get(start), b = units.bound.get(end);
    if (start < 0 || a === undefined || b === undefined) return undefined;
    out.push({ ...member, raw: body.slice(quotes.bodyAt[a], quotes.bodyAt[b]) });
    from = end;
  }
  return out;
}
