import type { AppState } from '@/state/appStore';
import { ancestorIds, flattenOrder } from '@/utils/wbs';
import type { ReadFreshResult } from '../freshness';
import { McpStepError, runReadTool } from './runtime';
import { lagLabel, seqAbbrev } from './sequenceFields';
import { externalLinkView, externalRelationCount, inheritedExternalLinkViews } from './externalLinkFields';
import type { McpContext, McpToolDef } from '../contracts';
import type { Task } from '@/types/task';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { knownDrivingSequenceIds } from '@/engine/scheduler/drivingInfo';
import { countCriticalActivities } from '@/engine/scheduler/scheduleAnalysis';
import { shownSpanOverlapsDays } from '@/utils/taskDates';
import { booleanArgReason, READ_ANNOTATIONS, unknownArgsReason } from './helpers';

function nativeDuration(task: Task): number {
  return taskDurationUnit(task) === 'hours'
    ? (task.time.durationMinutes ?? 0) / 60
    : task.time.scheduleDuration;
}
import type { Sequence } from '@/types/sequence';
import { isHourModeCalendar, type WorkCalendar } from '@/types/calendar';
import type { Baseline } from '@/types/baseline';
import { computeHistogramReport, histogramWindows } from '@/engine/scheduler/ResourceLoad';
import { computeVariance, type VarianceRow } from '@/engine/variance';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { interruptionsOf, type Interruption } from './splitFields';
import { RESOURCE_DIFF_FIELDS, isResourceFieldLocked } from '@/services/library/libraryOps';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import { resourceCostTotals } from '@/utils/resourceCostTotals';
import { unrecordedExportGate } from '@/state/recordedDatesSelectors';
import { effectiveSchedulingOptions, resolveConventions } from '@/engine/scheduler/conventions/registry';
import { elementLinkCounts, taskElementLinks } from '@/state/taskElementLinks';

function splitReadFields(task: Task, s: AppState): { interruptions?: Interruption[]; splitsEditable?: false } {
  if (!task.splitGaps || task.splitGaps.length === 0) return {};
  const { interruptions, editable } = interruptionsOf(task, s);
  return editable && interruptions ? { interruptions } : { splitsEditable: false };
}

function pct(completion: number): number {
  return Math.round((completion ?? 0) * 100);
}

function wbsOf(taskById: Map<string, Task>, id: string): string {
  return taskById.get(id)?.wbsCode ?? id;
}

function relShort(taskById: Map<string, Task>, seq: Sequence): string {
  return `→${wbsOf(taskById, seq.successorId)} ${seqAbbrev(seq.type)}${lagLabel(seq)} #${seq.id}`;
}

interface PageArgs {
  limit?: unknown;
  offset?: unknown;
}

interface Paged<T> {
  items: T[];
  total: number;
  has_more: boolean;
  next_offset: number | null;
}

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}/;
const TASK_STATUSES = ['NOT_STARTED', 'STARTED', 'COMPLETED'];

function requireOnlyKeys(args: unknown, allowed: readonly string[], toolName: string): void {
  const reason = unknownArgsReason(args, allowed, toolName);
  if (reason) throw new McpStepError('VALIDATION', `${reason}.`);
}

const PAGE_KEYS = ['limit', 'offset'] as const;
const LIST_TASKS_KEYS = ['kritiek', 'status', 'van', 'tot', 'zonder_relaties', 'externe_relaties', ...PAGE_KEYS] as const;
const HISTOGRAM_KEYS = ['resourceIds', 'van', 'tot', 'bucket'] as const;

function requireBool(v: unknown, name: string): void {
  if (v !== undefined && typeof v !== 'boolean') {
    throw new McpStepError('VALIDATION', `${booleanArgReason(v, name)}.`);
  }
}

function requireIsoDate(v: unknown, name: string): void {
  if (v === undefined) return;
  if (typeof v !== 'string' || !ISO_DATE_ONLY.test(v)) {
    throw new McpStepError('VALIDATION', `\`${name}\` must be an ISO date (YYYY-MM-DD), got '${String(v)}'.`);
  }
}

function requirePageArgs(args: PageArgs): void {
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 1000) {
      throw new McpStepError('VALIDATION', `\`limit\` must be an integer from 1 to 1000, got '${String(args.limit)}'.`);
    }
  }
  if (args.offset !== undefined) {
    if (typeof args.offset !== 'number' || !Number.isInteger(args.offset) || args.offset < 0) {
      throw new McpStepError('VALIDATION', `\`offset\` must be an integer ≥ 0, got '${String(args.offset)}'.`);
    }
  }
}

function paginate<T>(items: T[], args: PageArgs): Paged<T> {
  const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 50;
  const limit = Math.max(1, Math.min(rawLimit, 1000));
  const rawOffset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.floor(args.offset) : 0;
  const offset = Math.max(0, rawOffset);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const has_more = nextOffset < items.length;
  return { items: page, total: items.length, has_more, next_offset: has_more ? nextOffset : null };
}

function optionalPage<T>(items: T[], args: PageArgs): Paged<T> | null {
  requirePageArgs(args);
  if (args.limit === undefined && args.offset === undefined) return null;
  return paginate(items, args);
}

function pageFields(page: Paged<unknown>) {
  return { total: page.total, has_more: page.has_more, next_offset: page.next_offset };
}

function idsInAnySequence(sequences: Sequence[]): Set<string> {
  const s = new Set<string>();
  for (const seq of sequences) {
    s.add(seq.predecessorId);
    s.add(seq.successorId);
  }
  return s;
}

function activeBaseline(s: AppState): Baseline | null {
  if (!s.activeBaselineId) return null;
  return s.baselines.find((b) => b.id === s.activeBaselineId) ?? null;
}

function calendarSummary(cal: WorkCalendar) {
  return {
    id: cal.id,
    name: cal.name,
    workDays: cal.workDays,
    hoursPerDay: cal.hoursPerDay,
    holidayRanges: cal.holidays.length,
    isHourCalendar: isHourModeCalendar(cal),
  };
}

