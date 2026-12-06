import { scanStep, StepIndex, stepIndexData, StepScanError, utf8BomLength } from './stepScanner';
import { recognizeOldOwnHeader } from '../oldOwnHeader';
import { literalBoundaryScanBytes, readsLiteralText, stepTextCoding } from '../stepTextCoding';

function oldHeaderForScan(bytes: Uint8Array): Uint8Array | null {
  const headerStart = utf8BomLength(bytes);
  const header = recognizeOldOwnHeader(bytes.subarray(headerStart));
  if (!header || header === 'main') return null;
  const safe = new Uint8Array(bytes);
  for (const [start, end] of header.fields) safe.fill(0x78, headerStart + start, headerStart + end);
  return safe;
}

export function scanForeignStep(bytes: Uint8Array): StepIndex {
  let failure: StepScanError;
  try {
    return scanStep(bytes);
  } catch (error) {
    if (!(error instanceof StepScanError)) throw error;
    failure = error;
  }
  const header = oldHeaderForScan(bytes);
  if (header) {
    try {
      return scanStep(header);
    } catch (error) {
      if (!(error instanceof StepScanError)) throw error;
      failure = error;
    }
  }
  const safe = readsLiteralText(stepTextCoding(bytes)) ? undefined : literalBoundaryScanBytes(header ?? bytes);
  if (!safe) throw failure;
  return new StepIndex({ ...stepIndexData(scanStep(safe)), bytes: header ?? bytes });
}
