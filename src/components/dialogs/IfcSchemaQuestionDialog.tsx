import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { answerIfcSchemaQuestion } from '@/state/pendingQuestion';
import { ifcSchemaDisplayName, type IfcSchemaQuestion } from '@/services/ifc/ifcSchemaQuestion';
import type { IfcSchemaId } from '@/types/project';
import { PendingQuestionDialog, type PendingQuestionButton } from '@/components/dialogs/PendingQuestionDialog';

export function IfcSchemaQuestionDialog() {
  const pending = useAppStore((s) => s.ui.pendingIfcSchemaQuestion);
  if (!pending) return null;
  return <IfcSchemaQuestionDialogBody question={pending} />;
}

function IfcSchemaQuestionDialogBody({ question }: { question: IfcSchemaQuestion }) {
  const { t } = useTranslation('common');
  const { t: tMenu } = useTranslation('menu');
  const schema = ifcSchemaDisplayName(question.fileSchema);
  const cancel = () => answerIfcSchemaQuestion(null);
  const choose = (choice: IfcSchemaId) => answerIfcSchemaQuestion(choice);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const keep = question.keep;

  const buttons: PendingQuestionButton[] = keep ? [
    {
      label: t('ifcSchemaQuestion.toDefault'), onClick: () => choose('IFC4X3_ADD2'), variant: 'secondary',
      dataOps: 'data-ops-ifc-schema-choice', dataOpsValue: 'IFC4X3_ADD2',
    },
    {
      label: t('ifcSchemaQuestion.keep', { schema }), onClick: () => choose(keep), variant: 'primary', glow: true,
      buttonRef: primaryRef, dataOps: 'data-ops-ifc-schema-choice', dataOpsValue: keep,
    },
  ] : [
    {
      label: tMenu('projectInfo.ifcSchema.optionIfc4x3Add2'), onClick: () => choose('IFC4X3_ADD2'), variant: 'primary', glow: true,
      buttonRef: primaryRef, dataOps: 'data-ops-ifc-schema-choice', dataOpsValue: 'IFC4X3_ADD2',
    },
    {
      label: tMenu('projectInfo.ifcSchema.optionIfc4x3'), onClick: () => choose('IFC4X3'), variant: 'secondary',
      dataOps: 'data-ops-ifc-schema-choice', dataOpsValue: 'IFC4X3',
    },
    {
      label: tMenu('projectInfo.ifcSchema.optionIfc4'), onClick: () => choose('IFC4'), variant: 'secondary',
      dataOps: 'data-ops-ifc-schema-choice', dataOpsValue: 'IFC4',
    },
  ];

  return (
    <PendingQuestionDialog
      title={t('ifcSchemaQuestion.title')}
      onCancel={cancel}
      initialFocusRef={primaryRef}
      blockFileShortcuts
      panelSizeClassName="w-[460px]"
      panelProps={{ 'data-ops-ifc-schema-question': true, 'data-file-schema': question.fileSchema }}
      bodyClassName="p-4 text-small leading-5"
      buttons={buttons}
    >
      <p>{keep ? t('ifcSchemaQuestion.body', { schema }) : t('ifcSchemaQuestion.bodyUnwritable', { schema })}</p>
    </PendingQuestionDialog>
  );
}
