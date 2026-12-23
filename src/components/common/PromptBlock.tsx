import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import './PromptBlock.css';

export function PromptBlock({ text }: { text: string }) {
  const { t } = useTranslation('menu');
  const { copiedKey, failedKey, copy } = useCopyFeedback(4000);

  return (
    <div className="help-prompt" data-help-prompt="">
      <div className="help-prompt-bar">
        <button type="button" className="btn btn--sm btn--primary help-prompt-copy" onClick={() => { void copy(text); }}>
          {copiedKey ? <Icon id="status.success" size={14} /> : <Icon id="edit.copy" size={14} />}
          {t('backstage.helpCopyPrompt')}
        </button>
        <span className="help-prompt-status" role="status">
          {copiedKey && t('backstage.helpPromptCopied')}
          {failedKey && t('backstage.helpPromptCopyFailed')}
        </span>
      </div>
      <pre className="help-prompt-text">{text}</pre>
    </div>
  );
}
