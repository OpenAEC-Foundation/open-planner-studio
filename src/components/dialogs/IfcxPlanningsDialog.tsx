import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { useAppStore } from '@/state/appStore';
import type { IfcxPlanningQuestion } from '@/state/ifcxPlanningQuestion';
import { answerIfcxPlannings } from '@/state/pendingQuestion';

export function IfcxPlanningsDialog() {
  const request = useAppStore(s => s.ui.pendingIfcxPlannings);
  return request && <PlanningPicker key={request.plannings[0].workplan} {...request} />;
}

function PlanningPicker({ name, plannings }: IfcxPlanningQuestion) {
  const { t } = useTranslation('common');
  const [selected, setSelected] = useState(() => new Set(plannings.map(planning => planning.workplan)));
  const cancel = () => answerIfcxPlannings(null);
  const open = () => { if (selected.size) answerIfcxPlannings(plannings.map(p => p.workplan).filter(workplan => selected.has(workplan))); };

  return (
    <Dialog onCancel={cancel} onConfirm={open} focusedButtonOwnsEnter
      overlayClassName="bg-black/60 z-[90]"
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[480px] max-w-[94vw] max-h-[85vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-ifcx-plannings': true }}>
      <DialogHeader title={t('ifcxPlannings.title')} onClose={cancel} />
      <div className="px-4 py-3 text-small">
        <p className="font-semibold truncate" title={name}>{name}</p>
        <p className="mt-1 text-text-secondary">{t('ifcxPlannings.hint')}</p>
      </div>
      <div className="min-h-0 overflow-auto mx-4 rounded-lg border border-border bg-surface-alt text-small">
        {plannings.map(planning => (
          <label key={planning.workplan} className="flex gap-3 items-center border-b border-border last:border-0 px-3 py-2.5 hover:bg-surface-hover cursor-pointer">
            <input type="checkbox" className="accent-accent" checked={selected.has(planning.workplan)} aria-label={planning.name}
              onChange={() => setSelected(current => {
                const next = new Set(current);
                if (next.has(planning.workplan)) next.delete(planning.workplan);
                else next.add(planning.workplan);
                return next;
              })} />
            <span className="font-medium break-words me-auto">{planning.name}</span>
            <span className="text-text-secondary tabular-nums">{t('ifcxPlannings.tasks', { count: planning.tasks })}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-end gap-2 px-4 py-3">
        <button type="button" className="btn btn--sm btn--secondary" onClick={cancel}>{t('cancel')}</button>
        <button type="button" className="btn btn--sm btn--primary" onClick={open} disabled={selected.size === 0} data-ops-ifcx-plannings-open>
          {t('ifcxPlannings.open')}
        </button>
      </div>
    </Dialog>
  );
}