function externalSourcesSummary(tasks: readonly Task[]) {
  const bySource = new Map<string, { projectId: string; projectName?: string; filePath?: string; links: number; sourceMissing: number }>();
  for (const task of tasks) {
    for (const link of task.externalLinks ?? []) {
      const ref = link.sourceRef;
      const key = `${ref.projectId}\u0000${ref.filePath ?? ''}`;
      const entry = bySource.get(key) ?? {
        projectId: ref.projectId,
        ...(ref.projectName ? { projectName: ref.projectName } : {}),
        ...(ref.filePath ? { filePath: ref.filePath } : {}),
        links: 0, sourceMissing: 0,
      };
      entry.links++;
      if (link.sourceMissing) entry.sourceMissing++;
      bySource.set(key, entry);
    }
  }
  return bySource.size > 0 ? { externalSources: [...bySource.values()] } : {};
}

function getProjectInfo(s: AppState) {
  const tasks = s.tasks;
  const leaves = tasks.filter(isLeafTask);
  const summaries = tasks.filter(isSummaryTask);
  const milestones = tasks.filter((t) => t.isMilestone);
  const unrecordedOf = unrecordedExportGate(s.recordedDates, s.datesAsRecorded);
  const criticalUnknown = leaves.filter((t) => unrecordedOf?.(t).includes('isCritical')).length;
  const criticalCount = countCriticalActivities(tasks.filter((t) => !unrecordedOf?.(t).includes('isCritical')));
  const p = s.project;
  return {
    project: {
      id: p.id,
      name: p.name,
      description: p.description,
      startDate: p.startDate,
      endDate: p.endDate,
      author: p.author,
      company: p.company,
      ...(p.statusDate ? { statusDate: p.statusDate } : {}),
      ...(p.progressMode ? { progressMode: p.progressMode } : {}),
      ...(p.defaultWorkRule ? { defaultWorkRule: p.defaultWorkRule } : {}),
      schedulingProfile: {
        id: p.schedulingProfile?.id ?? 'ops',
        baseId: p.schedulingProfile?.baseId ?? 'ops',
        name: p.schedulingProfile?.name ?? '',
        overrides: { ...(p.schedulingProfile?.overrides ?? {}) },
        conventions: resolveConventions(p.schedulingProfile),
      },
      schedulingOptions: {
        ...(p.schedulingOptions ?? {}),
        startToStartLagFrom: p.schedulingOptions?.startToStartLagFrom ?? 'earlyStart',
      },
    },
    statistics: {
      totalTasks: tasks.length,
      leafTasks: leaves.length,
      summaryTasks: summaries.length,
      milestones: milestones.length,
      relations: s.sequences.length,
      resources: s.resources.length,
      assignments: s.assignments.length,
      criticalTasks: criticalCount,
      ...(criticalUnknown > 0 ? { criticalUnrecordedTasks: criticalUnknown } : {}),
      externalRelations: tasks.reduce((sum, t) => sum + (t.externalLinks?.length ?? 0), 0),
    },
    ...externalSourcesSummary(tasks),
    schedule: {
      scheduleStale: s.scheduleStale,
      projectEnd: s.cpmResult?.projectEnd ?? null,
      projectDuration: s.cpmResult?.projectDuration ?? null,
      hasResult: !!s.cpmResult && !s.cpmResult.error,
      ...(s.cpmResult?.error ? { error: s.cpmResult.error } : {}),
    },
    calendar: calendarSummary(s.calendar),
    calendarLibraryCount: s.calendars.length,
  };
}

function getProjectOverview(s: AppState) {
  const tasks = s.tasks;
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const outByPred = new Map<string, Sequence[]>();
  for (const seq of s.sequences) {
    const arr = outByPred.get(seq.predecessorId);
    if (arr) arr.push(seq);
    else outByPred.set(seq.predecessorId, [seq]);
  }
  const unrecordedOverview = unrecordedExportGate(s.recordedDates, s.datesAsRecorded);
  const critUnrecorded = unrecordedOverview
    ? (t: Task) => unrecordedOverview(t).includes('isCritical')
    : undefined;
  const ordered = flattenOrder(tasks);
  const depthById = new Map<string, number>();
  for (const t of ordered) {
    const parentDepth = t.parentId ? depthById.get(t.parentId) : undefined;
    depthById.set(t.id, parentDepth === undefined ? 1 : parentDepth + 1);
  }
  const rows = ordered.map((t) => {
    const rels = (outByPred.get(t.id) ?? []).map((seq) => relShort(taskById, seq));
    const row: Record<string, unknown> = {
      id: t.id,
      wbs: t.wbsCode,
      name: t.name,
      dur: nativeDuration(t),
      durUnit: taskDurationUnit(t),
      start: t.time.earlyStart,
      end: t.time.earlyFinish,
    };
    if (t.parentId) {
      row.depth = depthById.get(t.id) ?? 1;
      row.parent = taskById.get(t.parentId)?.wbsCode ?? t.parentId;
      row.parentId = t.parentId;
    }
    const p = pct(t.time.completion);
    if (p > 0) row.prog = p;
    if (critUnrecorded?.(t)) row.crit = null;
    else if (t.time.isCritical) row.crit = true;
    if (t.isMilestone) row.ms = true;
    if (rels.length > 0) row.rels = rels;
    return row;
  });
  return {
    projectName: s.project.name,
    taskCount: tasks.length,
    relationCount: s.sequences.length,
    scheduleStale: s.scheduleStale,
    tasks: rows,
  };
}

interface ListTasksArgs extends PageArgs {
  kritiek?: unknown;
  status?: unknown;
  van?: unknown;
  tot?: unknown;
  zonder_relaties?: unknown;
  externe_relaties?: unknown;
}

