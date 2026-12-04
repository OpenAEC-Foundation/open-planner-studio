import { ifcGuid128, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { mergeIdPlan, prepareIfcWrite, type FirstPlanningTail, type MergeWriteOptions } from '@/services/ifc/foreign/mergeWriter';
import { sealFirstPlanningTail, stampVerifiedPlanning } from '@/services/ifc/foreign/ownedPlanningStamp';
import { equalByteSpan } from '@/utils/equalByteSpan';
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
      () => mergeIdPlan(index, classification, source.stepIds, calendarId, out.appended?.model ?? source.bytes,
        projection?.plan.firstId, projection?.retainedPlan).plan,
      projection, writtenInput, storedOutput);
  } catch {
    return undefined;
  }
}

export async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>, document: string, mirrors: WorkerMirrors,
  slot: RenameWorkerSlot, workerInput?: true): Promise<IfcSaveResult> {
  const kept = slot.sourceScan;
  const sourceScan = kept?.sha256 === job.source.sha256 && kept.bytes.byteLength === job.source.bytes.byteLength
    && (kept.bytes === job.source.bytes || equalByteSpan(kept.bytes, 0, job.source.bytes, 0, kept.bytes.length))
    ? { ...kept, bytes: job.source.bytes } : undefined;
  if (job.exportCopy) {
    const prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined, { checkRename: true, sourceScan });
    return prepared.source === job.source ? { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds }
      : { kind: 'merge', prepared };
  }
  const [rename, { verifyNormalizedOwnedProjection, planningRecoveryRanges }] = await Promise.all([
    job.keepRenameCandidate && import('@/services/ifc/foreign/mergeTaskNameVerification'),
    import('@/services/ifc/foreign/mergeNativeRename'),
  ]);
  const authenticatedOpening = kept?.authenticatedSource === job.source;
  let ready: RenameIndex | undefined;
  let recoverFromAppend = false;
  let suffixIndex: StepIndex | undefined;
  const retainedAppend = authenticatedOpening ? await kept?.retainedAppend : undefined;
  const options: MergeWriteOptions = {
    checkRename: true,
    workerInput,
    ...(authenticatedOpening ? { authenticatedOpening: true, retainedAppend } : {}),
    sourceScan,
    verifiedRename: (out, index, classification, projection, writtenInput, storedOutput) =>
      {
        const normalized = normalizedMergeIndex(out, index, classification, verifyNormalizedOwnedProjection, projection, writtenInput, storedOutput);
        suffixIndex = projection?.retainedPlan ? index : undefined;
        recoverFromAppend = !!(projection && normalized?.taskStructure?.independentPrefix && normalized.recoveryPlan?.snapshot);
        ready = normalized ?? (rename ? rename.renameIndex(index, classification, out.literalCalendarIds) : undefined);
      },
  };
  const canDefer = rename && workerInput && job.placeThenPrepare && authenticatedOpening && retainedAppend;
  const candidate = canDefer ? await prepareIfcWrite(job.input, job.source, undefined, undefined, { ...options, deferAppend: true })
    : await prepareIfcWrite(job.input, job.source, undefined, undefined, options);
  if (rename && 'finish' in candidate) {
    const tail: FirstPlanningTail = candidate;
    const { index, retained, roots, project, owner, nextId, prefixLength, literalCalendarIds } = tail;
    const first = retained.claims.index.count - 1, end = index.count - 1;
    const snapshot = planningRecoveryRanges(job.source.bytes, index, first, end, index.chunkOf(project));
    const sealed = snapshot && await sealFirstPlanningTail(tail);
    const sha256 = sealed?.sha256;
    if (sealed && sha256 && snapshot) {
      const markerGuid = ifcGuid128(`recovery_foreign:${sha256}`), relationGuid = ifcGuid128(`recovery_foreign_rel:${sha256}`);
      const usedGuid = (guid: string) => roots.has(`'${guid}'`) || retained.claims.possibleGuids.has(`'${guid}'`);
      if (slot.isCurrent() && markerGuid !== relationGuid && !usedGuid(markerGuid) && !usedGuid(relationGuid)) {
        const recoveryPlan = { ownedEnd: index.end(end - 1) + index.lineEnding.length, owner, project, nextId, markerGuid, relationGuid, snapshot };
        let finishing: Promise<Omit<IfcSource, 'bytes' | 'opened'>> | undefined;
        mirrors.pendingAppends.set(document, { sha256, finish: () => finishing ??= (async () => {
          const { prepared, classification, projection } = await tail.finish(sealed.bytes, sha256, sealed.registerStamp);
          const normalized = normalizedMergeIndex(prepared, index, classification, verifyNormalizedOwnedProjection, projection);
          const actual = normalized ?? rename.renameIndex(index, classification, literalCalendarIds);
          const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(actual);
          descriptors.data = { configurable: true, enumerable: true, get() {
            const data = actual.data, end = data.end.slice();
            end[end.length - 1] = prefixLength + sealed.bytes.length;
            return { ...data, end };
          } };
          slot.retain(prepared.source, Object.defineProperties({} as RenameIndex, descriptors));
          const { bytes: _tail, opened: _input, ...metadata } = prepared.appended!.tailWrite!.source;
          return metadata;
        })() });
        return { kind: 'merge-append', appendPrefix: prefixLength, bytes: sealed.bytes.slice(), sha256, writeClock: tail.writeClock,
          recoveryPlan, literalCalendarIds };
      }
    }
  }
  let prepared = 'finish' in candidate ? await prepareIfcWrite(job.input, job.source, undefined, undefined, options) : candidate;
  if (ready) {
    const sealed = await stampVerifiedPlanning({ prepared, index: ready }, retainedAppend, suffixIndex);
    prepared = sealed.prepared;
    if (job.keepRenameCandidate && !prepared.source.detached) slot.retain(prepared.source, sealed.index);
  }
  if (prepared.source === job.source) return { kind: 'merge-unchanged', literalCalendarIds: prepared.literalCalendarIds };
  const recoveryPlan = recoverFromAppend ? ready?.recoveryPlan : undefined;
  if (!recoveryPlan || !workerInput) {
    const tailWrite = prepared.appended?.tailWrite;
    if (!tailWrite) return { kind: 'merge', prepared: recoveryPlan ? { ...prepared, recoveryPlan } : prepared };
    const bytes = prepared.bytes;
    return { kind: 'merge', prepared: { ...tailWrite, recoveryPlan, bytes, source: { ...tailWrite.source, bytes } } };
  }
  const appendPrefix = job.source.chunkStarts[job.source.chunkStarts.length - 2];
  const wire = prepared.appended?.tailWrite ?? prepared;
  const bytes = prepared.appended ? wire.bytes.slice() : wire.bytes.slice(appendPrefix);
  return { kind: 'merge', appendPrefix, prepared: { ...wire, recoveryPlan, bytes, source: { ...wire.source, bytes, opened: undefined } } };
}
