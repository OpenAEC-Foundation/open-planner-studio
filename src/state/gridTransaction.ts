import type { PlannedProgressDates } from '@/engine/taskMutationRules';
import { constraintDateField, DayClockCache, normalizeTaskDateInput, normalizeTaskDates, taskDateContext, type TaskDateField } from './migrations/minuteModel';
import { workdayBoundaryLabel } from '@/engine/calendar/workdayRules';
import { normalizeActualDate } from '@/engine/taskMutationRules';
import { usesExpectedFinish } from '@/engine/expectedFinish';
import { isElapsedTask } from '@/engine/scheduler/duration';
import { produce } from 'immer';
import { replaceTaskAt } from './collectionFields';
import { computeReliableResourceLoad, type ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { resourceLoadInputsUnchanged } from './resourceLoadReuse';
import { deriveViewRows } from './slices/viewSlice';
import { buildTaskRelationIndex, taskRelations, type TaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import {
  buildTaskColumnRegistry, canonicalGridJson, matchesScheduledDurationDisplay, parseAssignmentWork, readOnlyValidationCode,
} from '@/engine/taskGrid/taskColumnRegistry';
import {
  planTaskCellEdits,
  resolveManualRow,
  WRITABILITY_CONTROLLER_COLUMN_IDS as CONTROLLER_COLUMN_IDS,
  type TaskEditPlanEnvironment,
} from '@/engine/taskGrid/taskEditPlan';
import {
  applyTaskAssignmentPlan,
  planTaskAssignmentSet,
  type TaskAssignmentApplyIndexes,
} from '@/engine/taskGrid/assignmentPlan';
import { isHourModeCalendar } from '@/types/calendar';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { varianceWorkDays } from '@/engine/variance';
import { effectiveCalendarOf, effHoursPerDay } from '@/utils/taskDuration';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { recordedGridBinding } from './recordedDatesSelectors';
import { createSnapshot, restoreSnapshot, type Snapshot } from './snapshot';
import { recordDocumentDataHistoryDelta } from './sessionHistory';
import { notifyTimephasedLoss } from './timephasedLossNotice';
import { startEditNotifications, type StartEditNotice } from './startConstraintNotice';
import { calculatedStartIds } from '@/engine/startEditConstraint';
import { markDateMutation, snapshotsEqual } from './transaction';
import { setTaskTypesVisible, touchProjectStatusDate } from './projectPatch';
import { applyDerivedResults } from './viewRows';
import {
  captureCalendarChange, captureTriangle, remainingMinutesOf, settleAssignmentPlan, settleCalendarChange,
  settleDurationAftermath, settleDurationEdit, settleRuleChange, settleWorkEdit, type AssignmentSettleOp,
  captureProgressWork, settleProgressWork, type RecomputedRemainingWork,
} from '@/engine/work/workRuleApply';
import { remainingWorkRecomputedNotice } from './remainingWorkNotice';
import {
  contourKeepsWork, hourInputFinishBasis, settleManualRow, taskCalendarHoursPerDay, taskTriggerChanges, taskWorkMinutesOf,
} from '@/utils/taskDefaults';
import { generateId } from '@/utils/id';
import { sameValue } from '@/utils/sameValue';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { actualStartQuestionFor, hasRecordedProgress } from '@/engine/progressEntry';
import { progressPlacementForBatch, progressPlannedDates } from './progressPlannedDates';
import { statusDateSetTodayNotice } from './progressEntryNotice';
import {
  applyRelationMutationPlan,
  isParsedRelationTokenArray,
  planRelationSet,
  planRelationSetInBatch,
  validateFinalRelationGraph,
  type RelationTokenError,
} from '@/engine/taskGrid/relationPlan';
import type { AppState } from './appStore';
import type { AppSlice, DeferredNotification } from './slices/types';
import type { Task } from '@/types/task';
import type {
  CellEditIntent,
  CellValidationError,
  GridIntent,
  GridResult,
  GridWriteIntent,
  AssignmentSetIntent,
  AssignmentWorkPasteIntent,
  RelationSetIntent,
  TaskAssignmentToken,
  TaskColumnContext,
  TaskColumnDescriptor,
} from '@/types/taskGrid';
import type { ViewRow } from '@/engine/view/visibleRows';
import { markDocumentEdited } from '@/state/documentEdited';
import { placementOf, startsForTypedFinishes, type PlacementOf } from '@/state/currentPlacement';
import { shownFinish, startAwaitsCalculation } from '@/utils/taskDates';
import { refusalNotice, refusedNamesLine } from './refusalNotice';

export interface PreparedGridMutation {
  documentId: string;
  before: Snapshot;
  after: Snapshot;
  derivedAfter: {
    viewRows: readonly ViewRow[];
    resourceLoadResult: ResourceLoadResult | null;
  };
  notifications: readonly DeferredNotification[];
  timephasedLossCount: number;
  skippedReadOnlyCount: number;
  skippedReadOnlyUntouchedTaskIds?: readonly string[];
  skippedReadOnlyPartialTaskIds?: readonly string[];
  label: string;
}

interface GridMutationError {
  code: 'documentChanged' | 'stateChanged' | 'commitFailed' | 'reentrant';
  message: string;
}

export interface GridMutationOptions {
  progressEntry?: { today: string };
  recordHistory?: boolean;
}

export interface GridTransactionSlice {
  runGridMutation: (
    intents: readonly GridIntent[],
    options?: GridMutationOptions,
  ) => GridResult<void, readonly CellValidationError[]>;
}

type StoreGet = () => AppState;
type StoreSet = (recipe: (state: AppState) => void) => void;

let defaultStore: { get: StoreGet; set: StoreSet } | null = null;

export function bindDefaultGridTransactionStore(get: StoreGet, set: StoreSet): void {
  defaultStore = { get, set };
}

function getDefaultStore(): { get: StoreGet; set: StoreSet } {
  if (!defaultStore) throw new Error('De standaard gridtransactiestore is nog niet gekoppeld');
  return defaultStore;
}

function validationError(
  code: string,
  intent?: { taskId?: string; columnId?: CellEditIntent['columnId'] },
  value?: unknown,
): CellValidationError {
  return {
    code,
    messageKey: `taskGrid.validation.${code}`,
    taskId: intent?.taskId,
    columnId: intent?.columnId,
    value,
  };
}

function flattenIntents(intents: readonly GridIntent[]): GridWriteIntent[] {
  const writes: GridWriteIntent[] = [];
  for (const intent of intents) {
    if (intent.kind === 'paste') writes.push(...intent.writes);
    else writes.push(intent);
  }
  return writes;
}

interface GridColumnRuntime {
  descriptors: ReadonlyMap<string, TaskColumnDescriptor>;
  context: TaskColumnContext;
}

function buildGridColumnRuntime(state: Readonly<AppState>): GridColumnRuntime {
  const recordedDates = state.recordedDates;
  const datesAsRecorded = state.datesAsRecorded;
  const assignmentsByTaskId = new Map<string, AppState['assignments']>();
  for (const assignment of state.assignments) {
    const values = assignmentsByTaskId.get(assignment.taskId);
    if (values) values.push(assignment);
    else assignmentsByTaskId.set(assignment.taskId, [assignment]);
  }
  let projectEngine: CalendarEngine | undefined;
  const context: TaskColumnContext = {
    projectId: state.project.id,
    tasksById: new Map(state.tasks.map(task => [task.id, task])),
    relationIndex: buildTaskRelationIndex(state.tasks, state.sequences, state.cpmResult),
    assignmentsByTaskId,
    resourcesById: new Map(state.resources.map(resource => [resource.id, resource])),
    baselinesById: new Map(state.baselines.map(baseline => [baseline.id, baseline])),
    scheduleStale: state.scheduleStale,
    statusDate: state.project.statusDate,
    usesExpectedFinish: usesExpectedFinish(state.project),
    taskTypesUnlocked: state.ui.showTaskTypes || state.taskTypesVisible,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    effectiveHoursPerDay: task => effHoursPerDay(effectiveCalendarOf(
      task, state.calendar, state.calendars,
    )),
    baselineVarianceDays: (fromIso, toIso, side) => varianceWorkDays(
      projectEngine ??= new CalendarEngine(state.calendar), fromIso, toIso, side,
    ),
    recordedMark: recordedGridBinding(recordedDates, datesAsRecorded).recordedMark,
  };
  const descriptors = buildTaskColumnRegistry({
    projectId: state.project.id,
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    baselines: state.baselines,
    customTaskTypes: state.customTaskTypes,
  });
  return { descriptors: new Map(descriptors.map(descriptor => [descriptor.id, descriptor])), context };
}

function normalizeWrites(writes: readonly GridWriteIntent[]): GridResult<readonly GridWriteIntent[], readonly CellValidationError[]> {
  const byTarget = new Map<string, GridWriteIntent>();
  const errors: CellValidationError[] = [];
  for (const write of writes) {
    const key = write.kind === 'cell-edit'
      ? `cell\u0000${write.taskId}\u0000${write.columnId}`
      : write.kind === 'assignment-set' || write.kind === 'assignment-work-paste'
        ? `assignment\u0000${write.taskId}\u0000${write.columnId}`
        : `relation\u0000${write.taskId}\u0000${write.direction}`;
    const previous = byTarget.get(key);
    if (!previous) {
      byTarget.set(key, write);
    } else if (previous.kind === 'assignment-work-paste' && write.kind === 'assignment-work-paste') {
      byTarget.set(key, { ...previous, sources: [...previous.sources, ...write.sources] });
    } else if (canonicalGridJson(previous) !== canonicalGridJson(write)) {
      errors.push(validationError('conflictingDuplicate', { taskId: write.taskId }, write));
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: [...byTarget.values()] };
}

function orderWritesForDependentTransitions(
  writes: readonly GridWriteIntent[],
): readonly GridWriteIntent[] {
  const targets = new Map<string, boolean>();
  const hammockTargets = new Map<string, boolean>();
  const manualTargets = new Set<string>();
  const primaryConstraintTargets = new Map<string, string>();
  const secondaryConstraintTargets = new Map<string, string | undefined>();
  for (const write of writes) {
    if (write.kind !== 'cell-edit') continue;
    const columnId = String(write.columnId);
    if (columnId === 'task.isMilestone' && typeof write.value === 'boolean') {
      targets.set(write.taskId, write.value);
    } else if (columnId === 'task.isHammock' && typeof write.value === 'boolean') {
      hammockTargets.set(write.taskId, write.value);
    } else if (columnId === 'task.manuallyScheduled') {
      manualTargets.add(write.taskId);
    } else if (columnId === 'task.constraint.type' && typeof write.value === 'string') {
      primaryConstraintTargets.set(write.taskId, write.value);
    } else if (columnId === 'task.constraint2.type'
      && (write.value === undefined || typeof write.value === 'string')) {
      secondaryConstraintTargets.set(write.taskId, write.value);
    }
  }
  const assignmentTaskIds = new Set(writes.flatMap(write => (
    write.kind === 'assignment-set' || write.kind === 'assignment-work-paste' ? [write.taskId] : []
  )));
  if (targets.size === 0 && hammockTargets.size === 0 && manualTargets.size === 0 && primaryConstraintTargets.size === 0
    && secondaryConstraintTargets.size === 0 && assignmentTaskIds.size === 0) return writes;

  const isEmptyDependentValue = (value: unknown): boolean => (
    value === undefined || value === '' || value === false
  );
  const filtered = writes.filter(write => {
    if (write.kind !== 'cell-edit' || !isEmptyDependentValue(write.value)) return true;
    const columnId = String(write.columnId);
    const primary = primaryConstraintTargets.get(write.taskId);
    if ((primary === 'ASAP' || primary === 'ALAP')
      && (columnId === 'task.constraint.date' || columnId === 'task.constraint.hard')) return false;
    if (primary !== undefined && primary !== 'MSO' && primary !== 'MFO'
      && columnId === 'task.constraint.hard') return false;
    const secondary = secondaryConstraintTargets.get(write.taskId);
    if ((secondary === undefined || secondary === 'ASAP' || secondary === 'ALAP')
      && secondaryConstraintTargets.has(write.taskId)
      && columnId === 'task.constraint2.date') return false;
    return true;
  });

  const ordered = [...filtered];
  const affectedTaskIds = new Set([
    ...targets.keys(), ...hammockTargets.keys(), ...manualTargets,
    ...primaryConstraintTargets.keys(), ...secondaryConstraintTargets.keys(),
    ...assignmentTaskIds,
  ]);
  const positionsByTaskId = new Map<string, number[]>();
  ordered.forEach((write, index) => {
    const existing = positionsByTaskId.get(write.taskId);
    if (existing) existing.push(index);
    else positionsByTaskId.set(write.taskId, [index]);
  });
  for (const taskId of affectedTaskIds) {
    const targetMilestone = targets.get(taskId);
    const targetHammock = hammockTargets.get(taskId);
    const positions = positionsByTaskId.get(taskId) ?? [];
    const taskWrites = positions.map(position => ordered[position]);
    const rank = (write: GridWriteIntent): number => {
      const isAssignment = write.kind === 'assignment-set' || write.kind === 'assignment-work-paste';
      const clearsAssignments = write.kind === 'assignment-set' && write.tokens.length === 0;
      let value = 0;
      if (targetMilestone === true) {
        if (isAssignment) value += clearsAssignments ? -100 : 10;
        if (write.kind === 'cell-edit' && String(write.columnId) === 'task.isHammock') {
          value += write.value === false || write.value === undefined ? -30 : 10;
        }
      }
      if (targetMilestone === undefined && targetHammock === true && isAssignment) {
        value += clearsAssignments ? -30 : 10;
      }
      if ((targetMilestone === false || (targetMilestone === undefined && targetHammock === false))
        && isAssignment) value += 10;
      if (isAssignment) {
        if (String(write.columnId) === 'assignment.resources') value -= 20;
        else value += 20;
      }
      if (write.kind !== 'cell-edit') return value;
      const columnId = String(write.columnId);
      const isMilestoneMetadata = columnId === 'task.milestoneKind'
        || columnId === 'task.mandatory';
      if (targetMilestone === true) {
        if (columnId === 'task.time.scheduleDuration') value -= 30;
        if (columnId === 'task.isHammock' && (write.value === false || write.value === undefined)) value -= 40;
        if (columnId === 'task.isMilestone') value -= 20;
        if (isMilestoneMetadata) value += 10;
      } else if (targetMilestone === false) {
        if (isMilestoneMetadata) value -= 30;
        if (columnId === 'task.isMilestone') value -= 20;
      }
      if (targetMilestone === undefined && targetHammock !== undefined) {
        if (targetHammock === true && columnId === 'task.time.scheduleDuration') value -= 30;
        if (columnId === 'task.isHammock') value -= 20;
      }
      if (manualTargets.has(taskId) && columnId === 'task.manuallyScheduled') value -= 15;
      if (primaryConstraintTargets.has(taskId)) {
        if (columnId === 'task.constraint.type') value -= 10;
      }
      if (secondaryConstraintTargets.has(taskId)) {
        if (columnId === 'task.constraint2.type') value -= 10;
      }
      return value;
    };
    const ranked = taskWrites
      .map((write, index) => ({ write, index, rank: rank(write) }))
      .sort((left, right) => left.rank - right.rank || left.index - right.index)
      .map(item => item.write);
    positions.forEach((position, index) => { ordered[position] = ranked[index]; });
  }
  return ordered;
}

function planAssignmentWorkPaste(
  write: AssignmentWorkPasteIntent,
  descriptor: TaskColumnDescriptor | undefined,
  task: Task | undefined,
  context: TaskColumnContext,
  contextBeforePaste: TaskColumnContext,
): GridResult<AssignmentSetIntent | null, readonly CellValidationError[]> {
  const locateError = (error: CellValidationError, source = write.sources[0]) => ({
    ...error, taskId: write.taskId, columnId: write.columnId, rowKey: source?.rowKey, value: source?.text,
  });
  const fail = (code: string) => ({ ok: false as const, errors: [locateError(validationError(code, write))] });
  if (!task) return fail('taskNotFound');
  if (write.columnId !== 'assignment.remainingWork' || !descriptor?.validate
    || !descriptor.planWrite || !descriptor.available(context)) {
    return fail('plannerNotAvailable');
  }

  const taskBeforePaste = contextBeforePaste.tasksById.get(write.taskId);
  const before = taskBeforePaste ? descriptor.read(taskBeforePaste, contextBeforePaste) as readonly TaskAssignmentToken[] : [];
  const workBeforePaste = new Map(before.map(token => [token.resourceId, token.remainingWorkMinutes] as const));
  const beforePaste = taskBeforePaste
    ? { task: taskBeforePaste, context: contextBeforePaste, workByResource: workBeforePaste }
    : undefined;
  const current = descriptor.read(task, context) as readonly TaskAssignmentToken[];
  const currentByResource = new Map(current.map(token => [token.resourceId, token] as const));
  let value: readonly TaskAssignmentToken[] | undefined;
  let previous: string | undefined;
  for (const source of write.sources) {
    const localized = { ...context, numberLocale: source.numberLocale };
    const parsed = parseAssignmentWork(source.text, task, localized, beforePaste);
    const validated = parsed.ok ? descriptor.validate(parsed.value, task, localized) : parsed;
    if (!validated.ok) return { ok: false, errors: [locateError(validated.errors[0] ?? validationError('invalid'), source)] };
    const submitted = new Map<string, TaskAssignmentToken>();
    for (const { resourceId, remainingWorkMinutes } of validated.value as readonly TaskAssignmentToken[]) {
      const currentToken = currentByResource.get(resourceId);
      const unchanged = workBeforePaste.has(resourceId)
        && (remainingWorkMinutes === undefined || remainingWorkMinutes === workBeforePaste.get(resourceId));
      if (!currentToken && !unchanged) {
        return { ok: false, errors: [locateError(validationError('readOnly'), source)] };
      }
      if (currentToken && !unchanged && remainingWorkMinutes !== undefined
        && remainingWorkMinutes !== currentToken.remainingWorkMinutes) {
        submitted.set(resourceId, { ...currentToken, remainingWorkMinutes });
      }
    }
    const work = [...submitted.values()];
    const changed = work.length > 0;
    const canonical = changed ? canonicalGridJson(work) : '';
    if (previous !== undefined && canonical !== previous) {
      return { ok: false, errors: [locateError(validationError('conflictingDuplicate'), source)] };
    }
    if (previous === undefined && changed) {
      value = [...work, ...current.filter(token => !submitted.has(token.resourceId))
        .map(token => ({ ...token, remainingWorkMinutes: undefined }))];
    }
    previous = canonical;
  }
  if (!value) return { ok: true, value: null };
  const planned = descriptor.planWrite(value, task, context);
  if (!planned.ok) return { ok: false, errors: planned.errors.map(error => locateError(error)) };
  const [assignment] = planned.value;
  return assignment?.kind === 'assignment-set' ? { ok: true, value: assignment } : fail('plannerNotAvailable');
}

function applyAssignmentSet(
  state: AppState,
  intent: AssignmentSetIntent,
  assignmentsForTask: readonly AppState['assignments'][number][],
  tasksById: ReadonlyMap<string, AppState['tasks'][number]>,
  resourcesById: GridColumnRuntime['context']['resourcesById'],
  applyIndexes: TaskAssignmentApplyIndexes,
  preserveOtherWork: boolean,
): GridResult<{ timephasedGuidanceLostTaskIds: readonly string[] }, readonly CellValidationError[]> {
  const columnId = String(intent.columnId);
  if (columnId !== 'assignment.resources'
    && columnId !== 'assignment.unitsPerDay'
    && columnId !== 'assignment.curve'
    && columnId !== 'assignment.remainingWork') {
    return { ok: false, errors: [validationError('plannerNotAvailable', intent, intent.tokens)] };
  }
  let tokens = intent.tokens;
  if (columnId !== 'assignment.resources') {
    const currentByResourceId = new Map(assignmentsForTask.map(assignment => [assignment.resourceId, assignment] as const));
    const incomingByResourceId = new Map(tokens.map(token => [token.resourceId, token] as const));
    if (currentByResourceId.size !== incomingByResourceId.size
      || [...currentByResourceId.keys()].some(resourceId => !incomingByResourceId.has(resourceId))) {
      return { ok: false, errors: [validationError('readOnly', intent, intent.tokens)] };
    }
    tokens = assignmentsForTask.map(assignment => {
      const incoming = incomingByResourceId.get(assignment.resourceId)!;
      return {
        assignmentId: assignment.id,
        resourceId: assignment.resourceId,
        unitsPerDay: columnId === 'assignment.unitsPerDay' ? incoming.unitsPerDay : assignment.unitsPerDay,
        ...(columnId === 'assignment.curve'
          ? (incoming.curve ? { curve: incoming.curve } : {})
          : (assignment.curve ? { curve: assignment.curve } : {})),
        ...(assignment.costAmount !== undefined ? { costAmount: assignment.costAmount } : {}),
      };
    });
  }
  const planned = planTaskAssignmentSet({
    taskId: intent.taskId,
    tokens,
    tasks: state.tasks,
    resources: state.resources,
    assignments: state.assignments,
    assignmentsForTask,
    tasksById,
    resourcesById,
  });
  if (!planned.ok) return planned;
  const task = tasksById.get(intent.taskId);
  const triangle = task ? captureTriangle(task, assignmentsForTask, state) : null;
  const oldWorkMinutes = task ? taskWorkMinutesOf(task, taskCalendarHoursPerDay(task, state.calendars, state.calendar)) : 0;
  const unitsBefore = new Map(assignmentsForTask.map(a => [a.id, a.unitsPerDay] as const));
  const applied = applyTaskAssignmentPlan(
    state, planned.value, () => generateId('asgn'), applyIndexes,
  );
  let lostTaskIds = applied.timephasedGuidanceLostTaskIds;
  if (task && triangle) {
    const ops: AssignmentSettleOp[] = [];
    for (const op of planned.value.operations) {
      if (op.kind === 'remove') ops.push({ kind: 'remove', assignmentId: op.assignmentId });
      else if (op.kind === 'update') {
        const before = unitsBefore.get(op.assignmentId);
        if (before !== undefined && before !== op.unitsPerDay) ops.push({ kind: 'update', assignmentId: op.assignmentId, unitsPerDay: op.unitsPerDay });
      } else {
        const added = (applyIndexes.assignmentsByTaskId.get(op.taskId) ?? []).find(a => a.resourceId === op.resourceId);
        if (added) ops.push({ kind: 'add', assignmentId: added.id, unitsPerDay: added.unitsPerDay, resourceId: added.resourceId });
      }
    }
    const settled = settleAssignmentPlan(task, state.assignments, triangle, ops);
    let durationChanged = settled.durationChanged;
    if (columnId === 'assignment.remainingWork') {
      const byId = new Map(assignmentsForTask.map(a => [a.id, a] as const));
      const byResource = new Map(assignmentsForTask.map(a => [a.resourceId, a] as const));
      const shownRemaining = remainingMinutesOf(task, { hoursPerDay: taskCalendarHoursPerDay(task, state.calendars, state.calendar) });
      for (const token of intent.tokens) {
        const current = (token.assignmentId ? byId.get(token.assignmentId) : undefined) ?? byResource.get(token.resourceId);
        const w = token.remainingWorkMinutes;
        if (!current || typeof w !== 'number' || !Number.isFinite(w) || w <= 0) continue;
        const shown = current.remainingWorkMinutes ?? shownRemaining * current.unitsPerDay;
        if (Math.abs(shown - w) < 1) continue;
        const live = state.assignments.find(a => a.id === current.id);
        if (!live) continue;
        const result = settleWorkEdit(task, state.assignments, state, live.id, w, preserveOtherWork);
        if (result?.durationChanged) durationChanged = true;
        if (result) setTaskTypesVisible(state, true);
      }
    }
    if (durationChanged) {
      const lost = settleDurationAftermath(task, state, oldWorkMinutes, triangle.finishBasis);
      if (lost && !lostTaskIds.includes(task.id)) lostTaskIds = [...lostTaskIds, task.id];
      markDateMutation(state);
    }
  }
  return { ok: true, value: { timephasedGuidanceLostTaskIds: lostTaskIds } };
}

function relationCellErrors(errors: readonly RelationTokenError[], taskId?: string): CellValidationError[] {
  return errors.map(error => ({
    code: error.code,
    messageKey: error.messageKey,
    ...(taskId !== undefined ? { taskId } : {}),
    tokenIndex: error.tokenIndex,
    start: error.start,
    end: error.end,
    cycle: error.cycle,
    value: error.value,
  }));
}

function tryClearInternalRelations(
  state: Readonly<AppState>,
  draft: AppState,
  writes: readonly GridWriteIntent[],
  tasksById: ReadonlyMap<string, Task>,
  index: TaskRelationIndex,
): boolean {
  if (tasksById.size !== state.tasks.length || index.analysisBySequenceId.size !== state.sequences.length) return false;
  if (state.tasks.some(task => task.externalLinks !== undefined && !Array.isArray(task.externalLinks))) return false;
  const removed = new Set<string>();
  const changedOwners = new Set<Task>();
  for (const write of writes) {
    if (write.kind !== 'relation-set' || !isParsedRelationTokenArray(write.value) || write.value.length !== 0) return false;
    if (write.direction !== 'predecessor' && write.direction !== 'successor') return false;
    const owner = tasksById.get(write.taskId);
    if (!owner || typeof write.taskId !== 'string' || index.externalByTaskId.has(write.taskId)) return false;
    const before = removed.size;
    for (const entry of taskRelations(index, write.taskId, write.direction)) {
      if (entry.kind !== 'internal' || typeof entry.sequence.id !== 'string'
        || typeof entry.otherTaskId !== 'string' || typeof entry.sequence.type !== 'string') return false;
      removed.add(entry.sequence.id);
    }
    if (removed.size > before) changedOwners.add(owner);
  }
  if (removed.size > 0) {
    draft.sequences = state.sequences.filter(sequence => !removed.has(sequence.id));
    for (const owner of changedOwners) owner.externalLinks = undefined;
    markDateMutation(draft);
  }
  return true;
}

function applyRelationSet(
  state: AppState,
  intent: RelationSetIntent,
  inBatch = false,
  relationIndex?: TaskRelationIndex,
): GridResult<{ changed: boolean }, readonly CellValidationError[]> {
  if (!isParsedRelationTokenArray(intent.value)) {
    return { ok: false, errors: [validationError('invalidRelationTokens', { taskId: intent.taskId }, intent.value)] };
  }
  const planned = (inBatch ? planRelationSetInBatch : planRelationSet)({
    tasks: state.tasks,
    sequences: state.sequences,
    ownerTaskId: intent.taskId,
    direction: intent.direction,
    tokens: intent.value,
    relationIndex,
  });
  if (!planned.ok) return { ok: false, errors: relationCellErrors(planned.errors, intent.taskId) };
  applyRelationMutationPlan(state, planned.value, {
    sequenceId: () => generateId('seq'),
    externalLinkId: () => generateId('extlink'),
  });
  if (planned.value.changed) markDateMutation(state);
  return { ok: true, value: { changed: planned.value.changed } };
}

export function buildTaskEditPlanEnvironment(state: AppState, task: Task): TaskEditPlanEnvironment {
  const effectiveCalendar = effectiveCalendarOf(task, state.calendar, state.calendars);
  return {
    projectId: state.project.id,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    statusDate: state.project.statusDate,
    calendarIds: new Set([state.calendar.id, ...state.calendars.map(calendar => calendar.id)]),
    effectiveHoursPerDay: effHoursPerDay(effectiveCalendar),
    hourMode: isHourModeCalendar(effectiveCalendar) === true,
    workdayDurationMeasure: effectiveSchedulingOptions(state.project).workdayDurationMeasure === true,
    effectiveCalendar,
    calendarFor: (calendarId) => resolveCalendar(calendarId, state.calendars, state.calendar),

    customTaskTypeIds: new Set(state.customTaskTypes.map(type => type.id)),
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    contourKeepsWork: contourKeepsWork(task, state.project.defaultWorkRule),
    defaultWorkRule: state.project.defaultWorkRule,
    placementOf: placementOf(state),
  };
}

const TYPED_START_COLUMN_IDS: ReadonlySet<string> = new Set(['task.time.start', 'task.time.scheduleStart']);

function applyCellEdits(
  state: AppState,
  edits: readonly CellEditIntent[],
  runtime: GridColumnRuntime,
  taskIndexById: ReadonlyMap<string, number>,
  skipReadOnlyCells: boolean,
  startDrivenByPredecessor: (taskId: string) => boolean,
  plannedDates: (task: Task) => PlannedProgressDates | undefined,
  assignmentsForTask: readonly AppState['assignments'][number][] = [],
  statusDateOverride?: string,
  deferDurationCompletion?: boolean,
  placement?: PlacementOf,
  startForTypedFinish?: string,
): GridResult<{
  timephasedGuidanceLost: boolean;
  skippedReadOnlyCount: number;
  startNotice?: StartEditNotice;
  progressStart?: string;
  recomputedWork?: readonly RecomputedRemainingWork[];
  placementMoved?: boolean;
}, readonly CellValidationError[]> {
  const first = edits[0];
  if (!first) return { ok: true, value: { timephasedGuidanceLost: false, skippedReadOnlyCount: 0 } };
  const taskIndex = taskIndexById.get(first.taskId) ?? -1;
  const task = taskIndex >= 0 ? state.tasks[taskIndex] : undefined;
  if (!task) return { ok: false, errors: [validationError('taskNotFound', first, first.value)] };
  const validatedEdits: CellEditIntent[] = [];
  const calendarWrite = edits.find(edit => String(edit.columnId) === 'task.calendarId');
  const dateTask = calendarWrite ? { ...task, calendarId: calendarWrite.value as string | undefined } : task;
  const dateContext = taskDateContext(dateTask, new DayClockCache(state.calendar, state.calendars));
  let skippedReadOnlyCount = 0;
  for (const edit of edits) {
    const descriptor = runtime.descriptors.get(String(edit.columnId));
    if (!descriptor || !descriptor.available(runtime.context)) {
      return { ok: false, errors: [validationError('plannerNotAvailable', edit, edit.value)] };
    }
    if (descriptor.readOnly === true) {
      if (skipReadOnlyCells) { skippedReadOnlyCount++; continue; }
      return { ok: false, errors: [validationError('readOnly', edit, edit.value)] };
    }
    let value = edit.value;
    if (typeof value === 'string') {
      const column = String(edit.columnId);
      let field: TaskDateField | null = null;
      if (column === 'task.time.start') field = 'earlyStart';
      else if (column === 'task.time.finish') field = 'earlyFinish';
      else if (/^task\.time\.(scheduleStart|scheduleFinish|actualStart|actualFinish|resume|stop)$/.test(column)) {
        field = column.slice('task.time.'.length) as TaskDateField;
      } else if (column === 'task.deadline' || column === 'task.expectedFinish') field = 'deadline';
      else if (column === 'task.constraint.date' || column === 'task.constraint2.date') {
        const key = column === 'task.constraint.date' ? 'constraint' : 'constraint2';
        const type = edits.find(candidate => String(candidate.columnId) === `task.${key}.type`)?.value ?? task[key]?.type;
        if (typeof type === 'string') field = constraintDateField(type);
      }
      if (field === 'actualStart' || field === 'actualFinish') {
        value = normalizeActualDate(dateTask, field, value, state.project.statusDate,
          effectiveCalendarOf(dateTask, state.calendar, state.calendars)) ?? value;
      } else if (field) value = normalizeTaskDateInput(value, field, dateContext) ?? value;
    }
    if (descriptor.validate) {
      const validated = descriptor.validate(value, task, runtime.context);
      if (!validated.ok) {
        const error = validated.errors[0] ?? validationError('invalid', edit, value);
        return { ok: false, errors: [{ ...error, taskId: edit.taskId, columnId: edit.columnId, value }] };
      }
      value = validated.value;
    }
    validatedEdits.push({ ...edit, value });
  }

  const calendarEdit = validatedEdits.find(edit => String(edit.columnId) === 'task.calendarId');
  const taskForCalendar = calendarEdit
    ? { ...task, calendarId: calendarEdit.value as string | undefined }
    : task;
  const environment: TaskEditPlanEnvironment = {
    ...buildTaskEditPlanEnvironment(state, taskForCalendar),
    ...(placement ? { placementOf: placement } : {}),
    ...(startForTypedFinish === undefined ? {} : { startForTypedFinish }),
    deferDurationCompletion,
    ...(statusDateOverride ? { statusDate: statusDateOverride, statusDateIsToday: true } : {}),
    ...(validatedEdits.some(edit => TYPED_START_COLUMN_IDS.has(String(edit.columnId)))
      ? { startDrivenByPredecessor: startDrivenByPredecessor(task.id) }
      : {}),
  };

  let sharedProjectedTasksById: Map<string, AppState['tasks'][number]> | null = null;
  let sharedProjectedContext: TaskColumnContext | null = null;
  const ensureProjectedContext = (): { tasksById: Map<string, AppState['tasks'][number]>; context: TaskColumnContext } => {
    if (!sharedProjectedTasksById || !sharedProjectedContext) {
      sharedProjectedTasksById = new Map(runtime.context.tasksById);
      sharedProjectedContext = { ...runtime.context, tasksById: sharedProjectedTasksById };
    }
    return { tasksById: sharedProjectedTasksById, context: sharedProjectedContext };
  };

  const skippedConditionalEdits = new Set<CellEditIntent>();
  let passFoundNewSkip = true;
  while (passFoundNewSkip) {
    passFoundNewSkip = false;
    const activeEdits = validatedEdits.filter(candidate => !skippedConditionalEdits.has(candidate));
    let sharedControllerStates: readonly { task: AppState['tasks'][number] }[] | null = null;
    const buildControllerStates = (excludeEdit: CellEditIntent): readonly { task: AppState['tasks'][number] }[] => {
      const controllerEdits = activeEdits.filter(
        candidate => candidate !== excludeEdit && CONTROLLER_COLUMN_IDS.has(String(candidate.columnId)),
      );
      const states: { task: AppState['tasks'][number] }[] = [{ task }];
      for (let prefixLength = 1; prefixLength <= controllerEdits.length; prefixLength++) {
        const projected = planTaskCellEdits(task, controllerEdits.slice(0, prefixLength), environment);
        if (projected.ok) states.push({ task: projected.value.task });
      }
      return states;
    };

    const controllerStateAt = (edit: CellEditIntent): AppState['tasks'][number] | null => {
      const preceding = activeEdits.slice(0, activeEdits.indexOf(edit))
        .filter(candidate => CONTROLLER_COLUMN_IDS.has(String(candidate.columnId)));
      if (preceding.length === 0) return null;
      const projected = planTaskCellEdits(task, preceding, environment);
      return projected.ok ? projected.value.task : null;
    };

    for (const edit of activeEdits) {
      const descriptor = runtime.descriptors.get(String(edit.columnId));
      if (!descriptor || typeof descriptor.readOnly !== 'function') continue;
      if (!descriptor.readOnly(task, runtime.context)) {
        if (CONTROLLER_COLUMN_IDS.has(String(edit.columnId))) continue;
        const atWrite = controllerStateAt(edit);
        if (!atWrite) continue;
        const { tasksById: projectedTasksById, context: projectedContext } = ensureProjectedContext();
        projectedTasksById.set(task.id, atWrite);
        if (!descriptor.readOnly(atWrite, projectedContext)) continue;
        if (skipReadOnlyCells) { skippedConditionalEdits.add(edit); passFoundNewSkip = true; continue; }
        return { ok: false, errors: [validationError(readOnlyValidationCode(descriptor, atWrite, projectedContext), edit, edit.value)] };
      }
      const { tasksById: projectedTasksById, context: projectedContext } = ensureProjectedContext();

      if (!CONTROLLER_COLUMN_IDS.has(String(edit.columnId))) {
        if (!sharedControllerStates) sharedControllerStates = buildControllerStates(edit);
        let jointlyWritable = false;
        for (const state of sharedControllerStates) {
          projectedTasksById.set(task.id, state.task);
          if (!descriptor.readOnly(state.task, projectedContext)) { jointlyWritable = true; break; }
        }
        if (!jointlyWritable) {
          if (skipReadOnlyCells) { skippedConditionalEdits.add(edit); passFoundNewSkip = true; continue; }
          return { ok: false, errors: [validationError(readOnlyValidationCode(descriptor, task, runtime.context), edit, edit.value)] };
        }
        continue;
      }

      const otherEdits = activeEdits.filter(candidate => candidate !== edit);
      let jointlyWritable = false;
      for (let prefixLength = 1; prefixLength <= otherEdits.length; prefixLength++) {
        const projected = planTaskCellEdits(task, otherEdits.slice(0, prefixLength), environment);
        if (!projected.ok) continue;
        projectedTasksById.set(task.id, projected.value.task);
        if (!descriptor.readOnly(projected.value.task, projectedContext)) {
          jointlyWritable = true;
          break;
        }
      }
      if (!jointlyWritable) {
        if (skipReadOnlyCells) { skippedConditionalEdits.add(edit); passFoundNewSkip = true; continue; }
        return { ok: false, errors: [validationError(readOnlyValidationCode(descriptor, task, runtime.context), edit, edit.value)] };
      }
    }
  }
  skippedReadOnlyCount += skippedConditionalEdits.size;
  const finalEdits = skippedConditionalEdits.size > 0
    ? validatedEdits.filter(edit => !skippedConditionalEdits.has(edit))
    : validatedEdits;

  let changed = false;
  let timephasedGuidanceLost = false;
  let scheduleStale = false;
  const modeEdits = finalEdits.filter(edit => String(edit.columnId) === 'task.manuallyScheduled');
  const switched = modeEdits.length > 0 ? planTaskCellEdits(task, modeEdits, environment) : undefined;
  const switchedTask = switched?.ok ? switched.value.task : task;
  let manualBasis = hourInputFinishBasis(switchedTask);
  const calendarEdits = finalEdits.filter(edit => String(edit.columnId) === 'task.calendarId');
  if (calendarEdits.length > 0) {
    const before = captureCalendarChange(task, assignmentsForTask, state);
    const plannedCalendar = planTaskCellEdits(task, calendarEdits, environment);
    if (!plannedCalendar.ok) return plannedCalendar;
    if (plannedCalendar.value.changed) {
      changed = true;
      timephasedGuidanceLost ||= plannedCalendar.value.timephasedGuidanceLost;
      scheduleStale ||= plannedCalendar.value.scheduleStale;
      replaceTaskAt(state, taskIndex, plannedCalendar.value.task);
      const calendarSettled = settleCalendarChange(state.tasks[taskIndex], state.assignments, before, state);
      timephasedGuidanceLost = calendarSettled.timephasedLost || timephasedGuidanceLost;
    }
  }
  const afterCalendar = state.tasks[taskIndex];
  const durationBasisChanged = finalEdits.some(edit =>
    (edit.columnId === 'task.time.durationType' && edit.value !== afterCalendar.time.durationType)
    || (edit.columnId === 'task.time.durationUnit' && edit.value !== afterCalendar.time.durationUnit));
  const manualRow = resolveManualRow(task, finalEdits);
  const rowEdits = manualRow.edits.filter(edit =>
    !calendarEdits.includes(edit)
    && (calendarEdits.length === 0 || edit.columnId !== 'task.time.scheduleDuration' || !edit.durationPasteDisplay
      || durationBasisChanged
      || !matchesScheduledDurationDisplay(edit.value, afterCalendar, { ...runtime.context, ...edit.durationPasteDisplay })));
  const unitAt = rowEdits.findIndex(edit => String(edit.columnId) === 'task.time.durationUnit');
  const steps: { unit: boolean; edits: CellEditIntent[] }[] = unitAt < 0
    ? [{ unit: false, edits: [...rowEdits] }]
    : [
      { unit: false, edits: rowEdits.slice(0, unitAt) },
      { unit: true, edits: rowEdits.filter(edit => String(edit.columnId) === 'task.time.durationUnit') },
      { unit: false, edits: rowEdits.slice(unitAt + 1).filter(edit => String(edit.columnId) !== 'task.time.durationUnit') },
    ];
  const manualCalendar = () => resolveCalendar(state.tasks[taskIndex].calendarId, state.calendars, state.calendar);
  const countsWorkdays = effectiveSchedulingOptions(state.project).workdayDurationMeasure === true;
  let manualFinish: string | undefined;
  let progressStart: string | undefined;
  let startNotice: StartEditNotice | undefined;
  let placementMoved = calendarEdits.length > 0 && changed;
  const settled: RecomputedRemainingWork[] = [];
  for (const step of steps) {
    const current = state.tasks[taskIndex];
    if (step.unit) {
      if (settleManualRow(current, manualBasis, undefined, manualCalendar(), countsWorkdays)) {
        changed = true;
        scheduleStale = true;
        placementMoved = true;
      }
      const plannedUnit = planTaskCellEdits(current, step.edits, {
        ...environment,
        manualRow,
        ...(placementMoved ? { placementOf: placementOf({ ...state, scheduleStale: true }) } : {}),
      });
      if (!plannedUnit.ok) return plannedUnit;
      if (plannedUnit.value.changed) {
        changed = true;
        timephasedGuidanceLost ||= plannedUnit.value.timephasedGuidanceLost;
        scheduleStale ||= plannedUnit.value.scheduleStale;
        replaceTaskAt(state, taskIndex, plannedUnit.value.task);
      }
      manualBasis = hourInputFinishBasis(state.tasks[taskIndex]);
      continue;
    }
    if (step.edits.length === 0) continue;
    const triangle = captureTriangle(current, assignmentsForTask, state);
    const progressWork = captureProgressWork(current, state);
    const workRuleBefore = current.workRule;
    const planned = planTaskCellEdits(current, step.edits, {
      ...environment,
      triangle, manualRow,
      plannedDates: edited => {
        const dates = plannedDates(edited);
        progressStart = dates?.earlyStart;
        return dates;
      },
    });
    if (!planned.ok) return planned;
    manualFinish = planned.value.manualFinish ?? manualFinish;
    if (planned.value.changed) {
      changed = true;
      timephasedGuidanceLost ||= planned.value.timephasedGuidanceLost;
      scheduleStale ||= planned.value.scheduleStale;
      placementMoved ||= planned.value.scheduleStale;
      replaceTaskAt(state, taskIndex, planned.value.task);
      settled.push(...settleDurationEdit(state.tasks[taskIndex], triangle).recomputedWork);
      settleProgressWork(state.tasks[taskIndex], state.assignments, progressWork);
      if (state.tasks[taskIndex].workRule !== workRuleBefore) {
        if (settleRuleChange(state.tasks[taskIndex], state.assignments, state, state.tasks[taskIndex].workRule).durationUnitChanged) {
          scheduleStale = true;
          placementMoved = true;
        }
        setTaskTypesVisible(state, true);
      }
    }
    const snet = planned.value.task.constraint;
    startNotice ??= planned.value.startBlocked
      ? { kind: 'blocked', name: planned.value.task.name, constraint: planned.value.startBlocked, taskId: planned.value.task.id,
        dateLabel: planned.value.startBlocked.date ? workdayBoundaryLabel(dateContext.clock, planned.value.startBlocked.date,
          constraintDateField(planned.value.startBlocked.type) === 'constraintFinish' ? 'end' : 'start') : undefined }
      : planned.value.changed && planned.value.startConstraint && snet?.date
        ? { kind: 'snet', name: planned.value.task.name, date: snet.date, change: planned.value.startConstraint,
          dateLabel: workdayBoundaryLabel(dateContext.clock, snet.date, 'start') }
        : undefined;
  }
  if (settleManualRow(state.tasks[taskIndex], manualBasis, manualFinish, manualCalendar(), countsWorkdays)) {
    changed = true;
    scheduleStale = true;
  }
  if (changed && scheduleStale) markDateMutation(state);
  const recomputedWork: readonly RecomputedRemainingWork[] = settled;
  return {
    ok: true,
    value: { timephasedGuidanceLost, skippedReadOnlyCount, startNotice, recomputedWork, progressStart, placementMoved },
  };
}

function plannedDatesForGrid(
  state: Readonly<AppState>,
  writes: readonly GridWriteIntent[],
  skipReadOnlyCells: boolean,
  today: string | undefined,
): (task: Task) => PlannedProgressDates | undefined {
  const placementWrites = writes.filter(write => write.kind !== 'cell-edit'
    || write.route === 'task-schedule' || write.route === 'task-constraint'
    || write.route === 'task-milestone' || write.route === 'task-hammock'
    || String(write.columnId) === 'task.workRule');
  const progressByTask = new Map<string, CellEditIntent[]>();
  for (const write of writes) {
    if (write.kind !== 'cell-edit' || write.route !== 'task-progress') continue;
    const group = progressByTask.get(write.taskId);
    if (group) group.push(write);
    else progressByTask.set(write.taskId, [write]);
  }
  const placement = placementWrites.length > 0 ? prepareGridWrites(state, [{
    kind: 'paste', writes: placementWrites, allowSkippingReadOnlyCells: skipReadOnlyCells,
  }], undefined, progressByTask) : undefined;
  const placed = placement?.ok ? placement.value.isolated : state;
  const base = progressPlannedDates(placed);
  const statusDate = placed.project.statusDate || today;
  const batch = progressPlacementForBatch(placed, new Set(progressByTask.keys()), statusDate);
  if (!batch) return base;

  const dates = new Map<string, PlannedProgressDates | undefined>();
  const tasksById = new Map(placed.tasks.map(task => [task.id, task]));
  const originalById = placed === state ? tasksById : new Map(state.tasks.map(task => [task.id, task]));
  for (const id of batch.order) {
    const edits = progressByTask.get(id)!;
    const before = tasksById.get(id)!;
    const original = originalById.get(id);
    const beforeDuration = original && original !== before && taskTriggerChanges(original, before).timeBase
      ? original.time : undefined;
    const environment = buildTaskEditPlanEnvironment(placed, before);
    const plan = planTaskCellEdits(before, edits, {
      ...environment,
      statusDate,
      statusDateIsToday: !placed.project.statusDate,
      plannedDates: task => {
        const placement = batch.plannedDates(task);
        dates.set(id, placement);
        return placement;
      },
    }, beforeDuration);
    if (!plan.ok || !plan.value.changed) continue;
    const after = plan.value.task;
    if (today && progressStartQuestion(before, after, edits, statusDate, placed, dates.get(id)?.earlyStart)) continue;
    batch.accept(before, after);
  }
  return task => dates.has(task.id) ? dates.get(task.id) : base(task);
}

function progressStartQuestion(
  before: Task, after: Task, edits: readonly CellEditIntent[], statusDate: string | undefined,
  state: Pick<AppState, 'calendar' | 'calendars' | 'project'>, plannedStart: string | undefined,
) {
  const wrote = (columnId: string) => edits.some(edit => String(edit.columnId) === columnId && !!edit.value);
  return actualStartQuestionFor(before, after, statusDate, {
    actualStart: wrote('task.time.actualStart'),
    actualFinish: wrote('task.time.actualFinish'),
  }, isElapsedTask(after) ? undefined : resolveCalendar(after.calendarId, state.calendars, state.calendar),
  () => plannedStart, !state.project.statusDate);
}

type PreparedGridWrites = GridResult<
  Omit<PreparedGridMutation, 'derivedAfter' | 'before' | 'after'> & { isolated: AppState }, readonly CellValidationError[]>;

function calculatedStartsForFinishes(
  state: Readonly<AppState>,
  intents: readonly GridIntent[],
  options?: GridMutationOptions,
  progressAfterPlacement?: ReadonlyMap<string, readonly CellEditIntent[]>,
): ReadonlyMap<string, string> {
  const normalized = normalizeWrites(flattenIntents(intents));
  if (!normalized.ok) return new Map();
  const typed = new Map<string, string>();
  const others: GridWriteIntent[] = [];
  for (const write of normalized.value) {
    if (write.kind === 'cell-edit' && String(write.columnId) === 'task.time.finish' && typeof write.value === 'string') {
      typed.set(write.taskId, write.value);
    } else others.push(write);
  }
  if (typed.size === 0) return typed;
  if (typed.size === 1 && others.length === 0 && !state.scheduleStale && !state.datesAsRecorded) return new Map();
  const placed = others.length === 0 ? state : withoutTypedFinishes(state, intents, others, options, progressAfterPlacement);
  if (!placed) return new Map();
  const clocks = new DayClockCache(placed.calendar, placed.calendars);
  const taskById = new Map(placed.tasks.map(task => [task.id, task]));
  const finishes = new Map<string, string>();
  for (const [id, value] of typed) {
    const task = taskById.get(id);
    if (task) finishes.set(id, normalizeTaskDateInput(value, 'earlyFinish', taskDateContext(task, clocks)) ?? value);
  }
  const starts = startsForTypedFinishes(placed, finishes);
  return new Map([...starts].filter(([id]) => {
    const task = taskById.get(id)!;
    return finishes.get(id) !== shownFinish(task) || startAwaitsCalculation(task);
  }));
}

function withoutTypedFinishes(
  state: Readonly<AppState>,
  intents: readonly GridIntent[],
  others: readonly GridWriteIntent[],
  options?: GridMutationOptions,
  progressAfterPlacement?: ReadonlyMap<string, readonly CellEditIntent[]>,
): AppState | undefined {
  const allowSkippingReadOnlyCells = intents.some(intent => intent.kind === 'paste' && intent.allowSkippingReadOnlyCells === true);
  const planned = planGridWrites(state, [{ kind: 'paste', writes: others, allowSkippingReadOnlyCells }],
    new Map(), options, progressAfterPlacement);
  return planned.ok ? planned.value.isolated : undefined;
}

function prepareGridWrites(
  state: Readonly<AppState>,
  intents: readonly GridIntent[],
  options?: GridMutationOptions,
  progressAfterPlacement?: ReadonlyMap<string, readonly CellEditIntent[]>,
): PreparedGridWrites {
  const startsForFinishes = calculatedStartsForFinishes(state, intents, options, progressAfterPlacement);
  return planGridWrites(state, intents, startsForFinishes, options, progressAfterPlacement);
}

function planGridWrites(
  state: Readonly<AppState>,
  intents: readonly GridIntent[],
  startsForFinishes: ReadonlyMap<string, string>,
  options?: GridMutationOptions,
  progressAfterPlacement?: ReadonlyMap<string, readonly CellEditIntent[]>,
): PreparedGridWrites {
  const flattened = flattenIntents(intents);
  const normalized = normalizeWrites(flattened);
  if (!normalized.ok) return normalized;
  const orderedWrites = orderWritesForDependentTransitions(normalized.value);

  const progressTaskIds = new Set<string>();
  for (const write of orderedWrites) {
    if (write.kind === 'cell-edit' && write.route === 'task-progress') progressTaskIds.add(write.taskId);
  }
  const today = options?.progressEntry?.today;
  const plansStatusDateToday = !!today && !state.project.statusDate && progressTaskIds.size > 0;
  const entryStatusDate = today ? state.project.statusDate || today : undefined;
  const notifications: DeferredNotification[] = [];

  const skipReadOnlyCells = intents.some(
    intent => intent.kind === 'paste' && intent.allowSkippingReadOnlyCells === true,
  );
  const skippedReadOnlyFromPlanning = intents.reduce(
    (total, intent) => total + (intent.kind === 'paste' ? intent.skippedReadOnlyCount ?? 0 : 0),
    0,
  );

  let lookup: ((task: Task) => PlannedProgressDates | undefined) | undefined;
  const plannedDates = (task: Task): PlannedProgressDates | undefined => {
    lookup ??= plannedDatesForGrid(state, orderedWrites, skipReadOnlyCells, today);
    return lookup(task);
  };

  const runtime = buildGridColumnRuntime(state);
  let relationWriteCount = 0;
  for (const write of orderedWrites) {
    if (write.kind === 'relation-set') relationWriteCount++;
  }
  let errors: CellValidationError[] = [];
  const timephasedLossTaskIds = new Set<string>();
  const assignmentValidationTaskIds = new Set<string>();
  const appliedRelationWrites: RelationSetIntent[] = [];
  let skippedReadOnlyFromTransaction = 0;
  const skippedReadOnlyTaskIds = new Set<string>();
  const wroteTaskIds = new Set<string>();
  for (const intent of intents) {
    if (intent.kind === 'paste') for (const id of intent.skippedReadOnlyTaskIds ?? []) skippedReadOnlyTaskIds.add(id);
  }
  const startNotices: StartEditNotice[] = [];
  const recomputedWork: RecomputedRemainingWork[] = [];
  const isolated = produce(state as AppState, draft => {
    let predecessorDriven: ReadonlySet<string> | null = null;
    let relationsChanged = false;
    const startDrivenByPredecessor = (taskId: string): boolean => {
      predecessorDriven ??= relationsChanged
        ? calculatedStartIds(draft.tasks, draft.sequences, draft.project)
        : calculatedStartIds(state.tasks, state.sequences, state.project);
      return predecessorDriven.has(taskId);
    };
    const draftTasksById = new Map(draft.tasks.map(task => [task.id, task] as const));
    const clearedRelations = relationWriteCount > 1 && relationWriteCount === orderedWrites.length
      && tryClearInternalRelations(state, draft, orderedWrites, draftTasksById, runtime.context.relationIndex);
    const draftTaskIndexById = new Map(draft.tasks.map((task, index) => [task.id, index] as const));
    const draftAssignmentsByTaskId = new Map<string, AppState['assignments']>();
    for (const assignment of draft.assignments) {
      const current = draftAssignmentsByTaskId.get(assignment.taskId);
      if (current) current.push(assignment);
      else draftAssignmentsByTaskId.set(assignment.taskId, [assignment]);
    }
    const assignmentContext = {
      ...runtime.context, tasksById: draftTasksById, assignmentsByTaskId: draftAssignmentsByTaskId,
    };
    const assignmentApplyIndexes: TaskAssignmentApplyIndexes = {
      assignmentsByTaskId: draftAssignmentsByTaskId,
      assignmentsById: new Map(draft.assignments.map(assignment => [assignment.id, assignment] as const)),
      usedAssignmentIds: new Set(draft.assignments.map(assignment => assignment.id)),
      tasksById: draftTasksById,
    };
    const cellWritesByTaskId = new Map<string, CellEditIntent[]>();
    for (const write of orderedWrites) {
      if (write.kind !== 'cell-edit') continue;
      const current = cellWritesByTaskId.get(write.taskId);
      if (current) current.push(write);
      else cellWritesByTaskId.set(write.taskId, [write]);
    }
    const appliedCellTaskIds = new Set<string>();
    const progressStarts = new Map<string, string>();
    let placementVersion = 0;
    let placementCache: { version: number; lookup: PlacementOf } | null = null;
    const placement: PlacementOf = (taskId) => {
      if (!placementCache || placementCache.version !== placementVersion) {
        placementCache = { version: placementVersion, lookup: placementOf(draft) };
      }
      return placementCache.lookup(taskId);
    };
    for (const write of orderedWrites) {
      if (write.kind !== 'cell-edit') placementVersion++;
      if (write.kind === 'cell-edit') {
        if (appliedCellTaskIds.has(write.taskId)) continue;
        appliedCellTaskIds.add(write.taskId);
        const taskWrites = cellWritesByTaskId.get(write.taskId) ?? [write];
        const applied = applyCellEdits(
          draft, taskWrites, runtime, draftTaskIndexById, skipReadOnlyCells, startDrivenByPredecessor, plannedDates,
          draftAssignmentsByTaskId.get(write.taskId) ?? [],
          plansStatusDateToday ? today : undefined,
          progressAfterPlacement?.has(write.taskId),
          placement,
          startsForFinishes.get(write.taskId),
        );
        if (!applied.ok || applied.value.placementMoved) placementVersion++;
        if (!applied.ok) errors.push(...applied.errors);
        else {
          const currentTaskIndex = draftTaskIndexById.get(write.taskId);
          if (currentTaskIndex !== undefined) {
            draftTasksById.set(write.taskId, draft.tasks[currentTaskIndex]);
          }
          if (applied.value.timephasedGuidanceLost) timephasedLossTaskIds.add(write.taskId);
          skippedReadOnlyFromTransaction += applied.value.skippedReadOnlyCount;
          if (applied.value.skippedReadOnlyCount > 0) skippedReadOnlyTaskIds.add(write.taskId);
          if (taskWrites.length > applied.value.skippedReadOnlyCount) wroteTaskIds.add(write.taskId);
          if (applied.value.startNotice) startNotices.push(applied.value.startNotice);
          if (applied.value.recomputedWork) recomputedWork.push(...applied.value.recomputedWork);
          if (applied.value.progressStart) progressStarts.set(write.taskId, applied.value.progressStart);
        }
        if (taskWrites.some(item => String(item.columnId) === 'task.isMilestone')) {
          assignmentValidationTaskIds.add(write.taskId);
        }
      } else if (write.kind === 'assignment-set' || write.kind === 'assignment-work-paste') {
        const task = draftTasksById.get(write.taskId);
        const descriptor = runtime.descriptors.get(write.columnId);
        if (write.columnId === 'assignment.remainingWork' && task
          && typeof descriptor?.readOnly === 'function' && descriptor.readOnly(task, assignmentContext)) {
          if (skipReadOnlyCells) {
            skippedReadOnlyFromTransaction += write.kind === 'assignment-work-paste' ? write.sources.length : 1;
            skippedReadOnlyTaskIds.add(write.taskId);
          } else {
            const source = write.kind === 'assignment-work-paste' ? write.sources[0] : undefined;
            errors.push({
              ...validationError(readOnlyValidationCode(descriptor, task, assignmentContext), write,
                write.kind === 'assignment-set' ? write.tokens : source?.text),
              ...(source ? { rowKey: source.rowKey } : {}),
            });
          }
          continue;
        }
        const planned = write.kind === 'assignment-work-paste'
          ? planAssignmentWorkPaste(write, descriptor, task, assignmentContext, runtime.context)
          : { ok: true as const, value: write };
        if (!planned.ok) { errors.push(...planned.errors); continue; }
        if (!planned.value) continue;
        const applied = applyAssignmentSet(
          draft,
          planned.value,
          draftAssignmentsByTaskId.get(write.taskId) ?? [],
          draftTasksById,
          runtime.context.resourcesById,
          assignmentApplyIndexes,
          write.kind === 'assignment-work-paste',
        );
        if (!applied.ok && skipReadOnlyCells && task && isSummaryTask(task)) {
          skippedReadOnlyFromTransaction++;
          skippedReadOnlyTaskIds.add(write.taskId);
          continue;
        }
        wroteTaskIds.add(write.taskId);
        assignmentValidationTaskIds.add(write.taskId);
        if (!applied.ok) errors.push(...applied.errors);
        else for (const taskId of applied.value.timephasedGuidanceLostTaskIds) {
          timephasedLossTaskIds.add(taskId);
        }
      } else {
        wroteTaskIds.add(write.taskId);
        if (clearedRelations) {
          appliedRelationWrites.push(write);
          continue;
        }
        const applied = applyRelationSet(
          draft as AppState,
          write,
          true,
          relationWriteCount === 1 ? runtime.context.relationIndex : undefined,
        );
        if (!applied.ok) errors.push(...applied.errors);
        else {
          appliedRelationWrites.push(write);
          predecessorDriven = null;
          relationsChanged = true;
        }
      }
    }
    if (errors.length === 0 && appliedRelationWrites.length > 0) {
      const finalGraph = validateFinalRelationGraph({
        tasks: draft.tasks, sequences: draft.sequences, before: { tasks: state.tasks, sequences: state.sequences },
      });
      if (!finalGraph.ok) errors.push(...relationCellErrors(finalGraph.errors));
    }
    if (errors.length === 0) {
      for (const taskId of wroteTaskIds) {
        const task = draftTasksById.get(taskId);
        if (task) Object.assign(task, normalizeTaskDates(task, draft));
      }
    }
    if (errors.length === 0 && appliedRelationWrites.length > 1) {
      const finalRelationIndex = buildTaskRelationIndex(draft.tasks, draft.sequences, draft.cpmResult);
      for (const write of appliedRelationWrites) {
        if (clearedRelations && taskRelations(finalRelationIndex, write.taskId, write.direction).length === 0) continue;
        if (!isParsedRelationTokenArray(write.value)) continue;
        const replay = planRelationSetInBatch({
          tasks: draft.tasks,
          sequences: draft.sequences,
          ownerTaskId: write.taskId,
          direction: write.direction,
          tokens: write.value,
          relationIndex: finalRelationIndex,
        });
        if (!replay.ok) {
          errors.push(...relationCellErrors(replay.errors, write.taskId));
        } else if (replay.value.changed) {
          errors.push(validationError('relationSetConflict', { taskId: write.taskId }, {
            direction: write.direction,
          }));
        }
      }
    }
    const beforeTasksById = today && errors.length === 0
      ? new Map(state.tasks.map(task => [task.id, task] as const))
      : null;
    if (beforeTasksById) {
      for (const taskId of progressTaskIds) {
        const before = beforeTasksById.get(taskId);
        const after = draftTasksById.get(taskId);
        if (!before || !after) continue;
        const writes = cellWritesByTaskId.get(taskId) ?? [];
        const question = progressStartQuestion(before, after, writes, entryStatusDate, draft, progressStarts.get(taskId));
        if (question) {
          errors.push(validationError('actualStartRequired', { taskId }, {
            statusDate: question.statusDate, suggested: question.suggested, latest: question.latest,
          }));
        }
      }
    }
    if (errors.length === 0 && plansStatusDateToday && beforeTasksById) {
      const keepsProgress = [...progressTaskIds].some(taskId => {
        const before = beforeTasksById.get(taskId);
        const after = draftTasksById.get(taskId);
        return !!before && !!after && !sameValue(before, after) && hasRecordedProgress(after.time);
      });
      if (keepsProgress) {
        touchProjectStatusDate(draft, today);
        notifications.push(statusDateSetTodayNotice(today!, state.ui.dateNotation));
      }
    }
    if (errors.length === 0) {
      for (const taskId of assignmentValidationTaskIds) {
        const finalAssignments = draftAssignmentsByTaskId.get(taskId) ?? [];
        if (finalAssignments.length === 0) continue;
        const validated = planTaskAssignmentSet({
          taskId,
          tokens: finalAssignments.map(assignment => ({
            assignmentId: assignment.id,
            resourceId: assignment.resourceId,
            unitsPerDay: assignment.unitsPerDay,
            curve: assignment.curve,
            ...(assignment.costAmount !== undefined ? { costAmount: assignment.costAmount } : {}),
          })),
          tasks: draft.tasks,
          resources: draft.resources,
          assignments: draft.assignments,
          tasksById: draftTasksById,
          resourcesById: runtime.context.resourcesById,
        });
        if (!validated.ok) errors.push(...validated.errors);
      }
    }
  });
  if (errors.length > 0) return { ok: false, errors };
  const workNotice = remainingWorkRecomputedNotice(recomputedWork);
  if (workNotice) notifications.push(workNotice);

  return {
    ok: true,
    value: {
      isolated,
      documentId: state.activeDocumentId,
      notifications: [...notifications, ...startEditNotifications(startNotices, state.ui.dateNotation, state.ui.timeNotation)],
      timephasedLossCount: timephasedLossTaskIds.size,
      skippedReadOnlyCount: skippedReadOnlyFromPlanning + skippedReadOnlyFromTransaction,
      skippedReadOnlyUntouchedTaskIds: [...skippedReadOnlyTaskIds].filter(id => !wroteTaskIds.has(id)),
      skippedReadOnlyPartialTaskIds: [...skippedReadOnlyTaskIds].filter(id => wroteTaskIds.has(id)),
      label: normalized.value.length === 1 ? 'Cel bewerken' : 'Cellen bewerken',
    },
  };
}

export function prepareGridMutation(
  state: Readonly<AppState>,
  intents: readonly GridIntent[],
  options?: GridMutationOptions,
): GridResult<PreparedGridMutation, readonly CellValidationError[]> {
  const prepared = prepareGridWrites(state, intents, options);
  if (!prepared.ok) return prepared;
  const { isolated, ...mutation } = prepared.value;
  let viewRows: readonly ViewRow[];
  let resourceLoadResult: ResourceLoadResult | null;
  try {
    viewRows = deriveViewRows(isolated);
    resourceLoadResult = state.resourceLoadResult !== null && resourceLoadInputsUnchanged(state, isolated)
      ? state.resourceLoadResult
      : computeReliableResourceLoad(
      isolated.cpmResult,
      isolated.resources,
      isolated.assignments,
      isolated.tasks,
      isolated.calendar,
      isolated.calendars,
      effectiveSchedulingOptions(isolated.project),
      isolated.project.statusDate,
    );
  } catch (error) {
    return { ok: false, errors: [validationError('derivedCalculation', undefined, String(error))] };
  }
  return {
    ok: true,
    value: {
      ...mutation,
      before: createSnapshot(state as AppState),
      after: createSnapshot(isolated),
      derivedAfter: { viewRows, resourceLoadResult },
    },
  };
}

function commitPreparedAgainstStore(
  get: StoreGet,
  set: StoreSet,
  prepared: PreparedGridMutation,
  requireFreshBefore = false,
  recordHistory = true,
): GridResult<void, readonly GridMutationError[]> {
  if (get().activeDocumentId !== prepared.documentId) {
    return { ok: false, errors: [{ code: 'documentChanged', message: 'Het actieve document is gewijzigd' }] };
  }
  if (requireFreshBefore && !snapshotsEqual(createSnapshot(get()), prepared.before)) {
    return { ok: false, errors: [{ code: 'stateChanged', message: 'De documentdata is na prepare gewijzigd' }] };
  }
  const changed = !snapshotsEqual(prepared.before, prepared.after);
  if (changed) {
    try {
      set(state => {
        if (state.activeDocumentId !== prepared.documentId) throw new Error('Het actieve document is gewijzigd');
        restoreSnapshot(state, prepared.after);
        applyDerivedResults(state, prepared.derivedAfter);
        markDocumentEdited(state);
        if (recordHistory) {
          recordDocumentDataHistoryDelta(
            state, prepared.label, prepared.documentId, prepared.before, prepared.after,
          );
        }
      });
    } catch (error) {
      return { ok: false, errors: [{ code: 'commitFailed', message: (error as Error).message }] };
    }
  }
  for (const notification of prepared.notifications) get().notify(notification);
  if (changed && prepared.timephasedLossCount > 0) {
    notifyTimephasedLoss(get().notify, prepared.documentId, prepared.timephasedLossCount);
  }
  if (prepared.skippedReadOnlyCount > 0) {
    const tasks = get().tasks;
    const names = (ids: readonly string[] | undefined) => (ids ?? [])
      .map(id => tasks.find(task => task.id === id)?.name)
      .filter((name): name is string => !!name);
    get().notify(refusalNotice({
      messageKey: 'notifications.pasteSkippedReadOnly',
      params: { count: prepared.skippedReadOnlyCount },
      detailLines: [
        ...refusedNamesLine(names(prepared.skippedReadOnlyUntouchedTaskIds), 'untouched'),
        ...refusedNamesLine(names(prepared.skippedReadOnlyPartialTaskIds), 'notApplied'),
      ],
    }));
  }
  return { ok: true, value: undefined };
}

export function commitPreparedGridMutation(
  prepared: PreparedGridMutation,
): GridResult<void, readonly GridMutationError[]> {
  const store = getDefaultStore();
  return commitPreparedAgainstStore(store.get, store.set, prepared, true);
}

const runningStores = new WeakSet<StoreGet>();

function runGridMutationAgainstStore(
  get: StoreGet,
  set: StoreSet,
  intents: readonly GridIntent[],
  options?: GridMutationOptions,
): GridResult<void, readonly CellValidationError[]> {
  if (runningStores.has(get)) {
    return { ok: false, errors: [validationError('reentrant')] };
  }
  runningStores.add(get);
  try {
    if (intents.length === 0) return { ok: true, value: undefined };
    const prepared = prepareGridMutation(get(), intents, options);
    if (!prepared.ok) return prepared;
    const committed = commitPreparedAgainstStore(get, set, prepared.value, false, options?.recordHistory ?? true);
    return committed.ok
      ? { ok: true, value: undefined }
      : { ok: false, errors: committed.errors.map(error => validationError(error.code)) };
  } finally {
    runningStores.delete(get);
  }
}

export function runGridMutation(
  intents: readonly GridIntent[],
  options?: GridMutationOptions,
): GridResult<void, readonly CellValidationError[]> {
  const store = getDefaultStore();
  return runGridMutationAgainstStore(store.get, store.set, intents, options);
}

export const createGridTransactionSlice: AppSlice<GridTransactionSlice> = (set, get) => ({
  runGridMutation: (intents, options) => runGridMutationAgainstStore(get, set as StoreSet, intents, options),
});
