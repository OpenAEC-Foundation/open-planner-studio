import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { UnitsInput } from '@/components/common/UnitsInput';
import { isCostResource } from '@/types/resource';
import { scopeTaskResources } from '@/utils/taskResourceScope';
import { ensureThemeVisible, resourceDisplayColor } from '@/engine/renderer/resourcePalette';
import { useResolvedUITheme } from '@/hooks/useResolvedUITheme';
import { runShowingRefusal } from '@/state/runCommand';
import { resourceUpdate } from '@/commands/resources';

export function ResourcePanelCompact() {
  const { t } = useTranslation('common');
  const allResources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const selectedTaskIds = useAppStore(s => s.selectedTaskIds);
  const resourceLoadResult = useAppStore(s => s.resourceLoadResult);
  const darkTheme = useResolvedUITheme() === 'dark';
  const { resources } = scopeTaskResources(allResources, assignments, selectedTaskIds);

  if (resources.length === 0) {
    return (
      <div className="p-3 !text-body text-text-secondary">{t('resource.panel.empty')}</div>
    );
  }

  return (
    <div className="flex flex-col gap-1 p-2 !text-body">
      {resources.map(r => {
        const overallocated = (resourceLoadResult?.overallocatedDays[r.id]?.length ?? 0) > 0;
        return (
          <div
            key={r.id}
            className="flex items-center gap-1.5 px-1.5 py-1 rounded-[6px] hover:bg-surface-hover"
          >
            <span
              title={t('resource.color')}
              className="w-2 h-3.5 rounded-sm flex-shrink-0"
              style={{ background: ensureThemeVisible(resourceDisplayColor(r), darkTheme) }}
              data-ops-resource-color={r.id}
            />
            <span className="flex-1 truncate" title={r.name || r.id}>{r.name || r.id}</span>
            {overallocated && (
            <span
                title={t('resource.compact.overallocated')}
                aria-label={t('resource.compact.overallocated')}
                className="flex items-center flex-shrink-0"
                style={{ color: 'var(--error)' }}
            >
                <Icon id="status.resource-overallocated" size={14} />
            </span>
            )}
            {isCostResource(r) ? (
              <span
                className="w-14 pe-1 text-right text-text-secondary flex-shrink-0"
                title={t('resource.notForCost')}
                data-ops-resource-not-for-cost
              >—</span>
            ) : (
            <UnitsInput
              value={r.maxUnits}
              ariaLabel={t('resource.maxUnits')}
              onCommit={n => { void runShowingRefusal('resource.edit', { actions: [resourceUpdate(r.id, { maxUnits: n })] }); }}
              className="input !text-body !px-1 !py-0.5 !w-14 text-right"
              title={t('resource.maxUnits')}
            />
            )}
          </div>
        );
      })}
    </div>
  );
}
