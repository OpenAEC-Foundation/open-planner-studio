import { companyManagesStyle } from '@/state/projectCompanyBinding';
import type { Company } from '@/types/library';
import type { Project } from '@/types/project';
import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';

export function reportCompany({ project, companies }: { project: Project; companies: readonly Company[] }) {
  return companies.find(c => c.id === project.companyId && companyManagesStyle(project, c));
}

export function useReportProject() {
  const project = useAppStore((s) => s.project);
  const company = useAppStore(reportCompany);
  return useMemo(
    () => company?.style
      ? { ...project, company: company.name, contact: company.style.contact, logo: company.style.logo }
      : project,
    [project, company],
  );
}
