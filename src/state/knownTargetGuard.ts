import { knownTargetContent, readBytesFromRef, type FileRef } from '@/services/fileAccess';
import { readSiteSourceFile } from '@/services/fileAccess/siteBackend';
import { decodeIfcx } from '@/services/ifc/ifcx/ifcxInput';
import { IfcxTargetChangedError } from '@/services/ifc/ifcx/ifcxErrors';
import type { IfcxSource } from '@/services/ifc/ifcx/ifcxSource';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { fileFingerprint } from '@/services/ifc/fileFingerprint';
import { utf8BomLength } from '@/services/ifc/foreign/stepScanner';
import type { SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import type { TargetFingerprint } from './documentContractTypes';
import type { WriteTargetRefusal } from './ifcForeignGuard';
import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';

type KnownTargetChange = Extract<SourceTargetContent, 'changed' | 'unreadable'>;
export interface KnownTargetState {
  readonly known: TargetFingerprint | null;
}

export function guardedKnownTarget(state: KnownTargetState, ref: FileRef): TargetFingerprint | null {
  return ref.kind !== 'site' ? state.known : null;
}

const isOpenedPlainSource = (known: TargetFingerprint, source: IfcSource | null): boolean => known.origin === 'opened'
  && known.plainStep === true && !hasForeignContent(source);

export function verifiedKnownTarget(state: KnownTargetState, ref: FileRef, source: IfcSource | null): TargetFingerprint | null {
  const known = guardedKnownTarget(state, ref);
  return known && (known.origin === 'written' || isOpenedPlainSource(known, source)) ? known : null;
}

export function contentLeftToKnownTarget(identity: WriteTargetRefusal | null | 'check-content'): WriteTargetRefusal | null {
  return identity === 'check-content' ? null : identity;
}

export async function stillWrittenKnownTarget(written: TargetFingerprint, ref: FileRef): Promise<boolean> {
  return ref.kind !== 'site' && await knownTargetContent(ref, written) === 'same';
}

export async function changedKnownTarget(
  current: () => KnownTargetState, known: TargetFingerprint, ref: FileRef,
): Promise<KnownTargetChange | null> {
  if (ref.kind === 'site') return null;
  const content = await knownTargetContent(ref, known);
  if (content !== 'changed' && content !== 'unreadable') return null;
  return guardedKnownTarget(current(), ref) === known ? content : null;
}

const textOf = (bytes: Uint8Array): string | null => {
  try { return decodeIfcx(bytes); } catch { return null; }
};

export interface IfcxOnto {
  readonly start: KnownTargetState;
  readonly onto?: string;
  readonly siteVersion?: string;
  readonly siteUtf8Bom?: boolean;
}

async function ontoLatestSiteVersion(start: KnownTargetState, id: string, source: IfcxSource | null | undefined, known: string | null): Promise<IfcxOnto> {
  const latest = await readSiteSourceFile(id).catch((error: unknown) => {
    if (source?.mergedText) throw error;
    return null;
  });
  const unreadable = () => {
    if (source?.mergedText) throw new IfcxTargetChangedError('De nieuwste versie op de site is niet als IFCX te lezen');
    return { start };
  };
  if (!latest?.version) return unreadable();
  if (!source && latest.version !== known) return { start };
  if (source && latest.version === known && !source.mergedText) return { start };
  const bytes = await latest.bytes();
  const siteUtf8Bom = utf8BomLength(bytes) > 0;
  if (!source) return { start, siteVersion: latest.version, siteUtf8Bom };
  const current = textOf(bytes);
  if (current === null) return unreadable();
  return { start, siteVersion: latest.version, siteUtf8Bom,
    ...(current === source.text && !source.mergedText ? {} : { onto: current }) };
}

export async function ifcxOntoCurrent(
  start: KnownTargetState, ref: FileRef | null, source: IfcxSource | null | undefined, siteFileVersion: string | null = null,
): Promise<IfcxOnto> {
  if (!ref) return { start };
  if (ref.kind === 'site') return ontoLatestSiteVersion(start, ref.id, source, siteFileVersion);
  if (!source) return { start };
  const known = guardedKnownTarget(start, ref);
  if (known && !source.mergedText && await knownTargetContent(ref, known) !== 'changed') return { start };
  const bytes = await readBytesFromRef(ref).catch(() => null);
  const current = bytes && textOf(bytes);
  if (!bytes || current === null) return { start };
  const read = { known: { ...fileFingerprint(bytes, await precomputeSha256(bytes)), origin: 'opened' as const } };
  return current === source.text && !source.mergedText ? { start: read } : { start: read, onto: current };
}
