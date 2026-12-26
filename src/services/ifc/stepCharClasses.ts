export const isStepDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
export const isUpper = (c: number): boolean => (c >= 0x41 && c <= 0x5a) || c === 0x5f;
export const toUpperAscii = (c: number): number => c >= 0x61 && c <= 0x7a ? c - 0x20 : c;
export const isStepNameChar = (c: number): boolean => isStepDigit(c) || isUpper(c) || (c >= 0x61 && c <= 0x7a);
export const isStepSpaceChar = (c: number): boolean => c === 0x20 || (c >= 0x09 && c <= 0x0d);
export const isStepControl = (c: number): boolean => c < 0x20 || c === 0x7f;

export function afterStepControls(text: string, at: number): number {
  while (isStepControl(text.charCodeAt(at))) at++;
  return at;
}

export function stepHexDigit(c: number): number {
  if (isStepDigit(c)) return c - 0x30;
  const upper = toUpperAscii(c);
  return upper >= 0x41 && upper <= 0x46 ? upper - 0x41 + 10 : -1;
}


export function parseStepRef(s: string): string | null {
  const trimmed = s.trim();
  return /^#\w+$/.test(trimmed) ? trimmed.slice(1) : null;
}

export function parseStepRefs(s: string): string[] {
  const refs: string[] = [];
  let at = s.indexOf('#');
  while (at >= 0) {
    let end = at + 1;
    while (isStepNameChar(s.charCodeAt(end))) end++;
    if (end > at + 1) refs.push(s.slice(at + 1, end));
    at = s.indexOf('#', end);
  }
  return refs;
}
