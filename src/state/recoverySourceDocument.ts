import { isTauri } from '@/utils/platform';
import type { DocumentPayload } from './documentContract';
import type { AppState } from './appStoreFactory';
import { ifcxSaveRevisionOf } from './documentSaveState';
import { recoverySaveTarget } from './ifcForeignGuard';
import { recoveryIfcSourceFields } from '@/services/recovery/recoveryIfcSource';
import { pendingIfcSourceSha256 } from '@/services/recovery/recoveryPendingSource';
import { sourceCopyRequested } from '@/services/recovery/recoverySourceCopyRequests';
import { foreignSourceTargetOf } from '@/services/ifc/foreign/foreignSourceMark';
import type { RecoverySourceDocument } from '@/services/recovery/recoveryDelta';
import { ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { storeIfcxReferences } from '@/services/recovery/recoveryIfcx';
import { recentIdForHandle } from '@/services/fileAccess/recentFiles';
import { saveTargetRef } from '@/services/fileAccess';

/** De momentopname voor de hook: actuele bronmetadata, nooit een hash uit de serialisatiecache. */
export function recoverySourceDocument(id: string, payload: DocumentPayload, enabled: boolean): RecoverySourceDocument {
  const references = payload.ifcxReferences;
  const copyRequired = !isTauri() && (!!payload.siteFileId || !payload.foreignSourceMark?.handle);
  const model = references && ifcxModelSession(references)?.ref;
  const targetRecentId = references && payload.fileHandle && recentIdForHandle(payload.fileHandle);
  const targetHandle = !isTauri() && !payload.siteFileId && payload.fileFormat === 'ifcx' && payload.knownTargetFingerprint && payload.fileHandle;
  return {
    id,
    // Een inmiddels gewone planning (bijvoorbeeld een opgeslagen backup) heeft geen modelbron
    // meer nodig. Expliciet sourceMissing: false bewaart juist de doelbescherming van 9e;
    // oude manifesten/flag uit houden hun bestaande bron-ontbreekt-gedrag.
    source: enabled && (payload.ifcSource ? !payload.ifcSource.foreign : payload.knownTargetFingerprint?.plainStep === true)
      && payload.foreignSourceMark?.sourceMissing === undefined ? { ...payload, foreignSourceMark: null } : payload,
    ...recoverySaveTarget(payload),
    ...recoveryIfcSourceFields(payload, saveTargetRef(payload), enabled, pendingIfcSourceSha256(id)),
    ...(enabled && payload.ifcSource?.foreign && !payload.foreignSourceMark?.sourceMissing
      && (copyRequired || sourceCopyRequested({ documentId: id, sha256: payload.ifcSource.sha256 })) ? { sourceCopy: {
        bytes: payload.ifcSource.bytes, siteFileId: payload.siteFileId, siteFileVersion: payload.siteFileVersion,
        ...(copyRequired ? {} : { optional: true as const }),
      } } : {}),
    foreignSource: foreignSourceTargetOf(payload.foreignSourceMark),
    isDirty: payload.isDirty, datesAsRecorded: payload.datesAsRecorded,
    ...(payload.fileFormat === 'ifcx' || references ? { ifcx: {
      known: payload.knownTargetFingerprint,
      ...(references && payload.fileFormat !== 'ifcx' ? { format: payload.fileFormat } : {}),
      ...(references ? { references: storeIfcxReferences(references) } : {}),
      ...(targetRecentId ? { targetRecentId } : {}),
      ...(targetHandle ? { targetHandle } : {}),
      ...(model?.kind === 'handle' ? { modelHandle: model.handle } : {}),
      ...(model && model.kind !== 'handle' ? { modelLocation: model } : {}),
    } } : {}),
  };
}

export function unchangedIfcxSaveTargets(
  documents: readonly RecoverySourceDocument[], before: Pick<AppState, 'documents'>,
  current: Pick<AppState, 'documents' | 'getOpenDocumentPayloads'>,
): boolean {
  const linked = documents.filter(doc => doc.ifcx?.references || doc.ifcx?.targetHandle);
  if (!linked.length) return true;
  const open = new Map(current.getOpenDocumentPayloads().map(doc => [doc.id, doc.payload]));
  return linked.every(doc => {
    const payload = open.get(doc.id);
    return payload && !!payload.ifcxReferences === !!doc.ifcx?.references && payload.filePath === doc.filePath
      && ifcxSaveRevisionOf(before, doc.id) === ifcxSaveRevisionOf(current, doc.id)
      && (doc.ifcx?.targetHandle ? payload.fileHandle === doc.ifcx.targetHandle
        : !payload.fileHandle || recentIdForHandle(payload.fileHandle) === doc.ifcx?.targetRecentId)
      && payload.knownTargetFingerprint === doc.ifcx?.known && payload.siteFileId === (doc.siteFileId ?? null)
      && payload.siteFileVersion === (doc.siteFileVersion ?? null);
  });
}
