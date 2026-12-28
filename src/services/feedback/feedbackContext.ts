import type { AppState } from '@/state/appStore';
import type { DocumentDataHistoryDelta, SessionHistoryEvent } from '@/state/sessionHistory';
import type { RibbonTab } from '@/state/slices/types';
import { NO_ACTIONS, UNKNOWN_ACTION } from './feedbackDraft';

const MAX_RECENT_ACTIONS = 10;
const MAX_REPORTED_FIELDS = 6;
const CALCULATED_FIELD = /^(early|late|free|total|isCritical)/;

const FILE_KIND_NAMES: Record<string, string> = {
  ifc: 'IFC',
  ifcx: 'IFCX',
  xer: 'Primavera P6 (XER)',
  p6xml: 'Primavera P6 (XML)',
  mspdi: 'MS Project (XML)',
  mpp: 'MS Project (MPP)',
  csv: 'CSV',
};

const TAB_NAMES: Record<RibbonTab, string> = {
  file: 'File', start: 'Start', planning: 'Planning', resources: 'Resources', beeld: 'View',
  instellingen: 'Settings', table: 'Table', ifc: 'IFC', report: 'Report', ai: 'AI',
};

export type EditSubject =
  | 'tasks' | 'relations' | 'resources' | 'assignments' | 'calendars' | 'baselines' | 'fields' | 'project'
  | 'view' | 'columns';
export type EditChange = 'added' | 'removed' | 'changed';

interface EditAction {
  change: EditChange;
  subject: EditSubject;
  count: number;
  fields: string[];
}

const CHANGE_NAMES: Record<EditChange, string> = { added: 'Added', removed: 'Deleted', changed: 'Changed' };

export interface RecentAction {
  id: string;
  undone: boolean;
  detail: EditAction;
}

export interface FeedbackContext {
  file: string;
  unsaved: boolean;
  taskCount: number;
  tab: RibbonTab;
  actions: RecentAction[];
}

type Identified = { id: string };

const fileKindName = (kind: string): string => FILE_KIND_NAMES[kind] ?? kind.toUpperCase();

function changedFields(before: object, after: object): string[] {
  const old = before as Record<string, unknown>;
  const current = after as Record<string, unknown>;
  return [...new Set([...Object.keys(old), ...Object.keys(current)])].flatMap((key) => {
    if (old[key] === current[key] || CALCULATED_FIELD.test(key)) return [];
    if (key === 'time' && old.time && current.time) return changedFields(old.time, current.time);
    return JSON.stringify(old[key]) === JSON.stringify(current[key]) ? [] : [key];
  });
}

function collectionEdits(subject: EditSubject, before: readonly Identified[], after: readonly Identified[]): EditAction[] {
  if (before === after) return [];
  const old = new Map(before.map(item => [item.id, item]));
  const added = after.filter(item => !old.has(item.id)).length;
  const removed = before.length + added - after.length;
  const fields = new Set<string>();
  let changed = 0;
  for (const item of after) {
    const previous = old.get(item.id);
    if (!previous || previous === item) continue;
    const itemFields = changedFields(previous, item);
    if (itemFields.length === 0) continue;
    changed += 1;
    itemFields.forEach(field => fields.add(field));
  }
  const edits: EditAction[] = [
    { change: 'added', subject, count: added, fields: [] },
    { change: 'removed', subject, count: removed, fields: [] },
    { change: 'changed', subject, count: changed, fields: [...fields] },
  ];
  const found = edits.filter(({ count }) => count > 0);
  if (found.length > 0) return found;
  const moved = after.filter((item, index) => item.id !== before[index].id).length;
  return moved > 0 ? [{ change: 'changed', subject, count: moved, fields: ['order'] }] : [];
}

function baselineChoice(before: DocumentDataHistoryDelta['before'], after: DocumentDataHistoryDelta['after']): EditAction[] {
  const fields = [
    ...(before.activeBaselineId === after.activeBaselineId ? [] : ['active']),
    ...(JSON.stringify(before.comparedBaselineIds) === JSON.stringify(after.comparedBaselineIds) ? [] : ['compared']),
  ];
  return fields.length > 0 ? [{ change: 'changed', subject: 'baselines', count: 1, fields }] : [];
}

