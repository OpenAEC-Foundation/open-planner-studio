import type { Project } from '@/types/project';

interface ProjectCompanyState {
  project: Pick<Project, 'companyId' | 'companyName' | 'modifiedAt'>;
}

export function bindProjectCompany(s: ProjectCompanyState, company: { id: string; name: string }): void {
  s.project.companyId = company.id;
  s.project.companyName = company.name;
  s.project.modifiedAt = new Date().toISOString();
}

export function clearProjectCompany(s: ProjectCompanyState): void {
  s.project.companyId = undefined;
  s.project.companyName = undefined;
}

export function renameBoundProjectCompany(s: ProjectCompanyState, companyId: string, name: string): void {
  if (s.project.companyId === companyId) s.project.companyName = name;
}
