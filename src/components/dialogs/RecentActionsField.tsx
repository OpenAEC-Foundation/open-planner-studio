import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Select } from '@/components/common/Select';
import type { EditChange, EditSubject, FeedbackContext, RecentAction } from '@/services/feedback/feedbackContext';
import { NO_ACTIONS, UNKNOWN_ACTION } from '@/services/feedback/feedbackDraft';

const CHANGE_KEYS = {
  added: 'feedback.context.added',
  removed: 'feedback.context.removed',
  changed: 'feedback.context.changed',
} as const satisfies Record<EditChange, string>;

const SUBJECT_KEYS = {
  tasks: 'feedback.context.tasks',
  relations: 'feedback.context.relations',
  resources: 'feedback.context.resources',
  assignments: 'feedback.context.assignments',
  calendars: 'feedback.context.calendars',
  baselines: 'feedback.context.baselines',
  fields: 'feedback.context.fields',
  project: 'feedback.context.project',
  view: 'feedback.context.view',
  columns: 'feedback.context.columns',
} as const satisfies Record<EditSubject, string>;

const TASK_FIELD_KEYS: ReadonlyMap<string, ParseKeys<'task'>> = new Map([
  ['name', 'taskGrid.columns.name'],
  ['scheduleDuration', 'taskGrid.columns.duration'],
  ['scheduleStart', 'taskGrid.columns.start'],
  ['scheduleFinish', 'taskGrid.columns.finish'],
  ['completion', 'taskGrid.columns.completion'],
  ['calendarId', 'taskGrid.columns.calendar'],
]);

const UNCOUNTED_SUBJECTS: readonly EditSubject[] = ['project', 'view', 'columns'];

interface RecentActionsFieldProps {
  context: FeedbackContext;
  suspect: string;
  onSuspectChange: (suspect: string) => void;
  disabled: boolean;
}

export function RecentActionsField({ context, suspect, onSuspectChange, disabled }: RecentActionsFieldProps) {
  const { t } = useTranslation('common');
  const { t: tTask } = useTranslation('task');

  const describe = ({ detail, undone }: RecentAction): string => {
    const subject = t(SUBJECT_KEYS[detail.subject]);
    const what = UNCOUNTED_SUBJECTS.includes(detail.subject) ? subject : `${subject} (${detail.count})`;
    const fields = detail.subject === 'tasks'
      ? detail.fields.flatMap(field => TASK_FIELD_KEYS.get(field) ?? []).map(key => tTask(key)) : [];
    const action = [t(CHANGE_KEYS[detail.change], { what }), fields.join(', ')].filter(Boolean).join(' · ');
    return undone ? t('feedback.context.undone', { action }) : action;
  };

  return (
    <div className="feedback-field">
      <label className="feedback-label" htmlFor="feedback-suspect">{t('feedback.context.question')}</label>
      <Select
        id="feedback-suspect"
        className="feedback-select"
        value={suspect}
        onChange={onSuspectChange}
        disabled={disabled}
        aria-label={t('feedback.context.question')}
        options={[
          { value: UNKNOWN_ACTION, label: t('feedback.context.unknown') },
          ...[...context.actions].reverse().map(action => ({ value: action.id, label: describe(action) })),
          { value: NO_ACTIONS, label: t('feedback.context.doNotSend') },
        ]}
      />
    </div>
  );
}
