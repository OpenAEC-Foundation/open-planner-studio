import type { RecoveryIfcxMark, TargetFingerprint } from '@/state/documentContract';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';
import { RecoveryManifestError } from './recoveryManifest';

const encoded = new WeakMap<IfcxModelReferences, string>();

export function storeIfcxReferences(references: IfcxModelReferences): string {
  const cached = encoded.get(references);
  if (cached) return cached;
  const stored = JSON.stringify(references, (_key, value: unknown) => value instanceof Map ? { $map: [...value] } : value);
  encoded.set(references, stored);
  return stored;
}

export function readIfcxReferences(stored: string): IfcxModelReferences {
  const fields = JSON.parse(stored, (_key, value) =>
    value && typeof value === 'object' && Object.keys(value).length === 1 && Array.isArray(value.$map)
      ? new Map(value.$map) : value) as IfcxModelReferences;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)
    || [fields.elementLinks, fields.work, fields.workReferences].some(map => map !== undefined && !(map instanceof Map))) throw new RecoveryManifestError('invalid-shape');
  return fields;
}

export function ifcxMetaFields(record: object | null | undefined): { ifcx?: RecoveryIfcxMark } {
  const value = (record as { ifcx?: unknown } | null | undefined)?.ifcx;
  if (typeof value !== 'object' || value === null) return {};
  const { known, references, targetRecentId, targetHandle, modelHandle, modelLocation, format, lossless, utf8Bom, retainedText, mergeBase } = value as RecoveryIfcxMark;
  if (retainedText !== undefined && (typeof retainedText !== 'string' || !retainedText)) throw new RecoveryManifestError('invalid-shape');
  if (mergeBase !== undefined && (typeof mergeBase?.text !== 'string' || typeof mergeBase?.written !== 'string')) {
    throw new RecoveryManifestError('invalid-shape');
  }
  const fingerprint = fingerprintOf(known);
  return { ifcx: { known: fingerprint, ...(lossless === true || mergeBase ? { lossless: true as const } : {}),
    ...(utf8Bom === true && { utf8Bom }),
    ...(retainedText && { retainedText }),
    ...(mergeBase && { mergeBase: { text: mergeBase.text, written: mergeBase.written } }),
    ...(fingerprint && targetHandle?.kind === 'file' ? { targetHandle } : {}), ...(references ? {
    ...(modelHandle?.kind === 'file' ? { modelHandle } : {}),
    references, ...(format === 'ifc' ? { format } : {}), ...(targetRecentId ? { targetRecentId } : {}), ...(modelLocation ? { modelLocation } : {}),
  } : {}) } };
}

function fingerprintOf(value: unknown): TargetFingerprint | null {
  if (typeof value !== 'object' || value === null) return null;
  const { sha256, byteLength, origin, utf8Bom } = value as Record<string, unknown>;
  return typeof sha256 === 'string' && sha256.length > 0 && typeof byteLength === 'number' && Number.isSafeInteger(byteLength)
    && byteLength >= 0 && (origin === 'opened' || origin === 'written')
    ? { sha256, byteLength, origin, ...(utf8Bom === true ? { utf8Bom } : {}) } : null;
}

export function sameRecoveryIfcx(a: { ifcx?: RecoveryIfcxMark }, b: { ifcx?: RecoveryIfcxMark }): boolean {
  const x = a.ifcx?.known ?? null;
  const y = b.ifcx?.known ?? null;
  return !!a.ifcx === !!b.ifcx && x?.sha256 === y?.sha256 && x?.byteLength === y?.byteLength && x?.origin === y?.origin
    && x?.utf8Bom === y?.utf8Bom && a.ifcx?.utf8Bom === b.ifcx?.utf8Bom
    && sameModelText(a.ifcx, b.ifcx)
    && a.ifcx?.references === b.ifcx?.references && a.ifcx?.targetRecentId === b.ifcx?.targetRecentId
    && a.ifcx?.targetHandle === b.ifcx?.targetHandle && a.ifcx?.modelHandle === b.ifcx?.modelHandle
    && a.ifcx?.modelLocation === b.ifcx?.modelLocation && a.ifcx?.format === b.ifcx?.format && a.ifcx?.lossless === b.ifcx?.lossless;
}

