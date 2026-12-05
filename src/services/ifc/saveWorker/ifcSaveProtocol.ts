import { freeze } from 'immer';
import { reusePlanningStampReceipt, sealFirstPlanningTail, stampVerifiedPlanning, withSourceReceipt } from '@/services/ifc/foreign/ownedPlanningStamp';
import { equalByteSpan } from '@/utils/equalByteSpan';
import { IfcCalendarTimePrecisionError, IfcParseError } from '@/services/ifc/ifcErrors';
import { appendIfcBytes } from '@/services/ifc/foreign/ifcAppendBytes';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { StepIndex, StepScanError } from '@/services/ifc/foreign/stepScanner';
import { openedAtFileDayPrecision } from '@/services/ifc/foreign/openedDayMeasures';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import type { Classification } from '@/services/ifc/foreign/classify';
import type { OpenedForeignScanOutcome } from '@/services/ifc/foreign/foreignScan';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import { assertSameSource, type IfcSource, type PreparedIfcWrite, type RecoveryPlanRanges } from '@/services/ifc/foreign/ifcSource';
import { PROVEN_KINDS, proofCanWriteKind, proofCanWritePlanning, type CalendarEdit, type ProjectSettingsEdit, type RelationEdit, type ResourceEdit, type TaskRename, type TaskSaveIntent, type TaskStructureEdit, type TaskTimeEdit } from '@/services/ifc/foreign/mergeEditIntent';
import { isDetached } from '@/services/ifc/foreign/detached';
import { isSourceSlots } from '@/services/ifc/foreign/sourceSlots';
import { precomputeSha256, rememberVerifiedSha256, XerSourceArchiveValidationError } from '@/services/xerSourceArchive';
import { computeIfcOutputHere, type IfcOutput, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import { packOpeningProof, type OpeningProofProjection } from './openingProofWire';
import {
  applyInputDelta, MirrorMismatchError, ValueBuilder, WorkerMirrors, type OpeningScan, type InputDelta, type MirroredInput, type SliceOps, type ValueChange,
} from './writerInputMirror';

type WriterJob = Extract<IfcSaveJob, { kind: 'writer' }>;
export type IfcSaveWireJob =
  | (Omit<WriterJob, 'input'> & { readonly delta: InputDelta; readonly document?: string })
  | (Extract<IfcSaveJob, { kind: 'merge' }> & { readonly document?: string })
  | { readonly kind: 'merge'; readonly document: string; readonly input: IFCWriteInput; readonly checkRename: true; readonly openingSha256: string;
    readonly placeThenPrepare?: true; readonly keepRenameCandidate?: true; readonly exportCopy?: true };
export type IfcSaveRequest = { readonly id: number; readonly job: IfcSaveWireJob };
type IfcxClassifyRequest = { readonly id: number; readonly classify: Uint8Array };
type ScanOpenRequest = { readonly id: number; readonly scanOpen: Uint8Array };
type BindOpeningRequest = { readonly id: number; readonly bindOpening: {
  readonly document: string; readonly opening: number; readonly source: Omit<IfcSource, 'bytes'>;
} };
type CompleteAppendRequest = { readonly id: number; readonly completeAppend: { readonly document: string; readonly sha256: string } };
type DiscardAppend = { readonly discardAppend: { readonly document: string; readonly sha256: string } };
type ForgetOpening = { readonly forgetOpening: number };
type ForgetSourceScan = { readonly forgetSourceScan: { readonly document: string; readonly opening: number } };
type CopyCandidateRequest = { readonly id: number; readonly copyCandidate: { readonly document: string; readonly opening: number } };
type SourceIdentity = { readonly document: string; readonly source: IfcSource; readonly index: RenameIndex;
  readonly fromOpen?: true; readonly keepRenameCandidate?: true };
type OpeningIdentity = { readonly document: string; readonly opening: number; readonly openingSha256: string;
  readonly openingSchemaName: string; readonly keepRenameCandidate?: true };
export type ProvenIdentity = (SourceIdentity | OpeningIdentity) & { readonly retain?: number };
type RenameSaveRequest = { readonly id: number; readonly rename: ProvenIdentity & { readonly edit: TaskRename } };
type TaskTimesSaveRequest = { readonly id: number; readonly taskTimes: ProvenIdentity & { readonly edits: readonly TaskTimeEdit[] } };
type TaskStructureSaveRequest = { readonly id: number; readonly taskStructure: ProvenIdentity & { readonly edit: TaskStructureEdit } };
type RelationsSaveRequest = { readonly id: number; readonly relations: ProvenIdentity & { readonly edit: RelationEdit } };
type ResourcesSaveRequest = { readonly id: number; readonly resources: ProvenIdentity & { readonly edit: ResourceEdit } };
type CalendarsSaveRequest = { readonly id: number; readonly calendars: ProvenIdentity & { readonly edit: CalendarEdit } };
type ProjectSettingsSaveRequest = { readonly id: number; readonly projectSettings: ProvenIdentity & { readonly edit: ProjectSettingsEdit } };
type PlanningSaveRequest = { readonly id: number; readonly planning: ProvenIdentity & { readonly input: IFCWriteInput } };
export interface InputPart {
  readonly base: number | null;
  readonly version: number;
  readonly index: number;
  readonly ops: SliceOps;
  readonly done: boolean;
}
export type IfcSeedRequest = { readonly seed: string; readonly part: InputPart };
export type IfcForgetRequest = { readonly forget: string };
export type IfcSaveWorkerRequest = IfcSaveRequest | IfcxClassifyRequest | RenameSaveRequest | TaskTimesSaveRequest | TaskStructureSaveRequest | RelationsSaveRequest | ResourcesSaveRequest | CalendarsSaveRequest | ProjectSettingsSaveRequest | PlanningSaveRequest | CopyCandidateRequest | ScanOpenRequest | BindOpeningRequest | CompleteAppendRequest | DiscardAppend
  | IfcSeedRequest | IfcForgetRequest | ForgetOpening | ForgetSourceScan;

export { WorkerMirrors } from './writerInputMirror';

type RenameCandidateUpdate = Pick<RenameIndex, 'data' | 'recoveryPlan' | 'stampReceipt' | 'sourceVersion'>;

export type HeldProof = { readonly writes: readonly TaskSaveIntent['kind'][]; readonly planning: boolean };

type CompactMergeWrite = { readonly bytes: Uint8Array; readonly sha256: string; readonly chunkStarts: Uint32Array;
  readonly literalCalendarIds: readonly string[]; readonly recoveryPlan?: PreparedIfcWrite['recoveryPlan']; readonly candidate?: RenameIndex;
  readonly held?: HeldProof };

export type IfcSaveResult =
  | { readonly kind: 'writer'; readonly bytes: Uint8Array; readonly literalCalendarIds: readonly string[]; readonly sha256?: string }
  | { readonly kind: 'merge'; readonly prepared: PreparedIfcWrite; readonly candidate?: RenameIndex; readonly held?: HeldProof;
      readonly appendPrefix?: number }
  | { readonly kind: 'merge-append'; readonly bytes: Uint8Array; readonly appendPrefix: number; readonly sha256: string;
      readonly writeClock: number; readonly recoveryPlan: RecoveryPlanRanges; readonly literalCalendarIds: readonly string[] }
  | (CompactMergeWrite & ({ readonly kind: 'merge-rename'; readonly openingCandidate?: RenameCandidateUpdate } | { readonly kind: 'merge-task-time' }))
  | { readonly kind: 'merge-unchanged'; readonly literalCalendarIds: readonly string[] };

export type IfcSaveResponse =
  | { readonly started: true }
  | { readonly id: number; readonly result: IfcSaveResult }
  | { readonly id: number; readonly classification: IfcxClassification }
  | { readonly id: number; readonly openScan: OpenedForeignScanOutcome; readonly sha256: string }
  | { readonly id: number; readonly appendSource: Omit<IfcSource, 'bytes' | 'opened'>; readonly candidate: RenameIndex }
  | { readonly id: number; readonly openingProof: RenameIndex | null; readonly retainedSourceScan: boolean;
    readonly openingProjection?: OpeningProofProjection }
  | { readonly id: number; readonly heldCandidate: RenameIndex }
  | { readonly id: number; readonly renameMissing: true; readonly identityMissing?: true }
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
  if (result.kind === 'merge-unchanged') return [];
  if (result.kind === 'merge-append') return [result.bytes.buffer as ArrayBuffer];
  if (result.kind === 'merge' && result.appendPrefix !== undefined) return [result.prepared.bytes.buffer as ArrayBuffer];
  const references = result.kind === 'merge' ? result.prepared.source.foreignReferences : undefined;
  const changes = result.kind === 'merge' ? result.prepared.foreignChanges ?? [] : [];
  const views = result.kind === 'writer' ? [result.bytes] : (result.kind === 'merge-rename' || result.kind === 'merge-task-time')
    ? [result.bytes, result.chunkStarts] : [result.prepared.bytes, result.prepared.source.bytes,
    result.prepared.source.chunkStarts, result.prepared.source.chunkIds, result.prepared.source.classes,
    ...(references ? [references.stepIds, references.groupStart, references.groupSize, references.targetStart, references.targets] : []),
    ...changes.flatMap(change => change.kind === 'gewijzigd' ? [change.oldBytes, change.newBytes] : change.kind === 'teruggezet' ? [change.newBytes] : [change.oldBytes]),
    ...(result.kind === 'merge' ? [...result.prepared.source.detached?.pieces.values() ?? []].map(piece => piece.bytes) : [])];
  const candidate = result.kind === 'writer' ? undefined : result.candidate;
  const candidateData = candidate?.data ?? (result.kind === 'merge-rename' ? result.openingCandidate?.data : undefined);
  if (candidateData) {
    for (const value of Object.values(candidateData)) {
      if (ArrayBuffer.isView(value)) views.push(value as Int32Array);
    }
    if (candidate) views.push(candidate.selection.inD);
  }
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
    const source = mirrors.sourceScans.get(wire.document)?.authenticatedSource;
    if (source?.sha256 !== wire.openingSha256) throw new MirrorMismatchError('geauthenticeerde bron ontbreekt');
    return { kind: 'merge', checkRename: true, input: wire.input, source,
      placeThenPrepare: wire.placeThenPrepare, keepRenameCandidate: wire.keepRenameCandidate, exportCopy: wire.exportCopy };
  }
  if (wire.kind === 'merge') return wire;
  const { delta, document, ...rest } = wire;
  return { ...rest, input: { ...(mirrorDelta(mirrors, document, delta).input as IFCWriteInput) } };
}

