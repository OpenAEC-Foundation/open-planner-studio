import { precomputeSha256 } from '@/services/xerSourceArchive';
import { OPS_APP_VERSION } from '../ifcPsets';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { appendIfcBytes } from './ifcAppendBytes';
import type { FirstPlanningTail, RetainedRawAppend } from './mergeWriter';
import type { IfcAppendBytes } from './ifcAppendBytes';
import type { MixedPlanningProof } from './mixedPlanningProof';
import type { RenameIndex } from './mergeTaskNameVerification';
import type { StepIndex } from './stepScanner';

const VERSION = `${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'test'}-${OPS_APP_VERSION}-1`;
const TAG = 'OPS-PLANNING-PROOF';
const terminal = /END-ISO-10303-21;[\t\r\n ]*$/i;
const stamp = /\/\*OPS-PLANNING-PROOF ([A-Za-z0-9._-]+) ([0-9a-f]{64}) ([0-9a-f]{64}) ([0-9a-f]{64}) ([0-9a-f]{64})(?: ([0-9a-f]{64}))?\*\/\r?\n$/;
const decode = new TextDecoder();
const encode = new TextEncoder();

interface OwnedBlock {
  readonly start: number;
  readonly end: number;
  readonly tail: number;
}

type StampDigests = readonly [owned: string, prefix: string, suffix: string, footer: string];
export interface PlanningStampReceipt {
  readonly block: OwnedBlock;
  readonly digests: StampDigests;
  readonly text: string;
  readonly mixed?: string;
}
const checkedStamps = new WeakMap<Uint8Array, PlanningStampReceipt>();

export function withSourceReceipt(index: RenameIndex, { bytes, sha256, schemaName }: IfcSource): RenameIndex {
  const receipt = checkedStamps.get(bytes);
  return { ...index, stampReceipt: receipt, sourceVersion: { sha256, schemaName, byteLength: bytes.byteLength } };
}

export function reusePlanningStampReceipt(bytes: Uint8Array, receipt: PlanningStampReceipt | undefined): void {
  if (receipt && footer(bytes, receipt.block.tail)?.claim?.[0] === receipt.text) checkedStamps.set(bytes, receipt);
}

export const hasCheckedPlanningStamp = (bytes: Uint8Array): boolean => checkedStamps.has(bytes);
export const carriesPlanningStamp = (bytes: Uint8Array): boolean => decode.decode(bytes.subarray(-1024)).includes(`/*${TAG} `);

function footer(bytes: Uint8Array, from: number) {
  if (bytes.length - from > 1024) return undefined;
  const text = decode.decode(bytes.subarray(from));
  if (text.length !== bytes.length - from) return undefined;
  const last = terminal.exec(text);
  if (!last || !/^[\t\r\n ]*ENDSEC;[\t\r\n ]/i.test(text)) return undefined;
  const before = text.slice(0, last.index);
  const claim = stamp.exec(before);
  if (!/^[\t\r\n ]*ENDSEC;[\t\r\n ]+$/i.test(claim ? before.slice(0, claim.index) : before)) return undefined;
  const offset = from + (claim?.index ?? last.index);
  return { offset, terminal: from + last.index, claim };
}

export function hasUnstampedPlanningFooter(bytes: Uint8Array, from: number): boolean {
  const mark = footer(bytes, from);
  return mark !== undefined && mark.claim === null;
}

async function blockDigests(bytes: Uint8Array, block: OwnedBlock, mark: NonNullable<ReturnType<typeof footer>>, prefix?: string): Promise<StampDigests> {
  const tail = new Uint8Array(mark.offset - block.tail + bytes.length - mark.terminal);
  tail.set(bytes.subarray(block.tail, mark.offset));
  tail.set(bytes.subarray(mark.terminal), mark.offset - block.tail);
  return Promise.all([
    precomputeSha256(bytes.subarray(block.start, block.end)),
    prefix ?? precomputeSha256(bytes.subarray(0, block.start)),
    precomputeSha256(bytes.subarray(block.end, block.tail)),
    precomputeSha256(tail),
  ]);
}

