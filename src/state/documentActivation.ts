import { syncCompanyStyle } from './projectCompanyBinding';
import { markDocumentEdited } from './documentEdited';
import { normalizeRecordedTimes } from './minuteModelTransition';
import { computeReliableResourceLoad, type ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import {
  applyRecordedTimesToTasks,
  captureRecordedDates,
  shiftedTaskIds,
  type RecordedDatesState,
  type RecordedTime,
} from '@/engine/scheduler/recordedDates';
import { computeViewRows, type ViewContext, type ViewRow, type ViewRowOpts } from '@/engine/view/visibleRows';
import { getNoneLabelValue, getResourceTypeLabelsValue, getTaskTypeSort } from '@/utils/noneLabel';
import type { Company, CompanyPool } from '@/types/library';
import type { ImportResult } from '@/services/importTypes';
import type { Task } from '@/types/task';
import {
  applyCalendarUpdate,
  applyResourceUpdate,
  classifyCalendarOnOpen,
  classifyResourceOnOpen,
} from '@/services/library';
import { markScheduleStale } from './transaction';
import { applyDerivedResults, frozenViewRows } from './viewRows';
import type { UIState } from './slices/types';
import type { DocumentPayload } from './documentContract';
import { isFreshImportOrigin } from './documentContract';
import { promoteProjectCalendarToLibrary, syncProjectCalendar } from './syncProjectCalendar';
import {
  NO_CALENDAR_LIBRARY_SETTLE, settleCalendarLibraryChangeOnPayload, type CalendarLibrarySettle,
} from './calendarTasks';

type LibraryBoundaryMode = 'silent-switch' | 'open-boundary';

interface BehindRefreshMaterialization {
  payload: DocumentPayload;
  calendarsChanged: number;
  resourcesChanged: number;
  workRuleSettle: CalendarLibrarySettle;
  invalidateRedoScope: boolean;
}

interface LibraryBoundarySignals {
  refreshed: number;
  deviated: number;
  removed: number;
  showLibraryLinkDialog: boolean;
  libraryRefreshNotice: number | null;
}

export interface DocumentActivationMaterialization {
  payload: DocumentPayload;
  viewRows: readonly ViewRow[];
  resourceLoadResult: ResourceLoadResult | null;
  signals: LibraryBoundarySignals;
  workRuleSettle: CalendarLibrarySettle;
  invalidateRedoScope: boolean;
}

interface ActivationResultsState {
  viewRows: ViewRow[];
  resourceLoadResult: ResourceLoadResult | null;
  ui: Pick<UIState, 'showLibraryLinkDialog' | 'libraryRefreshNotice'>;
}

export function applyActivationSignals(
  s: Pick<ActivationResultsState, 'ui'>,
  signals: Pick<LibraryBoundarySignals, 'showLibraryLinkDialog' | 'libraryRefreshNotice'>,
): void {
  s.ui.showLibraryLinkDialog = signals.showLibraryLinkDialog;
  s.ui.libraryRefreshNotice = signals.libraryRefreshNotice;
}

export function applyActivationResults(s: ActivationResultsState, activation: DocumentActivationMaterialization): void {
  applyDerivedResults(s, activation, { copyViewRows: false });
  applyActivationSignals(s, activation.signals);
}

export function clearLibraryBoundarySignals(s: Pick<ActivationResultsState, 'ui'>): void {
  s.ui.showLibraryLinkDialog = false;
  s.ui.libraryRefreshNotice = null;
}


function activationPayload(payload: Readonly<DocumentPayload>): DocumentPayload {
  return {
    ...payload,
    calendars: [...payload.calendars],
    resources: [...payload.resources],
  };
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function keepUnchangedIdentity(payload: DocumentPayload, input: Readonly<DocumentPayload>): DocumentPayload {
  if (payload.calendars !== input.calendars && sameItems(payload.calendars, input.calendars)) payload.calendars = input.calendars;
  if (payload.resources !== input.resources && sameItems(payload.resources, input.resources)) payload.resources = input.resources;
  return payload;
}

function localPool(
  payload: Readonly<DocumentPayload>,
  companies: readonly Company[],
  pools: Readonly<Record<string, CompanyPool>>,
): CompanyPool | null {
  const companyId = payload.project.companyId;
  if (!companyId || !companies.some(company => company.id === companyId)) return null;
  return pools[companyId] ?? null;
}

export function materializeBehindOnlyRefresh(input: {
  companyMode?: boolean;
  payload: Readonly<DocumentPayload>;
  companies: readonly Company[];
  pools: Readonly<Record<string, CompanyPool>>;
}): BehindRefreshMaterialization {
  const payload = activationPayload(input.payload);
  promoteProjectCalendarToLibrary(payload);
  syncProjectCalendar(payload);
  const pool = localPool(payload, input.companies, input.pools);
  if (!pool) {
    return {
      payload: keepUnchangedIdentity(payload, input.payload),
      calendarsChanged: 0, resourcesChanged: 0, workRuleSettle: NO_CALENDAR_LIBRARY_SETTLE, invalidateRedoScope: false,
    };
  }

  const company=input.companies.find(c=>c.id===pool.companyId);
  if (input.companyMode && company?.style) syncCompanyStyle(payload, company);
  let resourcesChanged = 0;
  const resources = payload.resources.map(resource => {
    if (resource.libraryOrigin?.companyId !== pool.companyId) return resource;
    const source=input.companyMode?pool.resources.find(r=>r.id===resource.libraryOrigin?.libraryItemId):undefined;
    const status = classifyResourceOnOpen(resource, pool);
    if (status !== 'behind') {
      if (!source || source.color === resource.color) return resource;
      resourcesChanged++;
      return {...resource, color:source.color};
    }
    resourcesChanged++;
    const next=applyResourceUpdate(resource, pool, payload.assignments);
    if(source)next.color=source.color;
    return next;
  });
  if (resourcesChanged > 0) payload.resources = resources;

  let calendarsChanged = 0;
  let workRuleSettle = NO_CALENDAR_LIBRARY_SETTLE;
  const calendars = payload.calendars.map(calendar => {
    if (calendar.libraryOrigin?.companyId !== pool.companyId) return calendar;
    if (classifyCalendarOnOpen(calendar, pool) !== 'behind') return calendar;
    const updated = applyCalendarUpdate(calendar, pool);
    if (updated === calendar) return calendar;
    calendarsChanged++;
    return updated;
  });
  if (calendarsChanged > 0) {
    const previous = { calendars: payload.calendars, calendar: payload.calendar, project: payload.project, resources: payload.resources };
    payload.calendars = calendars;
    syncProjectCalendar(payload);
    workRuleSettle = settleCalendarLibraryChangeOnPayload(payload, previous);
    markScheduleStale(payload);
    payload.recordedDates = recountShiftedAfterLibraryRefresh(payload);
  }

  if (input.companyMode && (resourcesChanged || calendarsChanged)) markDocumentEdited(payload);
  return {
    payload: keepUnchangedIdentity(payload, input.payload),
    calendarsChanged,
    resourcesChanged,
    workRuleSettle,
    invalidateRedoScope: calendarsChanged + resourcesChanged > 0 || (input.companyMode === true && payload.project !== input.payload.project),
  };
}

export function recountShiftedAfterLibraryRefresh(
  doc: Readonly<Pick<DocumentPayload, 'project' | 'tasks' | 'sequences' | 'calendar' | 'calendars' | 'recordedDates'>>,
): RecordedDatesState | null {
  const recorded = doc.recordedDates;
  if (!recorded) return null;
  const tasks = cloneTasksForSolve(doc.tasks);
  const result = solveProject(solveInputFor(doc.project, tasks, doc.sequences, doc.calendar, doc.calendars));
  const next: RecordedDatesState = { ...recorded };
  if (result.error) {
    delete next.shifted;
    delete next.shiftedTaskIds;
  } else {
    const ids = shiftedTaskIds(tasks, recorded.times);
    next.shifted = ids.length;
    next.shiftedTaskIds = ids;
  }
  return next;
}

function countOpenBoundarySignals(
  payload: Readonly<DocumentPayload>,
  pool: CompanyPool | null,
): { deviated: number; removed: number } {
  if (!pool) return { deviated: 0, removed: 0 };
  let deviated = 0;
  let removed = 0;
  for (const resource of payload.resources) {
    if (resource.libraryOrigin?.companyId !== pool.companyId) continue;
    const status = classifyResourceOnOpen(resource, pool);
    if (status === 'deviated') deviated++;
    else if (status === 'removed') removed++;
  }
  for (const calendar of payload.calendars) {
    if (calendar.libraryOrigin?.companyId !== pool.companyId) continue;
    const status = classifyCalendarOnOpen(calendar, pool);
    if (status === 'deviated') deviated++;
    else if (status === 'removed') removed++;
  }
  return { deviated, removed };
}

function derivePayloadViewRows(payload: Readonly<DocumentPayload>): ViewRow[] {
  const opts: ViewRowOpts = {
    filter: payload.view.filter ?? null,
    group: payload.view.group ?? [],
    sort: payload.view.sort ?? [],
    collapsedTaskIds: new Set(payload.collapsedTaskIds),
    collapsedGroupKeys: new Set(payload.view.collapsedGroupKeys ?? []),
  };
  const ctx: ViewContext = {
    activityCodeTypes: payload.activityCodeTypes,
    customTaskTypes: payload.customTaskTypes,
    customFieldDefs: payload.customFieldDefs,
    resources: payload.resources,
    assignments: payload.assignments,
    noneLabel: getNoneLabelValue(),
    resourceTypeLabels: getResourceTypeLabelsValue(),
    ...getTaskTypeSort(),
  };
  return computeViewRows(payload.tasks, opts, ctx);
}

export function materializeLibraryBoundary(input: {
  companyMode?: boolean;
  payload: Readonly<DocumentPayload>;
  companies: readonly Company[];
  pools: Readonly<Record<string, CompanyPool>>;
  mode: LibraryBoundaryMode;
}): DocumentActivationMaterialization {
  const pool = localPool(input.payload, input.companies, input.pools);
  const classified = input.mode === 'open-boundary'
    ? countOpenBoundarySignals(input.payload, pool)
    : { deviated: 0, removed: 0 };
  const refreshed = materializeBehindOnlyRefresh(input);
  const refreshedCount = refreshed.calendarsChanged + refreshed.resourcesChanged;
  const resourceLoadResult = computeReliableResourceLoad(
    refreshed.payload.cpmResult,
    refreshed.payload.resources,
    refreshed.payload.assignments,
    refreshed.payload.tasks,
    refreshed.payload.calendar,
    refreshed.payload.calendars,
    effectiveSchedulingOptions(refreshed.payload.project),
    refreshed.payload.project.statusDate,
  );
  refreshed.payload.resourceLoadResult = resourceLoadResult;
  return {
    payload: refreshed.payload,
    viewRows: frozenViewRows(derivePayloadViewRows(refreshed.payload)),
    resourceLoadResult,
    signals: {
      refreshed: refreshedCount,
      deviated: classified.deviated,
      removed: classified.removed,
      showLibraryLinkDialog: input.mode === 'open-boundary' && classified.deviated > 0,
      libraryRefreshNotice: refreshedCount > 0 ? refreshedCount : null,
    },
    workRuleSettle: refreshed.workRuleSettle,
    invalidateRedoScope: refreshed.invalidateRedoScope,
  };
}

export function prepareLoadedPayload(
  input: Readonly<DocumentPayload>,
  options: { recompute: boolean },
): DocumentPayload {
  const payload = activationPayload(input);
  promoteProjectCalendarToLibrary(payload);
  syncProjectCalendar(payload);
  if (!options.recompute || payload.cpmResult !== null) return payload;

  const originalTasks = payload.tasks;
  payload.tasks = cloneTasksForSolve(originalTasks);
  payload.cpmResult = solveProject(
    solveInputFor(payload.project, payload.tasks, payload.sequences, payload.calendar, payload.calendars), originalTasks);
  payload.scheduleStale = false;
  return payload;
}

type RecordedSourceInput = Pick<ImportResult, 'recordedFields' | 'recordedTimes' | 'recordedTimesOrigin' | 'recordedSourceFormat'>;

export function recordedDatesSource(
  parsed: Pick<ImportResult, 'recordedTimesOrigin' | 'recordedSourceFormat'>,
): { sourceFormat: NonNullable<RecordedDatesState['sourceFormat']>; scheduleLayer: boolean } | undefined {
  switch (parsed.recordedTimesOrigin) {
    case 'xer': case 'p6xml': case 'mspdi': case 'mpp':
      return { sourceFormat: parsed.recordedTimesOrigin, scheduleLayer: true };
    case 'xer-archive':
      return { sourceFormat: 'xer', scheduleLayer: true };
    case 'ifc':
      return { sourceFormat: 'ifc', scheduleLayer: false };
    case 'ifc-own':
      return parsed.recordedSourceFormat ? { sourceFormat: parsed.recordedSourceFormat, scheduleLayer: false } : undefined;
    default:
      return undefined;
  }
}

function captureAllowed(tasks: Task[], parsed: RecordedSourceInput, payload: Pick<DocumentPayload, 'calendar' | 'calendars'>,
  restoredMode = false) {
  const source = recordedDatesSource(parsed) ?? (restoredMode && parsed.recordedTimesOrigin === 'ifc-own'
    ? { sourceFormat: undefined, scheduleLayer: false } : undefined);
  if (!source) return undefined;
  const recorded = normalizeRecordedTimes({ ...payload, tasks }, captureRecordedDates(tasks, parsed.recordedFields, parsed.recordedTimes, { scheduleLayer: source.scheduleLayer }));
  return recorded.total > 0 ? { recorded, sourceFormat: source.sourceFormat } : undefined;
}

export function conversionRecordedDates(tasks: Task[], parsed: RecordedSourceInput): RecordedDatesState {
  const source = recordedDatesSource(parsed);
  return {
    ...captureRecordedDates(tasks, parsed.recordedFields, parsed.recordedTimes, { scheduleLayer: source?.scheduleLayer ?? false }),
    origin: parsed.recordedTimesOrigin === 'xer-archive' ? 'xer-archive' : 'ifc-own',
    sourceFormat: source?.sourceFormat ?? 'ifc',
  };
}

export function applyRecordedDatesOnLoad(
  rawTasks: Task[],
  prepared: DocumentPayload,
  parsed: RecordedSourceInput,
  restoredMode?: boolean,
): void {
  const allowed = captureAllowed(rawTasks, parsed, prepared, restoredMode);
  if (!allowed) return;
  const { recorded, sourceFormat } = allowed;
  const shiftedIds = prepared.cpmResult?.error ? undefined : shiftedTaskIds(prepared.tasks, recorded.times);
  if (!(restoredMode ?? entersRecordedModeOnOpen(parsed, prepared, recorded.times, shiftedIds))) return;
  prepared.recordedDates = {
    ...recorded, ...(shiftedIds ? { shifted: shiftedIds.length, shiftedTaskIds: shiftedIds } : {}), origin: parsed.recordedTimesOrigin, sourceFormat,
  };
  enterRecordedDatesMode(prepared, recorded.times);
  if (sourceFormat !== undefined) prepared.minuteModelPending = false;
}

function entersRecordedModeOnOpen(parsed: RecordedSourceInput, prepared: DocumentPayload,
  times: Record<string, RecordedTime>, shiftedIds: string[] | undefined): boolean {
  const origin = parsed.recordedTimesOrigin;
  const own = origin === 'ifc-own' || origin === 'xer-archive';
  const savedInMode = own && parsed.recordedSourceFormat !== undefined;
  if (!isFreshImportOrigin(origin) && !savedInMode && !(own && prepared.importPristine === true)) return false;
  if (shiftedIds) return shiftedIds.length > 0;
  return savedInMode || shiftedTaskIds(prepared.tasks, times).length > 0;
}

function enterRecordedDatesMode(payload: DocumentPayload, times: Record<string, RecordedTime>): void {
  payload.cpmResult = applyRecordedTimesToTasks(payload.tasks, times, payload.calendar, payload.calendars);
  payload.datesAsRecorded = true;
  payload.scheduleStale = false;
}
