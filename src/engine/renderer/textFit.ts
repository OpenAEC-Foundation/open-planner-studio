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
    if (line) lines.push(line);
    line = word;
    while (!fits(line)) {
      const chars = Array.from(line);
      let n = chars.length - 1;
      while (n > 1 && !fits(chars.slice(0, n).join(''))) n--;
      lines.push(chars.slice(0, n).join(''));
      line = chars.slice(n).join('');
    }
  }
  if (line) lines.push(line);
  return lines;
}