async function scanOpening({ id, scanOpen: bytes }: ScanOpenRequest, mirrors: WorkerMirrors):
  Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  const { scanForeignToOpen, foreignScanTransferables } = await import('@/services/ifc/foreign/foreignScan');
  let retained: { index: StepIndex; classification: Classification } | undefined;
  const [sha256, outcome] = await Promise.all([
    precomputeSha256(bytes),
    Promise.resolve().then(() => scanForeignToOpen(bytes, false, (index, classification) => { retained = { index, classification }; })),
  ]);
  let retainedScanBuffers: Set<ArrayBufferLike> | undefined;
  if (retained && outcome.ok) {
    const model = retained;
    const { P, A, C } = model.classification.counts;
    const retainedAppend = outcome.buildingModel && !P && !A && !C && !model.index.danglingRefCount
      ? new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
        const { prepareRetainedRawAppend } = await import('@/services/ifc/foreign/mergeWriter');
        return prepareRetainedRawAppend(model.index, model.classification, bytes, outcome);
      }).catch(() => undefined) : undefined;
    if (retainedAppend) {
      retainedScanBuffers = new Set([outcome.chunkStarts.buffer, outcome.chunkIds.buffer, outcome.literal.buffer,
        outcome.mixedPsetChunks.buffer, outcome.selection.tasks.buffer, outcome.literalQuoteOverrides?.buffer].filter(buffer => buffer !== undefined));
    }
    const entry: OpeningScan = { id, bytes, sha256, ...retained, retainedAppend };
    mirrors.openings.set(id, entry);
    const { classes, sourceSlots, buildingModel, lineEnding } = outcome;
    const foreignMembers = { length: outcome.foreignMembers.length };
    if (!retainedAppend) setTimeout(() => {
      if (mirrors.openings.get(id) !== entry) return;
      void import('@/services/ifc/foreign/mergeNativeRename').then(({ inspectNativeRenameSource }) => {
        if (mirrors.openings.get(id) === entry) {
          entry.native = inspectNativeRenameSource({ bytes, sha256, classes, sourceSlots, buildingModel, lineEnding, foreignMembers }, entry.index) ?? null;
        }
      }).catch(() => { entry.native = null; });
    }, 0);
  }
  const transfer = foreignScanTransferables(outcome).filter(buffer =>
    buffer !== retained?.classification.classes.buffer && !retainedScanBuffers?.has(buffer));
  return { response: { id, openScan: outcome, sha256 }, transfer };
}

