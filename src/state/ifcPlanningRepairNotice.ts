import type { IfcPlanningRepair } from '@/services/ifc/planningRepairs';
import type { NotificationDetailLine, NotifyInput } from './slices/types';

export function ifcPlanningRepairNotice(repairs: readonly IfcPlanningRepair[] | undefined): NotifyInput | undefined {
  if (!repairs?.length) return;
  const detailLines = repairs.map((repair): NotificationDetailLine => {
    switch (repair.kind) {
      case 'globalId': return { messageKey: 'notifications.ifcRepairedTaskGlobalId', params: { task: repair.task, from: repair.from, to: repair.to } };
      case 'parent': return { messageKey: 'notifications.ifcRepairedTaskParent', params: { task: repair.task, parent: repair.parent } };
      case 'nestSourceAction': return { messageKey: 'notifications.ifcRepairedNestSourceAction', params: { nest: repair.nest, records: repair.records } };
      case 'nestText': return { messageKey: 'notifications.ifcRepairedNestText', params: { nest: repair.nest } };
    }
  });
  return { severity: 'info', messageKey: 'notifications.ifcPlanningRepaired', detailLines, sticky: true };
}
