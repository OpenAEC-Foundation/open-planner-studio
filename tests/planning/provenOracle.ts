import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { checkProvenMergeOutput } from '@/services/ifc/foreign/mergeWriter';

export async function provenOracleRefusal(source: IfcSource, prepared: PreparedIfcWrite, bytes = prepared.bytes):
  Promise<string | undefined> {
  try {
    await checkProvenMergeOutput(source, { ...prepared, bytes });
    return undefined;
  } catch (error) {
    if (error instanceof MergeNeedsPhase2Error) return error.cases.map(value => `${value.kind}: ${value.detail}`).join(', ');
    throw error;
  }
}