type KeepCandidate = (source: IfcSource, candidate: RenameIndex) => HeldProof;

const heldProof = (index: RenameIndex): HeldProof =>
  ({ writes: PROVEN_KINDS.filter(kind => proofCanWriteKind(kind, index)), planning: proofCanWritePlanning(index) });

async function runTaskEdit({ source: observed, index: proof, fromOpen, keepRenameCandidate }: SourceIdentity, intent: TaskSaveIntent,
  keep?: KeepCandidate): Promise<IfcSaveResult | undefined> {
  const source = verifiedEditSource(observed, proof, fromOpen);
  if (!source || proof.requiresWholePlanningProjection) return undefined;
  const written = await (intent.kind === 'rename'
    ? import('@/services/ifc/foreign/mergeTaskNameVerification').then(({ writeVerifiedTaskRename }) =>
      writeVerifiedTaskRename(source, proof, intent.edit))
    : intent.kind === 'task-time'
      ? import('@/services/ifc/foreign/mergeTaskTimeVerification').then(({ writeVerifiedTaskTimes }) =>
        writeVerifiedTaskTimes(source, proof, intent.edits))
      : writeOwnedEdit(source, proof, intent)).catch(() => undefined);
  if (!written) return undefined;
  if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) {
    const { checkProvenMergeOutput } = await import('@/services/ifc/foreign/mergeWriter');
    await checkProvenMergeOutput(source, written.prepared);
  }
  const { prepared, index } = await stampVerifiedPlanning(written);
  const candidate = keepRenameCandidate ? withSourceReceipt(index, prepared.source) : undefined;
  const proofReply = !candidate ? {} : keep ? { held: keep(prepared.source, candidate) } : { candidate };
  if (intent.kind !== 'rename' && intent.kind !== 'task-time') {
    return { kind: 'merge', prepared: { ...prepared, source: { ...prepared.source, opened: undefined } }, ...proofReply };
  }
  return { kind: intent.kind === 'rename' ? 'merge-rename' : 'merge-task-time',
    bytes: prepared.bytes, sha256: prepared.sha256, chunkStarts: prepared.source.chunkStarts,
    literalCalendarIds: prepared.literalCalendarIds, ...(prepared.recoveryPlan ? { recoveryPlan: prepared.recoveryPlan } : {}), ...proofReply };
}

