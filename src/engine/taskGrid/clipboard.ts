import { canonicalGridJson } from '@/engine/taskGrid/taskColumnRegistry';
import { fixesEnteredStart, isManuallyScheduled, manualSchedulingRefusal, withManualScheduling } from '@/utils/manualScheduling';
import { copyGridEditorValue, parseGridEditorText, type TaskGridBooleanLabels } from './editors';
import { gridSelectionCells, type GridCellAddress, type GridSelectionState } from './selection';
import { exactLagTokens, withExactLags, type ExactLagCell, type TaskGridExactLags } from './exactLagClipboard';
import { isGhostTaskId, newRowKey, newRowTaskId } from './ghostRow';
import { movesManualFinish, WRITABILITY_CONTROLLER_COLUMN_IDS, writabilityControllerStates, type WritabilityControllerEdit } from './taskEditPlan';
import type { TaskGridRowIndex } from './rowIndex';
import type { Task } from '@/types/task';
import type { DateNotation } from '@/types/view';
import type {
  AssignmentWorkPasteIntent,
  CellValidationError,
  GridResult,
  GridWriteIntent,
  PasteIntent,
  TaskColumnContext,
  TaskColumnDescriptor,
  TaskColumnId,
} from '@/types/taskGrid';

export interface TaskGridClipboardEnvironment {
  selection: Readonly<GridSelectionState>;
  rowIndex: TaskGridRowIndex;
  columns: readonly TaskColumnId[];
  descriptors: ReadonlyMap<TaskColumnId, TaskColumnDescriptor>;
  context: TaskColumnContext;
  dateNotation: DateNotation;
  booleanLabels?: TaskGridBooleanLabels;
  newTaskTemplate?: Task;
}

export interface TaskGridPastePlan extends PasteIntent {
  newTaskIds?: readonly string[];
}

function error(
  code: string,
  value?: unknown,
  cell?: GridCellAddress,
  taskId?: string,
): CellValidationError {
  return {
    code, messageKey: `taskGrid.validation.${code}`, taskId,
    rowKey: cell?.rowKey, columnId: cell?.columnId, value,
  };
}

function fail(code: string, value?: unknown): GridResult<never, readonly CellValidationError[]> {
  return { ok: false, errors: [error(code, value)] };
}

function quoteTsvCell(value: string): string {
  return /[\t\r\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function serializeTaskGridTsv(matrix: readonly (readonly string[])[]): string {
  const lines = matrix.map(row => row.map(quoteTsvCell).join('\t'));
  if (lines.length > 1 && lines[lines.length - 1] === '') lines[lines.length - 1] = '""';
  return lines.join('\r\n');
}

export function parseTaskGridTsv(text: string): GridResult<string[][], readonly CellValidationError[]> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let afterQuote = false;

  const endCell = () => { row.push(cell); cell = ''; afterQuote = false; };
  const endRow = () => { endCell(); rows.push(row); row = []; };

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; }
        else { inQuotes = false; afterQuote = true; }
      } else {
        cell += char;
      }
      continue;
    }
    if (afterQuote && char !== '\t' && char !== '\r' && char !== '\n') return fail('tsvQuote', text);
    if (char === '"') {
      if (cell !== '') return fail('tsvQuote', text);
      inQuotes = true;
    } else if (char === '\t') {
      endCell();
    } else if (char === '\n') {
      endRow();
    } else if (char === '\r') {
      if (text[index + 1] !== '\n') return fail('tsvQuote', text);
      endRow();
      index++;
    } else {
      cell += char;
    }
  }
  if (inQuotes) return fail('tsvQuote', text);
  if (!text.endsWith('\n')) endRow();
  const width = rows[0]?.length ?? 0;
  const ragged = rows.find(candidate => candidate.length !== width);
  return ragged
    ? fail('tsvRectangle', ragged.join('\t'))
    : { ok: true, value: rows };
}

interface CellRectangle {
  rows: string[];
  columns: TaskColumnId[];
}

