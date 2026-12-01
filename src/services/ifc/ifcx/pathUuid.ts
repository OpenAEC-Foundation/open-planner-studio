import { isRecord } from '@/utils/guards';
import { replacementTaskGlobalId } from '../ifcWriter';
import type { IfcPlanningRepair } from '../planningRepairs';
import { globalIdOfPath, isUuidPath, pathOfGlobalId, uuidOfHex, uuidToCompactGlobalId } from './identityPath';
import { ATTRIBUTE } from './profile';

const OPS_NAME_UUID_NAMESPACE = 'fd4e93a2-de83-56ee-929c-defaa450b626';

function sha1(bytes: Uint8Array): Uint8Array {
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = (x << 1) | (x >>> 31);
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999]
        : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
          : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
            : [b ^ c ^ d, 0xca62c1d6];
      const next = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = next;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => outView.setUint32(i * 4, h));
  return out;
}

function nameBasedUuid(name: string): string {
  const space = OPS_NAME_UUID_NAMESPACE.replace(/-/g, '');
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(16 + nameBytes.length);
  for (let i = 0; i < 16; i++) input[i] = parseInt(space.slice(i * 2, i * 2 + 2), 16);
  input.set(nameBytes, 16);
  const hash = sha1(input);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return uuidOfHex(hex);
}

export function uuidOfSourcePath(path: string): string {
  const bare = (path.startsWith('/') ? path.slice(1) : path).toLowerCase();
  return isUuidPath(bare) ? bare : nameBasedUuid(path);
}

export function uniquePathGlobalId(path: string, kind: string, used: Set<string>, original = uuidToCompactGlobalId(uuidOfSourcePath(path))): string {
  let guid = original;
  for (let n = 2; used.has(guid); n++) guid = uuidToCompactGlobalId(uuidOfSourcePath(`${path}#${kind}-dup-${n}`));
  used.add(guid);
  return guid;
}

export function sourcePathGlobalId(path: string): string {
  return globalIdOfPath(path) ?? uuidToCompactGlobalId(uuidOfSourcePath(path));
}

function taskAt(entry: Record<string, unknown>, path: string): { id: string; name: string } | undefined {
  const attributes = entry.attributes;
  if (!isRecord(attributes) || !isRecord(attributes[ATTRIBUTE.activity])) return;
  const own = attributes[ATTRIBUTE.opsTask];
  if (!isRecord(own)) return;
  const id = own.id ?? path;
  if (typeof id !== 'string' || !id) return;
  return { id, name: typeof own.name === 'string' && own.name ? own.name : id };
}

export function hasCompetingTaskPath(path: string, previous: ReadonlyMap<string, unknown>, attributes: Record<string, unknown>): boolean {
  const first = previous.get(ATTRIBUTE.opsTask);
  const later = attributes[ATTRIBUTE.opsTask];
  return previous.has(ATTRIBUTE.activity) && isRecord(first) && isRecord(later) && isRecord(attributes[ATTRIBUTE.activity])
    && (first.id ?? path) !== (later.id ?? path);
}

export function repairDuplicateTaskPaths(data: readonly unknown[], projectGlobalId?: string) {
  const firstAt = new Map<string, number>();
  const repeatedIds = new Map<string, Set<string>>();
  const duplicates: { index: number; entry: Record<string, unknown>; path: string; name: string; occurrence: number }[] = [];
  for (let index = 0; index < data.length; index++) {
    const entry = data[index];
    if (!isRecord(entry) || typeof entry.path !== 'string' || !entry.path) continue;
    const path = entry.path;
    const first = firstAt.get(path);
    if (first === undefined) {
      firstAt.set(path, index);
      continue;
    }
    const firstTask = taskAt(data[first] as Record<string, unknown>, path);
    const laterTask = taskAt(entry, path);
    if (!firstTask || !laterTask || laterTask.id === firstTask.id) continue;
    let taskIds = repeatedIds.get(path);
    if (!taskIds) repeatedIds.set(path, taskIds = new Set([firstTask.id]));
    if (taskIds.has(laterTask.id)) continue;
    taskIds.add(laterTask.id);
    duplicates.push({ index, entry, path, name: laterTask.name, occurrence: taskIds.size });
  }
  if (!duplicates.length) return;
  const originalPaths = new Map<string, string>();
  const repairs: IfcPlanningRepair[] = [];
  const used = new Set(Array.from(firstAt.keys(), sourcePathGlobalId));
  if (projectGlobalId) used.add(projectGlobalId);
  const restored = [...data];
  for (const duplicate of duplicates) {
    const from = sourcePathGlobalId(duplicate.path);
    const to = replacementTaskGlobalId(from, duplicate.occurrence, used);
    const path = pathOfGlobalId(to);
    originalPaths.set(path, duplicate.path);
    restored[duplicate.index] = { ...duplicate.entry, path };
    repairs.push({ kind: 'globalId', task: duplicate.name, from, to });
  }
  return { data: restored, originalPaths, repairs };
}
