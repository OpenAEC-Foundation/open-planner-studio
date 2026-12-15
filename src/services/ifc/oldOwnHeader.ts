const PREFIX = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [SchedulingView]'),'2;1');\nFILE_NAME('";
const AFTER_LINE = "\nFILE_SCHEMA(('IFC4X3'));\nENDSEC;\n";
const DATA_LINE = 'DATA;\n';
const NAME_DATE = ".ifc','";
const DATE_AUTHOR = "',('";
const AUTHOR_COMPANY = "'),('";
const END_NAME = "'),'Open Planner Studio 0.1','Open Planner Studio','');";
const byteText = new TextDecoder('latin1');
const utf8 = new TextDecoder();
const enc = new TextEncoder();
export const OLD_OWN_HEADER_PREFIX_MAX = 64 << 10;
interface OldOwnHeader {
  readonly dataStart: number;
  readonly fields: ReadonlyArray<readonly [number, number]>;
}

function uniqueAt(line: string, part: string): number {
  const at = line.indexOf(part);
  return at >= 0 && line.indexOf(part, at + 1) < 0 ? at : -1;
}

export function recognizeOldOwnHeader(content: string | Uint8Array, complete = true): OldOwnHeader | 'main' | null | undefined {
  const codeAt = (i: number) => typeof content === 'string' ? content.charCodeAt(i) : content[i];
  const match = (at: number, fixed: string): number | false | undefined => {
    let i = at;
    for (let k = 0; k < fixed.length; k++, i++) {
      const want = fixed.charCodeAt(k);
      if (want === 0x0a && i < content.length && codeAt(i) === 0x0d) i++;
      if (i >= content.length) return complete ? false : undefined;
      if (codeAt(i) !== want) return false;
    }
    return i;
  };
  const lineStart = match(0, PREFIX);
  if (typeof lineStart !== 'number') return lineStart === false ? null : undefined;
  const endLine = typeof content === 'string' ? content.indexOf('\n', lineStart) : content.indexOf(0x0a, lineStart);
  if (endLine < 0) {
    const size = typeof content === 'string' ? enc.encode(content.slice(0, OLD_OWN_HEADER_PREFIX_MAX)).length : content.length;
    return complete || size >= OLD_OWN_HEADER_PREFIX_MAX ? null : undefined;
  }
  if (endLine >= OLD_OWN_HEADER_PREFIX_MAX) return null;
  const prefixBytes = typeof content === 'string' ? enc.encode(content.slice(0, endLine + 1)).length : endLine + 1;
  if (prefixBytes > OLD_OWN_HEADER_PREFIX_MAX) return null;
  const lineEnd = endLine > lineStart && codeAt(endLine - 1) === 0x0d ? endLine - 1 : endLine;
  const dataStart = match(lineEnd, AFTER_LINE);
  if (typeof dataStart !== 'number') return dataStart === false ? null : undefined;
  const tail = match(dataStart, DATA_LINE);
  if (typeof tail !== 'number') return tail === false ? null : undefined;
  const line = typeof content === 'string' ? content.slice(lineStart, lineEnd)
    : byteText.decode(content.subarray(lineStart, lineEnd));
  if (!line.endsWith(END_NAME)) return null;
  const nameEnd = uniqueAt(line, NAME_DATE);
  if (nameEnd < 0) return null;
  const dateStart = nameEnd + NAME_DATE.length;
  const dateEnd = dateStart + 19;
  const stamp = line.slice(dateStart, dateEnd);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp) || !line.startsWith(DATE_AUTHOR, dateEnd)) return null;
  const time = new Date(`${stamp}Z`);
  if (!Number.isFinite(time.getTime()) || time.toISOString().slice(0, 19) !== stamp) return null;
  const authorStart = dateEnd + DATE_AUTHOR.length;
  const authorEnd = uniqueAt(line, AUTHOR_COMPANY);
  const companyStart = authorEnd + AUTHOR_COMPANY.length;
  const companyEnd = line.length - END_NAME.length;
  if (authorEnd < authorStart || companyEnd < companyStart) return null;
  const fields = [[0, nameEnd], [authorStart, authorEnd], [companyStart, companyEnd]] as const;
  let mainOnly = false;
  for (const [start, end] of fields) {
    const value = line.slice(start, end);
    const text = typeof content === 'string' ? value : utf8.decode(content.subarray(lineStart + start, lineStart + end));
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 0x0d || code === 0x0a) return null;
      if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) mainOnly = true;
    }
    if (/#\w+[ \t\r\n\v\f]*=/.test(value) || value.includes('/*') || value.includes('*/')) mainOnly = true;
    if (/'\s*[,)]|[(,]\s*'/.test(value)) mainOnly = true;
  }
  if (mainOnly) return 'main';
  return { dataStart, fields: fields.map(([a, b]) => [lineStart + a, lineStart + b]) };
}

export function withoutOldOwnHeaderFields(content: string): string {
  const header = recognizeOldOwnHeader(content);
  if (!header || header === 'main') return content;
  let out = '';
  let from = 0;
  for (const [start, end] of header.fields) {
    out += content.slice(from, start) + 'x'.repeat(end - start);
    from = end;
  }
  return out + content.slice(from);
}
