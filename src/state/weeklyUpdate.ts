import { hasRecordedProgress } from '@/engine/progressEntry';
import { workdayBoundaryLabel } from '@/engine/calendar/workdayRules';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { planTaskCellEdits } from '@/engine/taskGrid/taskEditPlan';
import { captureTriangle, settleDurationEdit } from '@/engine/work/workRuleApply';
import { parseSheetDate } from '@/services/progressImport/sheetValues';
import { PROGRESS_IMPORT_LIMITS, type DateOrder } from '@/services/progressImport/types';
import type { WeeklySheet } from '@/services/weekly/sheet';
import { textFieldId, validMapping, type WeeklyMapping } from '@/services/weekly/mapping';
import type { Task } from '@/types/task';
import type { CustomFieldDef } from '@/types/structure';
import { dayOf, MS_PER_DAY, parseDate, parseInstant } from '@/utils/dateUtils';
import { generateId } from '@/utils/id';
import { buildNewTask, createDefaultTaskTime } from '@/utils/taskDefaults';
import { effHoursPerDay } from '@/utils/taskDuration';
import { isSummaryTask } from '@/utils/taskHierarchy';
import type { AppState, AppStoreContext } from './appStore';
import { placementOf } from './currentPlacement';
import { unchangedDocument } from './documentVersion';
import { buildTaskEditPlanEnvironment } from './gridTransaction';
import { assignInsertedWbsCodes } from './insertedBranch';
import { DayClockCache, normalizeTaskDateInput, normalizeTaskDates, taskDateContext } from './migrations/minuteModel';
import { defaultTaskMeasure, settleNewTaskMeasure } from './newTaskMeasure';
import { ownValue, recordById } from '@/utils/collections';

type Reason = 'missing' | 'longKey' | 'duplicate' | 'invalid' | 'incomplete' | 'protected' | 'range';
type Entry = { number?: number; key: string; name: string };
export type Difference = { role: string; before: string; after: string; weeks?: number };
export type Change = Entry & { differences: Difference[] } & (
  | { kind: 'added' | 'dates' | 'text'; task: Task }
  | { kind: 'absent' }
  | { kind: 'blocked'; reason: Reason }
);

function readDate(raw: string, order: DateOrder | '') {
  if (!raw.trim()) return '';
  const dmy = parseSheetDate(raw, 'dmy');
  const mdy = parseSheetDate(raw, 'mdy');
  if (!order && dmy?.kind === 'value' && mdy?.kind === 'value' && dmy.iso !== mdy.iso) return null;
  const parsed = order === 'mdy' || (!order && dmy?.kind !== 'value') ? mdy : dmy;
  return parsed?.kind === 'value' ? parsed.iso.slice(0, 16) : null;
}

function newTask(s: AppState, name: string, start: string, wbsCode: string) {
  const task = buildNewTask({ name, wbsCode }, {
    id: generateId('task'), parentId: null, parentTask: undefined, constructionMode: s.ui.constructionMode,
    time: createDefaultTaskTime(start, 1, defaultTaskMeasure(s.project), s.calendar),
  });
  settleNewTaskMeasure(task, s.project, false, effHoursPerDay(s.calendar));
  return normalizeTaskDates(task, s);
}

function planDates(s: AppState, task: Task, start: string, finish: string): Task | undefined {
  if (parseInstant(finish) <= parseInstant(start)) return;
  const plan = planTaskCellEdits(task, [
    { kind: 'cell-edit', taskId: task.id, columnId: taskColumnId('task.manuallyScheduled'), route: 'task-schedule', value: true },
    { kind: 'cell-edit', taskId: task.id, columnId: taskColumnId('task.time.scheduleStart'), route: 'task-schedule', value: start },
    { kind: 'cell-edit', taskId: task.id, columnId: taskColumnId('task.time.scheduleFinish'), route: 'task-schedule', value: finish },
  ], buildTaskEditPlanEnvironment(s, task));
  if (!plan.ok || plan.value.timephasedGuidanceLost) return;
  const next = plan.value.task;
  if (!(next.time.scheduleDuration > 0) || next.time.scheduleStart !== start || next.time.scheduleFinish !== finish) return;
  return { ...next, time: { ...next.time, earlyStart: start, earlyFinish: finish } };
}

