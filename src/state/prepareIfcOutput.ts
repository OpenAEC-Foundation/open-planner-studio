import { plainWriteLiteralCalendarIds, writeIFCWithChoices, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { hasForeignContent, type IfcSource, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { spendPlanOnlyConfirmation, type PlanOnlyConfirmation, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import type { DocumentFileFormat } from './documentContractTypes';
import { versionGuarded } from './versionGuard';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { utf8BomLength } from '@/services/ifc/foreign/stepScanner';
import type { FileData } from '@/services/fileAccess/fileAccessTypes';
import type { TargetFingerprint } from './documentContractTypes';
import { ifcFullWriteBlocked, ifcSaveBlocked } from './ifcForeignGuard';
import type { IFCSaveSource, IFCWriteInput } from './ifcSaveInput';

export type IfcOutput =
  | { readonly content: string; readonly bytes?: Uint8Array; readonly sha256?: string; readonly literalCalendarIds: readonly string[]; readonly prepared?: never }
  | { readonly content?: never; readonly bytes?: never; readonly sha256?: never; readonly literalCalendarIds: readonly string[]; readonly prepared: PreparedIfcWrite };

export type IfcSaveJob =
  | { readonly kind: 'writer'; readonly input: IFCWriteInput; readonly format?: 'ifcx' }
  | { readonly kind: 'merge'; readonly input: IFCWriteInput; readonly source: IfcSource; readonly checkRename?: true;
      readonly keepRenameCandidate?: true };

export type IfcOutputCompute = ((job: IfcSaveJob, stop?: AbortSignal, document?: string) => Promise<IfcOutput>) & {
  finishRename?(document: string, source?: IfcSource, discardOnly?: IfcSource): void;
  waitForOpening?(document: string, job: IfcSaveJob): Promise<boolean> | undefined;
  stopWaitingForOpening?(document?: string): void;
};

export function computeForDocument(compute: IfcOutputCompute | undefined, document: string): IfcOutputCompute | undefined {
  return compute && ((job, stop) => compute(job, stop, document));
}

async function writeIfcxOutput(input: WriteIFCInput): Promise<IfcOutput> {
  const { writeIfcx } = await import('@/services/ifc/ifcx');
  return { content: writeIfcx(input), literalCalendarIds: plainWriteLiteralCalendarIds(input) };
}

export async function computeIfcOutputHere(job: IfcSaveJob): Promise<IfcOutput> {
  if (job.kind === 'writer') return job.format === 'ifcx' ? writeIfcxOutput(job.input) : writeIFCWithChoices(job.input);
  const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
  const prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined,
    job.checkRename && { checkRename: true });
  return { prepared, literalCalendarIds: prepared.literalCalendarIds };
}

type WrittenFingerprint = (() => TargetFingerprint | Promise<TargetFingerprint>) | null;
type FeatureFlags = Parameters<typeof ifcForeignContentEnabled>[0];

export function documentSaveCompute(
  featureFlags: FeatureFlags, worker: IfcOutputCompute | undefined, format: DocumentFileFormat,
): IfcOutputCompute {
  if (format === 'ifcx') {
    if (!worker) return () => Promise.reject(new IfcSaveWorkerError('not-started', 'IFCX rekent alleen in de opslagworker.'));
    return (job, stop) => worker(job.kind === 'writer' ? { ...job, format } : job, stop);
  }
  const compute = worker ?? computeIfcOutputHere;
  if (!ifcForeignContentEnabled(featureFlags)) return compute;
  return (job, stop) => compute(job.kind === 'writer' ? job : { ...job, keepRenameCandidate: true }, stop).then(encodedOnce);
}

export function writtenFingerprint(
  document: { autoSaveToFile: boolean; knownTargetFingerprint: TargetFingerprint | null; ui: { featureFlags: FeatureFlags; autoSaveByDefault: boolean } },
  format: DocumentFileFormat, output: IfcOutput, written?: FileData,
): WrittenFingerprint {
  const autoSave = document.knownTargetFingerprint?.autoSave || (document.autoSaveToFile && document.ui.autoSaveByDefault && format === 'ifc');
  if (output.prepared || (!autoSave && !versionGuarded(document.ui.featureFlags, format))) return null;
  return () => {
    const data = written ?? output.bytes ?? output.content;
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const byteLength = bytes.byteLength, bom = { ...bomMark(bytes), ...(autoSave ? { autoSave: true as const } : {}) };
    const known = written === undefined || written === output.bytes ? output.sha256 : undefined;
    return known !== undefined ? { sha256: known, byteLength, origin: 'written', ...bom }
      : precomputeSha256(bytes).then((sha256): TargetFingerprint => ({ sha256, byteLength, origin: 'written', ...bom }));
  };
}

export function bomMark(bytes: Uint8Array): { readonly utf8Bom?: true } {
  return utf8BomLength(bytes) > 0 ? { utf8Bom: true } : {};
}

const UTF8_BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

export function withUtf8Bom(data: FileData): FileData {
  if (typeof data === 'string') return `\uFEFF${data}`;
  const bytes = new Uint8Array(UTF8_BOM.length + data.byteLength);
  bytes.set(UTF8_BOM);
  bytes.set(data, UTF8_BOM.length);
  return bytes;
}

export class IfcWriteBlockedError extends Error {
  readonly code = 'IFC_WRITE_BLOCKED';
  constructor() {
    super('IFC-uitvoer is geblokkeerd: bron ontbreekt, flag staat uit of alleen planning is gevraagd.');
    this.name = 'IfcWriteBlockedError';
  }
}

type GuardState = IFCSaveSource & Parameters<typeof ifcFullWriteBlocked>[0];

export function prepareDocumentWrite(
  state: GuardState, input: IFCWriteInput, format: DocumentFileFormat, worker?: IfcOutputCompute, planOnly?: PlanOnlyConfirmation,
): Promise<IfcOutput> {
  const references = format === 'ifcx' ? state.ifcxReferences : null;
  return prepareIfcOutput(state, references ? { ...input, ...references } : input, planOnly,
    documentSaveCompute(state.ui.featureFlags, worker, format));
}

export function encodedOnce(output: IfcOutput): IfcOutput {
  if (output.prepared || output.bytes !== undefined) return output;
  return { ...output, bytes: new TextEncoder().encode(output.content) };
}

export function planOnlyQuestionApplies(
  state: Parameters<typeof ifcFullWriteBlocked>[0] & Pick<IFCSaveSource, 'ifcxReferences'>, reason: PlanOnlyReason,
): boolean {
  if (reason === 'ifcxModelSaveAsIfc') return !!state.ifcxReferences && !ifcSaveBlocked(state);
  if (reason === 'ifcxXerArchive' || !ifcForeignContentEnabled(state.ui.featureFlags)) return false;
  const missing = state.foreignSourceMark?.sourceMissing === true;
  if (reason === 'ifcxSaveAs') return missing || hasForeignContent(state.ifcSource);
  return reason === 'missingSourceSaveAs'
    ? missing && !hasForeignContent(state.ifcSource)
    : !missing && hasForeignContent(state.ifcSource);
}

export async function prepareIfcOutput(
  state: GuardState, input: IFCWriteInput, planOnly?: PlanOnlyConfirmation, compute: IfcOutputCompute = computeIfcOutputHere,
): Promise<IfcOutput> {
  if (planOnly) {
    if (!spendPlanOnlyConfirmation(planOnly) || input.writeMode !== 'planOnly'
      || !planOnlyQuestionApplies(state, planOnly.reason)) throw new IfcWriteBlockedError();
    return compute({ kind: 'writer', input });
  }
  if (ifcFullWriteBlocked(state)) throw new IfcWriteBlockedError();
  if (!hasForeignContent(state.ifcSource)) return compute({ kind: 'writer', input });
  if (input.writeMode !== 'merge') throw new IfcWriteBlockedError();
  return compute({ kind: 'merge', input, source: state.ifcSource!, checkRename: true });
}
