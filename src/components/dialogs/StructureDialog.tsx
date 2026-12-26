import { useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { CommitColorInput, CommitTextInput } from '@/components/common/CommitInput';
import type { CustomFieldType } from '@/types/structure';
import { CODES_FIELDS_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { runShowingRefusal } from '@/state/runCommand';

const inputCls = 'input !text-small !leading-4 !px-2 !py-1 w-full';
const FIELD_TYPES: CustomFieldType[] = ['text', 'number', 'integer', 'cost', 'date', 'boolean'];

const edit = (action: Record<string, unknown>) => { void runShowingRefusal('structure.edit', { actions: [action] }); };

export function StructureDialog() {
  const { t } = useTranslation('task');
  const setUI = useAppStore(s => s.setUI);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);

  const [newTypeName, setNewTypeName] = useState('');
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('text');

  const close = () => setUI({ showStructureDialog: false });
  const addType = () => {
    if (!newTypeName.trim()) return;
    edit({ action: 'createCodeType', name: newTypeName });
    setNewTypeName('');
  };
  const addField = () => {
    if (!newFieldName.trim()) return;
    edit({ action: 'createField', name: newFieldName, type: newFieldType });
    setNewFieldName('');
  };

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[720px] max-h-[90vh] flex flex-col overflow-hidden"
    >
        <DialogHeader title={t('structure.title')} onClose={close} closeIconSize={14} help={{ articleId: CODES_FIELDS_HELP_ARTICLE_ID }} />

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-5 text-small leading-4">
          <div className="flex flex-col gap-2">
            <span className="ui-card-header !text-small !leading-4">{t('structure.activityCodes')}</span>
            <p className="text-text-secondary">{t('structure.activityCodesHint')}</p>
            {activityCodeTypes.map(type => (
              <div key={type.id} className="border border-border rounded-[8px] p-2 flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <CommitTextInput
                    className={inputCls + ' font-semibold'}
                    value={type.name}
                    onCommit={name => edit({ action: 'renameCodeType', id: type.id, name })}
                  />
                  <button
                    onClick={() => edit({ action: 'deleteCodeType', id: type.id })}
                    title={t('structure.removeType')}
                    style={{ color: 'var(--error)' }}
                  >
                    <Icon id="edit.delete" size={13} />
                  </button>
                </div>
                {type.values.map((v, index) => (
                  <div key={v.id} className="flex items-center gap-1.5 pl-2">
                    <CommitTextInput
                      className="input !text-small !leading-4 !px-2 !py-1 !w-24"
                      value={v.code}
                      placeholder={t('structure.valueCode')}
                      onCommit={code => edit({ action: 'updateCodeValue', id: v.id, code })}
                    />
                    <CommitTextInput
                      className={inputCls}
                      value={v.description ?? ''}
                      placeholder={t('structure.valueDescription')}
                      onCommit={description => edit({ action: 'updateCodeValue', id: v.id, description })}
                    />
                    <CommitColorInput
                      value={v.color ?? '#94A3B8'}
                      label={t('structure.valueColor')}
                      onCommit={color => edit({ action: 'updateCodeValue', id: v.id, color })}
                      className="w-7 h-6 rounded cursor-pointer border border-border bg-transparent"
                    />
                    <button
                      onClick={() => edit({ action: 'moveCodeValue', id: v.id, direction: 'up' })}
                      disabled={index === 0}
                      title={t('structure.moveValueUp')} aria-label={t('structure.moveValueUp')}
                      className="disabled:opacity-30"
                    >
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button
                      onClick={() => edit({ action: 'moveCodeValue', id: v.id, direction: 'down' })}
                      disabled={index === type.values.length - 1}
                      title={t('structure.moveValueDown')} aria-label={t('structure.moveValueDown')}
                      className="disabled:opacity-30"
                    >
                      <span aria-hidden="true">↓</span>
                    </button>
                    <button
                      onClick={() => edit({ action: 'deleteCodeValue', id: v.id })}
                      style={{ color: 'var(--error)' }}
                    >
                      <Icon id="edit.delete" size={12} />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => edit({ action: 'createCodeValue', typeId: type.id, code: `${t('structure.newValuePrefix')}${type.values.length + 1}` })}
                  className="btn btn--sm self-start flex items-center gap-1 !text-body"
                >
                  <Icon id="planning.code-value-add" size={11} />
                  {t('structure.addValue')}
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <input
                className={inputCls}
                value={newTypeName}
                placeholder={t('structure.newTypePlaceholder')}
                onChange={e => setNewTypeName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') addType();
                }}
              />
              <button
                onClick={addType}
                className="btn btn--sm flex items-center gap-1 whitespace-nowrap"
              >
                <Icon id="planning.code-type-add" size={12} />
                {t('structure.addType')}
              </button>
            </div>
          </div>

          <div className="h-px" style={{ background: 'var(--theme-border-light)' }} />

          <div className="flex flex-col gap-2">
            <span className="ui-card-header !text-small !leading-4">{t('structure.customFields')}</span>
            <p className="text-text-secondary">{t('structure.customFieldsHint')}</p>
            {customFieldDefs.map(def => (
              <div key={def.id} className="flex items-center gap-2">
                <CommitTextInput
                  className={inputCls}
                  value={def.name}
                  onCommit={name => edit({ action: 'renameField', id: def.id, name })}
                />
                <span className="text-text-secondary w-24 shrink-0">{t(`structure.fieldType.${def.type}`)}</span>
                <button onClick={() => edit({ action: 'deleteField', id: def.id })} style={{ color: 'var(--error)' }}>
                  <Icon id="edit.delete" size={13} />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <input
                className={inputCls}
                value={newFieldName}
                placeholder={t('structure.newFieldPlaceholder')}
                onChange={e => setNewFieldName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') addField();
                }}
              />
              <select
                className="input !text-small !leading-4 !px-2 !py-1 !w-32"
                value={newFieldType}
                onChange={e => setNewFieldType(e.target.value as CustomFieldType)}
              >
                {FIELD_TYPES.map(ft => (
                  <option key={ft} value={ft}>{t(`structure.fieldType.${ft}`)}</option>
                ))}
              </select>
              <button
                onClick={addField}
                className="btn btn--sm flex items-center gap-1 whitespace-nowrap"
              >
                <Icon id="planning.custom-field-add" size={12} />
                {t('structure.addField')}
              </button>
            </div>
          </div>
        </div>
    </Dialog>
  );
}
