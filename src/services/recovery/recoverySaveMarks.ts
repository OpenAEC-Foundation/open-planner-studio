import type { FileRef } from '@/services/fileAccess/fileRef';
import type { FileData } from '@/services/fileAccess/fileAccessTypes';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { isTauri } from '@/utils/platform';
import type { RecoverySavedAfter } from './recoverySavedAfter';
import { recordSavedAfter, recoveryNamesDocument, registerSaveMarks } from './recoveryStore';

interface SaveMark {
  readonly capture: number;
  readonly saved: RecoverySavedAfter;
}

let sequence = 0;
let openRounds = 0;
const marks = new Map<string, SaveMark[]>();

export function captureRecoveryState(): number {
  return ++sequence;
}

function savedAfterCapture(documentId: string, capture: number | null): RecoverySavedAfter[] {
  const list = marks.get(documentId);
  if (!list) return [];
  if (capture === null) return list.map(mark => mark.saved);
  const later = list.filter(mark => mark.capture > capture);
  if (later.length > 0) marks.set(documentId, later);
  else marks.delete(documentId);
  return later.map(mark => mark.saved);
}

registerSaveMarks(savedAfterCapture);

export async function inRecoveryRound<T>(run: (capture: number) => Promise<T>): Promise<T> {
  openRounds++;
  try {
    return await run(captureRecoveryState());
  } finally {
    openRounds--;
  }
}

export function savesBeforeCapture(capture: number): boolean {
  for (const list of marks.values()) if (list.some(mark => mark.capture <= capture)) return true;
  return false;
}

export async function markSaveBeforePlacement(documentId: string, capture: number, ref: FileRef, data: FileData): Promise<void> {
  if (!isTauri() || ref.kind !== 'path' || (openRounds === 0 && !recoveryNamesDocument(documentId))) return;
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const saved = { path: ref.path, sha256: await precomputeSha256(bytes), byteLength: bytes.byteLength };
  marks.set(documentId, [...marks.get(documentId) ?? [], { capture, saved }]);
  try {
    await recordSavedAfter(documentId);
  } catch (error) {
    console.warn('Crashherstel: de komende opslag staat niet in het herstelmanifest.', documentId, error);
  }
}
