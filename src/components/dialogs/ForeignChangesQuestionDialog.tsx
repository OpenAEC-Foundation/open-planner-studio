import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { answerForeignChangesQuestion } from '@/state/pendingQuestion';
import type { ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import { PendingQuestionDialog } from '@/components/dialogs/PendingQuestionDialog';

const SAVE_IS_DEFAULT = false;

export function ForeignChangesQuestionDialog() {
  const question = useAppStore(s => s.ui.pendingForeignChangesQuestion);
  if (!question) return null;
  return <ForeignChangesQuestionBody question={question} />;
}

function ForeignChangesQuestionBody({ question }: { question: ForeignChangesQuestion }) {
  const { t } = useTranslation('common');
  const [asked, setAsked] = useState({ question, dontAskAgain: false });
  if (asked.question !== question) setAsked({ question, dontAskAgain: false });
  const dontAskAgain = asked.question === question && asked.dontAskAgain;
  const saveRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const save = () => answerForeignChangesQuestion({ save: true, dontAskAgain });
  const cancel = () => answerForeignChangesQuestion({ save: false, dontAskAgain: false });
  const newFile = question.file === null;
  return (
    <PendingQuestionDialog
      title={<span id="foreign-changes-question-title">
        {newFile ? t('foreignChangesQuestion.titleNew') : t('foreignChangesQuestion.title', { file: question.file })}
      </span>}
      onCancel={cancel}
      onConfirm={SAVE_IS_DEFAULT ? save : cancel}
      initialFocusRef={SAVE_IS_DEFAULT ? saveRef : cancelRef}
      panelSizeClassName="w-[480px] max-w-[90vw]"
      panelProps={{
        'data-ops-foreign-changes-question': newFile ? 'new' : 'own',
        'data-ops-foreign-changes-count': question.count,
        'aria-labelledby': 'foreign-changes-question-title',
      }}
      bodyClassName="p-4 text-body leading-5"
      footerClassName="flex items-end justify-between gap-3 px-4 py-3 border-t border-border"
      footerAside={
        <label className="flex flex-col gap-0.5 cursor-pointer select-none">
          <span className="inline-flex items-center gap-2 text-small leading-4">
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={e => setAsked({ question, dontAskAgain: e.target.checked })}
              data-ops-foreign-changes-dont-ask
            />
            <span>{t('foreignChangesQuestion.dontAskAgain')}</span>
          </span>
          <span className="text-caption leading-4 text-text-muted pl-6">{t('foreignChangesQuestion.dontAskAgainHint')}</span>
        </label>
      }
      buttonsWrapperClassName="flex gap-2 shrink-0"
      buttons={[
        {
          label: t('save'), onClick: save, variant: SAVE_IS_DEFAULT ? 'primary' : 'secondary',
          buttonRef: saveRef, dataOps: 'data-ops-foreign-changes-save',
        },
        {
          label: t('cancel'), onClick: cancel, variant: SAVE_IS_DEFAULT ? 'secondary' : 'primary',
          buttonRef: cancelRef, dataOps: 'data-ops-foreign-changes-cancel',
        },
      ]}
    >
      <p>{t(newFile ? 'foreignChangesQuestion.bodyNew' : 'foreignChangesQuestion.body', { count: question.count })}</p>
    </PendingQuestionDialog>
  );
}