function provenIdentity(identity: ProvenIdentity, mirrors: WorkerMirrors): SourceIdentity | undefined {
  if (!('opening' in identity)) return identity;
  const held = mirrors.provenCandidates.get(identity.document);
  if (held?.id === identity.opening) {
    return held.source.sha256 === identity.openingSha256 && held.source.schemaName === identity.openingSchemaName
      ? { source: held.source, index: held.index, document: identity.document, keepRenameCandidate: identity.keepRenameCandidate } : undefined;
  }
  const scan = mirrors.sourceScans.get(identity.document);
  if (scan?.id !== identity.opening || scan.sha256 !== identity.openingSha256 || !scan.openingRename
    || scan.openingRename.source.schemaName !== identity.openingSchemaName) return undefined;
  return { ...scan.openingRename, document: identity.document, fromOpen: true, keepRenameCandidate: identity.keepRenameCandidate };
}

function candidateKeeper(identity: ProvenIdentity, mirrors: WorkerMirrors) {
  let kept = false;
  const keep: KeepCandidate | undefined = identity.retain === undefined ? undefined : (source, candidate) => {
    mirrors.sourceScans.delete(identity.document);
    mirrors.provenCandidates.set(identity.document, { id: identity.retain!, source, index: candidate });
    kept = true;
    return heldProof(candidate);
  };
  return { keep, transfer: (result: IfcSaveResult) => kept ? [] : resultTransfer(result) };
}