export function previewWeekly(s: AppState, sheet: WeeklySheet, mapping: WeeklyMapping, added: CustomFieldDef[], order: DateOrder | '') {
  const { columns, target, key: keyIndex } = mapping;
  const keyField = textFieldId(target);
  const fields = [...s.customFieldDefs.filter(def => def.type === 'text'), ...added];
  if (!validMapping(mapping, fields)) throw new Error('Invalid mapping');
  const documentId = s.activeDocumentId;
  const unchanged = unchangedDocument(s, documentId);
  const current = (live: AppState) => live.activeDocumentId === documentId && unchanged(live);
  const placement = placementOf(s);
  const clocks = new DayClockCache(s.calendar, s.calendars);
  const changes: Change[] = [];
  const byKey = new Map<string, Task[]>();
  const counts = new Map<string, number>();
  const keyOf = (cells: string[]) => cells[keyIndex]?.trim() ?? '';
  for (const { cells } of sheet.rows) {
    const key = keyOf(cells);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const task of s.tasks) {
    const key = String(target === 'wbs' ? task.wbsCode : ownValue(task.customFields, keyField) ?? '').trim();
    if (!key) {
      changes.push({ kind: 'blocked', key, name: task.name, reason: 'missing', differences: [] });
      continue;
    }
    const group = byKey.get(key);
    if (group) group.push(task);
    else byKey.set(key, [task]);
  }
  for (const [key, tasks] of byKey) {
    if (counts.has(key)) continue;
    for (const task of tasks) {
      const row = { key, name: task.name, differences: [] };
      changes.push(tasks.length === 1 ? { ...row, kind: 'absent' } : { ...row, kind: 'blocked', reason: 'duplicate' });
    }
  }
  const roles = columns.map((role, i) => i === keyIndex ? '' : role);
  const text = roles.flatMap((role, i) => role.startsWith('text:') ? [{ role, id: textFieldId(role), i }] : []);
  for (const { number, cells } of sheet.rows) {
    const key = keyOf(cells);
    const matches = byKey.get(key);
    const original = matches?.[0];
    const value = (role: string) => cells[roles.indexOf(role)]?.trim() ?? '';
    const name = value('name');
    const entry = { number, key, name: original?.name ?? name };
    const block = (reason: Reason, differences: Difference[] = []) => changes.push({ ...entry, kind: 'blocked', reason, differences });
    if (!key) { block('missing'); continue; }
    if (target === 'wbs' && key.length > PROGRESS_IMPORT_LIMITS.maxWbsChars) { block('longKey'); continue; }
    if (counts.get(key)! > 1 || (matches && matches.length > 1)) { block('duplicate'); continue; }
    const start = readDate(value('start'), order);
    const finish = readDate(value('finish'), order);
    if (start === null || finish === null) {
      block('invalid', ['start', 'finish'].map(role => ({ role, before: '', after: value(role) })));
      continue;
    }
    if (!original && (!start || !finish || !name)) { block('incomplete'); continue; }
    const task = original ?? newTask(s, name, start, target === 'wbs' ? key : '');
    const customFields = recordById(Object.entries(task.customFields ?? {}));
    if (!original && target !== 'wbs') customFields[keyField] = key;
    const edits: Difference[] = [];
    if (original && name && name !== task.name) edits.push({ role: 'name', before: task.name, after: name });
    for (const { i, id, role } of text) {
      const after = cells[i];
      const before = ownValue(customFields, id);
      if (!after?.trim() || before === after) continue;
      edits.push({ role, before: String(before ?? ''), after });
      customFields[id] = after;
    }
    const updated = { ...task, name: name || task.name, customFields };
    if (original && edits.length) changes.push({ ...entry, kind: 'text', task: updated, differences: edits });
    if (!start && !finish) continue;
    const context = taskDateContext(task, clocks);
    const dates: Difference[] = [];
    const resolve = (role: 'start' | 'finish', raw: string, old: string) => {
      if (!raw) return old;
      const before = original ? workdayBoundaryLabel(context.clock, old, role === 'start' ? 'start' : 'end') : '';
      if (original && (raw === dayOf(before) || (raw.includes('T') && parseInstant(raw).getTime() === parseInstant(old).getTime()))) return old;
      const after = normalizeTaskDateInput(raw, role === 'start' ? 'scheduleStart' : 'scheduleFinish', context);
      const weeks = before ? (parseDate(raw).getTime() - parseDate(before).getTime()) / (7 * MS_PER_DAY) : undefined;
      dates.push({ role, before, after: raw, weeks });
      return after;
    };
    const currentDates = original ? placement(task.id) : undefined;
    if (original && !currentDates && (!start || !finish)) { block('range'); continue; }
    const from = resolve('start', start, currentDates?.start ?? task.time.scheduleStart);
    const to = resolve('finish', finish, currentDates?.finish ?? task.time.scheduleFinish);
    if (!dates.length) continue;
    if (hasRecordedProgress(task.time) || isSummaryTask(task) || task.isMilestone || task.isHammock || task.splitGaps?.length) {
      block('protected', dates);
      continue;
    }
    const planned = from && to && planDates(s, original ?? updated, from, to);
    if (!planned) { block('range', dates); continue; }
    if (original && dates.length === 1) {
      if (dates[0].role === 'finish') {
        dates.unshift({ role: 'start', before: '', after: workdayBoundaryLabel(context.clock, planned.time.scheduleStart, 'start') });
      } else {
        dates.push({ role: 'finish', before: '', after: workdayBoundaryLabel(context.clock, planned.time.scheduleFinish, 'end') });
      }
    }
    changes.push({ ...entry, kind: original ? 'dates' : 'added', task: planned, differences: original ? dates : [...dates, ...edits] });
  }
  return { changes, current, added, target, documentId };
}

