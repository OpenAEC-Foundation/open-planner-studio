import { createHash } from 'node:crypto';
import type { VerifiedOpenMergeIndex } from '@/services/ifc/foreign/ifcBytesRoute';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { StepIndex } from '@/services/ifc/foreign/stepScanner';

export function openingReceiptIndex(source: IfcSource, receipt: VerifiedOpenMergeIndex): StepIndex | undefined {
  const { bytes, sha256, schemaName, classes, chunkStarts, chunkIds } = source;
  if (!source.foreign || sha256 !== receipt.sha256 || schemaName !== receipt.schemaName
    || createHash('sha256').update(bytes).digest('hex') !== sha256) return undefined;
  const { data, scan, classification } = receipt;
  if (classes.length !== classification.classes.length || classes.length !== scan.classes.length
    || data.start.length !== chunkIds.length || data.idNum.length !== chunkIds.length
    || chunkStarts.length !== scan.chunkStarts.length || chunkIds.length !== scan.chunkIds.length
    || classes.some((value, i) => value !== scan.classes[i] || value !== classification.classes[i])
    || chunkStarts.some((value, i) => value !== scan.chunkStarts[i] || (i < data.start.length && value !== data.start[i]))
    || chunkIds.some((value, i) => value !== scan.chunkIds[i] || value !== data.idNum[i])) return undefined;
  return new StepIndex({ ...data, bytes });
}
