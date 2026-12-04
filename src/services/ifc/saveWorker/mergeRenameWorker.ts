import { precomputeSha256 } from '@/services/xerSourceArchive';
import { mergeIdPlan, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcSaveResult, RenameWorkerSlot } from './ifcSaveProtocol';
import type { WorkerMirrors } from './writerInputMirror';

export async function prepareRenameSource(slot: RenameWorkerSlot, source: IfcSource, opened: NonNullable<IfcSource['opened']>,
  opening?: WorkerMirrors['opened']): Promise<boolean> {
  if (!opening && await precomputeSha256(source.bytes) !== source.sha256) return false;
  const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
  const native = nativeRenameIndex(source, opening?.index, opening?.native);
  if (native) {
    const calendarId = opened.project.calendarId;
    const index = opening?.index ?? new StepIndex({ ...native.data, bytes: source.bytes });
    const { plan } = mergeIdPlan(index, { classes: source.classes, selection: native.selection }, source.stepIds, calendarId, source.bytes);
    return slot.retain({ ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } },
      { ...native, projectedIds: { stepIds: source.stepIds, calendarId, plan } });
  }
  const { renameIndex } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
  let ready: RenameIndex | undefined;
  const prepared = await prepareIfcWrite(opened, source, undefined, undefined, {
    checkRename: true, prepareRenameBaseline: true, sourceScan: opening,
    verifiedRename: (out, index, classification) => { ready = renameIndex(index, classification, out.literalCalendarIds); },
  });
  return !!ready && !!prepared.source.renameProof && !prepared.foreignChanges?.length && slot.retain(source, ready, prepared.source);
}

export async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>, slot: RenameWorkerSlot): Promise<IfcSaveResult> {
  const buildIndex = job.keepRenameCandidate && (await import('@/services/ifc/foreign/mergeTaskNameVerification')).renameIndex;
  const prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined, {
    checkRename: true,
    verifiedRename: buildIndex ? (out, index, classification) => {
      slot.retain(out.source, buildIndex(index, classification, out.literalCalendarIds));
    } : undefined,
  });
  return prepared.source === job.source ? { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds }
    : { kind: 'merge', prepared };
}