async function answerTaskEdit(id: number, identity: ProvenIdentity, intent: TaskSaveIntent, mirrors: WorkerMirrors):
  Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  const known = provenIdentity(identity, mirrors);
  if (!known) return { response: { id, renameMissing: true, identityMissing: true }, transfer: [] };
  const keeper = candidateKeeper(identity, mirrors);
  const result = await runTaskEdit(known, intent, keeper.keep);
  return result ? { response: { id, result }, transfer: keeper.transfer(result) } : { response: { id, renameMissing: true }, transfer: [] };
}

function verifiedEditSource(observed: IfcSource, proof: RenameIndex, fromOpen?: true): IfcSource | undefined {
  if (observed.detached) return undefined;
  const version = proof.sourceVersion;
  if (version) {
    if (version.sha256 !== observed.sha256 || version.schemaName !== observed.schemaName
      || version.byteLength !== observed.bytes.byteLength) return undefined;
    rememberVerifiedSha256(observed.bytes, version.sha256);
    reusePlanningStampReceipt(observed.bytes, proof.stampReceipt);
  }
  const source = fromOpen ? { ...observed, renameProof: { version: 1, sha256: observed.sha256, checked: 'full' } as const }
    : observed.renameProof?.sha256 === observed.sha256 ? observed : undefined;
  return source && openedAtFileDayPrecision(new StepIndex({ ...proof.data, bytes: observed.bytes }), source);
}