const WEB_INLINE_TEXT_LIMIT = 65_536;
type ModelText = Pick<RecoveryIfcxMark, 'retainedText' | 'mergeBase'>;

export interface WebIfcxText extends ModelText {
  revision: string;
}

interface TextMark {
  length: number;
  checksum: number;
}

export interface WebTextReference {
  revision: string;
  retained?: TextMark;
  base?: TextMark;
  written?: TextMark;
}

function fnv1aCodeUnits(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

function textMark(text?: string): TextMark | undefined {
  return text === undefined ? undefined : { length: text.length, checksum: fnv1aCodeUnits(text) };
}

function validMark(mark: TextMark): boolean {
  return !!mark && !Array.isArray(mark) && Number.isSafeInteger(mark.length) && mark.length >= 0
    && Number.isInteger(mark.checksum) && (mark.checksum >>> 0) === mark.checksum;
}

function matchesMark(value: unknown, mark?: TextMark): boolean {
  if (!mark) return value === undefined;
  return typeof value === 'string' && value.length === mark.length && fnv1aCodeUnits(value) === mark.checksum;
}

export function validTextReference({ ifcx, textRef }: { ifcx?: RecoveryIfcxMark; textRef?: WebTextReference }): boolean {
  if (!textRef || Array.isArray(textRef) || typeof textRef.revision !== 'string' || !textRef.revision
    || !ifcx || typeof ifcx !== 'object' || Array.isArray(ifcx)
    || ifcx.retainedText !== undefined || ifcx.mergeBase !== undefined) return false;
  const { retained, base, written } = textRef;
  return (retained !== undefined || base !== undefined)
    && (retained === undefined || (validMark(retained) && retained.length > 0))
    && (base === undefined ? written === undefined : validMark(base) && written !== undefined && validMark(written));
}

export function matchesWebText(text: WebIfcxText, ref: WebTextReference): boolean {
  return !!text && !Array.isArray(text) && text.revision === ref.revision
    && matchesMark(text.retainedText, ref.retained)
    && (ref.base === undefined ? text.mergeBase === undefined
      : !!text.mergeBase && !Array.isArray(text.mergeBase)
        && matchesMark(text.mergeBase.text, ref.base) && matchesMark(text.mergeBase.written, ref.written));
}

function sameModelText(a?: ModelText, b?: ModelText): boolean {
  return a?.retainedText === b?.retainedText && a?.mergeBase?.text === b?.mergeBase?.text && a?.mergeBase?.written === b?.mergeBase?.written;
}

export interface CommittedWebText {
  text: WebIfcxText;
  textRef: WebTextReference;
}

export function webIfcxFields(
  document: { ifcx?: RecoveryIfcxMark }, previous: WebTextReference | undefined, last: CommittedWebText | undefined,
  allowSeparation: () => boolean, newRevision: () => string,
): { ifcx?: RecoveryIfcxMark; textRef?: WebTextReference; text?: WebIfcxText } {
  const { ifcx } = ifcxMetaFields(document);
  if (!ifcx) return {};
  const { retainedText, mergeBase, ...metadata } = ifcx;
  const size = (retainedText?.length ?? 0) + (mergeBase?.text.length ?? 0) + (mergeBase?.written.length ?? 0);
  if (size <= WEB_INLINE_TEXT_LIMIT || !allowSeparation()) return { ifcx };
  if (last && last.textRef.revision === previous?.revision && sameModelText(last.text, ifcx)) {
    return { ifcx: metadata, ...last };
  }
  const revision = newRevision();
  return {
    ifcx: metadata, text: { revision, retainedText, mergeBase },
    textRef: { revision, retained: textMark(retainedText), base: textMark(mergeBase?.text), written: textMark(mergeBase?.written) },
  };
}
