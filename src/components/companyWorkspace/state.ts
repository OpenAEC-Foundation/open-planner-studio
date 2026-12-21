import { create } from 'zustand';

export type CompanyPage = 'Resources' | 'Bezetting' | 'Kalenders' | 'Bedrijfsgegevens';
export interface Selection {
  zoom: 'day' | 'week' | 'month';
  expanded: string[];
  collapsed: boolean;
  height: number;
  jump?: number;
  date: string;
  resource: string;
  query: string;
  onlyConflicts: boolean;
  unbooked: boolean;
  chart: boolean;
  scroll: number;
}
interface CompanyWorkspace {
  company?: string;
  locate?: string;
  focusResource?: string;
  backTo?: 'resources' | 'report';
  returnResource?: string;
  page: CompanyPage;
  returning?: { company: string; backstage: boolean; conflict: boolean };

  selections: Record<string, Selection>;
}
export const useCompanyWorkspace = create<CompanyWorkspace>(() => ({
  page: 'Bedrijfsgegevens',
  selections: {},
}));
