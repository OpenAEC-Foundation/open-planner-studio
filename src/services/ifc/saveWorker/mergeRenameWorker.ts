import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import { mergeIdPlan, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { stampVerifiedPlanning, withSourceReceipt } from '@/services/ifc/foreign/ownedPlanningStamp';
import type { StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { Classification } from '@/services/ifc/foreign/classify';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcSaveResult } from './ifcSaveProtocol';
import type { OpeningScan } from './writerInputMirror';

export async function readOpeningProof(source: IfcSource, scan: OpeningScan): Promise<RenameIndex | undefined> {
  if (!source.opened) return undefined;
  const calendarId = source.opened.project.calendarId;
  const { index, classification } = scan;
  const { nativeRenameIndex, verifyStampedOwnedProjection } = await import('@/services/ifc/foreign/mergeNativeRename');
  const stamped = await verifyStampedOwnedProjection(source, index, classification,
    () => mergeIdPlan(index, classification, source.stepIds, calendarId, source.bytes).plan);
  if (stamped) return withSourceReceipt(stamped, source);
  const native = nativeRenameIndex(source, index, scan.native);
  if (!native) return undefined;
  const { plan } = mergeIdPlan(index, { classes: source.classes, selection: native.selection }, source.stepIds, calendarId, source.bytes);
  return withSourceReceipt({ ...native, projectedIds: { stepIds: source.stepIds, calendarId, plan } }, source);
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

export async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>, kept?: OpeningScan): Promise<IfcSaveResult> {
  const indexBuilders = !job.exportCopy && await Promise.all([
    job.keepRenameCandidate && import('@/services/ifc/foreign/mergeTaskNameVerification'),
    import('@/services/ifc/foreign/mergeNativeRename'),
  ]);
  const sourceScan = kept?.sha256 === job.source.sha256 && kept.bytes.byteLength === job.source.bytes.byteLength
    && await precomputeSha256(job.source.bytes) === kept.sha256 ? { ...kept, bytes: job.source.bytes } : undefined;
  let ready: RenameIndex | undefined;
  let candidate: RenameIndex | undefined;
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
    if (job.keepRenameCandidate && !prepared.source.detached) candidate = withSourceReceipt(sealed.index, prepared.source);
  }
  return prepared.source === job.source ? { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds }
    : { kind: 'merge', prepared, ...(candidate ? { candidate } : {}) };
}