function selectionRectangle(environment: TaskGridClipboardEnvironment, withRuns = false): CellRectangle | null {
  const cells = gridSelectionCells(environment.selection, environment.rowIndex, environment.columns, withRuns);
  if (cells.length === 0) return null;
  const rows: string[] = [];
  const columns: TaskColumnId[] = [];
  const seenRows = new Set<string>();
  const seenColumns = new Set<TaskColumnId>();
  for (const cell of cells) {
    if (!seenRows.has(cell.rowKey)) {
      seenRows.add(cell.rowKey);
      rows.push(cell.rowKey);
    }
    if (!seenColumns.has(cell.columnId)) {
      seenColumns.add(cell.columnId);
      columns.push(cell.columnId);
    }
  }
  return { rows, columns };
}

export function copyTaskGridSelection(
  environment: TaskGridClipboardEnvironment,
): GridResult<string, readonly CellValidationError[]> {
  const copied = copyTaskGridSelectionWithExactLags(environment);
  return copied.ok ? { ok: true, value: copied.value.text } : copied;
}

export function copyTaskGridSelectionWithExactLags(
  environment: TaskGridClipboardEnvironment,
): GridResult<{ text: string; exactLags?: TaskGridExactLags }, readonly CellValidationError[]> {
  const rectangle = selectionRectangle(environment, true);
  if (!rectangle) return fail('selection');
  const matrix: string[][] = [];
  const exactCells: ExactLagCell[] = [];
  for (const rowKey of rectangle.rows) {
    const tasks = environment.rowIndex.runByRowKey.get(rowKey)?.tasks
      ?? [environment.rowIndex.taskByRowKey.get(rowKey)!.task];
    for (const task of tasks) {
      const values: string[] = [];
      for (const columnId of rectangle.columns) {
        const descriptor = environment.descriptors.get(columnId);
        if (!descriptor || !descriptor.available(environment.context)) return fail('plannerNotAvailable', columnId);
        values.push(copyGridEditorValue(
          descriptor, task, environment.context, environment.dateNotation, environment.booleanLabels,
        ));
        const tokens = exactLagTokens(task, columnId, environment.context);
        if (tokens.length > 0) exactCells.push({ row: matrix.length, column: values.length - 1, tokens });
      }
      matrix.push(values);
    }
  }
  const text = serializeTaskGridTsv(matrix);
  return { ok: true, value: exactCells.length > 0 ? { text, exactLags: { text, cells: exactCells } } : { text } };
}

interface TargetRow {
  rowKey: string;
  task: Task;
}

interface TargetRectangle {
  rows: TargetRow[];
  columns: TaskColumnId[];
  newTaskIds: string[];
}

function existingRowCount(rowIndex: TaskGridRowIndex): number {
  const last = rowIndex.taskRows[rowIndex.taskRows.length - 1];
  return last && isGhostTaskId(last.task.id) ? rowIndex.taskRows.length - 1 : rowIndex.taskRows.length;
}

function targetRows(
  rowKeys: readonly string[],
  extraRows: number,
  environment: TaskGridClipboardEnvironment,
  skipGhostRows: boolean,
): GridResult<{ rows: TargetRow[]; newTaskIds: string[] }, readonly CellValidationError[]> {
  const rows: TargetRow[] = [];
  const newTaskIds: string[] = [];
  const template = environment.newTaskTemplate;
  const addNewRow = (): boolean => {
    if (!template) return false;
    const id = newRowTaskId(newTaskIds.length);
    rows.push({ rowKey: newRowKey(newTaskIds.length), task: { ...template, id } });
    newTaskIds.push(id);
    return true;
  };
  for (const rowKey of rowKeys) {
    const task = environment.rowIndex.taskByRowKey.get(rowKey)!.task;
    if (isGhostTaskId(task.id)) {
      if (!skipGhostRows && !addNewRow()) return fail('pasteBounds');
    } else {
      rows.push({ rowKey, task });
    }
  }
  for (let index = 0; index < extraRows; index++) {
    if (!addNewRow()) return fail('pasteBounds');
  }
  return { ok: true, value: { rows, newTaskIds } };
}

