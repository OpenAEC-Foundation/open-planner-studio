import type { FileRef } from '@/services/fileAccess';
import { compareFilePaths, type FileIdentityFs } from '@/services/fileAccess/fileIdentity';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { IFCSaveSource } from './ifcSaveInput';

const written = new WeakMap<object, readonly string[]>();
let mergeComparisonBaselines: WeakMap<IfcSource, WriteIFCInput> | undefined;

/** Vergelijkproef: leg bij commit de schrijfkeuzes naast de invoer van deze bron. */
export function rememberMergeComparisonBaseline({ source, literalCalendarIds }: PreparedIfcWrite): void {
  const opened = source.opened;
  if (!opened || literalCalendarIds.length === 0) return;
  const savedIds = opened.ifcLiteralCalendarIds?.slice() ?? null;
  const ids = mergeLiteralCalendarIds(savedIds, literalCalendarIds);
  if (!ids || ids === savedIds) return;
  (mergeComparisonBaselines ??= new WeakMap()).set(source, { ...opened, ifcLiteralCalendarIds: ids });
}

export function mergeComparisonBaseline(source: IfcSource): WriteIFCInput | undefined {
  return mergeComparisonBaselines?.get(source);
}

export function rememberLiteralCalendarsWritten(source: IFCSaveSource, ids: readonly string[]): void {
  written.set(source, ids);
}

export function literalCalendarIdsWritten(source: IFCSaveSource): readonly string[] {
  return written.get(source) ?? [];
}

export async function exportHitsOwnFile(
  own: FileRef | null, target: FileRef | null | undefined, identity?: FileIdentityFs,
): Promise<boolean> {
  if (!own || !target) return false;
  if (own.kind === 'site') return target.kind === 'site' && target.id === own.id;
  if (own.kind === 'handle') {
    if (target.kind !== 'handle') return false;
    try { return await target.handle.isSameEntry(own.handle); } catch { return true; }
  }
  if (target.kind !== 'path') return false;
  if (!identity) return target.path === own.path;
  return (await compareFilePaths(identity, target.path, own.path)) !== 'different';
}

export function mergeLiteralCalendarIds(current: string[] | null, add: readonly string[] | null | undefined): string[] | null {
  const extra = [...new Set(add ?? [])].filter(id => !(current ?? []).includes(id));
  return extra.length === 0 ? current : [...(current ?? []), ...extra];
}