function listTasks(s: AppState, args: ListTasksArgs) {
  requireOnlyKeys(args, LIST_TASKS_KEYS, 'list_tasks');
  requireBool(args.kritiek, 'kritiek');
  requireBool(args.zonder_relaties, 'zonder_relaties');
  requireBool(args.externe_relaties, 'externe_relaties');
  if (args.status !== undefined && !TASK_STATUSES.includes(args.status as string)) {
    throw new McpStepError('VALIDATION',
      `\`status\` must be one of ${TASK_STATUSES.join(', ')} (case-sensitive), got '${String(args.status)}'.`);
  }
  requireIsoDate(args.van, 'van');
  requireIsoDate(args.tot, 'tot');
  requirePageArgs(args);

  let filtered = s.tasks;

  const critUnknown = unrecordedExportGate(s.recordedDates, s.datesAsRecorded);
  if (args.kritiek === true) filtered = filtered.filter((t) => t.time.isCritical && !critUnknown?.(t).includes('isCritical'));
  if (args.kritiek === false) filtered = filtered.filter((t) => !t.time.isCritical && !critUnknown?.(t).includes('isCritical'));
  if (typeof args.status === 'string') {
    const st = args.status;
    filtered = filtered.filter((t) => t.status === st);
  }
  if (typeof args.van === 'string' || typeof args.tot === 'string') {
    const van = typeof args.van === 'string' ? args.van : '0000-01-01';
    const tot = typeof args.tot === 'string' ? args.tot : '9999-12-31';
    filtered = filtered.filter((t) => shownSpanOverlapsDays(t, van, tot));
  }
  const byId = new Map(s.tasks.map((t) => [t.id, t] as const));
  const externalCount = (t: Task) => externalRelationCount(t, byId);
  if (typeof args.externe_relaties === 'boolean') {
    const want = args.externe_relaties;
    filtered = filtered.filter((t) => (externalCount(t) > 0) === want);
  }
  if (args.zonder_relaties === true) {
    const inSeq = idsInAnySequence(s.sequences);
    const parentOf = new Map(s.tasks.map((t) => [t.id, t.parentId]));
    filtered = filtered.filter((t) => {
      if (!isLeafTask(t) || inSeq.has(t.id) || externalCount(t) > 0) return false;
      for (const id of ancestorIds(t.id, (id) => parentOf.get(id))) {
        if (inSeq.has(id)) return false;
      }
      return true;
    });
  }

  const paged = paginate(filtered, args);
  const critUnrecorded = critUnknown ? (t: Task) => critUnknown(t).includes('isCritical') : undefined;
  const rows = paged.items.map((t) => {
    const row: Record<string, unknown> = {
      id: t.id,
      wbs: t.wbsCode,
      name: t.name,
      dur: nativeDuration(t),
      durUnit: taskDurationUnit(t),
      start: t.time.earlyStart,
      end: t.time.earlyFinish,
      status: t.status,
    };
    const p = pct(t.time.completion);
    if (p > 0) row.prog = p;
    if (critUnrecorded?.(t)) row.crit = null;
    else if (t.time.isCritical) row.crit = true;
    if (t.isMilestone) row.ms = true;
    if (isSummaryTask(t)) row.summary = true;
    const ext = externalCount(t);
    if (ext > 0) row.ext = ext;
    return row;
  });
  return {
    tasks: rows,
    total: paged.total,
    has_more: paged.has_more,
    next_offset: paged.next_offset,
  };
}

interface GetTaskArgs {
  taskId?: unknown;
}

