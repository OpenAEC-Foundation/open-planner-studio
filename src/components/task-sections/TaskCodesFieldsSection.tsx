import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { Field, CustomFieldInput } from './shared';
import { Select } from '@/components/common/Select';
import { ownValue } from '@/utils/collections';
import { runShowingRefusal } from '@/state/runCommand';

export function TaskCodesFieldsSection({ taskId }: { taskId: string }) {
  const { t } = useTranslation('task');
  const tasks = useAppStore(s => s.tasks);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);

  const task = tasks.find(t => t.id === taskId);
  if (!task) return null;
  if (activityCodeTypes.length === 0 && customFieldDefs.length === 0) return null;

  return (
    <>
      <div className="h-px" style={{ background: 'var(--theme-border-light)' }} />
      <span className="ui-card-header !text-small !leading-4">{t('structure.title')}</span>
      {activityCodeTypes.map(type => (
        <Field key={type.id} label={type.name}>
          <Select
            aria-label={type.name}
            value={ownValue(task.activityCodes, type.id) ?? ''}
            valueLabel={t('structure.none')}
            onChange={v => { void runShowingRefusal('task.setCodes', { items: [{ id: taskId, codes: [{ typeId: type.id, valueId: v || null }] }] }); }}
            className="!text-small !leading-4 !px-2.5 !py-1.5"
            options={[
              { value: '', label: t('structure.none') },
              ...type.values.map(v => ({
                value: v.id,
                label: `${v.code}${v.description ? ` — ${v.description}` : ''}`,
              })),
            ]}
          />
        </Field>
      ))}
      {customFieldDefs.map(def => (
        <Field key={def.id} label={def.name}>
          <CustomFieldInput
            def={def}
            value={ownValue(task.customFields, def.id)}
            onCommit={value => { void runShowingRefusal('task.setCodes', { items: [{ id: taskId, fields: [{ defId: def.id, value }] }] }, { coalesceKey: `customField:${taskId}:${def.id}` }); }}
          />
        </Field>
      ))}
    </>
  );
}