export function ownedPlanningLayout(index: StepIndex, classes: Uint8Array, retainedCount?: number) {
  const first = classes.indexOf(1, retainedCount === undefined ? 0 : retainedCount - 1), last = classes.lastIndexOf(1);
  if (first < 0 || last >= index.count - 1) return undefined;
  let interrupted = false;
  for (let part = first; part <= last; part++) {
    if (!index.isEntity(part)) return undefined;
    if (classes[part] !== 1) interrupted = true;
    else if (interrupted && index.type(part) !== 'IFCRELASSIGNSTOPROCESS') return undefined;
  }
  return { first, foreignAt: last + 1, ...(interrupted ? { interrupted: true as const } : {}) };
}

export function stampedOwnedBlock(index: StepIndex, classes: Uint8Array): OwnedBlock | undefined {
  const layout = ownedPlanningLayout(index, classes);
  if (!layout) return undefined;
  const { first, foreignAt } = layout;
  return { start: index.entityStart(first), end: index.end(foreignAt - 1), tail: index.start(index.count - 1) };
}

export async function matchesOwnedPlanningStamp(bytes: Uint8Array, block: OwnedBlock): Promise<boolean> {
  const mark = footer(bytes, block.tail);
  if (!mark?.claim || mark.claim[1] !== VERSION) return false;
  const digests = await blockDigests(bytes, block, mark);
  if (!digests.every((digest, ordinal) => mark.claim![ordinal + 2] === digest)) return false;
  checkedStamps.set(bytes, { block, digests, text: mark.claim[0], mixed: mark.claim[6] });
  return true;
}

async function ownershipDigest(proof: MixedPlanningProof | undefined): Promise<string | undefined> {
  if (!proof) return undefined;
  const slots = [...proof.slots].sort(([a], [b]) => a - b).map(([id, row]) =>
    [id, row.entity, [...row.slots].map(([arg, token]) => [arg, token.stored])]);
  const lists = [...proof.lists].sort(([a], [b]) => a - b).map(([id, list]) => [id, list.arg, list.tokens]);
  const members = [...proof.members].sort(([a], [b]) => Number(a) - Number(b)).map(([id, bindings]) =>
    [id, [...bindings].sort()]);
  const foreignOnlySets = [...proof.foreignOnlySets].sort(([a], [b]) => a - b);
  const controls = [...proof.copiedScheduleControls].sort(([a], [b]) => a - b);
  const calendarControls = [...proof.copiedCalendarControls].sort(([a], [b]) => a - b);
  return precomputeSha256(encode.encode(JSON.stringify([slots, lists, members, ...(foreignOnlySets.length ? [foreignOnlySets] : []),
    ...(controls.length ? [{ controls }] : []), ...(calendarControls.length ? [{ calendarControls }] : [])])));
}

export async function matchesStampedMixedOwnership(bytes: Uint8Array, proof: MixedPlanningProof | undefined): Promise<boolean> {
  const checked = checkedStamps.get(bytes);
  return checked !== undefined && checked.mixed === await ownershipDigest(proof);
}

export async function restampCopiedPlanning(source: Uint8Array, candidate: Uint8Array, block: OwnedBlock): Promise<void> {
  const cached = checkedStamps.get(source);
  if (!cached || block.start !== cached.block.start || block.end <= block.start || block.end > block.tail
    || candidate.length - block.end !== source.length - cached.block.end
    || candidate.length - block.tail !== source.length - cached.block.tail) return;
  const mark = footer(candidate, block.tail);
  if (mark?.claim?.[0] !== cached.text) return;
  const owned = await precomputeSha256(candidate.subarray(block.start, block.end));
  const text = cached.text.replace(cached.digests[0], owned);
  candidate.set(encode.encode(text), mark.offset);
  checkedStamps.set(candidate, { block, digests: [owned, cached.digests[1], cached.digests[2], cached.digests[3]], text, mixed: cached.mixed });
}

