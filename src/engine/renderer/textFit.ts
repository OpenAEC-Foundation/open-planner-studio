interface TextMeasurer {
  measureText(text: string): { width: number };
}

export function ellipsize(measurer: TextMeasurer, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (measurer.measureText(text).width <= maxWidth) return text;
  const dots = '…';
  if (measurer.measureText(dots).width > maxWidth) return '';
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measurer.measureText(chars.slice(0, mid).join('') + dots).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('') + dots;
}

export function wrapText(measurer: TextMeasurer, text: string, maxWidth: number): string[] {
  const fits = (s: string) => measurer.measureText(s).width <= maxWidth;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) {
      lines.push(line);
      if (fits(word)) {
        line = word;
        continue;
      }
    }
    const chars = Array.from(word);
    let start = 0;
    while (start < chars.length) {
      const part = (length: number) => chars.slice(start, start + length).join('');
      const remaining = chars.length - start;
      let lo = 1, hi = 2;
      while (hi < remaining && fits(part(hi))) {
        lo = hi;
        hi *= 2;
      }
      hi = Math.min(hi, remaining);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(part(mid))) lo = mid;
        else hi = mid - 1;
      }
      line = part(lo);
      start += lo;
      if (start < chars.length) lines.push(line);
    }
  }
  if (line) lines.push(line);
  return lines;
}