function getTask(s: AppState, args: GetTaskArgs) {
  requireOnlyKeys(args, ['taskId'], 'get_task');
  if (typeof args.taskId !== 'string' || args.taskId === '') {
    throw new McpStepError('VALIDATION', 'get_task requires a `taskId` (string).');
  }
  const task = s.tasks.find((t) => t.id === args.taskId);
  if (!task) {
    throw new McpStepError('NOT_FOUND', `Unknown task id: ${args.taskId}`);
  }
  const taskById = new Map(s.tasks.map((t) => [t.id, t]));
  const resById = new Map(s.resources.map((r) => [r.id, r]));

  const assignments = s.assignments
    .filter((a) => a.taskId === task.id)
    .map((a) => ({
      assignmentId: a.id,
      resourceId: a.resourceId,
      resourceName: resById.get(a.resourceId)?.name ?? null,
      unitsPerDay: a.unitsPerDay,
      ...(a.plannedUnitsPerDay !== undefined ? { plannedUnitsPerDay: a.plannedUnitsPerDay } : {}),
      curve: a.curve ?? 'UNIFORM',
      ...(a.plannedWorkMinutes !== undefined ? { plannedWorkMinutes: a.plannedWorkMinutes } : {}),
      ...(a.actualWorkMinutes !== undefined ? { actualWorkMinutes: a.actualWorkMinutes } : {}),
      ...(a.remainingWorkMinutes !== undefined ? { remainingWorkMinutes: a.remainingWorkMinutes } : {}),
      ...(a.costAmount !== undefined ? { costAmount: a.costAmount } : {}),
    }));

  const predecessors = s.sequences
    .filter((seq) => seq.successorId === task.id)
    .map((seq) => ({
      seqId: seq.id,
      taskId: seq.predecessorId,
      wbs: wbsOf(taskById, seq.predecessorId),
      type: seqAbbrev(seq.type),
      lag: lagLabel(seq),
      ...(seq.p6StartAtPredecessorFinishBoundary !== undefined
        ? { p6StartAtPredecessorFinishBoundary: seq.p6StartAtPredecessorFinishBoundary }
        : {}),
    }));
  const successors = s.sequences
    .filter((seq) => seq.predecessorId === task.id)
    .map((seq) => ({
      seqId: seq.id,
      taskId: seq.successorId,
      wbs: wbsOf(taskById, seq.successorId),
      type: seqAbbrev(seq.type),
      lag: lagLabel(seq),
      ...(seq.p6StartAtPredecessorFinishBoundary !== undefined
        ? { p6StartAtPredecessorFinishBoundary: seq.p6StartAtPredecessorFinishBoundary }
        : {}),
    }));

  const effCal = resolveCalendar(task.calendarId, s.calendars, s.calendar);

  const tt = task.time;
  const unrecorded = unrecordedExportGate(s.recordedDates, s.datesAsRecorded)?.(task);
  return {
    id: task.id,
    wbs: task.wbsCode,
    name: task.name,
    description: task.description,
    taskType: task.taskType,
    ...(task.customTaskTypeId ? {
      customTaskType: {
        id: task.customTaskTypeId,
        name: s.customTaskTypes.find(type => type.id === task.customTaskTypeId)?.name ?? null,
      },
    } : {}),
    status: task.status,
    isMilestone: task.isMilestone,
    ...(task.milestoneKind ? { milestoneKind: task.milestoneKind } : {}),
    ...(task.isHammock ? { isHammock: true } : {}),
    ...(task.mandatory ? { mandatory: true } : {}),
    ...(task.manuallyScheduled ? { manuallyScheduled: true } : {}),
    ...(task.splitGaps && task.splitGaps.length > 0 ? { splitGaps: task.splitGaps } : {}),
    ...splitReadFields(task, s),
    ...(task.levelingDelayMinutes != null ? { levelingDelayMinutes: task.levelingDelayMinutes } : {}),
    ...(task.mspTaskType ? { mspTaskType: task.mspTaskType } : {}),
    ...(task.effortDriven ? { effortDriven: true } : {}),
    ...(task.timephasedContours && task.timephasedContours.length > 0 ? { timephasedContours: task.timephasedContours } : {}),
    ...(task.workRule ? { workRule: task.workRule } : {}),
    ...(task.p6DurationType !== undefined ? { p6DurationType: task.p6DurationType } : {}),
    ...(task.p6ActivityType !== undefined ? { p6ActivityType: task.p6ActivityType } : {}),
    ...(task.p6ProjectId !== undefined ? { p6ProjectId: task.p6ProjectId } : {}),
    ...(task.p6TaskId !== undefined ? { p6TaskId: task.p6TaskId } : {}),
    ...(task.p6ExplicitTargetWindow !== undefined ? { p6ExplicitTargetWindow: task.p6ExplicitTargetWindow } : {}),
    ...(task.p6CompletePctType !== undefined ? { p6CompletePctType: task.p6CompletePctType } : {}),
    ...(task.p6ExpectedFinish !== undefined ? { p6ExpectedFinish: task.p6ExpectedFinish } : {}),
    ...(task.p6SuspendResume !== undefined ? { p6SuspendResume: task.p6SuspendResume } : {}),
    parentId: task.parentId,
    childIds: task.childIds,
    duration: nativeDuration(task),
    durationUnit: taskDurationUnit(task),
    durationType: tt.durationType,
    schedule: {
      earlyStart: unrecorded?.includes('earlyStart') ? null : tt.earlyStart,
      earlyFinish: unrecorded?.includes('earlyFinish') ? null : tt.earlyFinish,
      lateStart: unrecorded?.includes('lateStart') ? null : tt.lateStart,
      lateFinish: unrecorded?.includes('lateFinish') ? null : tt.lateFinish,
      totalFloat: unrecorded?.includes('totalFloat') ? null : tt.totalFloat,
      freeFloat: unrecorded?.includes('freeFloat') ? null : tt.freeFloat,
      isCritical: unrecorded?.includes('isCritical') ? null : tt.isCritical,
      ...(unrecorded && unrecorded.length > 0 ? {
        datesAsRecordedUnrecordedFields: unrecorded,
      } : {}),
    },
    progress: {
      completion: pct(tt.completion),
      ...(tt.actualStart ? { actualStart: tt.actualStart } : {}),
      ...(tt.actualFinish ? { actualFinish: tt.actualFinish } : {}),
      ...(tt.completion >= 1 && tt.actualFinish && tt.earlyFinish && tt.earlyFinish !== tt.actualFinish
        ? {
            actualFinishAdjusted: {
              actualFinish: tt.actualFinish,
              earlyFinish: tt.earlyFinish,
              reason:
                `The \`actualFinish\` falls outside the working time of the calendar "${effCal.name}" ` +
                '(weekend, holiday or construction holiday). The calculated finish is therefore the nearest ' +
                'working moment on or before the fact; the actual itself stays stored unchanged. If you want ' +
                'the calculation to follow the fact literally, make that period workable in the calendar ' +
                '(planner_update_calendar).',
            },
          }
        : {}),
    },
    ...(task.constraint ? { constraint: task.constraint } : {}),
    ...(task.constraint2 ? { constraint2: task.constraint2 } : {}),
    ...(task.deadline ? { deadline: task.deadline } : {}),
    calendar: {
      effectiveId: effCal.id,
      effectiveName: effCal.name,
      isProjectDefault: !task.calendarId || task.calendarId === s.calendar.id,
    },
    assignments,
    predecessors,
    successors,
    externalLinks: (task.externalLinks ?? []).map(externalLinkView),
    ...(() => {
      const inherited = inheritedExternalLinkViews(task, taskById);
      return inherited.length > 0 ? { inheritedExternalLinks: inherited } : {};
    })(),
    ...elementLinkFields(s, task.id),
  };
}

function elementLinkFields(s: AppState, taskId: string) {
  const links = taskElementLinks(s, taskId);
  if (!links?.length) return {};
  const shown = s.ifcxReferences ? links.map(({ target, found }) => ({ target, found })) : links;
  return { elementLinks: { ...elementLinkCounts(links), links: shown } };
}

