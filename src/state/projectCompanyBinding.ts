import type { Project } from '@/types/project';
import type { Company } from '@/types/library';
import { sameHouseStyle, normalizeContact } from '@/utils/houseStyle';
import { markDocumentEdited } from './documentEdited';

interface CompanyDocument {
  project: Project;
  isDirty: boolean;
  importPristine: boolean;
}

export function syncCompanyStyle(doc: CompanyDocument, company: Company) {
  if (!company.style || doc.project.companyId !== company.id) return;
  const next = { company: company.name, contact: normalizeContact(company.style.contact), logo: company.style.logo };
  if (sameHouseStyle(doc.project, next)) return;
  doc.project = { ...doc.project, ...next };
  markDocumentEdited(doc);
}

interface ProjectCompanyState {
  project: Pick<Project, 'companyId' | 'companyName' | 'modifiedAt'>;
}

export function bindProjectCompany(s: CompanyDocument, company: Company, companyMode: boolean): void {
  s.project.companyId = company.id;
  s.project.companyName = company.name;
  s.project.modifiedAt = new Date().toISOString();
  if (companyMode) syncCompanyStyle(s, company);
}

export function clearProjectCompany(s: ProjectCompanyState): void {
  s.project.companyId = undefined;
  s.project.companyName = undefined;
}

export function renameBoundProjectCompany(s: ProjectCompanyState, companyId: string, name: string): void {
  if (s.project.companyId === companyId) s.project.companyName = name;
}
