import { useEffect, useSyncExternalStore, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import type { Task, TaskType } from '@/types/task';
import { customTaskTypeValue, type CustomTaskType } from '@/types/taskType';
import { TASK_TYPES } from '@/types/task';
import { useAppStore } from '@/state/appStore';
import { getPersonalTaskTypes, subscribePersonalTaskTypes } from '@/services/taskTypes/personalTaskTypes';
import { runShowingRefusal } from '@/state/runCommand';
import { Dialog } from '@/components/common/Dialog';
import { Select, type SelectOption } from '@/components/common/Select';
import { Field } from './shared';
import { applyProjectTaskTypeRename, projectTypesWithDeferredRenames, type DeferredProjectRenames, type ProjectTaskTypeRename } from './projectTaskTypeRename';

const GROUP_BUILTIN = '__ops_task_type_group_builtin__';
const GROUP_PERSONAL = '__ops_task_type_group_personal__';
const GROUP_PROJECT = '__ops_task_type_group_project__';
const SEPARATOR = '__ops_task_type_separator__';
const ACTION_NEW = '__ops_new_task_type__';
const ACTION_MANAGE = '__ops_manage_task_types__';

function usePersonalTypes(): CustomTaskType[] {
  return useSyncExternalStore(subscribePersonalTaskTypes, getPersonalTaskTypes, () => []);
}

export function TaskTypeField({ task, onChange, materializeProjectType = true, projectRenames }: {
  task: Task;
  onChange: (patch: Partial<Task>) => void;
  materializeProjectType?: boolean;
  projectRenames?: DeferredProjectRenames;
}) {
  const { t } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const personal = usePersonalTypes();
  const storedProject = useAppStore(s => s.customTaskTypes);
  const activeDocumentId = useAppStore(s => s.activeDocumentId);
  const project = projectRenames
    ? projectTypesWithDeferredRenames(storedProject, projectRenames.pending, activeDocumentId)
    : storedProject;
  const [dialog, setDialog] = useState<'new' | 'manage' | null>(null);
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [projectRename, setProjectRename] = useState<ProjectTaskTypeRename | null>(null);
  const openRename = projectRename?.documentId === activeDocumentId ? projectRename : null;
  useEffect(() => {
    if (projectRename && projectRename.documentId !== activeDocumentId) setProjectRename(null);
  }, [projectRename, activeDocumentId]);

  const projectOnly = project.filter(p => !personal.some(g => g.id === p.id));
  const selected = task.customTaskTypeId ? customTaskTypeValue(task.customTaskTypeId) : task.taskType;
  const selectedProject = task.customTaskTypeId ? project.find(x => x.id === task.customTaskTypeId) : undefined;
  const options: SelectOption[] = [
    { value: GROUP_BUILTIN, label: t('taskType.builtinGroup'), disabled: true },
    ...TASK_TYPES.filter(type => type !== 'USERDEFINED').map(type => ({ value: type, label: t(`taskType.${type}`) })),
    ...(!task.customTaskTypeId && task.taskType === 'USERDEFINED'
      ? [{ value: 'USERDEFINED', label: t('taskType.USERDEFINED') }]
      : []),
    ...(personal.length > 0
      ? [
          { value: GROUP_PERSONAL, label: t('taskType.personalGroup'), disabled: true },
          ...personal.map(type => ({
            value: customTaskTypeValue(type.id),
            label: type.id === task.customTaskTypeId && selectedProject ? selectedProject.name : type.name,
          })),
        ]
      : []),
    ...(projectOnly.length > 0
      ? [
          { value: GROUP_PROJECT, label: t('taskType.projectGroup'), disabled: true },
          ...projectOnly.map(type => ({ value: customTaskTypeValue(type.id), label: type.name })),
        ]
      : []),
    ...(selectedProject && !personal.some(type => type.id === selectedProject.id) && !projectOnly.some(type => type.id === selectedProject.id)
      ? [{ value: selected, label: selectedProject.name }]
      : []),
    ...(task.customTaskTypeId && !selectedProject && !personal.some(type => type.id === task.customTaskTypeId)
      ? [{ value: selected, label: t('taskType.USERDEFINED') }]
      : []),
    { value: SEPARATOR, label: '────────────', disabled: true },
    { value: ACTION_NEW, label: t('taskType.new') },
    { value: ACTION_MANAGE, label: t('taskType.manage') },
  ];
  const chooseCustom = (type: CustomTaskType) => {
    if (!materializeProjectType) {
      onChange({ taskType: 'USERDEFINED', customTaskTypeId: type.id });
      return;
    }
    const customTaskType = storedProject.some(stored => stored.id === type.id) ? { id: type.id } : { id: type.id, name: type.name, color: type.color };
    void runShowingRefusal('task.update', { updates: [{ id: task.id, fields: { customTaskType } }] });
  };
  const create = async () => {
    const result = await runShowingRefusal('taskType.add', { name });
    if (!result.ok) return;
    chooseCustom((result.data as { type: CustomTaskType }).type);
    setName('');
    setDialog(null);
  };
  const rename = async (id: string) => {
    const result = await runShowingRefusal('taskType.rename', { id, name });
    if (!result.ok) return;
    setName(''); setEditingId(null);
    const { type, projectKeptName, projectNameTakenBy } = result.data as { type: CustomTaskType; projectKeptName?: string; projectNameTakenBy?: string };
    if (projectKeptName !== undefined) {
      useAppStore.getState().notify({ severity: 'info', messageKey: 'notifications.taskTypeRenameNameTaken', params: { oldName: projectKeptName, takenName: projectNameTakenBy ?? type.name } });
      return;
    }
    const state = useAppStore.getState();
    const shown = projectRenames
      ? projectTypesWithDeferredRenames(state.customTaskTypes, projectRenames.pending, state.activeDocumentId)
      : state.customTaskTypes;
    const oldName = shown.find(inProject => inProject.id === id)?.name;
    if (oldName !== undefined && oldName !== type.name) setProjectRename({ documentId: state.activeDocumentId, id, oldName, newName: type.name });
  };
  const answerProjectRename = (alsoInProject: boolean) => {
    const pending = openRename;
    setProjectRename(null);
    if (!pending || !alsoInProject) return;
    if (projectRenames) projectRenames.defer(pending);
    else applyProjectTaskTypeRename(pending);
  };
  const deleteType = (id: string) => {
    if (project.some(type => type.id === id) && !window.confirm(t('taskType.confirmRemove'))) return;
    void runShowingRefusal('taskType.remove', { id });
  };

  return <>
    <Field label={t('properties.type')}>
      <div data-ops-task-type>
        <Select
          aria-label={t('properties.type')}
          className="!text-small !leading-4 !px-2.5 !py-1.5"
          value={selected}
          options={options}
          onChange={value => {
            if (value === ACTION_NEW) { setName(''); setDialog('new'); return; }
            if (value === ACTION_MANAGE) { setDialog('manage'); return; }
            if (value.startsWith('custom:')) {
              const type = [...personal, ...project].find(x => x.id === value.slice(7));
              if (type) chooseCustom(type);
              return;
            }
            onChange({ taskType: value as TaskType, customTaskTypeId: undefined });
          }}
        />
      </div>
    </Field>

    {dialog === 'new' && <Dialog
      onCancel={() => setDialog(null)} onConfirm={() => { if (name.trim()) void create(); }}
      overlayClassName="bg-black/60 z-[60]" stopBackdropPropagation
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[360px] p-4 flex flex-col gap-3"
      panelProps={{ 'data-ops-new-task-type-dialog': true }}
    >
      <h2 className="text-body leading-5 font-bold">{t('taskType.newTitle')}</h2>
      <Field label={t('taskType.name')}><input autoFocus value={name} onChange={e => setName(e.target.value)} className="input !text-small !leading-4 !px-2.5 !py-1.5" /></Field>
      <div className="flex justify-end gap-2"><button className="btn btn--sm btn--secondary" onClick={() => setDialog(null)}>{tCommon('cancel')}</button><button className="btn btn--sm btn--primary" onClick={() => { void create(); }} disabled={!name.trim()}>{tCommon('create')}</button></div>
    </Dialog>}

    {dialog === 'manage' && <Dialog
      onCancel={() => setDialog(null)}
      overlayClassName="bg-black/60 z-[60]" stopBackdropPropagation
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[460px] max-h-[80vh] overflow-auto p-4 flex flex-col gap-3"
      panelProps={{ 'data-ops-task-type-manager': true }}
    >
      <h2 className="text-body leading-5 font-bold">{t('taskType.manageTitle')}</h2>
      <div className="flex flex-col gap-1"><span className="!text-small uppercase text-text-secondary">{t('taskType.builtinGroup')}</span>{TASK_TYPES.filter(x => x !== 'USERDEFINED').map(type => <div key={type} className="text-small leading-4 opacity-60">{t(`taskType.${type}`)} · {t('taskType.fixed')}</div>)}</div>
      <div className="flex flex-col gap-2"><span className="!text-small uppercase text-text-secondary">{t('taskType.personalGroup')}</span>
        {personal.length === 0 && <span className="text-small leading-4 text-text-secondary">{t('taskType.empty')}</span>}
        {personal.map(type => editingId === type.id ? <div className="flex gap-2" key={type.id}><input autoFocus value={name} onChange={e => setName(e.target.value)} className="input !text-small !leading-4 flex-1" /><button className="btn btn--sm btn--primary" onClick={() => { void rename(type.id); }} disabled={!name.trim()}>{tCommon('save')}</button></div> : <div className="flex items-center gap-2 text-small leading-4" key={type.id}><span className="flex-1">{type.name}</span><button className="p-1 rounded-[6px] hover:bg-surface-hover text-text-secondary" onClick={() => { setEditingId(type.id); setName(type.name); }} aria-label={t('taskType.rename')} title={t('taskType.rename')}><Icon id="object.rename" size={12} /></button><button className="p-1 rounded-[6px] hover:bg-surface-hover text-text-secondary hover:text-red-500" onClick={() => deleteType(type.id)} aria-label={t('taskType.remove')} title={t('taskType.remove')}><Icon id="edit.delete" size={12} /></button></div>)}
      </div>
      {projectOnly.length > 0 && <div className="flex flex-col gap-2"><span className="!text-small uppercase text-text-secondary">{t('taskType.projectGroup')}</span>{projectOnly.map(type => <div className="flex items-center gap-2 text-small leading-4" key={type.id}><span className="flex-1">{type.name}</span><button className="btn btn--sm btn--secondary" onClick={() => { void runShowingRefusal('taskType.add', { name: type.name, id: type.id, color: type.color }); }}>{t('taskType.addToMine')}</button></div>)}</div>}
      <div className="flex justify-end"><button className="btn btn--sm btn--primary" onClick={() => setDialog(null)}>{tCommon('close')}</button></div>
    </Dialog>}

    {openRename && <Dialog
      onCancel={() => answerProjectRename(false)} onConfirm={() => answerProjectRename(true)} focusedButtonOwnsEnter
      overlayClassName="bg-black/60 z-[70]" stopBackdropPropagation
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[420px] p-4 flex flex-col gap-3"
      panelProps={{ 'data-ops-rename-project-task-type': true }}
    >
      <h2 className="text-body leading-5 font-bold">{t('taskType.renameInProjectTitle')}</h2>
      <p className="text-small leading-relaxed">{t('taskType.renameInProjectMessage', { oldName: openRename.oldName, newName: openRename.newName })}</p>
      <div className="flex justify-end gap-2">
        <button className="btn btn--sm btn--secondary" onClick={() => answerProjectRename(false)}>{t('taskType.renameInProjectNo')}</button>
        <button className="btn btn--sm btn--primary" onClick={() => answerProjectRename(true)}>{t('taskType.renameInProjectYes')}</button>
      </div>
    </Dialog>}
  </>;
}
