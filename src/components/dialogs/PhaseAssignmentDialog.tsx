import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { formatReportNumber } from '@/utils/reportNumber';
import type { PhaseAssignmentQuestion, PhaseAssignmentQuestionItem } from '@/state/slices/types';
import { PendingQuestionDialog, type PendingQuestionButton } from '@/components/dialogs/PendingQuestionDialog';

function formatNameList(locale: string, names: readonly string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

const NAME_MARK = '\u2063';

function withIsolatedNames(build: (name: (value: string) => string) => string): ReactNode[] {
  const names: string[] = [];
  const text = build(value => `${NAME_MARK}${names.push(value) - 1}${NAME_MARK}`);
  return text.split(NAME_MARK).map((part, index) => (index % 2 === 1 ? <bdi key={index}>{names[Number(part)]}</bdi> : part));
}

export function PhaseAssignmentDialog() {
  const pending = useAppStore(s => s.ui.pendingPhaseAssignmentQuestion);
  if (!pending) return null;
  return <PhaseAssignmentDialogBody key={pending.items.map(item => item.phaseId).join('|')} question={pending} />;
}

function PhaseAssignmentDialogBody({ question }: { question: PhaseAssignmentQuestion }) {
  const { t, i18n } = useTranslation('common');
  const answer = useAppStore(s => s.answerPhaseAssignmentQuestion);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const list = (names: readonly string[], name: (value: string) => string) =>
    formatNameList(i18n.language, names.map(name));
  const items = question.items;
  const single = items.length === 1 ? items[0] : null;
  const blocked = items.filter(item => item.blocked !== null);
  const canMove = blocked.length === 0;
  const assignmentCount = items.reduce((sum, item) => sum + item.resourceNames.length, 0);

  const actualWork = items.flatMap(item => item.actualWork);
  const primaryKind: 'cancel' | 'remove' | 'move' = actualWork.length > 0 ? 'cancel' : canMove ? 'move' : 'remove';

  const cancel = () => answer(null);
  const primary = () => answer(primaryKind === 'cancel' ? null : primaryKind);
  const isPrimary = (kind: 'cancel' | 'remove' | 'move') => primaryKind === kind;

  const blockedLine = (item: PhaseAssignmentQuestionItem) => withIsolatedNames(name => (item.blocked?.kind === 'duplicateResource'
    ? t('phaseAssignmentQuestion.blockedDuplicate', {
      child: name(item.targetName ?? '?'), resources: list(item.blocked.resourceNames, name),
    })
    : t('phaseAssignmentQuestion.blockedNoChild', { phase: name(item.phaseName) })));

  const targetName = single?.targetName;
  const moveLabel = targetName
    ? withIsolatedNames(name => t('phaseAssignmentQuestion.moveTo', { child: name(targetName) }))
    : t('phaseAssignmentQuestion.moveToSubtasks');
  const moveTitle = targetName
    ? t('phaseAssignmentQuestion.moveTo', { child: targetName })
    : t('phaseAssignmentQuestion.moveToSubtasks');

  const buttons: PendingQuestionButton[] = [
    {
      label: t('cancel'), onClick: cancel, variant: isPrimary('cancel') ? 'primary' : 'secondary', glow: isPrimary('cancel'),
      buttonRef: isPrimary('cancel') ? primaryRef : undefined, className: 'shrink-0', dataOps: 'data-ops-phase-cancel',
    },
    {
      label: t('phaseAssignmentQuestion.remove', { count: assignmentCount }), onClick: () => answer('remove'),
      variant: isPrimary('remove') ? 'primary' : 'secondary', glow: isPrimary('remove'),
      buttonRef: isPrimary('remove') ? primaryRef : undefined, className: 'shrink-0', dataOps: 'data-ops-phase-remove',
    },
    {
      label: <span className="truncate" dir="auto" data-ops-phase-move-label>{moveLabel}</span>, onClick: () => answer('move'),
      disabled: !canMove, variant: isPrimary('move') ? 'primary' : 'secondary', glow: isPrimary('move'),
      buttonRef: isPrimary('move') ? primaryRef : undefined, className: 'min-w-0', title: moveTitle, dataOps: 'data-ops-phase-move',
    },
  ];

  return (
    <PendingQuestionDialog
      title={t('phaseAssignmentQuestion.title')}
      onCancel={cancel}
      onConfirm={primary}
      initialFocusRef={primaryRef}
      overlayClassName="bg-black/60 z-[60]"
      stopBackdropPropagation
      panelSizeClassName="w-[500px] max-h-[85vh]"
      panelProps={{ 'data-ops-phase-dialog': true }}
      bodyClassName="flex-1 overflow-y-auto p-4 flex flex-col gap-3 text-small leading-5 text-text-primary"
      footerClassName="flex justify-end gap-3 px-4 py-3 border-t border-border min-w-0"
      buttons={buttons}
    >
      {single ? (
        <p data-ops-phase-dialog-text>
          {withIsolatedNames(name => t('phaseAssignmentQuestion.intro', {
            count: single.childCount, phase: name(single.phaseName), child: name(single.firstChildName),
          }))}
          {' '}
          {t('phaseAssignmentQuestion.noOwnAssignments')}
          {' '}
          {withIsolatedNames(name => t('phaseAssignmentQuestion.question', {
            count: single.resourceNames.length, resources: list(single.resourceNames, name),
          }))}
        </p>
      ) : (
        <>
          <p data-ops-phase-dialog-text>
            {t('phaseAssignmentQuestion.introMany', { count: items.length })}
            {' '}
            {t('phaseAssignmentQuestion.noOwnAssignments')}
            {' '}
            {t('phaseAssignmentQuestion.questionMany')}
          </p>
          <ul className="flex flex-col gap-1 pl-4 list-disc">
            {items.map(item => (
              <li key={item.phaseId} data-ops-phase-dialog-row={item.phaseId}>
                {withIsolatedNames(name => t('phaseAssignmentQuestion.row', {
                  phase: name(item.phaseName), resources: list(item.resourceNames, name),
                }))}
              </li>
            ))}
          </ul>
        </>
      )}
      {(!canMove || actualWork.length > 0) && (
        <div className="alert alert--info flex flex-col gap-1" data-ops-phase-notice>
          {blocked.map(item => <span key={item.phaseId} data-ops-phase-move-blocked>{blockedLine(item)}</span>)}
          {actualWork.map((work, index) => {
            const hours = Math.round(work.minutes / 60 * 100) / 100;
            return (
              <span key={index} data-ops-phase-actual-work>
                {withIsolatedNames(name => t('phaseAssignmentQuestion.actualWorkLost', {
                  count: hours, hours: formatReportNumber(hours, i18n.language), resource: name(work.resourceName),
                }))}
              </span>
            );
          })}
        </div>
      )}
    </PendingQuestionDialog>
  );
}
