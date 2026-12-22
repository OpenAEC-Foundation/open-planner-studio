import { useTranslation } from 'react-i18next';

interface ExternalLinkDialogFooterProps {
  onClose: () => void;
  onSubmit: () => boolean;
  canAdd: boolean;
  isExisting: boolean;
}

export function ExternalLinkDialogFooter({ onClose, onSubmit, canAdd, isExisting }: ExternalLinkDialogFooterProps) {
  const { t } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  return (
    <>
        {/* Voet */}
        <div className="flex justify-end gap-2 px-4 py-3" style={{ borderTop: '1px solid var(--theme-border)' }}>
          <button className="btn btn--sm" onClick={onClose}>{t('externalLinks.cancel')}</button>
          <button className="btn btn--sm btn--primary" onClick={onSubmit} disabled={!canAdd} data-testid="external-link-add"
            style={!canAdd ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
            {isExisting ? tCommon('save', { defaultValue: 'Opslaan' }) : t('externalLinks.add')}
          </button>
        </div>
    </>
  );
}