function getCriticalPath(s: AppState, args: PageArgs) {
  requirePageArgs(args);
  const cpm = s.cpmResult;
  if (!cpm || cpm.error) {
    return {
      scheduleStale: s.scheduleStale,
      hasResult: false,
      ...(cpm?.error ? { error: cpm.error } : {}),
      note: 'No (valid) schedule result. If `error` is set, resolve that first (for example break the ' +
        'circular dependency); every mutating tool that changes something recalculates the schedule at the ' +
        'end.',
      criticalTasks: [],
      drivingRelations: null,
    };
  }
  const taskById = new Map(s.tasks.map((t) => [t.id, t]));
  const critSet = new Set(cpm.criticalPath);

  const unrecordedOf = unrecordedExportGate(s.recordedDates, s.datesAsRecorded);
  const criticalTasks = cpm.criticalPath.map((id) => {
    const t = taskById.get(id);
    const r = cpm.tasks.get(id);
    const unrecorded = t ? unrecordedOf?.(t) : undefined;
    return {
      id,
      wbs: t?.wbsCode ?? id,
      name: t?.name ?? '',
      start: r?.earlyStart ?? '',
      end: r?.earlyFinish ?? '',
      totalFloat: unrecorded?.includes('totalFloat') ? null : (r?.totalFloat ?? 0),
    };
  });
  const page = optionalPage(criticalTasks, args);
  const pageIds = page ? new Set(page.items.map((t) => t.id)) : null;

  const seqById = new Map(s.sequences.map((seq) => [seq.id, seq]));
  const drivingIds = knownDrivingSequenceIds(cpm);
  const drivingRelations = drivingIds?.map((id) => seqById.get(id))
    .filter((seq): seq is Sequence => !!seq && critSet.has(seq.predecessorId) && critSet.has(seq.successorId))
    .filter((seq) => pageIds === null || pageIds.has(seq.successorId))
    .map((seq) => ({
      seqId: seq.id,
      predId: seq.predecessorId,
      predWbs: wbsOf(taskById, seq.predecessorId),
      succId: seq.successorId,
      succWbs: wbsOf(taskById, seq.successorId),
      type: seqAbbrev(seq.type),
      lag: lagLabel(seq),
    })) ?? null;

  const fp = s.project.schedulingOptions?.floatPaths;
  const parallelAvailable = fp?.enabled === true && fp.method === 'FREE_FLOAT';
  const base = {
    scheduleStale: s.scheduleStale,
    hasResult: true,
    projectEnd: cpm.projectEnd,
    criticalTasks: page ? page.items : criticalTasks,
    ...(page ? pageFields(page) : {}),
    drivingRelations,
    ...(drivingRelations === null ? {
      note: 'Driving relationships are unknown in Dates as recorded mode. Recalculate explicitly to determine them; ' +
        'null does not mean that no relationships are driving.',
    } : {}),
    pathsMode: parallelAvailable ? ('parallel' as const) : ('merged' as const),
  };
  if (parallelAvailable) {
    return {
      ...base,
      criticalPaths: cpm.criticalPaths.map((chain) => chain.map((id) => wbsOf(taskById, id))),
      criticalPathIds: cpm.criticalPaths,
    };
  }
  return base;
}

function listResources(s: AppState, args: PageArgs) {
  requireOnlyKeys(args, PAGE_KEYS, 'list_resources');
  requirePageArgs(args);
  const costIds = new Set(s.resources.filter((r) => r.type === 'COST').map((r) => r.id));
  const costTotals = resourceCostTotals(s.resources, s.assignments, undefined, s.tasks);
  const byRes = new Map<string, { assignments: number; tasks: Set<string>; totalUnits: number }>();
  for (const a of s.assignments) {
    let e = byRes.get(a.resourceId);
    if (!e) { e = { assignments: 0, tasks: new Set(), totalUnits: 0 }; byRes.set(a.resourceId, e); }
    e.assignments += 1;
    e.tasks.add(a.taskId);
    if (!costIds.has(a.resourceId)) e.totalUnits += a.unitsPerDay;
  }
  const paged = paginate(s.resources, args);
  const rows = paged.items.map((r) => {
    const e = byRes.get(r.id);
    const row: Record<string, unknown> = {
      id: r.id,
      name: r.name,
      type: r.type,
      maxUnits: r.maxUnits,
      assignmentCount: e ? e.assignments : 0,
      assignedTaskCount: e ? e.tasks.size : 0,
      totalUnitsPerDay: e ? Math.round(e.totalUnits * 100) / 100 : 0,
    };
    if (r.type === 'COST') row.totalCostAmount = Math.round((costTotals[r.id] ?? 0) * 100) / 100;
    if (typeof r.costPerHour === 'number') row.costPerHour = r.costPerHour;
    if (r.unitOfMeasure) row.unitOfMeasure = r.unitOfMeasure;
    if (r.calendarId) row.calendarId = r.calendarId;
    if (r.description) row.description = r.description;
    if (r.parentId) row.parentId = r.parentId;
    if (r.availabilitySteps && r.availabilitySteps.length > 0) row.availabilitySteps = r.availabilitySteps;
    if (r.libraryOrigin) {
      const st = s.onOpenStatusForResource(r.id);
      row.library = {
        company: s.companies.find((c) => c.id === r.libraryOrigin!.companyId)?.name ?? null,
        status: st,
        lockedFields: isResourceFieldLocked(st) ? [...RESOURCE_DIFF_FIELDS] : [],
      };
    }
    return row;
  });
  return {
    resources: rows,
    total: paged.total,
    has_more: paged.has_more,
    next_offset: paged.next_offset,
  };
}

const MAX_HISTOGRAM_BUCKETS = 10_000;

interface HistogramArgs {
  resourceIds?: unknown;
  van?: unknown;
  tot?: unknown;
  bucket?: unknown;
}

