import type { IFCSaveSource } from '@/state/ifcSaveInput';
import { recoverySnapshotInput, serializeRecoverySnapshot, writeRecoverySnapshot, type RecoverySnapshot } from './recoverySnapshotInput';
import { tryCommitRecovery } from './recoveryCommit';
import { closedDuringRecoveryHandoff, saveRecovery, UnconfirmedRecoveryCommit } from './recoveryStore';
import type { RecoveryDeltaTracker, RecoverySourceDocument } from './recoveryDelta';
import { confirmRecordedPending } from './recoveryPendingSource';
import { inRecoveryRound, savesBeforeCapture } from './recoverySaveMarks';

export { serializeRecoverySnapshot };

export async function runRecoveryTick(
  tracker: RecoveryDeltaTracker,
  activeDocumentId: string | null,
  documents: readonly RecoverySourceDocument[],
  serialize: (source: IFCSaveSource, identities: boolean, stop?: AbortSignal) => Promise<string | RecoverySnapshot> =
    async (source, identities) => writeRecoverySnapshot(recoverySnapshotInput(source, identities)),
  enabled: () => boolean = () => true,
  onSourceCopyFailure?: (documentId: string) => void,
): Promise<boolean> {
  return inRecoveryRound(captured => tracker.runExclusive(async () => {
    const retained = documents.filter(document => !document.source.ifcxReferences || document.ifcx?.references);
    const active = activeDocumentId && documents.some(doc => doc.id === activeDocumentId && doc.source.ifcxReferences && !doc.ifcx?.references)
      ? retained[0]?.id ?? null : activeDocumentId;
    try {
      if (!enabled()) return false;
      const save = await tracker.prepareAsync(active, retained, serialize,
        () => closedDuringRecoveryHandoff(documents) || savesBeforeCapture(captured, retained.map(document => document.id)));
      if (!save || !enabled()) return false;
      const written = await saveRecovery({ ...save, captured, openDocumentIds: new Set(documents.map(document => document.id)), onSourceCopyFailure }, tryCommitRecovery);
      tracker.commit(active, retained, written);
      return true;
    } catch (error) {
      if (error instanceof UnconfirmedRecoveryCommit) tracker.requireFullWrite();
      throw error;
    } finally {
      confirmRecordedPending(id => tracker.recordedPendingSha256(id));
    }
  }));
}
