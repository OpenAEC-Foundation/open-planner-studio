import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { answerVariantDownload } from '@/state/pendingQuestion';
import { PendingQuestionDialog } from './PendingQuestionDialog';

export function VariantDownloadDialog({ file }: { file: string }) {
  const { t } = useTranslation('common');
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [checked, setChecked] = useState(false);
  const cancel = () => answerVariantDownload(false);
  return (
    <PendingQuestionDialog
      title={t('documents.variantDownload')}
      onCancel={cancel}
      onConfirm={cancel}
      initialFocusRef={cancelRef}
      panelSizeClassName="w-[460px] max-w-[90vw]"
      bodyClassName="p-4 text-body leading-5"
      buttons={[
        { label: t('documents.markSaved'), onClick: () => answerVariantDownload(true), disabled: !checked, variant: 'secondary' },
        { label: t('cancel'), onClick: cancel, variant: 'primary', buttonRef: cancelRef },
      ]}
    >
      <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
        <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
        {t('documents.checkDownload', { file })}
      </label>
    </PendingQuestionDialog>
  );
}
