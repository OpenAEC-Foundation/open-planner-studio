export function spaceWrittenStep(text: string): string {
  return text.replace(/'(?:[^']|'')*'|"[^"]*"|[=,)]/g, (token) => {
    if (token === '=') return ' = ';
    if (token === ',' || token === ')') return ` ${token}`;
    return token;
  });
}
