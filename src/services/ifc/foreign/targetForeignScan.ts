import { scanForeign, IFC_FOREIGN_SCAN_MAX_BYTES, type ForeignScanOutcome } from './foreignScan';
import { ForeignScanFailure, withScanWorker, type ForeignScanRunOptions } from './foreignScanRunner';
import { driveTargetScan, targetScanPush, type TargetModelScan, type TargetScanStep, type TargetSource } from './targetModelScan';
import { readWholeTarget, scanTargetBytes, settleTargetScan, trackTargetSource } from './targetModelVerdict';
import { StepScanError, utf8BomLength, type StepIndex } from './stepScanner';
import { stepText } from '../stepLexical';
import { scanForeignStep } from './oldOwnHeader';
import { classify, hasOwnOrigin } from './classify';
import { IFC_SLOT_TABLES, type IfcSlotTable } from '../ifcSlotTables';
import { IFC_BASELINE_SCHEDULE_SLOTS, IFC_LIVE_SCHEDULE_SLOTS, workControlSlots } from '../ifcWorkControlSlots';
import type { SlotPositions } from '../ifcSlotSoort';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { standardStepBytes } from '../stepTextCoding';

export type TargetForeignScan = TargetModelScan | 'foreign';
export interface OwnBomVersion { readonly sha256: string; readonly byteLength: number }
type TargetScanOptions = ForeignScanRunOptions & { readonly ownBomVersion?: OwnBomVersion | null };

async function isOwnBomVersion(bytes: Uint8Array, version: OwnBomVersion | null | undefined): Promise<boolean> {
  return !!version && bytes.byteLength === version.byteLength && await precomputeSha256(bytes) === version.sha256;
}

function targetOf(scan: ForeignScanOutcome): TargetForeignScan {
  if (!scan.ok) return 'unreadable';
  const { C, A, V } = scan.counts;
  return C + A + V > 0 ? 'foreign' : 'no-model';
}

function planningBytes(source: Uint8Array | null, ownBom = false): Uint8Array | 'unreadable' {
  if (!source || source.length > IFC_FOREIGN_SCAN_MAX_BYTES || (utf8BomLength(source) > 0 && !ownBom)) return 'unreadable';
  const bytes = standardStepBytes(source);
  return bytes.length > IFC_FOREIGN_SCAN_MAX_BYTES ? 'unreadable' : bytes;
}

async function planningOnly(source: Uint8Array): Promise<Exclude<TargetForeignScan, 'no-model'> | StepIndex> {
  const model = await scanTargetBytes(source);
  if (model !== 'no-model') return model;
  const bytes = planningBytes(source);
  if (bytes === 'unreadable') return bytes;
  let index: StepIndex;
  try {
    index = scanForeignStep(bytes);
  } catch (error) {
    if (error instanceof StepScanError) return 'unreadable';
    throw error;
  }
  const { C, A, V } = classify(index).counts;
  return C + A + V > 0 ? 'foreign' : index;
}

export async function scanForeignTargetBytes(bytes: Uint8Array): Promise<TargetForeignScan> {
  const scan = await planningOnly(bytes);
  return typeof scan === 'string' ? scan : 'no-model';
}

export type TextWriteRefusal = Exclude<TargetForeignScan, 'no-model' | 'not-ifc'>;

type TextWriteCheck = TextWriteRefusal | ((written: string) => TextWriteRefusal | null);

export async function textWriteCheck(text: string): Promise<TextWriteCheck> {
  const scan = await planningOnly(new TextEncoder().encode(text.replace(/^\uFEFF/, '').trimStart()));
  if (scan === 'not-ifc') return () => null;
  if (typeof scan === 'string') return scan;
  return (written) => (writerKeepsEverySlot(scan, scanForeignStep(new TextEncoder().encode(written))) ? null : 'foreign');
}

interface SlotRow {
  readonly chunk: number;
  readonly table: IfcSlotTable;
  readonly args: readonly string[];
  readonly at: SlotPositions<string>;
}

