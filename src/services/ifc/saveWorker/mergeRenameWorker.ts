import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcSaveResult, RenameSaveRequest } from './ifcSaveProtocol';

export async function runRenamed({ source, index, edit, keepRenameCandidate }: RenameSaveRequest['rename']):
  Promise<IfcSaveResult | undefined> {
  if (source.detached || source.renameProof?.sha256 !== source.sha256) return undefined;
  const { writeVerifiedTaskRename } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
  const written = await writeVerifiedTaskRename(source, index, edit).catch(() => undefined);
  if (!written) return undefined;
  const { prepared } = written;
  return { kind: 'merge-rename', bytes: prepared.bytes, sha256: prepared.sha256, chunkStarts: prepared.source.chunkStarts,
    literalCalendarIds: prepared.literalCalendarIds, ...(prepared.recoveryPlan ? { recoveryPlan: prepared.recoveryPlan } : {}),
    ...(keepRenameCandidate ? { candidate: written.index } : {}) };
}

export async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>): Promise<IfcSaveResult> {
  const buildIndex = job.keepRenameCandidate && (await import('@/services/ifc/foreign/mergeTaskNameVerification')).renameIndex;
  let candidate: RenameIndex | undefined;
  const prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined, {
    checkRename: true,
    verifiedRename: buildIndex ? (out, index, classification) => {
      if (!out.source.detached) candidate = buildIndex(index, classification, out.literalCalendarIds);
    } : undefined,
  });
  return prepared.source === job.source ? { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds }
    : { kind: 'merge', prepared, ...(candidate ? { candidate } : {}) };
}
