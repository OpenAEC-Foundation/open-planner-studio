import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import type { IfcSource } from './foreign/ifcSource';

export const IFC_FOREIGN_OPEN_WARN_MIB = 150;
export const IFC_FOREIGN_OPEN_WARN_BYTES = IFC_FOREIGN_OPEN_WARN_MIB * 1024 * 1024;

let lowered = Infinity;
export function lowerForeignOpenWarnBytesForTests(bytes?: number): void {
  if (bytes !== undefined && !Number.isFinite(bytes)) throw new RangeError(`lowerForeignOpenWarnBytesForTests: ${bytes} is geen eindig getal`);
  lowered = bytes ?? Infinity;
}

export function isLargeForeignSource(source: IfcSource | null | undefined): boolean {
  return !!source?.foreign && source.bytes.length > Math.min(lowered, IFC_FOREIGN_OPEN_WARN_BYTES);
}

export function opensLargeForeignSource(parsed: OpenedImport): boolean {
  return (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).some(result => isLargeForeignSource(result.ifcSource));
}
