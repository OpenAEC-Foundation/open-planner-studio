import type { FileRef } from '@/services/fileAccess/fileRef';
import type { ForeignSourceFingerprint } from '@/services/ifc/foreign/foreignSourceMark';
import { parseForeignSourceFingerprint } from '@/services/ifc/foreign/foreignSourceMark';
import type { IFCSaveSource } from '@/state/ifcSaveInput';

export interface RecoveryIfcSource extends ForeignSourceFingerprint {
  readonly foreign: true;
  readonly handle?: FileSystemFileHandle;
  readonly handleIsSaveTarget?: true;
  readonly sourceHandle?: FileSystemFileHandle;
  readonly pendingSha256?: string;
  readonly copyBinding?: string;
  readonly archived?: true;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function recoveryIfcSourceFields(
  source: IFCSaveSource, target: FileRef | null, enabled: boolean, pendingSha256?: string,
): { ifcSource?: RecoveryIfcSource } {
  const current = source.ifcSource;
  if (!enabled || !current?.foreign || source.foreignSourceMark?.sourceMissing) return {};
  const handle = source.foreignSourceMark?.handle;
  const isSaveTarget = target?.kind === 'handle' && target.handle === handle;
  return { ifcSource: { sha256: current.sha256, byteLength: current.bytes.length, foreign: true,
    ...(handle ? (isSaveTarget ? { handle, handleIsSaveTarget: true } : { sourceHandle: handle }) : {}),
    ...(pendingSha256 ? { pendingSha256 } : {}),
  } };
}

export function ifcSourceMetaFields(record: object | null | undefined): { ifcSource?: RecoveryIfcSource } {
  const raw = (record as { ifcSource?: unknown } | null | undefined)?.ifcSource;
  if (!raw || typeof raw !== 'object') return {};
  const value = raw as Record<string, unknown>;
  const fingerprint = parseForeignSourceFingerprint(value.sha256, value.byteLength);
  if (!fingerprint || value.foreign !== true) return {};
  const handle = value.handle as FileSystemFileHandle | undefined;
  const sourceHandle = value.sourceHandle as FileSystemFileHandle | undefined;
  const pendingSha256 = typeof value.pendingSha256 === 'string' && SHA256_HEX.test(value.pendingSha256)
    ? value.pendingSha256 : undefined;
  const copyBinding = typeof value.copyBinding === 'string' && SHA256_HEX.test(value.copyBinding)
    ? value.copyBinding : undefined;
  return { ifcSource: { ...fingerprint, foreign: true, ...(handle?.kind === 'file' ? {
    handle, ...(value.handleIsSaveTarget === true ? { handleIsSaveTarget: true } : {}),
  } : {}),
    ...(sourceHandle?.kind === 'file' ? { sourceHandle } : {}),
    ...(pendingSha256 ? { pendingSha256 } : {}),
    ...(copyBinding ? { copyBinding } : {}),
    ...(value.archived === true ? { archived: true } : {}),
  } };
}

export function sameRecoveryIfcSource(a: { ifcSource?: RecoveryIfcSource }, b: { ifcSource?: RecoveryIfcSource }): boolean {
  return a.ifcSource?.sha256 === b.ifcSource?.sha256
    && a.ifcSource?.byteLength === b.ifcSource?.byteLength
    && a.ifcSource?.handle === b.ifcSource?.handle
    && a.ifcSource?.handleIsSaveTarget === b.ifcSource?.handleIsSaveTarget
    && a.ifcSource?.sourceHandle === b.ifcSource?.sourceHandle
    && a.ifcSource?.pendingSha256 === b.ifcSource?.pendingSha256
    && a.ifcSource?.copyBinding === b.ifcSource?.copyBinding
    && a.ifcSource?.archived === b.ifcSource?.archived;
}
