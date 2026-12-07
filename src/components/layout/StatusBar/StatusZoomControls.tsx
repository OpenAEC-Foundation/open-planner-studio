import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { COMMANDS } from '@/state/commands';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import { Icon, type IconId } from '@/components/icons';

type ZoomControl = 'out' | 'in' | 'fit';

export function StatusZoomButton({ control }: { control: ZoomControl }) {
  const { t } = useTranslation('menu');
  const ganttVisible = useAppStore(s => isGanttWorkspaceVisible(s.ui));
  const spec: Record<ZoomControl, { icon: IconId; label: string; title: string; run: () => void }> = {
    out: {
      icon: 'view.zoom-out', label: t('commands.zoomOut'), title: t('ribbon.zoomOutTitle'),
      run: () => COMMANDS.zoomOut.run(useAppStore.getState()),
    },
    in: {
      icon: 'view.zoom-in', label: t('commands.zoomIn'), title: t('ribbon.zoomInTitle'),
      run: () => COMMANDS.zoomIn.run(useAppStore.getState()),
    },
    fit: {
      icon: 'view.fit', label: t('ribbon.zoomFit'), title: t('ribbon.zoomFitTitle'),
      run: () => useAppStore.getState().requestFitToProject(),
    },
  };
  const { icon, label, title, run } = spec[control];
  return (
    <button
      type="button"
      onClick={run}
      disabled={!ganttVisible}
      aria-label={label}
      title={title}
      data-ops-status-zoom={control}
      className="flex items-center px-1 py-0.5 rounded hover:bg-surface-hover disabled:opacity-40 disabled:pointer-events-none"
    >
      <Icon id={icon} size={14} />
    </button>
  );
}
