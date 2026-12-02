import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { answerDependentAnchorWarning } from '@/state/pendingQuestion';
import type { TightAnchor } from '@/engine/dependentProjects';
import { PendingQuestionDialog } from '@/components/dialogs/PendingQuestionDialog';

const anchorText = (anchor: string) => anchor.replace('T', ' ');

export function DependentAnchorWarningDialog() {
  const pending = useAppStore((s) => s.ui.pendingDependentAnchorWarning);
  if (!pending) return null;
  return <DependentAnchorWarningBody anchors={pending} />;
}

function DependentAnchorWarningBody({ anchors }: { anchors: TightAnchor[] }) {
  const { t } = useTranslation('common');
  const cancel = () => answerDependentAnchorWarning(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <PendingQuestionDialog
      title={t('dependentAnchorWarning.title')}
      onCancel={cancel}
      initialFocusRef={cancelRef}
      blockFileShortcuts
      panelSizeClassName="w-[560px] max-w-[95vw]"
      panelProps={{ 'data-ops-dependent-anchor-warning': true }}
      bodyClassName="p-4 text-small leading-5 flex flex-col gap-3"
      buttons={[
        {
          label: t('dependentAnchorWarning.saveAnyway'), onClick: () => answerDependentAnchorWarning(true), variant: 'secondary',
          dataOps: 'data-ops-dependent-anchor-choice', dataOpsValue: 'save',
        },
        {
          label: t('dependentAnchorWarning.cancel'), onClick: cancel, variant: 'primary', glow: true,
          buttonRef: cancelRef, dataOps: 'data-ops-dependent-anchor-choice', dataOpsValue: 'cancel',
        },
      ]}
    >
      <p>{t('dependentAnchorWarning.body')}</p>
      <div className="max-h-[50vh] overflow-auto border border-border rounded">
        <table className="w-full text-small leading-4">
          <thead className="text-text-muted">
            <tr>
              <th className="text-left font-normal px-2 py-1">{t('dependentAnchorWarning.colProject')}</th>
              <th className="text-left font-normal px-2 py-1">{t('dependentAnchorWarning.colTheirTask')}</th>
              <th className="text-left font-normal px-2 py-1">{t('dependentAnchorWarning.colOwnTask')}</th>
              <th className="text-left font-normal px-2 py-1">{t('dependentAnchorWarning.colAnchor')}</th>
            </tr>
          </thead>
          <tbody>
            {anchors.map(a => (
              <tr key={`${a.projectId}:${a.taskId}:${a.linkId}`} className="border-t border-border" data-ops-dependent-anchor-row>
                <td className="px-2 py-1">{a.projectName}</td>
                <td className="px-2 py-1">{a.taskName}</td>
                <td className="px-2 py-1">{a.ownTaskName}</td>
                <td className="px-2 py-1 whitespace-nowrap">{anchorText(a.anchorDate)} → <b>{anchorText(a.newAnchorDate)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PendingQuestionDialog>
  );
}