function targetRectangle(
  source: readonly (readonly string[])[],
  environment: TaskGridClipboardEnvironment,
  skipGhostRows: boolean,
): GridResult<TargetRectangle, readonly CellValidationError[]> {
  const selected = selectionRectangle(environment);
  if (!selected || !environment.selection.active) return fail('selection');
  const sourceRows = source.length;
  const sourceColumns = source[0]?.length ?? 0;
  const selectedIsLarger = selected.rows.length > 1 || selected.columns.length > 1;
  if (selectedIsLarger) {
    if (!(sourceRows > 0 && sourceColumns > 0
      && selected.rows.length % sourceRows === 0 && selected.columns.length % sourceColumns === 0)) {
      return fail('pasteDimensions', source);
    }
    const rows = targetRows(selected.rows, 0, environment, skipGhostRows);
    return rows.ok
      ? { ok: true, value: { ...rows.value, columns: selected.columns } }
      : fail('pasteBounds', source);
  }

  const activeTaskIndex = environment.rowIndex.taskIndexByRowKey.get(environment.selection.active.rowKey);
  const activeColumnIndex = environment.columns.indexOf(environment.selection.active.columnId);
  if (activeTaskIndex === undefined || activeColumnIndex < 0
    || activeColumnIndex + sourceColumns > environment.columns.length) {
    return fail('pasteBounds', source);
  }
  const existingEnd = Math.min(activeTaskIndex + sourceRows, existingRowCount(environment.rowIndex));
  const existingKeys = environment.rowIndex.taskRows.slice(activeTaskIndex, Math.max(activeTaskIndex, existingEnd))
    .map(row => row.rowKey);
  const rows = targetRows(existingKeys, skipGhostRows ? 0 : sourceRows - existingKeys.length, environment, skipGhostRows);
  return rows.ok
    ? { ok: true, value: { ...rows.value, columns: environment.columns.slice(activeColumnIndex, activeColumnIndex + sourceColumns) } }
    : fail('pasteBounds', source);
}

interface TaskGridPasteOptions {
  skipReadOnlyCells?: boolean;
  exactLags?: TaskGridExactLags;
  skipGhostRows?: boolean;
}