const isRootTable = (table: IfcSlotTable) => table.slots.some(slot => slot.key === 'ownerHistory');

export function slotTableOf(type: string, args: readonly string[]): IfcSlotTable | undefined {
  const baseline = type === 'IFCWORKSCHEDULE' && (args[workControlSlots(args).predefinedType] ?? '').includes('BASELINE');
  return IFC_SLOT_TABLES.find(table => table.entities.includes(type)
    && (type !== 'IFCWORKSCHEDULE' || (table.slots === IFC_BASELINE_SCHEDULE_SLOTS) === baseline));
}

function slotRows(index: StepIndex): { rows: SlotRow[]; keyOf: Map<number, string>; ownerOf: Map<number, number> } {
  const rows: SlotRow[] = [];
  const byChunk = new Map<number, SlotRow>();
  for (let i = 0; i < index.count; i++) {
    const args = index.isEntity(i) ? index.argTokens(i) : undefined;
    const table = args && slotTableOf(index.type(i), args);
    if (!args || !table) continue;
    const row = { chunk: i, table, args, at: table.positions(args) };
    rows.push(row);
    byChunk.set(i, row);
  }
  const keyOf = new Map<number, string>();
  const ownerOf = new Map<number, number>();
  for (const row of rows) {
    if (!isRootTable(row.table)) continue;
    const guid = `${row.table.naam}:${index.globalId(row.chunk)}`;
    if (!keyOf.has(row.chunk)) keyOf.set(row.chunk, guid);
    for (const slot of row.table.slots) {
      if (slot.soort !== 'verwijzing' || slot.key === 'ownerHistory') continue;
      for (const part of index.refsAt(row.chunk, row.at[slot.key])) {
        const partRow = byChunk.get(part);
        if (!partRow || isRootTable(partRow.table) || keyOf.has(part)) continue;
        keyOf.set(part, `${guid}/${slot.key}`);
        ownerOf.set(part, row.chunk);
      }
    }
  }
  return { rows, keyOf, ownerOf };
}

const isEmpty = (token: string | undefined) => token === undefined || token === '$';

function valueOf(row: SlotRow, key: string): string {
  const token = row.args[row.at[key]];
  if (isEmpty(token)) return '$';
  return token!.startsWith("'") ? `'${stepText(token!)}` : token!;
}

const LIVE_SCHEDULE_NAME_SLOT = `${IFC_SLOT_TABLES.find(table => table.slots === IFC_LIVE_SCHEDULE_SLOTS)!.naam}.name`;
const EARLIER_LIVE_SCHEDULE_NAME = "'Bouwplanning v1.0";

function writerKeepsEverySlot(source: StepIndex, written: StepIndex): boolean {
  const out = slotRows(written);
  const constants = new Map<string, Set<string>>([[LIVE_SCHEDULE_NAME_SLOT, new Set([EARLIER_LIVE_SCHEDULE_NAME])]]);
  const twins = new Map<string, SlotRow>();
  for (const row of out.rows) {
    const key = out.keyOf.get(row.chunk);
    if (key !== undefined && !twins.has(key)) twins.set(key, row);
    for (const slot of row.table.slots) {
      const name = `${row.table.naam}.${slot.key}`;
      const values = constants.get(name) ?? new Set<string>();
      values.add(valueOf(row, slot.key));
      constants.set(name, values);
    }
  }
  const src = slotRows(source);
  for (const row of src.rows) {
    const root = src.ownerOf.get(row.chunk) ?? (isRootTable(row.table) ? row.chunk : -1);
    const foreign = root < 0 || !hasOwnOrigin(source, root);
    const covered = new Set(Object.values(row.at));
    if (row.args.some((token, k) => !covered.has(k) && !isEmpty(token))) return false;
    const twinKey = src.keyOf.get(row.chunk);
    const twin = twinKey === undefined ? undefined : twins.get(twinKey);
    for (const slot of row.table.slots) {
      const value = valueOf(row, slot.key);
      if (value === '$') continue;
      const soort = foreign ? slot.soortVreemd ?? slot.soort : slot.soort;
      if (soort === 'verwijzing' || soort === 'afgeleid') continue;
      if (soort === 'constant') {
        if (slot.bronverwijzing || !constants.get(`${row.table.naam}.${slot.key}`)?.has(value)) return false;
      } else if (foreign && (twin === undefined || valueOf(twin, slot.key) !== value)) {
        return false;
      }
    }
  }
  return true;
}

