import { readIFC, type IfcReadOptions, type IfcStepReadResult } from './ifcReader';
import {
  XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT, XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT,
} from '@/services/xerSourceArchive';
import type { ImportLabels } from '@/services/importTypes';
import { planningRepairChoices } from './foreign/planningRepairChoices';

export type IfcReadWithXerOptions = Omit<IfcReadOptions, 'reconstructXerArchive'>;

export async function readIFCWithXerReconstruction(
  content: string,
  labels: ImportLabels = {},
  given: IfcReadWithXerOptions = {},
  read: (content: string, labels: ImportLabels, options: IfcReadOptions, repairPlanning: boolean) => IfcStepReadResult | Promise<IfcStepReadResult> = readIFC,
): Promise<IfcStepReadResult> {
  const repairPlanning = given.repairPlanning ?? true;
  const options = repairPlanning && !given.chooseIfcNests
    ? { ...given, ...planningRepairChoices(() => new TextEncoder().encode(content), false) } : given;
  if (content.includes(XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT)
    || content.includes(XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT)) {
    const { reconstructXerSourceFromBytes } = await import('@/services/xer/xerReader');
    return read(content, labels, { ...options, reconstructXerArchive: reconstructXerSourceFromBytes }, repairPlanning);
  }
  return read(content, labels, options, repairPlanning);
}
