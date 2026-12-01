import type { IfcPlanningRepair } from '@/services/ifc/planningRepairs';
import type { NotificationDetailLine, NotifyInput } from './slices/types';

export function ifcPlanningRepairNotice(repairs: readonly IfcPlanningRepair[] | undefined): NotifyInput | undefined {
  if (!repairs?.length) return;
  const detailLines = repairs.map((repair): NotificationDetailLine => repair.kind === 'globalId'
    ? { messageKey: 'notifications.ifcRepairedTaskGlobalId', params: { task: repair.task, from: repair.from, to: repair.to } }
    : { messageKey: 'notifications.ifcRepairedTaskParent', params: { task: repair.task, parent: repair.parent } });
  return { severity: 'info', messageKey: 'notifications.ifcPlanningRepaired', detailLines, sticky: true };
}
