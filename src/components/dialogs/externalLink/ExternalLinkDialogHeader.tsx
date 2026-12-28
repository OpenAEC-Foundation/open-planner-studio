import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { DialogHelpButton } from '@/components/common/Dialog';
import { EXTERNAL_LINKS_HELP_ARTICLE_ID } from '@/state/helpArticles';

interface ExternalLinkDialogHeaderProps {
  onClose: () => void;
  submit: () => Promise<boolean>;
}

export function ExternalLinkDialogHeader({ onClose, submit }: ExternalLinkDialogHeaderProps) {
  const { t } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  return (
    <>
        {/* Kop */}
        <div className="flex items-center justify-between px-4" style={{ minHeight: 44, borderBottom: '1px solid var(--theme-border)' }}>
          <span className="ui-card-header flex items-center gap-2"><Icon id="planning.external-relation" size={14} />{t('externalLinks.dialogTitle')}</span>
          <span className="flex items-center gap-1">
          {/* ?-knop: altijd eerst Opslaan / Annuleren / Terug — een nieuwe koppeling bestaat pas na Opslaan. */}
          <DialogHelpButton help={{ articleId: EXTERNAL_LINKS_HELP_ARTICLE_ID, confirmLeave: { onSave: (openHelp) => { void submit().then((saved) => { if (saved) openHelp(); }); return 'later'; } } }} onClose={onClose} />
          <button
            onClick={onClose}
            className="text-text-muted hover:text-text-primary"
            aria-label={tCommon('close')}
            title={tCommon('close')}
          >
            <Icon id="ui.close" size={16} />
          </button>
          </span>
        </div>
    </>
  );
}