function getResourceHistogram(ctx: McpContext, args: HistogramArgs, freshen: () => ReadFreshResult) {
  requireOnlyKeys(args, HISTOGRAM_KEYS, 'get_resource_histogram');
  if (args.bucket !== undefined && args.bucket !== 'dag' && args.bucket !== 'week' && args.bucket !== 'maand') {
    throw new McpStepError('VALIDATION',
      `\`bucket\` must be 'dag', 'week' or 'maand' (Dutch values for day, week, month), got '${String(args.bucket)}'.`);
  }
  requireIsoDate(args.van, 'van');
  requireIsoDate(args.tot, 'tot');
  let resourceIds: string[] | undefined;
  if (args.resourceIds !== undefined) {
    if (!Array.isArray(args.resourceIds)) {
      throw new McpStepError('VALIDATION', '`resourceIds` must be an array of resource id strings.');
    }
    if (args.resourceIds.some((x) => typeof x !== 'string' || x === '')) {
      throw new McpStepError('VALIDATION', '`resourceIds` may only contain non-empty resource id strings.');
    }
    const known = new Set(ctx.app.store.getState().resources.map((r) => r.id));
    const unknown = (args.resourceIds as string[]).filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new McpStepError('VALIDATION',
        `unknown resource id(s): ${unknown.join(', ')} — get valid ids with planner_list_resources.`);
    }
    const costIds = new Set(ctx.app.store.getState().resources.filter((r) => r.type === 'COST').map((r) => r.id));
    const cost = (args.resourceIds as string[]).filter((id) => costIds.has(id));
    if (cost.length > 0) {
      throw new McpStepError('VALIDATION',
        `resource(s) ${cost.join(', ')} are COST resources: a fixed amount per assignment, no load and no ` +
        'histogram. Leave them out of `resourceIds`.');
    }
    resourceIds = args.resourceIds as string[];
  }

  const fresh = freshen();
  const s = ctx.app.store.getState();

  const bucket: 'dag' | 'week' | 'maand' = args.bucket === 'dag' ? 'dag' : args.bucket === 'maand' ? 'maand' : 'week';
  const from = typeof args.van === 'string' ? args.van : undefined;
  const to = typeof args.tot === 'string' ? args.tot : undefined;

  const resNameById = new Map(s.resources.map((r) => [r.id, r.name]));
  const freshMeta = {
    recomputed: fresh.recomputed,
    ...(fresh.error ? { scheduleError: fresh.error } : {}),
    ...(fresh.recomputed
      ? { warning: 'The schedule was out of date; the histogram was freshly recalculated before this report.' }
      : {}),
  };

  const scoped = (resourceIds && resourceIds.length > 0) || from !== undefined || to !== undefined;

  if (!scoped) {
    const dayReport = computeHistogramReport({
      tasks: s.tasks,
      sequences: s.sequences,
      assignments: s.assignments,
      resources: s.resources,
      calendar: s.calendar,
      calendars: s.calendars,
      cpmResult: s.cpmResult,
      bucket: 'dag',
      schedulingOptions: effectiveSchedulingOptions(s.project), statusDate: s.project.statusDate,
    });
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const resources = dayReport.resources.map((r) => {
      let peakLoad = 0;
      let peakDate: string | null = null;
      let loadSum = 0;
      let capacitySum = 0;
      let overallocatedDayCount = 0;
      let spanStart: string | null = null;
      let spanEnd: string | null = null;
      for (const b of r.buckets) {
        if (b.peakDayLoad > peakLoad) { peakLoad = b.peakDayLoad; peakDate = b.start; }
        loadSum += b.load;
        capacitySum += b.capacity;
        overallocatedDayCount += b.overallocatedDays.length;
        if (b.load > 0) {
          if (spanStart === null) spanStart = b.start;
          spanEnd = b.end;
        }
      }
      return {
        resourceId: r.resourceId,
        resourceName: resNameById.get(r.resourceId) ?? null,
        peakLoad: round2(peakLoad),
        peakDate,
        overallocatedDayCount,
        loadSum: round2(loadSum),
        capacitySum: round2(capacitySum),
        spanStart,
        spanEnd,
      };
    });
    return {
      mode: 'aggregate' as const,
      detailAvailable: true,
      hint: 'Aggregate per resource (peaks visible via peakLoad/overallocatedDayCount). Pass `resourceIds` and/or a window (`van`/`tot`) for full bucket detail.',
      ...freshMeta,
      resources,
    };
  }

  const bucketCount = histogramWindows(s.tasks, from, to, bucket).length
    * (resourceIds && resourceIds.length > 0 ? resourceIds.length : s.resources.length);
  if (bucketCount > MAX_HISTOGRAM_BUCKETS) {
    throw new McpStepError('VALIDATION',
      `this histogram would produce ${bucketCount} buckets (limit ${MAX_HISTOGRAM_BUCKETS}); choose a ` +
      'smaller window (`van`/`tot`), fewer `resourceIds` or a coarser `bucket` (\'week\'/\'maand\'), or ' +
      'leave everything out for the aggregate.');
  }
  const report = computeHistogramReport({
    tasks: s.tasks,
    sequences: s.sequences,
    assignments: s.assignments,
    resources: s.resources,
    calendar: s.calendar,
    calendars: s.calendars,
    cpmResult: s.cpmResult,
    resourceIds,
    from,
    to,
    bucket,
    schedulingOptions: effectiveSchedulingOptions(s.project), statusDate: s.project.statusDate,
  });
  const resources = report.resources.map((r) => ({
    resourceId: r.resourceId,
    resourceName: resNameById.get(r.resourceId) ?? null,
    buckets: r.buckets,
  }));
  return {
    mode: 'detail' as const,
    bucket,
    ...freshMeta,
    resources,
  };
}

function getCalendars(s: AppState) {
  const byId = new Map<string, WorkCalendar>();
  byId.set(s.calendar.id, s.calendar);
  for (const c of s.calendars) if (!byId.has(c.id)) byId.set(c.id, c);

  const projectDefaultId = s.calendar.id;
  const list = [...byId.values()].map((cal) => {
    const isDefault = cal.id === projectDefaultId;
    const usedByTasks = s.tasks.filter((t) =>
      isDefault ? (!t.calendarId || t.calendarId === cal.id) : t.calendarId === cal.id,
    ).length;
    const usedByResources = s.resources.filter((r) =>
      isDefault ? (!r.calendarId || r.calendarId === cal.id) : r.calendarId === cal.id,
    ).length;
    return {
      ...cal,
      isProjectDefault: isDefault,
      usedByTasks,
      usedByResources,
    };
  });
  return { calendars: list, count: list.length, projectDefaultId };
}

