import { IfcAssignmentWindowsError } from '@/services/ifc/ifcErrors';
import type { NotifyInput } from './slices/types';

export function ifcAssignmentWindowsNotice(error: unknown): NotifyInput | undefined {
  if (!(error instanceof IfcAssignmentWindowsError)) return undefined;
  return {
    severity: 'error', messageKey: 'notifications.ifcAssignmentWindowsConflict',
    params: { resourceGlobalId: error.resourceGlobalId },
  };
}
