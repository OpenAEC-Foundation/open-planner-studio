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
export function recoverySourceDocument(id: string, payload: DocumentPayload): RecoverySourceDocument {
  const references = payload.ifcxReferences;
  const source = payload.ifcxSource;
  const retainedText = source?.mergedText ?? (source?.own ? undefined : source?.text);
  const copyRequired = !isTauri() && (!!payload.siteFileId || !payload.foreignSourceMark?.handle);
  const model = references && ifcxModelSession(references)?.ref;
  const targetRecentId = references && payload.fileHandle && recentIdForHandle(payload.fileHandle);
  const targetHandle = !isTauri() && !payload.siteFileId && payload.fileFormat === 'ifcx' && payload.knownTargetFingerprint && payload.fileHandle;
  return {
    id,
    source: (payload.ifcSource ? !payload.ifcSource.foreign : payload.knownTargetFingerprint?.plainStep === true)
      && payload.foreignSourceMark?.sourceMissing === undefined ? { ...payload, foreignSourceMark: null } : payload,
    ...recoverySaveTarget(payload),
    ...recoveryIfcSourceFields(payload, saveTargetRef(payload), pendingIfcSourceSha256(id)),
    ...(payload.ifcSource?.foreign && !payload.foreignSourceMark?.sourceMissing
      && (copyRequired || sourceCopyRequested({ documentId: id, sha256: payload.ifcSource.sha256 })) ? { sourceCopy: {
        bytes: payload.ifcSource.bytes, siteFileId: payload.siteFileId, siteFileVersion: payload.siteFileVersion,
        ...(copyRequired ? {} : { optional: true as const }),
      } } : {}),
    foreignSource: foreignSourceTargetOf(payload.foreignSourceMark),
    isDirty: payload.isDirty, datesAsRecorded: payload.datesAsRecorded,
    ...(payload.fileFormat === 'ifcx' || references ? { ifcx: {
      known: payload.knownTargetFingerprint,
      ...(source?.utf8Bom || (!source && payload.recoveredIfcxBom) ? { utf8Bom: true as const } : {}),
      ...(retainedText && { retainedText }),
      ...(source && (!source.own || source.mergedText) ? { lossless: true as const } : {}),
      ...(source?.mergedText && source.written ? { mergeBase: { text: source.text, written: source.written } } : {}),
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
  const linked = documents.filter(doc => doc.ifcx && (doc.filePath || doc.siteFileId || doc.ifcx.references || doc.ifcx.targetHandle || doc.ifcx.retainedText));
  if (!linked.length) return true;
  const open = new Map(current.getOpenDocumentPayloads().map(doc => [doc.id, doc.payload]));
  return linked.every(doc => {
    const payload = open.get(doc.id);
    if (!payload || !doc.ifcx) return false;
    const target = recoverySaveTarget(payload);
    return !!payload.ifcxReferences === !!doc.ifcx.references && target.filePath === doc.filePath
      && ifcxSaveRevisionOf(before, doc.id) === ifcxSaveRevisionOf(current, doc.id)
      && (doc.ifcx.targetHandle ? payload.fileHandle === doc.ifcx.targetHandle
        : !doc.ifcx.references || !payload.fileHandle || recentIdForHandle(payload.fileHandle) === doc.ifcx.targetRecentId)
      && payload.knownTargetFingerprint === doc.ifcx.known && target.siteFileId === (doc.siteFileId ?? null)
      && target.siteFileVersion === (doc.siteFileVersion ?? null);
  });
}
