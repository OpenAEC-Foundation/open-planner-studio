import type { AppState } from '@/state/appStoreFactory';
import type { ReportSettings } from '@/utils/reportSettings';
import type { ReportZones } from '@/utils/reportZones';

export function documentReportZones(state: Pick<AppState, 'documents' | 'activeDocumentId'>): ReportZones | undefined {
  return state.documents.find(d => d.id === state.activeDocumentId)?.reportZones;
}

export function withAlignment(content: ReportZones, layout: ReportZones): ReportZones {
  return {
    header: { ...content.header, align: layout.header.align },
    footer: { ...content.footer, align: layout.footer.align },
  };
}

export function studioSettingsOf(shared: ReportSettings, zones: ReportZones | undefined): ReportSettings {
  return zones ? { ...shared, zones: withAlignment(zones, shared.zones) } : shared;
}
