import { fileIdentityFs, knownTargetContent, sameFileRefSync, type FileRef } from '@/services/fileAccess';
import { identifiedFile, missingTarget, sameFileIdentity, type FileIdentity } from '@/services/fileAccess/fileIdentity';
import type { SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import type { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { versionGuarded } from './versionGuard';
import type { DocumentFileFormat, DocumentPayload, TargetFingerprint } from './documentContract';
import type { WriteTargetRefusal } from './ifcForeignGuard';

type FeatureFlags = Parameters<typeof ifcForeignContentEnabled>[0];
type KnownTargetChange = Extract<SourceTargetContent, 'changed' | 'unreadable'>;
export interface KnownTargetState {
  readonly featureFlags: FeatureFlags;
  readonly format: DocumentFileFormat;
  readonly known: TargetFingerprint | null;
}

export function guardedKnownTarget(state: KnownTargetState, ref: FileRef): TargetFingerprint | null {
  return versionGuarded(state.featureFlags, state.format) && state.known !== null && ref.kind !== 'site' ? state.known : null;
}

type FileVersionState = Pick<DocumentPayload, 'queuedSaveTarget' | 'knownTargetFingerprint'>;

export function openedTargetFingerprint(document: FileVersionState, ref: FileRef): TargetFingerprint | null {
  const queued = document.queuedSaveTarget;
  return document.knownTargetFingerprint ?? (queued && sameFileRefSync(ref, queued.ref) ? queued.fingerprint : null);
}

export function desktopPeerWriteProtection(document: FileVersionState, ref: FileRef) {
  const queued = document.queuedSaveTarget;
  return ref.kind === 'path' && queued?.verifyOnWrite && sameFileRefSync(ref, queued.ref) ? queued : null;
}

export async function replacementVersionContent(
  ref: Extract<FileRef, { kind: 'path' }>, expected: TargetFingerprint | null, binding?: FileIdentity,
): Promise<SourceTargetContent> {
  if (expected) return knownTargetContent(ref, expected);
  if (!binding) return 'unreadable';
  try {
    const fs = await fileIdentityFs();
    if (!fs) return 'unreadable';
    const current = identifiedFile(await fs.stat(ref.path));
    if (!current) return 'unreadable';
    return sameFileIdentity(current, binding) ? 'same' : 'changed';
  } catch (error) {
    return missingTarget(error) ? 'missing' : 'unreadable';
  }
}

export function writtenKnownTarget(state: KnownTargetState, ref: FileRef): TargetFingerprint | null {
  const known = guardedKnownTarget(state, ref);
  return known?.origin === 'written' ? known : null;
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
