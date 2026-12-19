import type { FileRef } from '@/services/fileAccess/fileRef';
import type { FileData } from '@/services/fileAccess/fileAccessTypes';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { isTauri } from '@/utils/platform';
import { isIfcxName } from '@/utils/filePath';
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

registerSaveMarks({
  after: (documentId, capture) => (marks.get(documentId) ?? [])
    .filter(mark => capture === null || mark.capture > capture).map(mark => mark.saved),
  published: (rows, round) => {
    for (const [documentId, list] of marks) {
      const capture = rows.has(documentId) ? rows.get(documentId)! : round;
      const kept = capture === null ? list : list.filter(mark => mark.capture > capture);
      if (kept.length > 0) marks.set(documentId, kept);
      else marks.delete(documentId);
    }
  },
});

export async function inRecoveryRound<T>(run: (capture: number) => Promise<T>): Promise<T> {
  openRounds++;
  try {
    return await run(captureRecoveryState());
  } finally {
    openRounds--;
  }
}

export function savesBeforeCapture(capture: number, documentIds: Iterable<string>): boolean {
  for (const id of documentIds) if (marks.get(id)?.some(mark => mark.capture <= capture)) return true;
  return false;
}

export async function markSaveBeforePlacement(documentId: string, capture: number, ref: FileRef, data: FileData): Promise<void> {
  if (openRounds === 0 && !recoveryNamesDocument(documentId)) return;
  const target = ref.kind === 'path' && isTauri() ? { path: ref.path }
    : ref.kind === 'handle' && !isTauri() && isIfcxName(ref.handle.name) ? { path: ref.handle.name, handle: ref.handle } : null;
  if (!target) return;
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const saved = { ...target, sha256: await precomputeSha256(bytes), byteLength: bytes.byteLength };
  marks.set(documentId, [...marks.get(documentId) ?? [], { capture, saved }]);
  try {
    await recordSavedAfter(documentId);
  } catch (error) {
    console.warn('Crashherstel: de komende opslag staat niet in het herstelmanifest.', documentId, error);
  }
}
