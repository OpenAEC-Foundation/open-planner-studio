import { writeIFCWithChoices, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { hasForeignContent, type IfcSource, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { spendPlanOnlyConfirmation, type PlanOnlyConfirmation, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import type { DocumentFileFormat } from './documentContractTypes';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { fileFingerprint } from '@/services/ifc/fileFingerprint';
import { utf8BomLength } from '@/services/ifc/foreign/stepScanner';
import type { FileData } from '@/services/fileAccess/fileAccessTypes';
import type { TargetFingerprint } from './documentContractTypes';
import { ifcFullWriteBlocked, ifcSaveBlocked } from './ifcForeignGuard';
import type { IFCSaveSource, IFCWriteInput } from './ifcSaveInput';
import { IfcxTargetChangedError } from '@/services/ifc/ifcx/ifcxErrors';
import { ifcxReferencesOf } from './ifcxReferencesOf';
import type { IfcxSource, IfcxWriteSource } from '@/services/ifc/ifcx/ifcxSource';

export type IfcOutput =
  | { readonly content: string; readonly bytes?: Uint8Array; readonly sha256?: string; readonly literalCalendarIds: readonly string[]; readonly prepared?: never;
      readonly ifcxSource?: IfcxSource; readonly written?: string; readonly sourceText?: string }
  | { readonly content?: never; readonly bytes?: never; readonly sha256?: never; readonly literalCalendarIds: readonly string[]; readonly prepared: PreparedIfcWrite };

export type IfcSaveJob =
  | { readonly kind: 'writer'; readonly input: IFCWriteInput; readonly format?: 'ifcx'; readonly into?: IfcxWriteSource; readonly onto?: string }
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

export function intoWithoutUnusedOpened(into: IfcxWriteSource, onto: string | undefined): IfcxWriteSource {
  const wholeOwnWrite = into.own && (onto === undefined || onto === into.text);
  if (!into.opened || (!wholeOwnWrite && into.written === undefined)) return into;
  const { opened: _opened, ...rest } = into;
  return rest;
}

async function writeIfcxOutput(input: WriteIFCInput, into?: IfcxWriteSource, onto?: string): Promise<IfcOutput> {
  if (into) {
    const { writeIntoIfcxSource } = await import('@/services/ifc/ifcx/ifcxSource');
    return writeIntoIfcxSource(input, into, onto);
  }
  const { writeIfcxWithChoices } = await import('@/services/ifc/ifcx');
  return writeIfcxWithChoices(input);
}

export async function computeIfcOutputHere(job: IfcSaveJob): Promise<IfcOutput> {
  if (job.kind === 'writer') return job.format === 'ifcx' ? writeIfcxOutput(job.input, job.into, job.onto) : writeIFCWithChoices(job.input);
  const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
  const prepared = await prepareIfcWrite(job.input, job.source, undefined, undefined,
    job.checkRename && { checkRename: true });
  return { prepared, literalCalendarIds: prepared.literalCalendarIds };
}

type WrittenFingerprint = (() => TargetFingerprint | Promise<TargetFingerprint>) | null;

function ifcxSourceForSave({ mergedText, ...into }: IfcxSource) {
  return { into, onto: mergedText };
}

function documentSaveCompute(worker: IfcOutputCompute | undefined, format: DocumentFileFormat, into: IfcxSource | null): IfcOutputCompute {
  const compute = worker ?? computeIfcOutputHere;
  if (format === 'ifcx') {
    return async (job, stop) => {
      if (job.kind !== 'writer') return compute(job, stop);
      const output = await compute({ ...job, format, ...(into && ifcxSourceForSave(into)) }, stop);
      if (output.prepared) return output;
      const { written, sourceText, ...rest } = output;
      return { ...rest, ifcxSource: { text: sourceText ?? output.content, opened: job.input, ...(written === undefined ? {} : { written }),
        ...(sourceText === undefined || sourceText === output.content ? {} : { mergedText: output.content }),
        ...(!into || into.own ? { own: true as const } : {}) } };
    };
  }
  return (job, stop) => compute(job.kind === 'writer' ? job : { ...job, keepRenameCandidate: true }, stop).then(encodedOnce);
}

export function ontoCurrent(compute: IfcOutputCompute | undefined, onto: string | undefined, refused?: () => void): IfcOutputCompute | undefined {
  if (onto === undefined) return compute;
  const writer = compute ?? computeIfcOutputHere;
  return async (job, stop, document) => {
    if (job.kind !== 'writer' || !job.into) return writer(job, stop, document);
    try {
      return await writer({ ...job, onto }, stop, document);
    } catch (error) {
      if (!refused || !(error instanceof IfcxTargetChangedError)) throw error;
      refused();
      return writer(job, stop, document);
    }
  };
}

export function writtenFingerprint(
  output: IfcOutput, written?: FileData,
): WrittenFingerprint {
  if (output.prepared) return null;
  return () => {
    const data = written ?? output.bytes ?? output.content;
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const known = written === undefined || written === output.bytes ? output.sha256 : undefined;
    const writtenVersion = (sha256: string): TargetFingerprint => ({ ...fileFingerprint(bytes, sha256), origin: 'written' });
    return known !== undefined ? writtenVersion(known) : precomputeSha256(bytes).then(writtenVersion);
  };
}

const UTF8_BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

export function withUtf8Bom(data: FileData): FileData {
  if (typeof data === 'string') return data.startsWith('\uFEFF') ? data : `\uFEFF${data}`;
  if (utf8BomLength(data)) return data;
  const bytes = new Uint8Array(UTF8_BOM.length + data.byteLength);
  bytes.set(UTF8_BOM);
  bytes.set(data, UTF8_BOM.length);
  return bytes;
}

export class IfcWriteBlockedError extends Error {
  readonly code = 'IFC_WRITE_BLOCKED';
  constructor() {
    super('IFC-uitvoer is geblokkeerd: bron ontbreekt of alleen planning is gevraagd.');
    this.name = 'IfcWriteBlockedError';
  }
}

type GuardState = IFCSaveSource & Parameters<typeof ifcFullWriteBlocked>[0];
type DocumentState = GuardState & { readonly ifcxSource?: IfcxSource | null };

export function prepareDocumentWrite(
  state: DocumentState, input: IFCWriteInput, format: DocumentFileFormat, worker?: IfcOutputCompute, planOnly?: PlanOnlyConfirmation,
): Promise<IfcOutput> {
  const references = format === 'ifcx' ? ifcxReferencesOf(state) : null;
  return prepareIfcOutput(state, references ? { ...input, ...references } : input, planOnly,
    documentSaveCompute(worker, format, format === 'ifcx' ? state.ifcxSource ?? null : null));
}

export function encodedOnce(output: IfcOutput): IfcOutput {
  if (output.prepared || output.bytes !== undefined) return output;
  return { ...output, bytes: new TextEncoder().encode(output.content) };
}

export function planOnlyQuestionApplies(
  state: Parameters<typeof ifcSaveBlocked>[0] & Pick<IFCSaveSource, 'ifcxReferences'>, reason: PlanOnlyReason,
): boolean {
  if (reason === 'ifcxModelSaveAsIfc') return !!state.ifcxReferences && !ifcSaveBlocked(state);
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
