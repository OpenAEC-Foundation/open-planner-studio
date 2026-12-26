import { afterStepControls, stepHexDigit } from './stepCharClasses';

export function decodeStepText(s: string): string {
  return decode(s, false)!;
}

export function stepTextIsValid(s: string): boolean {
  return decode(s, true) !== undefined;
}

interface StepEscape {
  value: string;
  end: number;
}

function readHex(s: string, start: number, width: number): StepEscape | undefined {
  let value = '';
  let i = start;
  while (true) {
    i = afterStepControls(s, i);
    if (width !== 2 && s[i] === '\\') {
      i = afterStepControls(s, i + 1);
      if (s[i] !== 'X') return;
      i = afterStepControls(s, i + 1);
      if (s[i] !== '0') return;
      i = afterStepControls(s, i + 1);
      return s[i] === '\\' ? { value, end: i + 1 } : undefined;
    }
    let code = 0;
    for (let k = 0; k < width; k++) {
      if (k) i = afterStepControls(s, i);
      const digit = stepHexDigit(s.charCodeAt(i++));
      if (digit < 0) return;
      code = code * 16 + digit;
    }
    if (code > 0x10ffff) return;
    value += String.fromCodePoint(code);
    if (width === 2) return { value, end: i };
  }
}

function shiftOperand(s: string, afterS: number): number {
  const slash = afterStepControls(s, afterS);
  return s[slash] === '\\' ? afterStepControls(s, slash + 1) : -1;
}

export function hasShiftedQuote(s: string, from: number): boolean {
  for (let i = s.indexOf('\\', from); i >= 0; i = s.indexOf('\\', i + 1)) {
    const letter = afterStepControls(s, i + 1);
    if (s[letter] === 'S' && s[shiftOperand(s, letter + 1)] === "'") return true;
  }
  return false;
}

export function readStepEscape(s: string, slash: number): StepEscape | undefined {
  const letter = afterStepControls(s, slash + 1);
  switch (s[letter]) {
    case '\\': return { value: '\\', end: letter + 1 };
    case 'S': {
      const at = shiftOperand(s, letter + 1);
      if (at >= 0 && at < s.length) return { value: String.fromCharCode(s.charCodeAt(at) + 128), end: at + 1 };
      return;
    }
    case 'P': {
      const page = afterStepControls(s, letter + 1);
      if (s[page] < 'A' || s[page] > 'I') return;
      const end = afterStepControls(s, page + 1);
      if (s[end] === '\\') return { value: '', end: end + 1 };
      return;
    }
    case 'X': {
      const mode = afterStepControls(s, letter + 1);
      if (s[mode] === '\\') return readHex(s, mode + 1, 2);
      if (s[mode] !== '2' && s[mode] !== '4') return;
      const start = afterStepControls(s, mode + 1);
      if (s[start] === '\\') return readHex(s, start + 1, s[mode] === '2' ? 4 : 8);
    }
  }
}

function decode(s: string, strict: boolean): string | undefined {
  let slash = s.indexOf('\\');
  if (slash < 0) return s;
  let out = '', from = 0;
  while (slash >= 0) {
    const escape = readStepEscape(s, slash);
    if (escape) {
      out += s.slice(from, slash) + escape.value;
      from = escape.end;
    } else if (strict) return undefined;
    slash = s.indexOf('\\', escape?.end ?? slash + 1);
  }
  return out + s.slice(from);
}
