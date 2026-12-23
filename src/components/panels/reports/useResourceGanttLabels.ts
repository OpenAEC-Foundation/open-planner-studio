import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ResourceType } from '@/types/resource';
import type { AssignmentCurveState } from '@/engine/contour/curveState';
import { curveLabelsOf, resourceTypeLabelsOf } from '@/services/print/ganttReportOptions';

export function useResourceTypeLabels(): Partial<Record<ResourceType, string>> {
  const { t: tCommon } = useTranslation('common');
  return useMemo(() => resourceTypeLabelsOf(tCommon), [tCommon]);
}

export function useCurveLabels(): Record<AssignmentCurveState, string> {
  const { t: tCommon } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  return useMemo(() => curveLabelsOf(tCommon, tTask), [tCommon, tTask]);
}
