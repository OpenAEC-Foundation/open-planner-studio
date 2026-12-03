import { freeze } from 'immer';
import { IfcCalendarTimePrecisionError, IfcParseError } from '@/services/ifc/ifcErrors';
import { ifcGuid128, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { assertSameSource, checkProvenMergeOutput, MergeNeedsPhase2Error, mergeIdPlan, prepareIfcWrite, prepareMergeBaseline,
  prepareRetainedRawAppend, type FirstPlanningTail, type MergeBaseline, type MergeWriteOptions, type RetainedRawAppend } from '@/services/ifc/foreign/mergeWriter';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { StepIndex, StepScanError } from '@/services/ifc/foreign/stepScanner';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import type { IfcSource, PreparedIfcWrite, RecoveryPlanRanges } from '@/services/ifc/foreign/ifcSource';
import { appendIfcBytes } from '@/services/ifc/foreign/ifcAppendBytes';
import type { VerifiedOpenMergeIndex } from '@/services/ifc/foreign/ifcBytesRoute';
import type { ForeignScanResult, OpenedForeignScanOutcome } from '@/services/ifc/foreign/foreignScan';
import type { Classification } from '@/services/ifc/foreign/classify';
import { describeIfcEdits, type CalendarEdit, type IfcEdit, type ProjectSettingsEdit, type RelationEdit, type ResourceEdit, type TaskRename, type TaskSaveIntent, type TaskStructureEdit, type TaskTimeEdit } from '@/services/ifc/foreign/mergeEditIntent';
import { isDetached } from '@/services/ifc/foreign/detached';
import { isSourceSlots } from '@/services/ifc/foreign/sourceSlots';
import { sealFirstPlanningTail, stampVerifiedPlanning } from '@/services/ifc/foreign/ownedPlanningStamp';
import { precomputeSha256, XerSourceArchiveValidationError } from '@/services/xerSourceArchive';
import { computeIfcOutputHere, type IfcOutput, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import { equalByteSpan } from '@/utils/equalByteSpan';
import {
  applyInputDelta, MirrorMismatchError, ValueBuilder, WorkerMirrors, type InputDelta, type MirroredInput, type SliceOps, type ValueChange,
} from './writerInputMirror';

type WriterJob = Extract<IfcSaveJob, { kind: 'writer' }>;
export type IfcSaveWireJob =
  | (Omit<WriterJob, 'input'> & { readonly delta: InputDelta; readonly document?: string })
  | (Extract<IfcSaveJob, { kind: 'merge' }> & { readonly document?: string })
  | { readonly kind: 'merge'; readonly document: string; readonly input: IFCWriteInput; readonly checkRename: true; readonly openingSha256: string;
    readonly placeThenPrepare?: true };
export type IfcSaveRequest = { readonly id: number; readonly job: IfcSaveWireJob };
type IfcxClassifyRequest = { readonly id: number; readonly classify: Uint8Array };
type ScanOpenRequest = { readonly id: number; readonly scanOpen: Uint8Array; readonly parallelRead?: true };
type RenamePreparationMode = { readonly onlyWritten?: true; readonly onlyGuarded?: never }
  | { readonly onlyWritten?: never; readonly onlyGuarded: true };
type RenamePrepareRequest = { readonly id: number; readonly prepareRename: { readonly document: string } & RenamePreparationMode & (
  { readonly source: IfcSource; readonly opening?: never } | { readonly source: Omit<IfcSource, 'bytes'>; readonly opening: number }
) };
type SourceIdentity = { readonly document: string; readonly sha256: string; readonly schemaName: string };
type CompleteAppendRequest = { readonly id: number; readonly completeAppend: Pick<SourceIdentity, 'document' | 'sha256'> };
type RenameSaveRequest = { readonly id: number; readonly rename: SourceIdentity & { readonly edit: TaskRename } };
type TaskTimesSaveRequest = { readonly id: number; readonly taskTimes: SourceIdentity & { readonly edits: readonly TaskTimeEdit[] } };
type TaskStructureSaveRequest = { readonly id: number; readonly taskStructure: SourceIdentity & { readonly edit: TaskStructureEdit } };
type RelationsSaveRequest = { readonly id: number; readonly relations: SourceIdentity & { readonly edit: RelationEdit } };
type ResourcesSaveRequest = { readonly id: number; readonly resources: SourceIdentity & { readonly edit: ResourceEdit } };
type CalendarsSaveRequest = { readonly id: number; readonly calendars: SourceIdentity & { readonly edit: CalendarEdit } };
type ProjectSettingsSaveRequest = { readonly id: number; readonly projectSettings: SourceIdentity & { readonly edit: ProjectSettingsEdit } };
type PlanningSaveRequest = { readonly id: number; readonly planning: SourceIdentity & { readonly input: IFCWriteInput } };
export const MERGE_PREPARATION_VERSION = 1;
export interface MergePreparationRequest {
  readonly version: typeof MERGE_PREPARATION_VERSION;
  readonly generation: string;
  readonly source: IfcSource;
  readonly verified: VerifiedOpenMergeIndex;
  readonly projectCalendarId?: string;
}
type MergePrepareRequest = { readonly id: number; readonly prepare: MergePreparationRequest };
export type MergeSourcePreparation = Pick<MergePreparationRequest, 'source' | 'verified'>;
export interface MergeIntentResult {
  readonly source: string;
  readonly edits: readonly IfcEdit[];
  readonly proof?: MergeBaseline;
}
type MergeIntentRequest = { readonly id: number; readonly mergeIntent: {
  readonly version: typeof MERGE_PREPARATION_VERSION;
  readonly document: string;
  readonly source: string;
  readonly baseline?: InputDelta;
  readonly prepare?: MergeSourcePreparation;
  readonly delta: InputDelta;
} };
export interface MergePreparationResult extends MergeBaseline {
  readonly version: typeof MERGE_PREPARATION_VERSION;
  readonly generation: string;
  readonly sourceSha256: string;
  readonly schemaName: string;
  readonly projectCalendarId?: string;
}
export interface InputPart {
  readonly base: number | null;
  readonly version: number;
  readonly index: number;
  readonly ops: SliceOps;
  readonly done: boolean;
}
export type IfcSeedRequest = { readonly seed: string; readonly part: InputPart };
export type IfcForgetRequest = { readonly forget: string };
type ForgetOpening = { readonly forgetOpening: number };
type IfcOperationRequest = IfcSaveRequest | IfcxClassifyRequest | ScanOpenRequest | RenamePrepareRequest | RenameSaveRequest | TaskTimesSaveRequest | CompleteAppendRequest
  | TaskStructureSaveRequest | RelationsSaveRequest | ResourcesSaveRequest | CalendarsSaveRequest | ProjectSettingsSaveRequest | PlanningSaveRequest;
export type IfcProductionWorkerRequest = IfcOperationRequest | IfcSeedRequest | IfcForgetRequest | ForgetOpening;
export type IfcSaveWorkerRequest = IfcProductionWorkerRequest | MergePrepareRequest | MergeIntentRequest;
export type IfcSaveRequestBody = { readonly job: IfcSaveWireJob } | { readonly classify: Uint8Array }
  | Omit<ScanOpenRequest, 'id'> | Omit<MergePrepareRequest, 'id'> | Omit<MergeIntentRequest, 'id'>
  | Omit<RenamePrepareRequest, 'id'> | Omit<RenameSaveRequest, 'id'> | Omit<TaskTimesSaveRequest, 'id'>
  | Omit<CompleteAppendRequest, 'id'>
  | Omit<TaskStructureSaveRequest, 'id'> | Omit<RelationsSaveRequest, 'id'> | Omit<ResourcesSaveRequest, 'id'> | Omit<CalendarsSaveRequest, 'id'>
  | Omit<ProjectSettingsSaveRequest, 'id'> | Omit<PlanningSaveRequest, 'id'>;

export { WorkerMirrors } from './writerInputMirror';

type CompactMergeWrite = { readonly bytes: Uint8Array; readonly sha256: string; readonly chunkStarts: Uint32Array;
  readonly literalCalendarIds: readonly string[]; readonly recoveryPlan?: PreparedIfcWrite['recoveryPlan'] };

export type IfcSaveResult =
  | { readonly kind: 'writer'; readonly bytes: Uint8Array; readonly literalCalendarIds: readonly string[]; readonly sha256?: string }
  | { readonly kind: 'merge'; readonly prepared: PreparedIfcWrite; readonly appendPrefix?: number }
  | { readonly kind: 'merge-append'; readonly bytes: Uint8Array; readonly appendPrefix: number; readonly sha256: string;
    readonly writeClock: number; readonly recoveryPlan: RecoveryPlanRanges; readonly literalCalendarIds: readonly string[] }
  | (CompactMergeWrite & ({ readonly kind: 'merge-rename' } | { readonly kind: 'merge-task-time' }))
  | { readonly kind: 'merge-unchanged'; readonly literalCalendarIds: readonly string[] };

export type IfcSaveResponse =
  | { readonly started: true }
  | { readonly id: number; readonly result: IfcSaveResult }
  | { readonly id: number; readonly classification: IfcxClassification }
  | { readonly id: number; readonly preparation: MergePreparationResult }
  | { readonly id: number; readonly renameReady: boolean }
  | { readonly id: number; readonly appendSource: Omit<IfcSource, 'bytes' | 'opened'> }
  | { readonly id: number; readonly openScan: OpenedForeignScanOutcome; readonly sha256: string }
  | { readonly id: number; readonly readingScan: ForeignScanResult }
  | { readonly id: number; readonly openingMissing: true }
  | { readonly id: number; readonly renameMissing: true }
  | { readonly id: number; readonly intent: MergeIntentResult }
  | { readonly id: number; readonly mirrorMissing: true }
  | { readonly id: number; readonly error: IfcSaveWireError };

const CONTENT_ERRORS = {
  MergeNeedsPhase2Error, IfcCalendarTimePrecisionError, StepScanError, IfcParseError, XerSourceArchiveValidationError,
  IfcxWriteRefusedError, TypeError, RangeError, Error,
} as const;
type ContentErrorType = keyof typeof CONTENT_ERRORS;

interface IfcSaveWireError {
  readonly type: ContentErrorType;
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export async function runIfcSaveJob(job: IfcSaveJob): Promise<IfcSaveResult> {
  const output = await computeIfcOutputHere(job);
  if (!output.prepared) {
    const writer = { kind: 'writer', bytes: new TextEncoder().encode(output.content), literalCalendarIds: output.literalCalendarIds } as const;
    return job.kind === 'writer' && job.hashBytes ? { ...writer, sha256: await precomputeSha256(writer.bytes) } : writer;
  }
  if (job.kind === 'merge' && output.prepared.source === job.source) {
    return { kind: 'merge-unchanged', literalCalendarIds: output.prepared.literalCalendarIds };
  }
  return { kind: 'merge', prepared: output.prepared };
}

function resultTransfer(result: IfcSaveResult): ArrayBuffer[] {
  if (result.kind === 'merge-unchanged' || result.kind === 'merge-rename' || result.kind === 'merge-task-time') return [];
  if (result.kind === 'merge-append') return [result.bytes.buffer as ArrayBuffer];
  const references = result.kind === 'merge' ? result.prepared.source.foreignReferences : undefined;
  const changes = result.kind === 'merge' ? result.prepared.foreignChanges ?? [] : [];
  const views = result.kind === 'writer' ? [result.bytes] : [result.prepared.bytes, result.prepared.source.bytes,
    result.prepared.source.chunkStarts, result.prepared.source.chunkIds, result.prepared.source.classes,
    ...(references ? [references.stepIds, references.groupStart, references.groupSize, references.targetStart, references.targets] : []),
    ...changes.flatMap(change => change.kind === 'gewijzigd' ? [change.oldBytes, change.newBytes] : change.kind === 'teruggezet' ? [change.newBytes] : [change.oldBytes]),
    ...(result.kind === 'merge' ? [...result.prepared.source.detached?.pieces.values() ?? []].map(piece => piece.bytes) : [])];
  return [...new Set(views.map(view => view.buffer as ArrayBuffer))];
}

function mirrorDelta(mirrors: WorkerMirrors, document: string | undefined, delta: InputDelta): MirroredInput {
  if (document === undefined) return applyInputDelta(null, delta);
  const base = mirrors.get(document) ?? null;
  mirrors.delete(document);
  const next = applyInputDelta(base, delta);
  mirrors.set(document, next);
  return next;
}

function receivePart(mirrors: WorkerMirrors, document: string, part: InputPart): void {
  let partial = mirrors.partial.get(document);
  if (part.index === 0) {
    if (part.base !== null && mirrors.get(document)?.version !== part.base) throw new MirrorMismatchError('een overdracht zonder basis');
    partial = { base: part.base, version: part.version, builder: new ValueBuilder(), next: 0 };
  } else if (!partial || partial.version !== part.version || partial.base !== part.base || partial.next !== part.index) {
    throw new MirrorMismatchError(`brok ${part.index} van versie ${part.version} past niet`);
  }
  partial.builder.add(part.ops);
  partial.next++;
  mirrors.partial.delete(document);
  if (!part.done) {
    mirrors.partial.set(document, partial);
    return;
  }
  mirrorDelta(mirrors, document, { base: partial.base, version: partial.version, change: partial.builder.result() as ValueChange | null });
}

function jobFromWire(wire: IfcSaveWireJob, mirrors: WorkerMirrors): IfcSaveJob {
  if ('openingSha256' in wire) {
    const source = mirrors.get(wire.document)?.mergeSourceScan?.authenticatedSource;
    if (source?.sha256 !== wire.openingSha256) throw new MirrorMismatchError('geauthenticeerde bron ontbreekt');
    return { kind: 'merge', checkRename: true, input: wire.input, source, placeThenPrepare: wire.placeThenPrepare };
  }
  if (wire.kind === 'merge') return wire;
  const { delta, document, ...rest } = wire;
  return { ...rest, input: { ...(mirrorDelta(mirrors, document, delta).input as IFCWriteInput) } };
}

function renameSlot(mirrors: WorkerMirrors, document: string) {
  const entry: MirroredInput = { ...(mirrors.get(document) ?? { version: 0, input: null }) };
  mirrors.set(document, entry);
  return {
    cached: entry.rename,
    sourceScan: entry.mergeSourceScan,
    retain(source: IfcSource, index: RenameIndex, opened?: IfcSource): boolean {
      if (mirrors.get(document) !== entry) return false;
      const mergeSourceScan = entry.mergeSourceScan?.sha256 === source.sha256 ? entry.mergeSourceScan : undefined;
      mirrors.set(document, { ...entry, mergeSourceScan, rename: {
        sha256: source.sha256, schemaName: source.schemaName, index, source: opened ?? source, fromOpen: opened !== undefined,
      } });
      return true;
    },
  };
}

async function scanOpening({ id, scanOpen: bytes, parallelRead }: ScanOpenRequest, mirrors: WorkerMirrors,
  reportProgress?: (response: IfcSaveResponse) => void):
  Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  mirrors.opened = undefined;
  const { scanForeignToOpen, foreignScanTransferables } = await import('@/services/ifc/foreign/foreignScan');
  let retained: { index: StepIndex; classification: Classification } | undefined;
  const startReading = parallelRead && reportProgress ? (readingScan: ForeignScanResult) => reportProgress({ id, readingScan }) : undefined;
  const [sha256, outcome] = await Promise.all([
    precomputeSha256(bytes),
    Promise.resolve().then(() => scanForeignToOpen(bytes, false, (index, classification) => { retained = { index, classification }; }, startReading)),
  ]);
  let retainedScanBuffers: Set<ArrayBufferLike> | undefined;
  if (retained && outcome.ok) {
    const model = retained;
    const { P, A, C } = model.classification.counts;
    const retainedAppend = outcome.buildingModel && !P && !A && !C && !model.index.danglingRefCount
      ? new Promise<RetainedRawAppend | undefined>(resolve => setTimeout(() => {
        try { resolve(prepareRetainedRawAppend(model.index, model.classification, bytes, outcome)); }
        catch { resolve(undefined); }
      }, 0)) : undefined;
    if (retainedAppend) {
      retainedScanBuffers = new Set([outcome.chunkStarts.buffer, outcome.chunkIds.buffer, outcome.literal.buffer,
        outcome.mixedPsetChunks.buffer, outcome.selection.tasks.buffer, outcome.literalQuoteOverrides?.buffer].filter(buffer => buffer !== undefined));
    }
    const entry: NonNullable<WorkerMirrors['opened']> = { id, bytes, sha256, ...retained, retainedAppend };
    mirrors.opened = entry;
    const { classes, sourceSlots, buildingModel, lineEnding } = outcome;
    const foreignMembers = { length: outcome.foreignMembers.length };
    if (!retainedAppend) setTimeout(() => {
      if (mirrors.opened !== entry) return;
      void import('@/services/ifc/foreign/mergeNativeRename').then(({ inspectNativeRenameSource }) => {
        if (mirrors.opened === entry) {
          entry.native = inspectNativeRenameSource({ bytes, sha256, classes, sourceSlots, buildingModel, lineEnding, foreignMembers }, entry.index) ?? null;
        }
      }).catch(() => { entry.native = null; });
    }, 0);
  }
  const transfer = foreignScanTransferables(outcome).filter(buffer =>
    buffer !== retained?.classification.classes.buffer && !retainedScanBuffers?.has(buffer));
  return { response: { id, openScan: outcome, sha256 }, transfer };
}

async function prepareRenameSource(mirrors: WorkerMirrors, document: string, source: IfcSource,
  opening?: WorkerMirrors['opened'], mode?: RenamePreparationMode): Promise<boolean> {
  if (!source.foreign || !source.opened || source.detached) return false;
  const slot = renameSlot(mirrors, document);
  if (!opening && await precomputeSha256(source.bytes) !== source.sha256) return false;
  const { nativeRenameIndex, verifyNormalizedOwnedProjection, verifyStampedOwnedProjection } = await import('@/services/ifc/foreign/mergeNativeRename');
  if (!mode?.onlyGuarded) {
    const calendarId = source.opened.project.calendarId;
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
  const prepared = await prepareIfcWrite(source.opened, source, undefined, undefined, {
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

async function runTaskEdit({ document, sha256, schemaName }: SourceIdentity, intent: TaskSaveIntent, mirrors: WorkerMirrors):
  Promise<IfcSaveResult | undefined> {
  const slot = renameSlot(mirrors, document);
  const { cached } = slot;
  if (!cached || cached.sha256 !== sha256 || cached.schemaName !== schemaName || cached.index.requiresWholePlanningProjection) return undefined;
  const written = await (intent.kind === 'rename'
    ? import('@/services/ifc/foreign/mergeTaskNameVerification').then(({ writeVerifiedTaskRename }) =>
      writeVerifiedTaskRename(cached.source, cached.index, intent.edit))
    : intent.kind === 'task-time' ? import('@/services/ifc/foreign/mergeTaskTimeVerification').then(({ writeVerifiedTaskTimes }) =>
      writeVerifiedTaskTimes(cached.source, cached.index, intent.edits))
    : writeOwnedEdit(cached.source, cached.index, intent)).catch(() => undefined);
  if (!written) return undefined;
  if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) {
    await checkProvenMergeOutput(cached.source, written.prepared);
  }
  const { prepared, index } = await stampVerifiedPlanning(written);
  if (!slot.retain(prepared.source, index)) return undefined;
  return cached.fromOpen || (intent.kind !== 'rename' && intent.kind !== 'task-time')
    ? { kind: 'merge', prepared: { ...prepared, source: { ...prepared.source, opened: undefined } } }
    : { kind: intent.kind === 'rename' ? 'merge-rename' : 'merge-task-time',
      bytes: prepared.bytes, sha256: prepared.sha256, chunkStarts: prepared.source.chunkStarts,
      literalCalendarIds: prepared.literalCalendarIds, ...(prepared.recoveryPlan ? { recoveryPlan: prepared.recoveryPlan } : {}) };
}

async function writeOwnedEdit(source: IfcSource, index: RenameIndex, intent: Exclude<TaskSaveIntent, { kind: 'rename' | 'task-time' }>) {
  switch (intent.kind) {
    case 'task-structure':
      return (await import('@/services/ifc/foreign/mergeTaskStructureVerification')).writeVerifiedTaskStructure(source, index, intent.edit);
    case 'relations':
      return (await import('@/services/ifc/foreign/mergeRelationVerification')).writeVerifiedRelations(source, index, intent.edit);
    case 'resources':
      return (await import('@/services/ifc/foreign/mergeResourceVerification')).writeVerifiedResources(source, index, intent.edit);
    case 'calendars':
      return (await import('@/services/ifc/foreign/mergeCalendarVerification')).writeVerifiedCalendars(source, index, intent.edit);
    case 'project-settings':
      return (await import('@/services/ifc/foreign/mergeProjectSettingsVerification')).writeVerifiedProjectSettings(source, index, intent.edit);
  }
}

async function runCheckedMerge(job: Extract<IfcSaveJob, { kind: 'merge' }>, document: string, mirrors: WorkerMirrors,
  workerInput?: true): Promise<IfcSaveResult> {
  mirrors.pendingAppends.delete(document);
  const slot = renameSlot(mirrors, document);
  const [{ renameIndex }, { verifyNormalizedOwnedProjection, planningRecoveryRanges }] = await Promise.all([
    import('@/services/ifc/foreign/mergeTaskNameVerification'), import('@/services/ifc/foreign/mergeNativeRename'),
  ]);
  const kept = slot.sourceScan;
  const authenticatedOpening = kept?.authenticatedSource === job.source;
  const sourceScan = kept?.sha256 === job.source.sha256 && kept.bytes.byteLength === job.source.bytes.byteLength
    && (kept.bytes === job.source.bytes || equalByteSpan(kept.bytes, 0, job.source.bytes, 0, kept.bytes.length))
    ? { ...kept, bytes: job.source.bytes } : undefined;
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
        ready = normalized ?? renameIndex(index, classification, out.literalCalendarIds);
      },
  };
  const canDefer = workerInput && job.placeThenPrepare && authenticatedOpening && retainedAppend;
  const candidate = canDefer ? await prepareIfcWrite(job.input, job.source, undefined, undefined, { ...options, deferAppend: true })
    : await prepareIfcWrite(job.input, job.source, undefined, undefined, options);
  if ('finish' in candidate) {
    const tail: FirstPlanningTail = candidate;
    const { index, retained, roots, project, owner, nextId, prefixLength, literalCalendarIds } = tail;
    const first = retained.claims.index.count - 1, end = index.count - 1;
    const snapshot = planningRecoveryRanges(job.source.bytes, index, first, end, index.chunkOf(project));
    const sealed = snapshot && await sealFirstPlanningTail(tail);
    const sha256 = sealed?.sha256;
    if (sealed && sha256 && snapshot) {
      const markerGuid = ifcGuid128(`recovery_foreign:${sha256}`), relationGuid = ifcGuid128(`recovery_foreign_rel:${sha256}`);
      const usedGuid = (guid: string) => roots.has(`'${guid}'`) || retained.claims.possibleGuids.has(`'${guid}'`);
      if (markerGuid !== relationGuid && !usedGuid(markerGuid) && !usedGuid(relationGuid)) {
        const recoveryPlan = { ownedEnd: index.end(end - 1) + index.lineEnding.length, owner, project, nextId, markerGuid, relationGuid, snapshot };
        let finishing: Promise<Omit<IfcSource, 'bytes' | 'opened'>> | undefined;
        mirrors.pendingAppends.set(document, { sha256, finish: () => finishing ??= (async () => {
          const { prepared, classification, projection } = await tail.finish(sealed.bytes, sha256, sealed.registerStamp);
          const normalized = normalizedMergeIndex(prepared, index, classification, verifyNormalizedOwnedProjection, projection);
          const actual = normalized ?? renameIndex(index, classification, literalCalendarIds);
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
    if (!prepared.source.detached) slot.retain(prepared.source, sealed.index);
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

export async function recoverPlacedAppend(job: Extract<IfcSaveJob, { kind: 'merge' }>, preview: Extract<IfcSaveResult, { kind: 'merge-append' }>): Promise<PreparedIfcWrite> {
  const { scanForeignToOpen } = await import('@/services/ifc/foreign/foreignScan');
  const { source } = job, { bytes } = source;
  let graph: { index: StepIndex; classification: Classification } | undefined;
  const scan = scanForeignToOpen(bytes, false, (index, classification) => { graph = { index, classification }; });
  if (!scan.ok || !graph) throw new Error('De openingsindex van de geplaatste planning kon niet worden hersteld.');
  const retainedAppend = prepareRetainedRawAppend(graph.index, graph.classification, bytes, scan);
  const tail = await prepareIfcWrite(job.input, source, undefined, undefined, { checkRename: true, deferAppend: true,
    authenticatedOpening: true, retainedAppend, sourceScan: { bytes, ...graph }, writeClock: preview.writeClock });
  const sealed = 'finish' in tail && await sealFirstPlanningTail(tail);
  if (!('finish' in tail) || !sealed || sealed.sha256 !== preview.sha256 || tail.prefixLength !== preview.appendPrefix
    || sealed.bytes.length !== preview.bytes.length || !equalByteSpan(sealed.bytes, 0, preview.bytes, 0, preview.bytes.length)) {
    throw new Error('De herstelde uitvoer komt niet overeen met de geplaatste planning.');
  }
  const { prepared } = await tail.finish(preview.bytes, preview.sha256, sealed.registerStamp);
  return { sha256: prepared.sha256, literalCalendarIds: prepared.literalCalendarIds, appended: prepared.appended, source: prepared.source,
    get bytes() { return prepared.bytes; }, recoveryPlan: preview.recoveryPlan };
}

export function handleIfcMirrorRequest(request: IfcSeedRequest | IfcForgetRequest | ForgetOpening, mirrors: WorkerMirrors): void {
  if ('forgetOpening' in request) {
    if (mirrors.opened?.id === request.forgetOpening) mirrors.opened = undefined;
    return;
  }
  if ('forget' in request) {
    mirrors.delete(request.forget);
    return;
  }
  try {
    receivePart(mirrors, request.seed, request.part);
  } catch {
    mirrors.delete(request.seed);
  }
}

export async function handleIfcSaveRequest(
  request: IfcOperationRequest,
  mirrors: WorkerMirrors = new WorkerMirrors(),
  workerInput?: true,
  reportProgress?: (response: IfcSaveResponse) => void,
): Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  try {
    if ('completeAppend' in request) {
      const { document, sha256 } = request.completeAppend;
      const pending = mirrors.pendingAppends.get(document);
      if (!pending || pending.sha256 !== sha256) throw new MirrorMismatchError('uitvoer van de eerste modelopslag ontbreekt');
      try { return { response: { id: request.id, appendSource: await pending.finish() }, transfer: [] }; }
      finally { if (mirrors.pendingAppends.get(document) === pending) mirrors.pendingAppends.delete(document); }
    }
    if ('scanOpen' in request) return await scanOpening(request, mirrors, reportProgress);
    if ('prepareRename' in request) {
      const { document, source, opening, onlyWritten } = request.prepareRename;
      const kept = opening === undefined ? undefined : mirrors.opened;
      if (opening !== undefined && (!kept || kept.id !== opening || kept.sha256 !== source.sha256)) {
        return { response: { id: request.id, openingMissing: true }, transfer: [] };
      }
      const input = kept ? { ...source, bytes: kept.bytes } : source as IfcSource;
      const modelWithoutPlanning = input.buildingModel && input.opened?.tasks.length === 0
        && (kept ? kept.classification.counts.P === 0 : !input.classes.includes(1));
      if (kept) {
        const { bytes, sha256, index, classification, retainedAppend } = kept;
        if (modelWithoutPlanning) {
          assertSameSource(index, classification, input);
          if (input.chunkStarts.length !== index.count + 1 || input.chunkStarts[index.count] !== bytes.length
            || input.chunkStarts.subarray(0, index.count).some((offset, part) => offset !== index.start(part))) {
            return { response: { id: request.id, openingMissing: true }, transfer: [] };
          }
        }
        mirrors.set(document, { ...(mirrors.get(document) ?? { version: 0, input: null }),
          mergeSourceScan: { bytes, sha256, index, classification, retainedAppend, ...(modelWithoutPlanning ? { authenticatedSource: input } : {}) } });
      }
      const renameReady = !modelWithoutPlanning && await prepareRenameSource(mirrors, document, input, kept, request.prepareRename).catch(() => false);
      if (kept && (!onlyWritten || renameReady || modelWithoutPlanning) && mirrors.opened === kept) mirrors.opened = undefined;
      return { response: { id: request.id, renameReady }, transfer: [] };
    }
    if ('rename' in request) {
      const result = await runTaskEdit(request.rename, { kind: 'rename', edit: request.rename.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('taskTimes' in request) {
      const result = await runTaskEdit(request.taskTimes, { kind: 'task-time', edits: request.taskTimes.edits }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('taskStructure' in request) {
      const result = await runTaskEdit(request.taskStructure, { kind: 'task-structure', edit: request.taskStructure.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('relations' in request) {
      const result = await runTaskEdit(request.relations, { kind: 'relations', edit: request.relations.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('resources' in request) {
      const result = await runTaskEdit(request.resources, { kind: 'resources', edit: request.resources.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('calendars' in request) {
      const result = await runTaskEdit(request.calendars, { kind: 'calendars', edit: request.calendars.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('projectSettings' in request) {
      const result = await runTaskEdit(request.projectSettings, { kind: 'project-settings', edit: request.projectSettings.edit }, mirrors);
      return { response: result ? { id: request.id, result } : { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('planning' in request) {
      const { document, sha256, schemaName, input } = request.planning;
      const slot = renameSlot(mirrors, document);
      const { cached } = slot;
      if (cached?.sha256 === sha256 && cached.schemaName === schemaName) {
        const { writeVerifiedPlanning } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
        const written = await writeVerifiedPlanning(cached.source, cached.index, input).catch(() => undefined);
        if (written) {
          if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) {
            await checkProvenMergeOutput(cached.source, written.prepared);
          }
          const { prepared, index } = await stampVerifiedPlanning(written);
          if (slot.retain(prepared.source, index)) return { response: { id: request.id,
            result: { kind: 'merge', prepared: { ...prepared, source: { ...prepared.source, opened: undefined } } } }, transfer: [] };
        }
      }
      return { response: { id: request.id, renameMissing: true }, transfer: [] };
    }
    if ('classify' in request) {
      const { classifyIfcx } = await import('@/services/ifc/ifcx/ifcxReader');
      return { response: { id: request.id, classification: classifyIfcx(request.classify) }, transfer: [] };
    }
    let job: IfcSaveJob;
    try {
      job = jobFromWire(request.job, mirrors);
    } catch (error) {
      if (error instanceof MirrorMismatchError) return { response: { id: request.id, mirrorMissing: true }, transfer: [] };
      throw error;
    }
    const doc = request.job.document;
    if (job.kind === 'merge' && job.checkRename && doc !== undefined) {
      const result = await runCheckedMerge(job, doc, mirrors, workerInput);
      const retained = result.kind === 'merge' && result.prepared.source.renameProof !== undefined;
      const transfer = result.kind === 'merge' && result.appendPrefix !== undefined ? [result.prepared.bytes.buffer as ArrayBuffer]
        : retained ? [] : resultTransfer(result);
      return { response: { id: request.id, result }, transfer };
    }
    const result = await runIfcSaveJob(job);
    return { response: { id: request.id, result }, transfer: resultTransfer(result) };
  } catch (error) {
    return { response: { id: request.id, error: wireError(error) }, transfer: [] };
  }
}

export async function handleIfcSaveComparisonRequest(
  request: IfcOperationRequest | MergePrepareRequest | MergeIntentRequest, mirrors: WorkerMirrors = new WorkerMirrors(),
): Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  if ('classify' in request || 'job' in request || 'scanOpen' in request || 'prepareRename' in request || 'rename' in request || 'completeAppend' in request
    || 'taskTimes' in request || 'taskStructure' in request || 'relations' in request || 'resources' in request || 'planning' in request
    || 'calendars' in request || 'projectSettings' in request) {
    return handleIfcSaveRequest(request, mirrors);
  }
  try {
    if ('prepare' in request) {
      const { version, generation, source, verified, projectCalendarId } = request.prepare;
      if (version !== MERGE_PREPARATION_VERSION) throw new Error('Mergevoorbereiding: onbekende protocolversie.');
      const summary = await prepareMergeBaseline(source, verified, projectCalendarId);
      return { response: { id: request.id, preparation: {
        ...summary, version, generation, sourceSha256: source.sha256, schemaName: source.schemaName, projectCalendarId,
      } }, transfer: [] };
    }
    const { version, document, source, baseline, delta, prepare } = request.mergeIntent;
    try {
      if (version !== MERGE_PREPARATION_VERSION) throw new MirrorMismatchError('onbekende versie van de merge-intentie');
      if (baseline) {
        const registered = { ...mirrorDelta(mirrors, document, baseline), mergeSource: { key: source } };
        mirrors.set(document, registered);
        if (prepare) {
          if (!prepare.source.opened || describeIfcEdits(registered.input as IFCWriteInput, prepare.source.opened).length) {
            throw new MirrorMismatchError('openingsinvoer past niet bij het bronbewijs');
          }
          const proof = await prepareMergeBaseline(prepare.source, prepare.verified);
          if (mirrors.get(document) !== registered) throw new MirrorMismatchError('mergebron vrijgegeven tijdens voorbereiding');
          mirrors.set(document, { ...registered, mergeSource: { key: source, proof } });
        }
      }
      const base = mirrors.get(document);
      if (!base || base.mergeSource?.key !== source || delta.base !== base.version) throw new MirrorMismatchError('andere mergebron');
      const current = applyInputDelta(base, delta);
      const edits = describeIfcEdits(base.input as IFCWriteInput, current.input as IFCWriteInput);
      const proof = base.mergeSource.proof;
      return { response: { id: request.id, intent: { source, edits, ...(proof ? { proof } : {}) } }, transfer: [] };
    } catch (error) {
      if (!(error instanceof MirrorMismatchError)) throw error;
      return { response: { id: request.id, mirrorMissing: true }, transfer: [] };
    }
  } catch (error) {
    return { response: { id: request.id, error: wireError(error) }, transfer: [] };
  }
}

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isElementLink = (value: unknown): boolean => isRecord(value) && (value.direction === 'input' || value.direction === 'output')
  && typeof value.target === 'string' && typeof value.found === 'boolean';
const isElementLinkMap = (value: unknown): boolean => value instanceof Map
  && [...value].every(([taskId, links]) => typeof taskId === 'string' && Array.isArray(links) && links.every(isElementLink));

function recoveryPlanFits(value: unknown, length: number): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const { ownedEnd, owner, project, nextId, markerGuid, relationGuid, snapshot } = value;
  return typeof ownedEnd === 'number' && Number.isSafeInteger(ownedEnd) && ownedEnd > 0 && ownedEnd < length
    && typeof owner === 'number' && Number.isSafeInteger(owner) && owner > 0
    && typeof project === 'number' && Number.isSafeInteger(project) && project > 0
    && typeof nextId === 'number' && Number.isSafeInteger(nextId) && nextId > Math.max(owner, project)
    && typeof markerGuid === 'string' && typeof relationGuid === 'string' && markerGuid !== relationGuid
    && recoverySnapshotRangesFit(snapshot, ownedEnd, length);
}

function recoverySnapshotRangesFit(value: unknown, ownedEnd: number, length: number): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const { headerEnd, ownedStart, retained } = value;
  if (typeof headerEnd !== 'number' || !Number.isSafeInteger(headerEnd) || headerEnd <= 0
    || typeof ownedStart !== 'number' || !Number.isSafeInteger(ownedStart) || ownedStart < headerEnd || ownedStart >= ownedEnd
    || !Array.isArray(retained)) return false;
  let after = headerEnd;
  for (const range of retained) {
    if (!Array.isArray(range) || range.length !== 2) return false;
    const [start, end] = range;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < after || end <= start || end > length
      || (end > ownedStart && start < ownedEnd)) return false;
    after = end;
  }
  return true;
}

export function resultFits(job: IfcSaveJob, result: unknown): result is IfcSaveResult {
  if (!isRecord(result)) return false;
  if (result.kind === 'writer') return job.kind === 'writer' && result.bytes instanceof Uint8Array && isStringList(result.literalCalendarIds)
    && (job.hashBytes ? typeof result.sha256 === 'string' : result.sha256 === undefined);
  if (job.kind !== 'merge') return false;
  if (result.kind === 'merge-append') return job.placeThenPrepare === true && job.checkRename === true && job.source.buildingModel
    && result.bytes instanceof Uint8Array && typeof result.appendPrefix === 'number' && result.appendPrefix > 0
    && result.appendPrefix === job.source.chunkStarts[job.source.chunkStarts.length - 2]
    && result.bytes.length > job.source.bytes.length - result.appendPrefix && typeof result.sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(result.sha256) && Number.isSafeInteger(result.writeClock) && isStringList(result.literalCalendarIds) && isRecord(result.recoveryPlan)
    && isRecord(result.recoveryPlan.snapshot) && recoveryPlanFits(result.recoveryPlan, result.appendPrefix + result.bytes.length);
  if (result.kind === 'merge-rename' || result.kind === 'merge-task-time') return job.checkRename === true && result.bytes instanceof Uint8Array
    && typeof result.sha256 === 'string' && /^[a-f0-9]{64}$/.test(result.sha256) && isStringList(result.literalCalendarIds)
    && result.chunkStarts instanceof Uint32Array && result.chunkStarts.length === job.source.chunkStarts.length
    && result.chunkStarts[result.chunkStarts.length - 1] === result.bytes.byteLength && recoveryPlanFits(result.recoveryPlan, result.bytes.byteLength);
  if (result.kind === 'merge-unchanged') return isStringList(result.literalCalendarIds);
  if (result.kind !== 'merge' || !isRecord(result.prepared)) return false;
  const { bytes, sha256, source, literalCalendarIds } = result.prepared;
  if (!(bytes instanceof Uint8Array) || !isRecord(source)) return false;
  const prefix = result.appendPrefix;
  if (prefix !== undefined && (job.checkRename !== true || !job.source.buildingModel || typeof prefix !== 'number' || prefix <= 0
    || prefix !== job.source.chunkStarts[job.source.chunkStarts.length - 2] || bytes.length <= job.source.bytes.length - prefix
    || !isRecord(result.prepared.recoveryPlan) || !isRecord(result.prepared.recoveryPlan.snapshot)
    || !isRecord(source.renameProof) || source.renameProof.checked !== 'full' || source.opened !== undefined)) return false;
  const length = (prefix ?? 0) + bytes.length;
  return typeof sha256 === 'string' && isStringList(literalCalendarIds) && recoveryPlanFits(result.prepared.recoveryPlan, length)
    && source.bytes === bytes && source.sha256 === sha256 && typeof source.schemaName === 'string' && source.chunkStarts instanceof Uint32Array
    && (prefix === undefined || source.chunkStarts[source.chunkStarts.length - 1] === length)
    && source.chunkIds instanceof Int32Array && source.classes instanceof Uint8Array
    && isRecord(source.stepIds) && Array.isArray(source.foreignMembers) && isElementLinkMap(source.elementLinks)
    && (source.foreign === true ? isSourceSlots(source.sourceSlots) : source.sourceSlots === undefined)
    && (source.detached === undefined || (source.foreign === true && isDetached(source.detached, isSourceSlots)))
    && (source.renameProof === undefined || (job.checkRename === true && isRecord(source.renameProof) && source.renameProof.version === 1
      && source.renameProof.sha256 === sha256 && (source.renameProof.checked === 'full'
        || source.renameProof.checked === 'rename' || source.renameProof.checked === 'task-time'
        || source.renameProof.checked === 'task-structure' || source.renameProof.checked === 'relations'
        || source.renameProof.checked === 'resources' || source.renameProof.checked === 'calendars'
        || source.renameProof.checked === 'project-settings' || source.renameProof.checked === 'planning')))
    && typeof source.foreign === 'boolean'
    && typeof source.foreignObjectCount === 'number' && typeof source.buildingModel === 'boolean'
    && (source.lineEnding === '\n' || source.lineEnding === '\r\n') && (source.opened === undefined || isRecord(source.opened));
}

const IFCX_CLASSIFICATIONS: readonly unknown[] = ['own', 'foreign', 'not-ifcx', 'unreadable'] satisfies readonly IfcxClassification[];
export const classificationFits = (value: unknown): value is IfcxClassification => IFCX_CLASSIFICATIONS.includes(value);

export function wireErrorFits(error: unknown): error is IfcSaveWireError {
  return isRecord(error) && typeof error.type === 'string' && Object.prototype.hasOwnProperty.call(CONTENT_ERRORS, error.type)
    && typeof error.name === 'string' && typeof error.message === 'string' && isRecord(error.data)
    && (error.stack === undefined || typeof error.stack === 'string');
}

export function outputFromResult(job: IfcSaveJob, result: IfcSaveResult): IfcOutput {
  if (result.kind === 'merge-append') throw new Error('Opslagworker: de metadata van de geschreven planning ontbreken.');
  if (result.kind === 'writer') return writerOutput(result.bytes, result.literalCalendarIds, result.sha256);
  if (job.kind !== 'merge') throw new Error('Opslagworker: een merge-antwoord op een writer-verzoek.');
  if (result.kind === 'merge-unchanged') {
    const { source } = job;
    return { prepared: { bytes: source.bytes, sha256: source.sha256, source, literalCalendarIds: result.literalCalendarIds },
      literalCalendarIds: result.literalCalendarIds };
  }
  if (result.kind === 'merge-rename' || result.kind === 'merge-task-time') {
    const { bytes, sha256, chunkStarts, literalCalendarIds, recoveryPlan } = result;
    const source: IfcSource = { ...job.source, bytes, sha256, chunkStarts, opened: freeze(job.input, true),
      renameProof: { version: 1, sha256, checked: result.kind === 'merge-rename' ? 'rename' : 'task-time' } };
    return { prepared: { bytes, sha256, source, literalCalendarIds, ...(recoveryPlan ? { recoveryPlan } : {}) }, literalCalendarIds };
  }
  if (result.appendPrefix !== undefined) {
    const prepared = appendIfcBytes(result.prepared, result.appendPrefix, job.source.bytes, freeze(job.input, true));
    return { prepared, literalCalendarIds: prepared.literalCalendarIds };
  }
  const proof = result.prepared.source.renameProof;
  if (proof && proof.checked !== 'full' && result.prepared.source.opened === undefined) {
    const prepared = { ...result.prepared, source: { ...result.prepared.source, opened: freeze(job.input, true) } };
    return { prepared, literalCalendarIds: prepared.literalCalendarIds };
  }
  if (result.prepared.source.opened) freeze(result.prepared.source.opened, true);
  return { prepared: result.prepared, literalCalendarIds: result.prepared.literalCalendarIds };
}

export function writerOutput(bytes: Uint8Array, literalCalendarIds: readonly string[], sha256: string | undefined): Extract<IfcOutput, { readonly content: string }> {
  let content: string | undefined;
  return { bytes, literalCalendarIds, ...(sha256 === undefined ? {} : { sha256 }), get content() { return content ??= new TextDecoder().decode(bytes); } };
}

export function wireError(error: unknown): IfcSaveWireError {
  if (!(error instanceof Error)) return { type: 'Error', name: 'Error', message: String(error), data: {} };
  const type = (Object.keys(CONTENT_ERRORS) as ContentErrorType[]).find(key => error instanceof CONTENT_ERRORS[key])!;
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(error)) if (key !== 'name' && key !== 'message' && key !== 'stack') data[key] = value;
  return { type, name: error.name, message: error.message, ...(error.stack ? { stack: error.stack } : {}), data };
}

export function errorFromWire(wire: IfcSaveWireError): Error {
  const error = Object.create(CONTENT_ERRORS[wire.type].prototype) as Error;
  Object.defineProperty(error, 'message', { value: wire.message, writable: true, configurable: true });
  Object.assign(error, wire.data);
  if (error.name !== wire.name) Object.defineProperty(error, 'name', { value: wire.name, writable: true, configurable: true, enumerable: true });
  if (wire.stack) Object.defineProperty(error, 'stack', { value: wire.stack, writable: true, configurable: true });
  return error;
}
