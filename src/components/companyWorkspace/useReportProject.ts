import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { reportCompany, reportProjectOf } from '@/services/print/ganttReportOptions';

export function useReportProject() {
  const project = useAppStore((s) => s.project);
  const company = useAppStore(reportCompany);
  return useMemo(() => reportProjectOf(project, company), [project, company]);
}
