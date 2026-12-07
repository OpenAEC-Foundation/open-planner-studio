import { OPS_APP_VERSION } from '../ifcPsets';
import { WRITER_ENTITY_TYPES } from '../ifcWriter';
import { readerBytes, type ForeignScanResult } from './foreignScan';

const decoder = new TextDecoder();
const applicationName = "Open Planner Studio','OPS');";
const applicationMarker = `,'${OPS_APP_VERSION}','${applicationName}`;
const applicationBytes = new TextEncoder().encode(applicationName);
const preamble = ['IFCPERSON', 'IFCORGANIZATION', 'IFCPERSONANDORGANIZATION', 'IFCORGANIZATION', 'IFCAPPLICATION'];
const rowType = /^#\d+=([A-Z]+)\(/;

function lineBreakBefore(text: string, start: number): number {
  return text.charCodeAt(start - 2) === 13 ? start - 2 : start - 1;
}

function projectContext(text: string, headerEnd: number, planningStart: number): string | undefined {
  const prefix = text.slice(0, planningStart);
  const records = /^#(\d+)=[ \t]*([A-Z][A-Z0-9_]*)\(/gm;
  records.lastIndex = headerEnd;
  const offsets = new Map<number, number>();
  let project: number | undefined;
  for (let match = records.exec(prefix); match; match = records.exec(prefix)) {
    const type = match[2];
    if (!WRITER_ENTITY_TYPES.has(type)) continue;
    const id = Number(match[1]);
    if (type === 'IFCPROJECT') {
      if (project !== undefined) return undefined;
      project = id;
    }
    offsets.set(id, match.index);
  }
  if (project === undefined) return undefined;
  const pending = [project];
  const selected = new Map<number, string>();
  while (pending.length) {
    const start = offsets.get(pending.pop()!);
    if (start === undefined || selected.has(start)) continue;
    const next = prefix.indexOf('\n', start);
    if (next < 0) return undefined;
    const row = prefix.slice(lineBreakBefore(prefix, start), lineBreakBefore(prefix, next + 1));
    if (!row.endsWith(');')) return undefined;
    selected.set(start, row);
    const args = row.slice(row.indexOf('(') + 1);
    for (const token of args.matchAll(/'(?:[^']|'')*'|#(\d+)/g)) {
      if (token[1] !== undefined) pending.push(Number(token[1]));
    }
  }
  return [...selected.entries()].sort(([a], [b]) => a - b).map(([, row]) => row).join('');
}

export function selectAppendedPlanning(bytes: Uint8Array, known?: string): string | undefined {
  let marker = bytes.lastIndexOf(applicationBytes[0]);
  while (marker > 0 && !applicationBytes.every((byte, at) => bytes[marker + at] === byte)) {
    marker = bytes.lastIndexOf(applicationBytes[0], marker - 1);
  }
  if (marker <= 0) return undefined;
  const text = known ?? decoder.decode(bytes);
  const data = /^DATA;(?=\r?\n)/m.exec(text.slice(0, 16 * 1024));
  if (!data) return undefined;
  const headerEnd = data.index + data[0].length;
  const application = text.lastIndexOf(applicationMarker);
  if (application < headerEnd) return undefined;
  const ownerStart = text.indexOf('\n', application + applicationMarker.length);
  if (ownerStart < 0 || rowType.exec(text.slice(ownerStart + 1, ownerStart + 65))?.[1] !== 'IFCOWNERHISTORY') return undefined;
  let start = text.lastIndexOf('\n', application) + 1;
  for (let row = preamble.length - 1; row >= 0; row--) {
    if (start <= headerEnd || rowType.exec(text.slice(start, start + 64))?.[1] !== preamble[row]) return undefined;
    if (row > 0) start = text.lastIndexOf('\n', start - 2) + 1;
  }
  const breakStart = lineBreakBefore(text, start);
  const context = projectContext(text, headerEnd, breakStart);
  return context === undefined ? undefined : text.slice(0, headerEnd) + context + text.slice(breakStart);
}

export function matchesAppendedPlanning(text: string, bytes: Uint8Array, scan: ForeignScanResult, readerText?: string): boolean {
  return scan.buildingModel && scan.projectNotP && !scan.literalQuotes
    && !scan.literalQuoteOverrides?.length && !scan.literal.includes(1) && text === (readerText ?? decoder.decode(readerBytes(bytes, scan)));
}
