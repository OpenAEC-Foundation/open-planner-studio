import { errorText } from '@/utils/errors';
import { IfcCalendarTimePrecisionError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { writeRecoverySnapshot, type RecoverySnapshot, type RecoverySnapshotInput } from './recoverySnapshotInput';

export type RecoveryWorkerRequest = { id: number; snapshot: RecoverySnapshotInput };
export type RecoveryWorkerResponse = { id: number } & (RecoverySnapshot | { error: string; calendarTimeMinutes?: number; missingReferenceKey?: string });

self.onmessage = ({ data }: MessageEvent<RecoveryWorkerRequest>) => {
  let response: RecoveryWorkerResponse;
  try {
    response = { id: data.id, ...writeRecoverySnapshot(data.snapshot) };
  } catch (error) {
    response = { id: data.id, error: errorText(error),
      ...(error instanceof IfcCalendarTimePrecisionError ? { calendarTimeMinutes: error.minutes } : {}),
      ...(error instanceof IfcMissingReferenceError ? { missingReferenceKey: error.referenceKey } : {}),
    };
  }
  self.postMessage(response);
};
