import { isReservedCompanyId } from '@/services/library/libraryOps';
import type { Project } from '@/types/project';
import type { Company } from '@/types/library';
import { sameHouseStyle, normalizeContact } from '@/utils/houseStyle';
import { markDocumentEdited } from './documentEdited';

interface CompanyDocument {
  project: Project;
  isDirty: boolean;
  importPristine: boolean;
}

export function companyManagesStyle(project: Project, company: Company) {
  return !!company.style && (!isReservedCompanyId(company.id)
    || sameHouseStyle(project, { ...company.style, company: company.name }));
}

export function syncCompanyStyle(doc: CompanyDocument, company: Company, previous: Company | null = company) {
  if (previous?.style && !companyManagesStyle(doc.project, previous)) return;
  if (!company.style || doc.project.companyId !== company.id) return;
  const next = { company: company.name, contact: normalizeContact(company.style.contact), logo: company.style.logo };
  if (sameHouseStyle(doc.project, next)) return;
  doc.project = { ...doc.project, ...next };
  markDocumentEdited(doc);
}

interface ProjectCompanyState {
  project: Pick<Project, 'companyId' | 'companyName' | 'modifiedAt'>;
}

export function bindProjectCompany(s: CompanyDocument, company: Company): void {
  s.project.companyId = company.id;
  s.project.companyName = company.name;
  s.project.modifiedAt = new Date().toISOString();
  syncCompanyStyle(s, company, null);
}

export function clearProjectCompany(s: ProjectCompanyState): void {
  s.project.companyId = undefined;
  s.project.companyName = undefined;
}

export function renameBoundProjectCompany(s: ProjectCompanyState, companyId: string, name: string): void {
  if (s.project.companyId === companyId) s.project.companyName = name;
}
