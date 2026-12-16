import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { useTaskTypeLabels } from '@/i18n/taskTypes';
import type { FieldCatalogCtx } from './fieldCatalog';

export function useFieldCatalogCtx(): FieldCatalogCtx {
  const { t: tTask } = useTranslation('task');
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const customTaskTypes = useAppStore(s => s.customTaskTypes);
  const resources = useAppStore(s => s.resources);
  const { labels: taskTypeLabels } = useTaskTypeLabels();

  return useMemo<FieldCatalogCtx>(() => ({
    activityCodeTypes, customFieldDefs, customTaskTypes, resources,
    builtinLabels: {
      wbsCode: tTask('table.wbs'), name: tTask('table.name'), duration: tTask('table.duration'),
      start: tTask('table.start'), finish: tTask('table.finish'), taskType: tTask('table.type'),
      isCritical: tTask('table.critical'), totalFloat: tTask('table.totalFloat'),
      completion: tTask('table.completion'), isMilestone: tTask('table.milestone'),
      freeFloat: tTask('table.freeFloat'), interferingFloat: tTask('table.interferingFloat'),
      isNearCritical: tTask('table.isNearCritical'), floatPath: tTask('table.floatPath'),
      activeDuring: tTask('table.activeDuring'), status: tTask('taskGrid.columns.status'),
    },
    projectCategoryLabel: tTask('taskType.projectGroup'),
    taskTypeLabels,
    taskStatusLabels: {
      NOT_STARTED: tTask('taskStatus.NOT_STARTED'),
      STARTED: tTask('taskStatus.STARTED'),
      COMPLETED: tTask('taskStatus.COMPLETED'),
    },
    resourceLabel: tTask('column.resource'),
    resourceTypeLabel: tTask('column.resourceType'),
    activityCodeSuffix: tTask('column.activityCodeSuffix'),
    customFieldSuffix: tTask('column.customFieldSuffix'),
  }), [activityCodeTypes, customFieldDefs, customTaskTypes, resources, taskTypeLabels, tTask]);
}