function preloadOwnedVerifiers() {
  void Promise.all([
    import('@/services/ifc/foreign/mergeTaskNameVerification'),
    import('@/services/ifc/foreign/mergeTaskTimeVerification'),
    import('@/services/ifc/foreign/mergeTaskStructureVerification'),
    import('@/services/ifc/foreign/mergeRelationVerification'),
    import('@/services/ifc/foreign/mergeResourceVerification'),
    import('@/services/ifc/foreign/mergeCalendarVerification'),
    import('@/services/ifc/foreign/mergeProjectSettingsVerification'),
  ]).catch(() => undefined);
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

export async function recoverPlacedAppend(job: Extract<IfcSaveJob, { kind: 'merge' }>, preview: Extract<IfcSaveResult, { kind: 'merge-append' }>): Promise<PreparedIfcWrite> {
  const { scanForeignToOpen } = await import('@/services/ifc/foreign/foreignScan');
  const { source } = job, { bytes } = source;
  let graph: { index: StepIndex; classification: Classification } | undefined;
  const scan = scanForeignToOpen(bytes, false, (index, classification) => { graph = { index, classification }; });
  if (!scan.ok || !graph) throw new Error('De openingsindex van de geplaatste planning kon niet worden hersteld.');
  const { prepareRetainedRawAppend, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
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

export function handleIfcMirrorRequest(request: IfcSeedRequest | IfcForgetRequest | ForgetOpening | ForgetSourceScan | DiscardAppend, mirrors: WorkerMirrors): void {
  if ('seed' in request) {
    try {
      receivePart(mirrors, request.seed, request.part);
    } catch {
      mirrors.delete(request.seed);
    }
    return;
  }
  if ('forget' in request) {
    mirrors.sourceScans.delete(request.forget);
    mirrors.provenCandidates.delete(request.forget);
    mirrors.pendingAppends.delete(request.forget);
    mirrors.delete(request.forget);
    return;
  }
  if ('forgetSourceScan' in request) {
    const { document, opening } = request.forgetSourceScan;
    if (mirrors.sourceScans.get(document)?.id === opening) mirrors.sourceScans.delete(document);
    if (mirrors.provenCandidates.get(document)?.id === opening) mirrors.provenCandidates.delete(document);
    return;
  }
  if ('forgetOpening' in request) {
    mirrors.openings.delete(request.forgetOpening);
    return;
  }
  const { document, sha256 } = request.discardAppend;
  if (mirrors.pendingAppends.get(document)?.sha256 === sha256) mirrors.pendingAppends.delete(document);
}

async function handleIfcControlRequest(
  request: Exclude<Extract<IfcSaveWorkerRequest, { readonly id: number }>, IfcSaveRequest>, mirrors: WorkerMirrors,
  workerInput?: true,
): Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  if ('completeAppend' in request) {
    const { document, sha256 } = request.completeAppend;
    const pending = mirrors.pendingAppends.get(document);
    if (!pending || pending.sha256 !== sha256) throw new MirrorMismatchError('uitvoer van de eerste modelopslag ontbreekt');
    try { return { response: { id: request.id, ...await pending.finish() }, transfer: [] }; }
    finally { if (mirrors.pendingAppends.get(document) === pending) mirrors.pendingAppends.delete(document); }
  }
  if ('scanOpen' in request) return await scanOpening(request, mirrors);
  if ('copyCandidate' in request) {
    const { document, opening } = request.copyCandidate;
    const held = mirrors.provenCandidates.get(document);
    return { response: held?.id === opening ? { id: request.id, heldCandidate: held.index } : { id: request.id, renameMissing: true }, transfer: [] };
  }
  if ('bindOpening' in request) {
    const { source, opening, document } = request.bindOpening;
    const scan = mirrors.openings.get(opening);
    mirrors.openings.delete(opening);
    if (!scan || scan.sha256 !== source.sha256 || !source.foreign || !source.opened || source.detached) {
      return { response: { id: request.id, openingProof: null, retainedSourceScan: false }, transfer: [] };
    }
    const authenticatedSource = { ...source, bytes: scan.bytes };
    if (scan.retainedAppend) {
      assertSameSource(scan.index, scan.classification, authenticatedSource);
      if (source.chunkStarts.length !== scan.index.count + 1 || source.chunkStarts[scan.index.count] !== scan.bytes.length
        || source.chunkStarts.subarray(0, scan.index.count).some((offset, part) => offset !== scan.index.start(part))) {
        return { response: { id: request.id, openingProof: null, retainedSourceScan: false }, transfer: [] };
      }
      mirrors.sourceScans.set(document, { ...scan, authenticatedSource });
      return { response: { id: request.id, openingProof: null, retainedSourceScan: true }, transfer: [] };
    }
    const { readOpeningProof } = await import('./mergeRenameWorker');
    const index = await readOpeningProof(authenticatedSource, scan).catch(() => undefined);
    if (index) preloadOwnedVerifiers();
    mirrors.sourceScans.set(document, index ? { ...scan, openingRename: { source: authenticatedSource, index } } : scan);
    const proof = index && workerInput ? packOpeningProof(index) : { openingProof: index ?? null };
    return { response: { id: request.id, ...proof, retainedSourceScan: true }, transfer: [] };
  }
  if ('rename' in request) {
    const { rename } = request;
    const identity = provenIdentity(rename, mirrors);
    if (!identity) return { response: { id: request.id, renameMissing: true, identityMissing: true }, transfer: [] };
    if ('opening' in rename) mirrors.sourceScans.delete(rename.document);
    const keeper = candidateKeeper(rename, mirrors);
    const result = await runTaskEdit(identity, { kind: 'rename', edit: rename.edit }, keeper.keep);
    if ('opening' in rename && result?.kind === 'merge-rename' && result.candidate && !result.held) {
      const { candidate, ...output } = result;
      const { data, recoveryPlan, stampReceipt, sourceVersion } = candidate;
      const compact = { ...output, openingCandidate: { data, recoveryPlan, stampReceipt, sourceVersion } };
      return { response: { id: request.id, result: compact }, transfer: keeper.transfer(compact) };
    }
    return result ? { response: { id: request.id, result }, transfer: keeper.transfer(result) }
      : { response: { id: request.id, renameMissing: true }, transfer: [] };
  }
  if ('taskTimes' in request) return answerTaskEdit(request.id, request.taskTimes, { kind: 'task-time', edits: request.taskTimes.edits }, mirrors);
  if ('taskStructure' in request) {
    return answerTaskEdit(request.id, request.taskStructure, { kind: 'task-structure', edit: request.taskStructure.edit }, mirrors);
  }
  if ('relations' in request) return answerTaskEdit(request.id, request.relations, { kind: 'relations', edit: request.relations.edit }, mirrors);
  if ('resources' in request) return answerTaskEdit(request.id, request.resources, { kind: 'resources', edit: request.resources.edit }, mirrors);
  if ('calendars' in request) return answerTaskEdit(request.id, request.calendars, { kind: 'calendars', edit: request.calendars.edit }, mirrors);
  if ('projectSettings' in request) {
    return answerTaskEdit(request.id, request.projectSettings, { kind: 'project-settings', edit: request.projectSettings.edit }, mirrors);
  }
  if ('planning' in request) {
    const identity = provenIdentity(request.planning, mirrors);
    if (!identity) return { response: { id: request.id, renameMissing: true, identityMissing: true }, transfer: [] };
    const { source: observed, index, fromOpen, keepRenameCandidate } = identity;
    const source = verifiedEditSource(observed, index, fromOpen);
    if (source) {
      const { writeVerifiedPlanning } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
      const written = await writeVerifiedPlanning(source, index, request.planning.input).catch(() => undefined);
      if (written) {
        if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) {
          const { checkProvenMergeOutput } = await import('@/services/ifc/foreign/mergeWriter');
          await checkProvenMergeOutput(source, written.prepared);
        }
        const sealed = await stampVerifiedPlanning(written);
        const { prepared } = sealed;
        const candidate = keepRenameCandidate ? withSourceReceipt(sealed.index, prepared.source) : undefined;
        const keeper = candidateKeeper(request.planning, mirrors);
        const proofReply = !candidate ? {} : keeper.keep ? { held: keeper.keep(prepared.source, candidate) } : { candidate };
        const result: IfcSaveResult = { kind: 'merge', prepared: { ...prepared, source: { ...prepared.source, opened: undefined } },
          ...proofReply };
        return { response: { id: request.id, result }, transfer: keeper.transfer(result) };
      }
    }
    return { response: { id: request.id, renameMissing: true }, transfer: [] };
  }
  const { classifyIfcx } = await import('@/services/ifc/ifcx/ifcxReader');
  return { response: { id: request.id, classification: classifyIfcx(request.classify) }, transfer: [] };
}

export async function handleIfcSaveRequest(
  request: Extract<IfcSaveWorkerRequest, { readonly id: number }>, mirrors: WorkerMirrors = new WorkerMirrors(),
  workerInput?: true,
): Promise<{ response: IfcSaveResponse; transfer: ArrayBuffer[] }> {
  try {
    if (!('job' in request)) return await handleIfcControlRequest(request, mirrors, workerInput);
    let job: IfcSaveJob;
    try {
      job = jobFromWire(request.job, mirrors);
    } catch (error) {
      if (error instanceof MirrorMismatchError) return { response: { id: request.id, mirrorMissing: true }, transfer: [] };
      throw error;
    }
    const doc = request.job.document;
    if (job.kind === 'merge' && job.checkRename && doc !== undefined) {
      const { runCheckedMerge } = await import('./mergeRenameWorker');
      const result = await runCheckedMerge(job, doc, mirrors, workerInput);
      return { response: { id: request.id, result }, transfer: resultTransfer(result) };
    }
    const result = await runIfcSaveJob(job);
    return { response: { id: request.id, result }, transfer: resultTransfer(result) };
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

const heldFits = (held: unknown) => held === undefined || (isRecord(held) && typeof held.planning === 'boolean'
  && Array.isArray(held.writes) && held.writes.every(kind => (PROVEN_KINDS as readonly unknown[]).includes(kind)));

export function resultFits(job: IfcSaveJob, result: unknown): result is IfcSaveResult {
  if (!isRecord(result) || !heldFits(result.held)) return false;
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