async function scanSource(
  source: Pick<TargetSource, 'next' | 'seek'>,
  push: (chunk: Uint8Array | null) => TargetScanStep | Promise<TargetScanStep>,
  classify: (bytes: Uint8Array) => Promise<ForeignScanOutcome> | ForeignScanOutcome,
  ownBomVersion: OwnBomVersion | null | undefined,
): Promise<TargetForeignScan> {
  const tracked = trackTargetSource(source);
  let whole: Promise<Uint8Array | null> | undefined;
  const read = () => (whole ??= readWholeTarget(tracked));
  const model = await settleTargetScan(await driveTargetScan(tracked, push), read);
  if (model !== 'no-model') return model;
  const all = await read();
  const bytes = planningBytes(all, !!all && utf8BomLength(all) > 0 && await isOwnBomVersion(all, ownBomVersion));
  return bytes === 'unreadable' ? bytes : targetOf(await classify(bytes));
}

const NO_BYTES: Pick<TargetSource, 'next' | 'seek'> = { next: async () => null, seek: async () => {} };

function startingWith(first: Uint8Array, source: TargetSource): Pick<TargetSource, 'next' | 'seek'> {
  let pending: Uint8Array | null = first;
  return {
    next: () => {
      const chunk = pending;
      pending = null;
      return chunk ? Promise.resolve(chunk) : source.next();
    },
    seek: (offset) => {
      pending = null;
      return source.seek(offset);
    },
  };
}

export async function scanForeignTargetSource(source: TargetSource, opts: TargetScanOptions = {}): Promise<TargetForeignScan> {
  try {
    let first = await source.next();
    while (first !== null && first.length === 0) first = await source.next();
    if (first === null) return await scanSource(NO_BYTES, targetScanPush(), scanForeign, opts.ownBomVersion);
    const content = startingWith(first, source);
    let read = false;
    const tracked = { next: () => { read = true; return content.next(); }, seek: (n: number) => content.seek(n) };
    const onMain = async () => {
      if (read) await content.seek(0);
      return scanSource(content, targetScanPush(), scanForeign, opts.ownBomVersion);
    };
    try {
      return await withScanWorker(opts, session => scanSource(tracked, session.step, session.outcome, opts.ownBomVersion), onMain);
    } catch (error) {
      if (!(error instanceof ForeignScanFailure)) throw error;
      return await onMain();
    }
  } finally { await source.close?.(); }
}

export function scanForeignTargetBytesAsync(bytes: Uint8Array, opts: ForeignScanRunOptions = {}): Promise<TargetForeignScan> {
  let at: number | null = 0;
  return scanForeignTargetSource({
    next: async () => {
      if (at === null) return null;
      const chunk = bytes.subarray(at);
      at = null;
      return chunk;
    },
    seek: async (offset) => { at = offset; },
  }, opts);
}

export async function scanForeignTargetBlob(blob: Blob, opts: TargetScanOptions = {}): Promise<TargetForeignScan> {
  if (blob.size > IFC_FOREIGN_SCAN_MAX_BYTES) return 'unreadable';
  if (blob.size === 0) return scanForeignTargetSource(NO_BYTES, opts);
  let reader = blob.stream().getReader();
  const cancel = async () => { try { await reader.cancel(); } catch { } };
  return scanForeignTargetSource({
    next: async () => { const r = await reader.read(); return r.done ? null : r.value; },
    seek: async offset => { await cancel(); reader = blob.slice(offset).stream().getReader(); },
    close: cancel,
  }, opts);
}