function mainEdit({ before, after }: DocumentDataHistoryDelta): EditAction | null {
  const projectFields = before.project === after.project ? [] : changedFields(before.project, after.project);
  const edits = [
    ...collectionEdits('tasks', before.tasks, after.tasks),
    ...collectionEdits('relations', before.sequences, after.sequences),
    ...collectionEdits('resources', before.resources, after.resources),
    ...collectionEdits('assignments', before.assignments, after.assignments),
    ...collectionEdits('calendars', [before.calendar, ...before.calendars], [after.calendar, ...after.calendars]),
    ...collectionEdits('baselines', before.baselines, after.baselines),
    ...baselineChoice(before, after),
    ...collectionEdits('fields',
      [...before.activityCodeTypes, ...before.customFieldDefs, ...before.customTaskTypes],
      [...after.activityCodeTypes, ...after.customFieldDefs, ...after.customTaskTypes]),
    ...(projectFields.length > 0
      ? [{ change: 'changed', subject: 'project', count: 1, fields: projectFields } as const] : []),
  ];
  return edits.find(({ change }) => change !== 'changed') ?? edits[0] ?? null;
}

function editOf(event: SessionHistoryEvent, documentId: string): EditAction | null {
  for (const delta of event.deltas) {
    if (delta.kind === 'grid-preference') return { change: 'changed', subject: 'columns', count: 1, fields: [] };
    if (delta.documentId !== documentId) continue;
    if (delta.kind === 'document-view') return { change: 'changed', subject: 'view', count: 1, fields: [] };
    if (!delta.nonEdit) return mainEdit(delta);
  }
  return null;
}

function recentActions(state: AppState): RecentAction[] {
  const found: RecentAction[] = [];
  for (let index = state.historyEvents.length - 1; index >= 0 && found.length < MAX_RECENT_ACTIONS; index--) {
    const event = state.historyEvents[index];
    const detail = editOf(event, state.activeDocumentId);
    if (detail) found.push({ id: event.id, undone: event.state === 'undone', detail });
  }
  return found.reverse();
}

function importedFileKind(state: AppState): string | null {
  if (state.filePath) return null;
  return state.xerImportMetadata ? 'xer' : state.recordedDates?.sourceFormat ?? null;
}

export function collectFeedbackContext(state: AppState): FeedbackContext {
  const imported = importedFileKind(state);
  return {
    file: fileKindName(imported ?? state.fileFormat),
    unsaved: !state.filePath && !imported,
    taskCount: state.tasks.length,
    tab: state.ui.activeRibbonTab,
    actions: recentActions(state),
  };
}

export function suspectIn({ actions }: FeedbackContext, suspect = UNKNOWN_ACTION): string {
  return suspect === NO_ACTIONS || actions.some(({ id }) => id === suspect) ? suspect : UNKNOWN_ACTION;
}

function actionReport({ detail, undone }: RecentAction): string {
  const fields = detail.fields.slice(0, MAX_REPORTED_FIELDS).join(', ');
  return `${CHANGE_NAMES[detail.change]} ${detail.subject} (${detail.count})${fields && ` [${fields}]`}${undone ? ' (undone)' : ''}`;
}

export function contextReport(context: FeedbackContext, suspectId: string | null, includeActions: boolean): string {
  const lines = [`**File and screen**\n${context.file}${context.unsaved ? ', not saved yet' : ''} · ${context.taskCount} tasks · ${TAB_NAMES[context.tab]} tab`];
  if (includeActions && context.actions.length > 0) {
    const actions = context.actions.map((action, index) => (
      `${index + 1}. ${actionReport(action)}${action.id === suspectId ? ' ← **it went wrong after this**' : ''}`));
    lines.push(`**Last actions**\n${actions.join('\n')}`);
  }
  return lines.join('\n\n');
}
