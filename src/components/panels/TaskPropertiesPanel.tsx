import { useTextEntryAutoCalcHold } from '@/hooks/useTextEntryAutoCalcHold';
import { useAppStore } from '@/state/appStore';
import { run, runner, runShowingRefusal } from '@/state/runCommand';
import { useTranslation } from 'react-i18next';
import { Task } from '@/types/task';
import { localTodayIso } from '@/utils/dateUtils';
import { Icon } from '@/components/icons';
import { TaskBasicFields } from '@/components/task-sections/TaskBasicFields';
import { TaskNotesFields } from '@/components/task-sections/TaskNotesFields';
import { TaskMilestoneFields } from '@/components/task-sections/TaskMilestoneFields';
import { TaskTimeFields } from '@/components/task-sections/TaskTimeFields';
import { TaskWorkRuleField } from '@/components/task-sections/TaskWorkRuleField';
import { TaskFreePeriodWarning } from '@/components/task-sections/TaskFreePeriodWarning';
import { TaskTimephasedNotice } from '@/components/task-sections/TaskTimephasedNotice';
import { TaskElementLinksNotice } from '@/components/task-sections/TaskElementLinksNotice';
import { TaskHammockFields } from '@/components/task-sections/TaskHammockFields';
import { TaskManualSchedulingField } from '@/components/task-sections/TaskManualSchedulingField';
import { TaskConstraintFields } from '@/components/task-sections/TaskConstraintFields';
import { TaskDeadlineField } from '@/components/task-sections/TaskDeadlineField';
import { TaskProgressFields } from '@/components/task-sections/TaskProgressFields';
import { TaskCpmResultSection } from '@/components/task-sections/TaskCpmResultSection';
import { TaskDependenciesSection } from '@/components/task-sections/TaskDependenciesSection';
import { TaskDependentsSection } from '@/components/task-sections/TaskDependentsSection';
import { TaskSplitsSection } from '@/components/task-sections/TaskSplitsSection';
import { TaskAssignmentsSection } from '@/components/task-sections/TaskAssignmentsSection';
import { TaskCodesFieldsSection } from '@/components/task-sections/TaskCodesFieldsSection';

export function TaskPropertiesPanel() {
  const { t } = useTranslation('task');

  const activeDocumentId = useAppStore(s => s.activeDocumentId);
  const activeTaskId = useAppStore(s => s.activeTaskId);
  const tasks = useAppStore(s => s.tasks);
  const updateTask = useAppStore(s => s.updateTask);
  const enterTaskProgress = useAppStore(s => s.enterTaskProgress);
  const textEntryHold = useTextEntryAutoCalcHold();

  if (!activeTaskId) {
    return (
      <div className="p-3 text-small leading-4 text-text-secondary">
        {t('properties.selectPrompt')}
      </div>
    );
  }

  const task = tasks.find(t => t.id === activeTaskId);
  if (!task) return null;

  const update = (updates: Partial<Task>) => {
    const parts: string[] = [];
    for (const k of Object.keys(updates) as (keyof Task)[]) {
      if (k === 'time' && updates.time) {
        const nt = updates.time as unknown as Record<string, unknown>;
        const ct = task.time as unknown as Record<string, unknown>;
        for (const tk of Object.keys(nt)) if (nt[tk] !== ct[tk]) parts.push(`time.${tk}`);
      } else {
        parts.push(k);
      }
    }
    const coalesceKey = parts.length ? `taskfield:${task.id}:${parts.sort().join(',')}` : undefined;
    updateTask(task.id, updates, coalesceKey ? { coalesceKey } : undefined);
  };

  const chooseField = (fields: Record<string, unknown>) => { void runShowingRefusal('task.update', { updates: [{ id: task.id, fields }] }); };

  return (
    <div className="flex flex-col gap-3 p-3 text-small leading-4 overflow-y-auto" {...textEntryHold}>
      <div className="flex items-center justify-between">
        <span className="ui-card-header !text-small !leading-4">{t('properties.task')}</span>
        <button
          onClick={() => run({ id: 'task.delete', params: { ids: [task.id] } })}
          className="p-1 rounded"
          style={{ color: 'var(--error)' }}
          title={t('properties.deleteTask')}
        >
          <Icon id="edit.delete" size={14} />
        </button>
      </div>

      <TaskBasicFields
        task={task}
        onChange={update}
        onCalendarChange={id => chooseField({ calendarId: id ?? null })}
      />

      <TaskNotesFields task={task} onChange={update} />

      <TaskMilestoneFields task={task} onChange={update} />

      <TaskTimeFields task={task} onChange={update} />

      <TaskWorkRuleField task={task} onChange={patch => chooseField({ workRule: patch.workRule ?? null })} />

      <TaskFreePeriodWarning task={task} />

      <TaskTimephasedNotice task={task} />

      <TaskElementLinksNotice taskId={task.id} />

      <TaskManualSchedulingField task={task} onChange={update} />

      <TaskHammockFields task={task} onChange={update} />

      <TaskConstraintFields task={task} onChange={update} />

      <TaskDeadlineField task={task} onChange={update} />

      <TaskProgressFields
        key={JSON.stringify([activeDocumentId, task.id])}
        task={task}
        onSetProgress={(v, opts) =>
          enterTaskProgress(task.id, { field: 'completion', value: v }, { ...opts, today: localTodayIso() })}
        onSetActualStart={(d, opts) =>
          enterTaskProgress(task.id, { field: 'actualStart', value: d }, { ...opts, today: localTodayIso() })}
        onSetActualFinish={(d, opts) =>
          enterTaskProgress(task.id, { field: 'actualFinish', value: d }, { ...opts, today: localTodayIso() })}
        onSetExpectedFinish={d => update({ p6ExpectedFinish: d })}
      />

      <TaskCpmResultSection task={task} />

      <TaskDependenciesSection taskId={task.id} />

      <TaskDependentsSection taskId={task.id} />

      <TaskSplitsSection task={task} />

      <TaskAssignmentsSection task={task} />

      <TaskCodesFieldsSection task={task} />

      <button
        onClick={runner('schedule.calculate')}
        className="btn btn--sm btn--primary mt-2"
        style={{ boxShadow: 'var(--shadow-glow)' }}
      >
        {t('properties.recalculate')}
      </button>
    </div>
  );
}
