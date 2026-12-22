import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcSaveResult } from './ifcSaveProtocol';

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
