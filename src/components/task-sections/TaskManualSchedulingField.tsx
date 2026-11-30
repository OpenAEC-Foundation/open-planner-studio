import { useTranslation } from 'react-i18next';
import type { Task } from '@/types/task';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { manualSchedulingPatch, manualSchedulingRefusal } from '@/engine/manualSchedulingTransition';

export function TaskManualSchedulingField({ task, onChange }: {
  task: Task;
  onChange: (patch: Partial<Task>) => void;
}) {
  const { t } = useTranslation('task');
  const manual = isManuallyScheduled(task);
  const refusal = manual ? null : manualSchedulingRefusal(task, true);
  const note = refusal === 'summary' ? t('taskGrid.validation.manualSchedulingSummary')
    : refusal === 'hammock' ? t('taskGrid.validation.manualSchedulingHammock')
      : manual ? t('properties.manuallyScheduledHint') : null;

  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={manual}
          disabled={refusal !== null}
          onChange={e => onChange(manualSchedulingPatch(task, e.target.checked))}
          className="accent-accent"
          data-ops-manual-scheduling-toggle
        />
        {t('properties.manuallyScheduled')}
      </label>
      {note && (
        <div className="pl-5 !text-small" style={{ color: 'var(--theme-text-muted)' }} data-ops-manual-scheduling-note>
          {note}
        </div>
      )}
    </div>
  );
}
