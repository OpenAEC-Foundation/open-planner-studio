import { useState } from 'react';
import { activeVariant, type VariantPromotion } from '@/state/planVariant';
import { sourceScanPending } from '@/state/documentSource';
import { copyTitle, openProjectNames } from '@/state/copyTitle';
import { VariantPromotionDialog } from './VariantPromotionDialog';
import { Icon } from '@/components/icons';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/common/Dialog';
import { useAppStore } from '@/state/appStore';
import { buildImportLabels } from '@/i18n/importLabels';

export function NewOrOpenProjectDialog() {
  const { t } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const openFile = useAppStore(s => s.openFile);
  const variant = useAppStore(activeVariant);
  const pending = useAppStore(s => sourceScanPending(s));
  const [promotion, setPromotion] = useState<VariantPromotion | null>();
  const close = () => setUI({ showNewOrOpenProjectDialog: false });
  const create = () => setUI({ showNewOrOpenProjectDialog: false, showNewProjectDialog: true });
  const open = () => {
    close();
    void openFile(buildImportLabels(t));
  };

  const createVariant = () => {
    const state = useAppStore.getState();
    const name = copyTitle(state.project.name || t('project.untitled'), openProjectNames(state));
    state.duplicateDocument(name, true);
    close();
  };
  if (promotion !== undefined) return <VariantPromotionDialog promotion={promotion} close={close} />;

  return (
    <Dialog
      onBackdropClick={close}
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[360px] max-w-[90vw] max-h-[90vh] overflow-auto"
      panelProps={{ 'data-ops-new-or-open-project-dialog': true }}
    >
      <div className="px-4 py-3 border-b border-border text-body leading-5 font-semibold" style={{ fontFamily: 'var(--font-heading)' }}>
        {t('documents.newOrOpenTitle')}
      </div>
      <div className="p-3 flex flex-col gap-2">
        <button className="btn btn--primary justify-start gap-2" onClick={create} data-ops-new-project-choice>
          <Icon id="file.new" size={16} />{t('documents.newProject')}
        </button>
        <button className="btn btn--secondary justify-start gap-2" onClick={open} data-ops-open-project-choice>
          <Icon id="file.open" size={16} />{t('documents.openExistingProject')}
        </button>
        <button className="btn btn--secondary justify-start gap-2" disabled={pending} onClick={createVariant}>
          <Icon id="edit.copy" size={16} />{t('documents.createVariant')}
        </button>
        {variant && (
          <button className="btn btn--secondary justify-start gap-2" onClick={() => setPromotion(useAppStore.getState().prepareVariantPromotion())}>
            <Icon id="project.properties" size={16} />{t('documents.useVariant')}
          </button>
        )}
      </div>
      <div className="flex justify-end px-4 py-3 border-t border-border">
        <button className="btn btn--sm btn--secondary" onClick={close}>{t('cancel')}</button>
      </div>
    </Dialog>
  );
}