function compareBaseline(s: AppState, args: PageArgs) {
  const baseline = activeBaseline(s);
  if (!baseline) {
    throw new McpStepError('VALIDATION',
      'No active baseline. Save one with planner_save_baseline, or choose an existing one with ' +
      'planner_activate_baseline (planner_list_baselines shows which exist).');
  }
  const cal = new CalendarEngine(s.calendar);
  const currentEnd = s.cpmResult?.projectEnd || undefined;
  const variance = computeVariance(s.tasks, baseline, cal, currentEnd);
  const deviations = variance.rows.filter((r) => r.status === 'new' || r.status === 'dropped' || !!r.deltaStart || !!r.deltaFinish);
  const page = optionalPage(deviations, args);
  return {
    baselineId: baseline.id,
    baselineName: baseline.name,
    baselineCreatedAt: baseline.createdAt,
    scheduleStale: s.scheduleStale,
    projectEndDelta: variance.projectEndDelta ?? null,
    deviationCount: deviations.length,
    deviations: (page ? page.items : deviations).map(compactVarianceRow),
    ...(page ? pageFields(page) : {}),
  };
}

function compactVarianceRow(r: VarianceRow) {
  const row: Record<string, unknown> = {
    taskId: r.taskId,
    wbs: r.wbs,
    name: r.name,
    status: r.status,
  };
  if (r.baselineStart !== undefined) row.baselineStart = r.baselineStart;
  if (r.baselineFinish !== undefined) row.baselineFinish = r.baselineFinish;
  if (r.currentStart !== undefined) row.currentStart = r.currentStart;
  if (r.currentFinish !== undefined) row.currentFinish = r.currentFinish;
  if (r.deltaStart !== undefined) row.deltaStart = r.deltaStart;
  if (r.deltaFinish !== undefined) row.deltaFinish = r.deltaFinish;
  return row;
}

function analyzeDelay(s: AppState, args: PageArgs) {
  const baseline = activeBaseline(s);
  if (!baseline) {
    throw new McpStepError('VALIDATION',
      'No active baseline. planner_analyze_delay requires a baseline from before the delay: activate one ' +
      'with planner_activate_baseline (planner_list_baselines shows which exist), or record one now with ' +
      'planner_save_baseline — that one then only measures from now on.');
  }
  const cpm = s.cpmResult;
  const cal = new CalendarEngine(s.calendar);
  const currentEnd = cpm?.projectEnd || undefined;
  const variance = computeVariance(s.tasks, baseline, cal, currentEnd);

  const critSet = new Set(cpm?.criticalPath ?? []);
  const shifters = variance.rows
    .filter((r) => r.status !== 'onSchedule' && critSet.has(r.taskId))
    .map((r) => ({
      taskId: r.taskId,
      wbs: r.wbs,
      name: r.name,
      status: r.status,
      deltaFinish: r.deltaFinish ?? null,
      deltaStart: r.deltaStart ?? null,
      baselineFinish: r.baselineFinish ?? null,
      currentFinish: r.currentFinish ?? null,
    }));

  const hasDelta = variance.projectEndDelta !== undefined;
  const page = optionalPage(shifters, args);
  return {
    baselineId: baseline.id,
    baselineName: baseline.name,
    scheduleStale: s.scheduleStale,
    projectEndDeltaAvailable: hasDelta,
    projectEndDelta: hasDelta ? variance.projectEndDelta : null,
    ...(hasDelta
      ? {}
      : { note: 'The baseline has no calculated project end — the delivery impact is unknown (not 0). Save a new ' +
          'baseline (planner_save_baseline recalculates the schedule first) to measure this.' }),
    criticalShifterCount: shifters.length,
    criticalShifters: page ? page.items : shifters,
    ...(page ? pageFields(page) : {}),
  };
}

const FRESH = { freshSchedule: true } as const;

const NO_ARGS_SCHEMA = { type: 'object', properties: {}, additionalProperties: false } as const;

const OPTIONAL_PAGE_SCHEMA = {
  type: 'object',
  properties: {
    limit: { type: 'number' },
    offset: { type: 'number' },
  },
  additionalProperties: false,
} as const;

const FLOAT_UNIT_NOTE = 'Float is in working days of the task calendar, also on hour tasks (ELAPSEDTIME: calendar days).';

const optionalPageNote = (list: string): string =>
  ` Pages \`${list}\`: integer \`limit\` 1–1000 (default 50), \`offset\` ≥ 0; omit both for all.`;