export function planTaskGridPaste(
  text: string,
  environment: TaskGridClipboardEnvironment,
  options: TaskGridPasteOptions = {},
): GridResult<TaskGridPastePlan, readonly CellValidationError[]> {
  const parsed = parseTaskGridTsv(text);
  if (!parsed.ok) return parsed;
  const target = targetRectangle(parsed.value, environment, options.skipGhostRows === true);
  if (!target.ok) return target;
  const sourceRows = parsed.value.length;
  const sourceColumns = parsed.value[0]?.length ?? 0;
  const calendarOffset = target.value.columns.findIndex(id => id === 'task.calendarId');
  const calendarDescriptor = calendarOffset >= 0
    && target.value.columns.some(id => id === 'task.time.scheduleDuration')
    ? environment.descriptors.get(target.value.columns[calendarOffset])
    : undefined;
  const modeOffset = target.value.columns.findIndex(id => id === 'task.manuallyScheduled');
  const modeDescriptor = modeOffset >= 0 ? environment.descriptors.get(target.value.columns[modeOffset]) : undefined;
  const controllerOffsets = target.value.columns.flatMap((id, offset) => (
    WRITABILITY_CONTROLLER_COLUMN_IDS.has(id) ? [offset] : []));
  const newRowIds = new Set(target.value.newTaskIds);
  const rowsWithData = new Set<string>();
  const writes: GridWriteIntent[] = [];
  const byTarget = new Map<string, unknown>();
  const workSourcesByTask = new Map<string, AssignmentWorkPasteIntent['sources'][number][]>();
  const skippedReadOnly = new Map<string, number>();
  const skipReadOnly = (taskId: string) => skippedReadOnly.set(taskId, (skippedReadOnly.get(taskId) ?? 0) + 1);

  for (let rowOffset = 0; rowOffset < target.value.rows.length; rowOffset++) {
    const { rowKey, task } = target.value.rows[rowOffset];
    const sourceRow = parsed.value[rowOffset % sourceRows];
    const calendar = calendarDescriptor?.available(environment.context)
      ? calendarDescriptor.parse?.(sourceRow[calendarOffset % sourceColumns], task, environment.context)
      : undefined;
    const durationTask = calendar?.ok
      && (typeof calendar.value === 'string' || calendar.value === undefined)
      && calendar.value !== task.calendarId
      ? { ...task, calendarId: calendar.value }
      : task;
    const mode = modeDescriptor?.available(environment.context)
      ? parseGridEditorText(modeDescriptor, sourceRow[modeOffset % sourceColumns], task,
        environment.context, environment.dateNotation, environment.booleanLabels)
      : undefined;
    const manualAfterPaste = mode?.ok && (mode.value === true || mode.value === false || mode.value === undefined)
      ? mode.value === true
      : isManuallyScheduled(task);
    const effectiveCalendar = environment.context.effectiveCalendar?.(task);
    const modeTask = manualAfterPaste !== isManuallyScheduled(task) && manualSchedulingRefusal(task, manualAfterPaste) === null
      ? withManualScheduling(task, manualAfterPaste, effectiveCalendar && {
        calendar: effectiveCalendar, workdayDurationMeasure: environment.context.workdayDurationMeasure !== false,
      })
      : task;
    const isNewRow = newRowIds.has(task.id);
    const controllerEdits: WritabilityControllerEdit[] = [];
    for (const offset of controllerOffsets) {
      const controller = environment.descriptors.get(target.value.columns[offset]);
      const text = sourceRow[offset % sourceColumns];
      if (!controller?.available(environment.context) || (isNewRow && text.trim() === '')) continue;
      const value = parseGridEditorText(controller, text, task, environment.context, environment.dateNotation,
        environment.booleanLabels);
      if (value.ok) controllerEdits.push({ columnId: controller.id, value: value.value });
    }
    const controlledStates = writabilityControllerStates(task, controllerEdits);
    const unchangedFinishes: {
      value: unknown; plan: NonNullable<TaskColumnDescriptor['planWrite']>; source: string; columnId: TaskColumnId; at: number;
    }[] = [];
    let movesFinish = fixesEnteredStart(task, isManuallyScheduled(modeTask));
    for (let columnOffset = 0; columnOffset < target.value.columns.length; columnOffset++) {
      const columnId = target.value.columns[columnOffset];
      const cell = { rowKey, columnId };
      const source = sourceRow[columnOffset % sourceColumns];
      if (isNewRow && source.trim() === '') continue;
      const descriptor = environment.descriptors.get(columnId);
      if (!descriptor || !descriptor.available(environment.context)) {
        return { ok: false, errors: [error('plannerNotAvailable', source, cell, task.id)] };
      }
      const planWrite = descriptor.planWriteUnchecked ?? descriptor.planWrite;
      if (!descriptor.parse || !planWrite) {
        if (options.skipReadOnlyCells) { skipReadOnly(task.id); continue; }
        return { ok: false, errors: [error('readOnly', source, cell, task.id)] };
      }
      if (columnId === 'assignment.remainingWork') {
        let sources = workSourcesByTask.get(task.id);
        if (!sources) {
          sources = [];
          workSourcesByTask.set(task.id, sources);
          writes.push({ kind: 'assignment-work-paste', taskId: task.id, columnId, sources });
        }
        sources.push({ text: source, rowKey, numberLocale: environment.context.numberLocale });
        continue;
      }
      const { readOnly } = descriptor;
      const readOnlyAfterPaste = typeof readOnly === 'function'
        && controlledStates.every(state => readOnly(state, environment.context));
      const staysReadOnly = options.skipReadOnlyCells === true && readOnlyAfterPaste;
      const parsedValue = parseGridEditorText(
        descriptor, source, columnId === 'task.time.scheduleDuration' ? durationTask : task,
        environment.context, environment.dateNotation, environment.booleanLabels,
      );
      if (!parsedValue.ok && staysReadOnly) { skipReadOnly(task.id); continue; }
      if (!parsedValue.ok) {
        const first = parsedValue.errors[0] ?? error('invalid', source);
        return { ok: false, errors: [{ ...first, taskId: task.id, rowKey, columnId, value: source }] };
      }
      const pastedValue = withExactLags(
        parsedValue.value, options.exactLags, rowOffset % sourceRows, columnOffset % sourceColumns,
      );
      const validated = descriptor.validate
        ? descriptor.validate(pastedValue, task, environment.context)
        : { ok: true as const, value: pastedValue };
      if (!validated.ok && staysReadOnly) { skipReadOnly(task.id); continue; }
      if (!validated.ok) {
        const first = validated.errors[0] ?? error('invalid', source);
        return { ok: false, errors: [{ ...first, taskId: task.id, rowKey, columnId, value: source }] };
      }
      if (isNewRow && !readOnlyAfterPaste) rowsWithData.add(task.id);
      const key = `${task.id}\u0000${columnId}`;
      const previous = byTarget.get(key);
      if (byTarget.has(key)) {
        if (canonicalGridJson(previous) !== canonicalGridJson(validated.value)) {
          return { ok: false, errors: [error('conflictingDuplicate', source, cell, task.id)] };
        }
        continue;
      }
      byTarget.set(key, validated.value);

      const compareDurationAfterCalendar = columnId === 'task.time.scheduleDuration' && durationTask !== task
        && !(typeof descriptor.readOnly === 'function' && descriptor.readOnly(task, environment.context));
      if (!compareDurationAfterCalendar) {
        const currentTask = columnId === 'task.manuallyScheduled' ? task : modeTask;
        const currentText = copyGridEditorValue(
          descriptor, currentTask, environment.context, environment.dateNotation, environment.booleanLabels,
        );
        const parsedCurrent = parseGridEditorText(
          descriptor, currentText, currentTask, environment.context, environment.dateNotation, environment.booleanLabels,
        );
        const validatedCurrent = parsedCurrent.ok && descriptor.validate
          ? descriptor.validate(parsedCurrent.value, currentTask, environment.context)
          : parsedCurrent;
        if (validatedCurrent.ok
          && canonicalGridJson(validatedCurrent.value) === canonicalGridJson(validated.value)) {
          if (columnId === 'task.time.finish'
            || (columnId === 'task.time.scheduleFinish' && isManuallyScheduled(modeTask))) unchangedFinishes.push({
            value: validated.value, plan: planWrite, source, columnId, at: writes.length,
          });
          continue;
        }
      }
      const planned = planWrite(validated.value, task, environment.context);
      if (!planned.ok) {
        const first = planned.errors[0] ?? error('invalid', source);
        return { ok: false, errors: [{ ...first, taskId: task.id, rowKey, columnId, value: source }] };
      }
      movesFinish ||= columnId === 'task.time.start' || columnId === 'task.time.scheduleStart'
        || (isManuallyScheduled(modeTask) && movesManualFinish(columnId));
      for (const write of planned.value) {
        writes.push(compareDurationAfterCalendar && write.kind === 'cell-edit' ? {
          ...write,
          durationPasteDisplay: {
            durationDisplay: environment.context.durationDisplay,
            workdayDurationMeasure: environment.context.workdayDurationMeasure,
          },
        } : write);
      }
    }
    for (const unchangedFinish of movesFinish ? unchangedFinishes.reverse() : []) {
      const planned = unchangedFinish.plan(unchangedFinish.value, task, environment.context);
      if (!planned.ok) {
        const first = planned.errors[0] ?? error('invalid', unchangedFinish.source);
        return { ok: false, errors: [{ ...first, taskId: task.id, rowKey, columnId: unchangedFinish.columnId, value: unchangedFinish.source }] };
      }
      writes.splice(unchangedFinish.at, 0, ...planned.value);
    }
  }
  const keeps = (taskId: string) => !newRowIds.has(taskId) || rowsWithData.has(taskId);
  const newTaskIds = target.value.newTaskIds.filter(keeps);
  const skippedTaskIds = [...skippedReadOnly.keys()].filter(keeps);
  const skippedReadOnlyCount = skippedTaskIds.reduce((sum, id) => sum + skippedReadOnly.get(id)!, 0);
  return {
    ok: true,
    value: {
      kind: 'paste',
      writes: writes.filter(write => keeps(write.taskId)),
      ...(options.skipReadOnlyCells ? { allowSkippingReadOnlyCells: true } : {}),
      ...(skippedReadOnlyCount > 0 ? { skippedReadOnlyCount, skippedReadOnlyTaskIds: skippedTaskIds } : {}),
      ...(newTaskIds.length > 0 ? { newTaskIds } : {}),
    },
  };
}

export function planTaskGridClear(
  environment: TaskGridClipboardEnvironment,
): GridResult<PasteIntent, readonly CellValidationError[]> {
  return planTaskGridPaste('', environment, { skipGhostRows: true });
}
