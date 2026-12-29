import { useTranslation } from 'react-i18next';
import { Task, MilestoneKind } from '@/types/task';
import { Field } from './shared';
import { Select } from '@/components/common/Select';
import { hasMilestoneBlockingAssignments, milestoneRefusal, taskMilestoneTransition } from '@/engine/taskMilestoneTransition';
import { useAppStore } from '@/state/appStore';
import { milestoneRefusalNotices } from '@/state/structuralTransition';

export function TaskMilestoneFields({ task, onChange }: {
  task: Task;
  onChange: (patch: Partial<Task>) => void;
}) {
  const { t } = useTranslation('task');
  const notify = useAppStore(s => s.notify);

  return (
    <>
      <div className="flex gap-2">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={task.isMilestone}
            onChange={e => {
              if (e.target.checked && !task.isMilestone) {
                const { assignments, resources } = useAppStore.getState();
                const hasAssignments = hasMilestoneBlockingAssignments(task.id, assignments, resources);
                const refusal = milestoneRefusal({ hasChildren: task.childIds.length > 0, hasAssignments });
                if (refusal) {
                  for (const notice of milestoneRefusalNotices([{ id: task.id, name: task.name, refusal }])) notify(notice);
                  return;
                }
              }
              onChange(taskMilestoneTransition(task, e.target.checked));
            }}
            className="accent-accent"
          />
          {t('properties.milestone')}
        </label>
      </div>

      {task.isMilestone && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('properties.milestoneKind')}>
            <Select
              aria-label={t('properties.milestoneKind')}
              value={task.milestoneKind ?? 'AUTO'}
              onChange={v => onChange({ milestoneKind: v === 'AUTO' ? undefined : (v as MilestoneKind) })}
              className="!text-small !leading-4 !px-2.5 !py-1.5"
              options={[
                { value: 'AUTO', label: t('milestoneKind.AUTO') },
                { value: 'START', label: t('milestoneKind.START') },
                { value: 'FINISH', label: t('milestoneKind.FINISH') },
              ]}
            />
          </Field>
          <label className="flex items-center gap-1.5 self-end pb-1.5">
            <input
              type="checkbox"
              checked={!!task.mandatory}
              onChange={e => onChange({ mandatory: e.target.checked || undefined })}
              className="accent-accent"
            />
            {t('properties.mandatory')}
          </label>
        </div>
      )}
    </>
  );
}