async function sealOwnedBlock(old: Uint8Array, block: OwnedBlock, lineEnding: string,
  retained?: { offset: number; plan: RetainedRawAppend; checksum?: IfcAppendBytes['checksum'] }, mixed?: string) {
  const offset = retained?.offset ?? 0;
  const localBlock = { start: block.start - offset, end: block.end - offset, tail: block.tail - offset };
  const mark = footer(old, localBlock.tail);
  if (!mark) return undefined;
  const digests = await blockDigests(old, localBlock, mark, retained?.plan.stampPrefix);
  const text = `/*${TAG} ${VERSION} ${digests.join(' ')}${mixed === undefined ? '' : ' ' + mixed}*/${lineEnding}`;
  const registerStamp = (complete: Uint8Array) => { checkedStamps.set(complete, { block, digests, text, mixed }); };
  if (text === mark.claim?.[0]) return { bytes: old, registerStamp, sha256: undefined };
  const token = encode.encode(text);
  const bytes = new Uint8Array(mark.offset + token.length + old.length - mark.terminal);
  bytes.set(old.subarray(0, mark.offset));
  bytes.set(token, mark.offset);
  bytes.set(old.subarray(mark.terminal), mark.offset + token.length);
  const checksum = retained?.checksum;
  const sha256 = checksum && checksum.at <= mark.offset ? checksum.checkpoint.digest(bytes.subarray(checksum.at))
    : retained ? retained.plan.digest.digest(bytes) : await precomputeSha256(bytes);
  return { bytes, sha256, registerStamp };
}

export function sealFirstPlanningTail(tail: FirstPlanningTail) {
  const { index, retained, prefixLength, bytes } = tail;
  const first = retained.claims.index.count - 1, end = index.count - 1;
  const block = { start: index.entityStart(first), end: index.end(end - 1), tail: index.start(end) };
  return sealOwnedBlock(bytes, block, index.lineEnding, { offset: prefixLength, plan: retained, checksum: tail.checksum });
}

export async function stampVerifiedPlanning(written: { prepared: PreparedIfcWrite; index: RenameIndex },
  retained?: RetainedRawAppend, suffixIndex?: StepIndex): Promise<typeof written> {
  const { prepared, index } = written;
  const { source } = prepared;
  const layout = index.taskStructure;
  if (!layout || layout.lineOffset !== undefined || (suffixIndex?.danglingRefCount ?? index.data.danglingRefCount)) return written;
  const block = suffixIndex
    ? { start: suffixIndex.entityStart(layout.first), end: suffixIndex.end(layout.foreignAt - 1), tail: suffixIndex.start(suffixIndex.count - 1) }
    : { start: index.data.entStart[layout.first], end: index.data.end[layout.foreignAt - 1], tail: index.data.start[index.data.start.length - 1] };
  const append = retained && prepared.appended && block.start === prepared.appended.prefixLength + source.lineEnding.length
    ? prepared.appended : undefined;
  const old = append?.suffix ?? prepared.bytes;
  const offset = append?.prefixLength ?? 0;
  const cached = checkedStamps.get(old);
  if (cached?.block.start === block.start && cached.block.end === block.end && cached.block.tail === block.tail) return written;
  const mixed = await ownershipDigest(index.mixedPlanning);
  const stamped = await sealOwnedBlock(old, block, source.lineEnding, append && { offset, plan: retained!, checksum: append.checksum }, mixed);
  if (!stamped) return written;
  const { bytes, sha256, registerStamp } = stamped;
  if (!append) registerStamp(bytes);
  if (!sha256) return written;
  const length = offset + bytes.length;
  const chunkStarts = source.chunkStarts.slice();
  chunkStarts[chunkStarts.length - 1] = length;
  const renameProof = source.renameProof && { ...source.renameProof, sha256 };
  const base = append?.tailWrite ?? prepared;
  const sealed = { ...base, bytes, sha256, source: { ...base.source, bytes, sha256, chunkStarts, renameProof } };
  const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(index);
  descriptors.data = { configurable: true, enumerable: true, get() {
    const data = index.data;
    const end = data.end.slice();
    end[end.length - 1] = length;
    return { ...data, end };
  } };
  return { prepared: append ? appendIfcBytes(sealed, offset, append.model, source.opened!, registerStamp) : sealed,
    index: Object.defineProperties({} as RenameIndex, descriptors) };
}
