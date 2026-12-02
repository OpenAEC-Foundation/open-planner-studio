import { precomputeSha256 } from '@/services/xerSourceArchive';
import { OPS_APP_VERSION } from '../ifcPsets';
import type { PreparedIfcWrite } from './ifcSource';
import type { RenameIndex } from './mergeTaskNameVerification';
import type { StepIndex } from './stepScanner';

const VERSION = `${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'test'}-${OPS_APP_VERSION}-1`;
const TAG = 'OPS-PLANNING-PROOF';
const terminal = /END-ISO-10303-21;[\t\r\n ]*$/i;
const stamp = /\/\*OPS-PLANNING-PROOF ([A-Za-z0-9._-]+) ([0-9a-f]{64}) ([0-9a-f]{64}) ([0-9a-f]{64}) ([0-9a-f]{64})\*\/\r?\n$/;
const decode = new TextDecoder();
const encode = new TextEncoder();

interface OwnedBlock {
  readonly start: number;
  readonly end: number;
  readonly tail: number;
}

function footer(bytes: Uint8Array, from: number) {
  if (bytes.length - from > 1024) return undefined;
  const text = decode.decode(bytes.subarray(from));
  const last = terminal.exec(text);
  if (!last || !/^[\t\r\n ]*ENDSEC;[\t\r\n ]/i.test(text)) return undefined;
  const before = text.slice(0, last.index);
  const claim = stamp.exec(before);
  if (!/^[\t\r\n ]*ENDSEC;[\t\r\n ]+$/i.test(claim ? before.slice(0, claim.index) : before)) return undefined;
  const offset = from + (claim?.index ?? last.index);
  return { offset, terminal: from + last.index, claim };
}

async function blockDigests(bytes: Uint8Array, block: OwnedBlock, mark: NonNullable<ReturnType<typeof footer>>) {
  const tail = new Uint8Array(mark.offset - block.tail + bytes.length - mark.terminal);
  tail.set(bytes.subarray(block.tail, mark.offset));
  tail.set(bytes.subarray(mark.terminal), mark.offset - block.tail);
  return Promise.all([
    precomputeSha256(bytes.subarray(block.start, block.end)),
    precomputeSha256(bytes.subarray(0, block.start)),
    precomputeSha256(bytes.subarray(block.end, block.tail)),
    precomputeSha256(tail),
  ]);
}

export function stampedOwnedBlock(index: StepIndex, classes: Uint8Array): OwnedBlock | undefined {
  const first = classes.indexOf(1), last = classes.lastIndexOf(1);
  if (first < 0 || last >= index.count - 1) return undefined;
  for (let part = first; part <= last; part++) if (classes[part] !== 1 || !index.isEntity(part)) return undefined;
  return { start: index.entityStart(first), end: index.end(last), tail: index.start(index.count - 1) };
}

export async function matchesOwnedPlanningStamp(bytes: Uint8Array, block: OwnedBlock): Promise<boolean> {
  const mark = footer(bytes, block.tail);
  if (!mark?.claim || mark.claim[1] !== VERSION) return false;
  const digests = await blockDigests(bytes, block, mark);
  return digests.every((digest, ordinal) => mark.claim![ordinal + 2] === digest);
}

export async function stampVerifiedPlanning(written: { prepared: PreparedIfcWrite; index: RenameIndex }): Promise<typeof written> {
  const { prepared, index } = written;
  const { source } = prepared;
  const layout = index.taskStructure;
  if (!layout?.independentPrefix || layout.lineOffset !== undefined || index.data.danglingRefCount) return written;
  const block = { start: index.data.entStart[layout.first], end: index.data.end[layout.foreignAt - 1], tail: index.data.start[index.data.start.length - 1] };
  const mark = footer(prepared.bytes, block.tail);
  if (!mark) return written;
  const digests = await blockDigests(prepared.bytes, block, mark);
  const text = `/*${TAG} ${VERSION} ${digests.join(' ')}*/${source.lineEnding}`;
  if (text === mark.claim?.[0]) return written;
  const token = encode.encode(text);
  const old = prepared.bytes;
  const bytes = new Uint8Array(mark.offset + token.length + old.length - mark.terminal);
  bytes.set(old.subarray(0, mark.offset));
  bytes.set(token, mark.offset);
  bytes.set(old.subarray(mark.terminal), mark.offset + token.length);
  const sha256 = await precomputeSha256(bytes);
  const chunkStarts = source.chunkStarts.slice();
  chunkStarts[chunkStarts.length - 1] = bytes.length;
  const end = index.data.end.slice();
  end[end.length - 1] = bytes.length;
  const renameProof = source.renameProof && { ...source.renameProof, sha256 };
  return { prepared: { ...prepared, bytes, sha256, source: { ...source, bytes, sha256, chunkStarts, renameProof } },
    index: { ...index, data: { ...index.data, end } } };
}
