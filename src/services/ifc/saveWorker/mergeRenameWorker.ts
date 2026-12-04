import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import { mergeIdPlan, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { stampVerifiedPlanning } from '@/services/ifc/foreign/ownedPlanningStamp';
import { StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { Classification } from '@/services/ifc/foreign/classify';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcSaveResult, RenamePreparationMode, RenameWorkerSlot } from './ifcSaveProtocol';
import type { WorkerMirrors } from './writerInputMirror';

export async function prepareRenameSource(slot: RenameWorkerSlot, source: IfcSource, opened: NonNullable<IfcSource['opened']>,
  opening?: WorkerMirrors['opened'], mode?: RenamePreparationMode): Promise<boolean> {
  if (!opening && await precomputeSha256(source.bytes) !== source.sha256) return false;
  const { nativeRenameIndex, verifyNormalizedOwnedProjection, verifyStampedOwnedProjection } = await import('@/services/ifc/foreign/mergeNativeRename');
  if (!mode?.onlyGuarded) {
    const calendarId = opened.project.calendarId;
    if (opening) {
      const { index, classification } = opening;
      const stamped = await verifyStampedOwnedProjection(source, index, classification,
        () => mergeIdPlan(index, classification, source.stepIds, calendarId, source.bytes).plan).catch(() => undefined);
      if (stamped) return slot.retain({ ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } }, stamped);
    }
    const native = nativeRenameIndex(source, opening?.index, opening?.native);
    if (native) {
      const index = opening?.index ?? new StepIndex({ ...native.data, bytes: source.bytes });
      const { plan } = mergeIdPlan(index, { classes: source.classes, selection: native.selection }, source.stepIds, calendarId, source.bytes);
      return slot.retain({ ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } },
        { ...native, projectedIds: { stepIds: source.stepIds, calendarId, plan } });
    }
  }
  if (mode?.onlyWritten) return false;
  const { renameIndex } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
  let ready: RenameIndex | undefined;
  const prepared = await prepareIfcWrite(opened, source, undefined, undefined, {
    checkRename: true, prepareRenameBaseline: true, sourceScan: opening,
    verifiedRename: (out, index, classification) => {
      ready = normalizedMergeIndex(out, index, classification, verifyNormalizedOwnedProjection) ?? renameIndex(index, classification, out.literalCalendarIds);
    },
  });
  return !!ready && !!prepared.source.renameProof && !prepared.foreignChanges?.length && slot.retain(source, ready, prepared.source);
}

function normalizedMergeIndex(out: PreparedIfcWrite, index: StepIndex, classification: Classification,
  verify: typeof import('@/services/ifc/foreign/mergeNativeRename').verifyNormalizedOwnedProjection,
  projection?: import('@/services/ifc/foreign/mergeWriter').FirstPlanningProjection, writtenInput?: WriteIFCInput,
  storedOutput?: WriteIFCInput): RenameIndex | undefined {
  const { source } = out;
  const calendarId = source.opened?.project.calendarId;
  if (!calendarId) return undefined;
  try {
    return verify(source, index, classification,
      () => mergeIdPlan(index, classification, source.stepIds, calendarId, source.bytes, projection?.plan.firstId).plan, projection, writtenInput, storedOutput);
  } catch {
    return undefined;
  }
}

export async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>, slot: RenameWorkerSlot): Promise<IfcSaveResult> {
  const indexBuilders = !job.exportCopy && await Promise.all([
    job.keepRenameCandidate && import('@/services/ifc/foreign/mergeTaskNameVerification'),
    import('@/services/ifc/foreign/mergeNativeRename'),
  ]);
  const kept = slot.sourceScan;
  const sourceScan = kept?.sha256 === job.source.sha256 && kept.bytes.byteLength === job.source.bytes.byteLength
    && await precomputeSha256(job.source.bytes) === kept.sha256 ? { ...kept, bytes: job.source.bytes } : undefined;
  let ready: RenameIndex | undefined;
  let prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined, {
    checkRename: true,
    sourceScan,
    verifiedRename: indexBuilders ? (out, index, classification, projection, writtenInput, storedOutput) => {
      const [rename, { verifyNormalizedOwnedProjection }] = indexBuilders;
      ready = normalizedMergeIndex(out, index, classification, verifyNormalizedOwnedProjection, projection, writtenInput, storedOutput)
        ?? (rename ? rename.renameIndex(index, classification, out.literalCalendarIds) : undefined);
    } : undefined,
  });
  if (ready) {
    const sealed = await stampVerifiedPlanning({ prepared, index: ready });
    prepared = sealed.prepared;
    if (job.keepRenameCandidate && !prepared.source.detached) slot.retain(prepared.source, sealed.index);
  }
  return prepared.source === job.source ? { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds }
    : { kind: 'merge', prepared };
}