export const readTools: McpToolDef[] = [
  {
    name: 'planner_get_project_info',
    description:
      'Project metadata, counts (`criticalTasks`: leaf tasks), calendars, status date, `schedule.projectEnd`/' +
      '`projectDuration`. Reads of dates, float, critical path or load refresh a stale schedule first (no undo ' +
      'step; `scheduleRecalculated: true`). `statusDate` is the DATA DATE: it can push unstarted work forward ' +
      'except work that stays pinned by MSO/MFO with `constraint.hard: true`. It can move the project end even ' +
      'without progress; use it for progress. Imported `schedulingOptions.leveling` is inactive. `statistics.externalRelations` ' +
      'counts links to tasks in other project files; `externalSources`: links and missing source tasks per source project.',
    kind: 'read',
    batchable: true,
    inputSchema: NO_ARGS_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, [], 'get_project_info'); return getProjectInfo(s); }, FRESH),
  },
  {
    name: 'planner_get_project_overview',
    description:
      'Whole WBS tree with every relationship, in one call. Use ' +
      '`id` in mutating tools and `parentId` (not `parent`) for the tree. In "→2.3 FS+2d #seq-7", `seq-7` is ' +
      'the seqId for planner_update_dependencies/planner_remove_dependencies. Large; planner_list_tasks pages.',
    kind: 'read',
    batchable: true,
    inputSchema: NO_ARGS_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, [], 'get_project_overview'); return getProjectOverview(s); }, FRESH),
  },
  {
    name: 'planner_list_tasks',
    description:
      'Paged task list (integer `limit` 1–1000, default 50; integer `offset` ≥ 0); filters combine with AND: `kritiek` (critical; ' +
      'summary tasks count too, marked `summary: true`), `status`, `van`/`tot` (ISO dates; tasks overlapping ' +
      'the window, both inclusive), `zonder_relaties` (leaf tasks without relationships, also none on an ' +
      'ancestor; external ones count), `externe_relaties` (true: tasks with a link to another project file, own ' +
      'or on a summary task above, count in `ext`; false: tasks without).',
    kind: 'read',
    batchable: true,
    inputSchema: {
      type: 'object',
      properties: {
        kritiek: { type: 'boolean' },
        status: { type: 'string', enum: ['NOT_STARTED', 'STARTED', 'COMPLETED'] },
        van: { type: 'string' },
        tot: { type: 'string' },
        zonder_relaties: { type: 'boolean' },
        externe_relaties: { type: 'boolean' },
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
      additionalProperties: false,
    },
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => listTasks(s, (args ?? {}) as ListTasksArgs), FRESH),
  },
  {
    name: 'planner_get_task',
    description:
      'One task in full: early/late dates, total and free float, assignments, relationships. ' + FLOAT_UNIT_NOTE +
      ' `externalLinks`: links to a task in another project file, with the frozen `anchorDate`; ' +
      '`sourceMissing: true` = source task not found, the link keeps its anchor. Refresh with ' +
      'planner_refresh_external_links. A link on a summary task (phase) applies to every task in it ' +
      '(`inheritedExternalLinks`, with `fromTaskId`). `calendar.effectiveId` is written as `calendarId` (unless ' +
      '`calendar.isProjectDefault`). `elementLinks` (only for a schedule linked to a building model, read-only): ' +
      '`elements` = building elements linked to the task, `notFound` = how many of them are not in the file, `links` = ' +
      'each link with `target` (GlobalId, `#<id>` when not found, or the path in an IFCX schedule), `found` and, only for IFC, ' +
      '`direction` (`input` from IfcRelAssignsToProcess, `output` from IfcRelAssignsToProduct). Not errors: NEGATIVE `totalFloat` puts late dates before early ones; a ' +
      'completed task with `actualFinish` in non-working time ends on the previous working day ' +
      '(`progress.actualFinishAdjusted`).',
    kind: 'read',
    batchable: true,
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => getTask(s, (args ?? {}) as GetTaskArgs), FRESH),
  },
  {
    name: 'planner_get_critical_path',
    description:
      'Critical tasks in topological order with total float, and the driving relationships between them ' +
      '(`drivingRelations`: null = unknown, [] = none). ' + FLOAT_UNIT_NOTE + optionalPageNote('criticalTasks'),
    kind: 'read',
    batchable: true,
    inputSchema: OPTIONAL_PAGE_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, PAGE_KEYS, 'get_critical_path'); return getCriticalPath(s, (args ?? {}) as PageArgs); }, FRESH),
  },
  {
    name: 'planner_list_resources',
    description:
      'Resources with capacity and an assignment summary, paged like planner_list_tasks; field names as in ' +
      'planner_manage_resources. A COST resource has no units; it gets `totalCostAmount` (sum of its ' +
      '`costAmount`; summary tasks do not count).',
    kind: 'read',
    batchable: true,
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
      additionalProperties: false,
    },
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => listResources(s, (args ?? {}) as PageArgs)),
  },
  {
    name: 'planner_get_resource_histogram',
    description:
      'Resource load against capacity; COST resources have no load (a COST id is refused). Without `resourceIds` and `van`/`tot` (ISO dates) a summary per ' +
      'resource (`peakLoad`, `overallocatedDayCount`); with either, buckets per period (`load` = sum over the ' +
      'bucket). Week buckets snap to whole ISO weeks (Mon–Sun), so days outside [van, tot] can count.',
    kind: 'read',
    batchable: true,
    inputSchema: {
      type: 'object',
      properties: {
        resourceIds: { type: 'array', items: { type: 'string' } },
        van: { type: 'string' },
        tot: { type: 'string' },
        bucket: { type: 'string', enum: ['dag', 'week', 'maand'], description: 'Day, week (default) or month.' },
      },
      additionalProperties: false,
    },
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (_s, freshen) => getResourceHistogram(ctx, (args ?? {}) as HistogramArgs, freshen)),
  },
  {
    name: 'planner_get_calendars',
    description:
      'Complete calendars; pass an object unchanged to planner_update_calendar (`create: true` in another ' +
      'document). Edit the project calendar at id `projectDefaultId`; changing the default requires the app.',
    kind: 'read',
    batchable: true,
    inputSchema: NO_ARGS_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, [], 'get_calendars'); return getCalendars(s); }),
  },
  {
    name: 'planner_compare_baseline',
    description:
      'Tasks whose start or finish deviates from the ACTIVE baseline (refused without one), plus `new`/`dropped` ' +
      'tasks and `projectEndDelta`. `status` follows the finish (`late`/`early`/`onSchedule`), so a task that only ' +
      'starts later is listed as `onSchedule` with its `deltaStart`. Deltas are working days with one decimal (working minutes on the CURRENT project ' +
      'calendar divided by its workday, later is positive; under 0.05 d counts as on schedule): after a ' +
      'calendar change trust the direction, not the size.' + optionalPageNote('deviations'),
    kind: 'read',
    batchable: true,
    inputSchema: OPTIONAL_PAGE_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, PAGE_KEYS, 'compare_baseline'); return compareBaseline(s, (args ?? {}) as PageArgs); }, FRESH),
  },
  {
    name: 'planner_analyze_delay',
    description:
      'Delay against the ACTIVE baseline (refused without one). The delivery impact is `projectEndDelta` ' +
      '(working days with one decimal; `projectEndDeltaAvailable: false` = unknown, not 0); NEVER add up the deltas of ' +
      '`criticalShifters` (that double-counts a cascade).' + optionalPageNote('criticalShifters'),
    kind: 'read',
    batchable: true,
    inputSchema: OPTIONAL_PAGE_SCHEMA,
    annotations: READ_ANNOTATIONS,
    handler: (args, ctx) => runReadTool(ctx, (s) => { requireOnlyKeys(args, PAGE_KEYS, 'analyze_delay'); return analyzeDelay(s, (args ?? {}) as PageArgs); }, FRESH),
  },
];