export type WeeklyPlan = ReturnType<typeof previewWeekly>;

export function applyWeekly({ runtime, store }: AppStoreContext, plan: WeeklyPlan, selected: ReadonlySet<Change>, label: string) {
  const before = store.getState();
  if (!plan.current(before)) return false;
  const rows = plan.changes.filter(change => selected.has(change) && 'task' in change);
  if (!rows.length) return false;
  const index = new Map(before.tasks.map((task, i) => [task.id, i]));
  const stale = rows.some(row => row.kind !== 'text');
  runtime.mutate(store.setState, s => {
    const ids: string[] = [];
    const used = new Set<string>();
    for (const row of rows) {
      if (!('task' in row)) continue;
      const task = row.task;
      if (row.kind === 'added') {
        ids.push(task.id);
        s.tasks.push({ ...task });
      } else {
        const i = index.get(task.id)!;
        const old = s.tasks[i];
        if (row.kind === 'dates') {
          const triangle = captureTriangle(old, s.assignments, s);
          const next = { ...task, name: old.name, customFields: old.customFields, time: { ...task.time } };
          settleDurationEdit(next, triangle);
          s.tasks[i] = next;
        } else {
          old.name = task.name;
          old.customFields = task.customFields;
        }
      }
      for (const id of Object.keys(task.customFields ?? {})) used.add(id);
    }
    s.customFieldDefs.push(...plan.added.filter(field => used.has(field.id)));
    if (ids.length) {
      if (plan.target === 'wbs') s.project.wbsAutoNumber = false;
      else assignInsertedWbsCodes(s, ids);
      if (!before.tasks.length) s.project.startDate = s.tasks.map(task => dayOf(task.time.scheduleStart)).sort()[0];
    }
  }, { stale, label });
  if (stale) store.getState().runCPM({ withinEvent: true });
  else store.getState().recomputeViewRows();
  if (!before.tasks.length) store.getState().requestFitToProject('automatic');
  return true;
}
