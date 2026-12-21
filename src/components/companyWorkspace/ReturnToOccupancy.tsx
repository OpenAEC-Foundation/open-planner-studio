import { useAppStore } from '@/state/appStore';
import { leaveBackstageGuarded } from '@/state/backstageLeaveGuard';
import { Icon } from '@/components/icons';
import { useLabel } from './controls';
import { useCompanyWorkspace } from './state';
import './workspace.css';

function openOccupancy(company: string, backstage: boolean) {
  const s = useAppStore.getState();
  if (backstage || s.project.companyId !== company) {
    useCompanyWorkspace.setState({ company, page: 'Bezetting' });
    s.setUI({ activeRibbonTab: 'file', backstageSection: 'library', showResourcePanel: false });
  } else {
    s.setUI({
      activeRibbonTab: 'resources',
      showResourcePanel: true,
      resourcePanelDocked: false,
      resourcesView: 'occupancy',
    });
  }
}

export function ReturnToOccupancy() {
  const l = useLabel();
  const returning = useCompanyWorkspace((s) => s.returning);
  const showTask = useAppStore((s) => s.ui.showTaskDialog);
  if (!returning || showTask) return null;
  return (
    <div className="rp-return">
      <button
        className="btn btn--secondary btn--sm"
        onClick={() => leaveBackstageGuarded(() => openOccupancy(returning.company, returning.backstage))}
      >
        <Icon id="resource.previous" size={14} />
        {l('backToUtilisation')}
      </button>
    </div>
  );
}
