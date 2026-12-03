import { errorText } from '@/utils/errors';
import { stepShiftApostropheAt, stepStringEnd, skipStepComment, skipStepQuotedOrComment, stripStepComments, unescapeStepQuotes, unquoteStepToken } from './stepLexical';
import { isStepNameChar, isStepSpaceChar, toUpperAscii } from './stepCharClasses';
import { parseIfcDuration } from './isoDuration';
import { ifcCalendarBandLayout, parseIfcClock } from './ifcClock';
import { ACTIVITY_CODE_ID_SUFFIX, milestoneWasAtDayEnd } from './ifcPsets';
import { isAssignmentKeyName } from './assignmentKeys';
import { calendarExceptionKey, calendarExceptionKeyFromClocks } from './calendarExceptionKey';
import { Task, TaskTime, TaskType, TASK_TYPES } from '@/types/task';
import { WORK_RULES, type WorkRule } from '@/types/workRule';
import { normalizeCurveValues } from '@/engine/contour/contourEngine';
import type { CustomTaskType, CustomTaskTypeDraft } from '@/types/taskType';
import { isTaskTypeColor, withTaskTypeColors } from '@/services/taskTypes/customTaskTypeColors';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import { firstById } from '@/utils/firstById';
import { effHoursPerDay, hourTaskScheduleDuration } from '@/utils/taskDuration';
import { Sequence, SequenceType, SEQUENCE_TYPES } from '@/types/sequence';
import { Resource, ResourceAssignment, AvailabilityStep, ResourceCurve, isResourceCurve, clearCostResourceFields, normalizeAssignmentForResource, type ResourceType } from '@/types/resource';
import { Project, ProjectSchedulingOptions, SchedulingOptions, SchedulingProfile, isIfcSchemaId, type IfcSchemaId } from '@/types/project';
import { WorkCalendar, Holiday, CalendarGeneration, WorkingException, type BoundedWorkingTime, type WorkTimeBands } from '@/types/calendar';
import { DEFAULT_CALENDAR_ID, createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import type { HolidayCountry } from '@/engine/calendar/holidays';
import type { LibraryOrigin } from '@/types/library';
import { ActivityCodeType, CustomFieldDef, CustomFieldValue } from '@/types/structure';
import { Baseline, BaselineTask, normalizeComparedBaselines, type ComparedBaselineIds } from '@/types/baseline';
import { generateId } from '@/utils/id';
import { formatDate, formatInstant, localTodayIso } from '@/utils/dateUtils';
import { ifcGuid, ifcGuid128, ifcObjectSeed } from './ifcWriter';
import { IfcAssignmentWindowsError, IfcParseError } from './ifcErrors';
import { assignSharedWindowGaps, assignWindowGaps } from './assignmentWindowGaps';
import {
  IFC_FOREIGN_SCAN_MAX_BYTES, scanStep, STEP_AMBIGUOUS_TEXT_BOUNDARIES, StepScanError, type StepIndex,
} from './foreign/stepScanner';
import { decodeStepText } from './stepText';
import { IFC_BUILDING_MODEL_TYPES } from './ifcBuildingModelTypes';
import { indexOfStepDataSection, startsWithStepHeader, STEP_HEADER } from './stepDataSection';
import { stepFileGrammar, StepFileGrammar, type StepEntity, type StepGrammarRunMode } from './stepFileGrammar';
import { stepInstanceBudget } from './stepInstanceBudget';
import { CALENDAR_SLOT, WORK_CONTROL_SLOT, isBaselineWorkControl, workCalendarSlots, workControlSlots } from './ifcWorkControlSlots';
import { LAG_SLOT, lagValueSlot } from './ifcLagTimeSlots';
import { SEQUENCE_SLOT, lagTimeSlots } from './ifcSequenceSlots';
import { RESOURCE_SLOT } from './ifcResourceSlots';
import { cleanIfcSchemaName, ifcSchemaUnconfirmedOnRead } from './ifcSchemaQuestion';
import { parseForeignSourceFingerprint, parseForeignSourceTarget, type ForeignSourceRecord } from './foreign/foreignSourceMark';
import type { ImportLabels, ImportResult, RecordedSourceFormat, XerArchiveIssue, XerArchiveIssueCode } from '@/services/importTypes';
import {
  DEFAULT_PRIORITY, IFC_TIME_ANCHOR, MEASURE_TO_FIELD, IFC_TO_RESOURCE_TYPE, COST_RESOURCE_OBJECT_TYPE,
} from './ifcConstants';
import {
  OPS_LEGACY_LITERAL_APP_VERSION, PSET, PROP, PER_TASK_PSET_BY_NAME, XER_ARCHIVE_CHUNK, isXerArchiveChunkName, xerArchiveChunkName,
  type XerArchiveChunkPrefix, readDayMeasureDurations, readExactFloat, readExactMinutes, readIfcDate,
} from './ifcPsets';
import {
  DAY_MEASURE_LAGS_PROP, EXACT_MINUTE_LAGS_PROP, parseDayMeasureLags, taskMinutesPerDay,
  wholeFloatDays, type DayMeasureDurationRecords, type DayMeasureRecord, type ExactFloatRecords, type ExactMinutesRecord,
  type ExactMinutesRecords,
} from './dayMeasureIo';
import {
  IFC_TASKTIME_SLOTS, ALL_RECORDED_SLOT_KEYS, TASK_SLOT, TASKTIME_SLOT, IFC_TASK_STATUS_RUNNING, taskSlots,
  type RecordedFieldKey, type TaskTimeReadHelpers,
} from './ifcTaskSlots';
import { normalizeImportedProgress, reconstructResourceIds } from '@/services/importNormalize';
import { reconcileP6SuspendResume } from '@/utils/p6SuspendResume';
import type { XerImportMetadata } from '@/services/importTypes';
import {
  bindXerImportMetadataToArchive, createXerSourceArchiveFromOwnedMetadata, decodeXerBase64Chunk,
  parseXerArchiveMetadataPayload, sha256Hex,
  XER_SOURCE_ARCHIVE_CHUNK_BYTES, XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT,
  XER_SOURCE_ARCHIVE_COMPACT_STORAGE_SCHEMA_VERSION, XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT,
  XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_SCHEMA_VERSION,
  XER_SOURCE_ARCHIVE_SCHEMA_VERSION, type XerSourceArchive, type XerSourceArchiveBom,
  type XerSourceArchiveEncoding, type XerSourceArchiveNewline, type XerArchiveMetadataPayloadV1,
  type XerSourceReconstruction,
} from '@/services/xerSourceArchive';
import {
  MAX_PROFILE_JSON_LENGTH, profileAfterRead, sanitizeSchedulingOptions, sanitizeSchedulingProfile,
} from '@/services/ifc/schedulingOptionsRead';
import { optionKeysOnly } from '@/services/ifc/schedulingProfileMigration';
import { emptyMissingScheduleDates, importStatusDate, parseImportedInstant, resolveMissingScheduleDates } from '@/services/importDates';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import { seedScalarBands } from '@/utils/effectiveWorkTime';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import {
  canonicalizeBands, clockToMinutes, firstBlockedDay, getCalendarBands, hasNonAnchorTime,
  isoDurationToMinutes, isSubDayMinutes, promoteHourCalendar, promoteHourCalendars,
  registerCalendarBands, workDayFromBlocks,
} from '@/services/subdayIo';

type XerArchiveReconstructor = (bytes: Uint8Array) => XerSourceReconstruction;

export interface IfcReadOptions {
  projectTimestampFallback?: Pick<Project, 'createdAt' | 'modifiedAt'>;
  reconstructXerArchive?: XerArchiveReconstructor;
  resolveXerArchiveReference?: (sha256: string) => Uint8Array | undefined;
  literalStepIds?: ReadonlySet<string>;
  literalStepQuotes?: boolean;
  literalStepQuoteOverrides?: ReadonlySet<string>;
  stepQuoteScanMaxBytes?: number;
  planningTaskStepIds?: ReadonlySet<string>;
  stepIdsOut?: Record<string, string>;
  unusedAssignmentKeysOut?: Map<string, string[]>;
  projectDataInSettings?: boolean;
  taskTimeReadingsOut?: Map<string, TaskTimeReading>;
  stepGrammarForContent?: StepFileGrammar;
}

export const TASK_TIME_READING_FIELDS = [
  'scheduleStart', 'scheduleFinish', 'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'actualStart', 'actualFinish',
  'durationUnit', 'scheduleDuration', 'durationMinutes', 'remainingTime', 'remainingMinutes', 'actualDuration',
  'totalFloat', 'totalFloatMinutes', 'freeFloat', 'freeFloatMinutes',
] as const satisfies readonly (keyof TaskTime)[];

export interface TaskTimeReading {
  readonly id: string;
  readonly args: readonly string[];
  readonly time: Pick<TaskTime, typeof TASK_TIME_READING_FIELDS[number]>;
  readonly minutesPerDay: number;
  readonly records: {
    readonly dayMeasure?: DayMeasureDurationRecords;
    readonly exactMinutes?: ExactMinutesRecords;
    readonly exactFloat?: ExactFloatRecords;
  };
}

const STEP_TERMINATOR = 'END-ISO-10303-21;';
const CLASSIC_DATA_END = 'ENDSEC;';
const STEP_DATA_CHUNK = 'data';
const TERMINATOR_PROBE = 4096;

export function assertIfcIntegrity(content: string): void {
  let i = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < content.length && isStepSpaceChar(content.charCodeAt(i))) i++;
  if (!startsWithStepHeader(content, i)) {
    throw new IfcParseError(
      'not-step',
      `Geen IFC/STEP-bestand: de verplichte kop '${STEP_HEADER}' ontbreekt.`,
    );
  }
  if (!content.slice(-TERMINATOR_PROBE).toUpperCase().includes(STEP_TERMINATOR)) {
    throw new IfcParseError(
      'truncated',
      `Onvolledig IFC-bestand: de afsluitende '${STEP_TERMINATOR}' ontbreekt — ` +
      'de tekst is afgekapt (bijvoorbeeld door een crash tijdens het schrijven).',
    );
  }
}

export const DEFAULT_IMPORTED_PROJECT_NAME = 'Imported project';

export function readIFC(
  content: string,
  labels: ImportLabels = {},
  options: IfcReadOptions = {},
): ImportResult {
  assertIfcIntegrity(content);
  const buildingModel = () => new IfcParseError('building-model', labels.ifcBuildingModelUnsupported ??
    'This IFC file contains building model objects. Opening is blocked because saving would discard them. Edit the separate planning file and merge it with the building model afterwards.');
  const given = options.stepGrammarForContent;
  const grammar = given?.readsInstances && given.source === content ? given : readStepGrammar(content);
  if (grammar.model) throw buildingModel();
  const stepQuotes = options.literalStepQuotes === undefined && hasStepShiftApostrophe(content)
    ? scanEntityQuoteOverrides(content, Math.min(options.stepQuoteScanMaxBytes ?? IFC_FOREIGN_SCAN_MAX_BYTES, IFC_FOREIGN_SCAN_MAX_BYTES))
    : undefined;
  const literalStrings = options.literalStepQuotes ?? stepQuotes?.literalStepQuotes ?? (grammar.failed || grammar.literalStrings);
  const quoteOverrides = options.literalStepQuoteOverrides ?? stepQuotes?.literalStepQuoteOverrides;
  const entities = parseSTEP(content, grammar, literalStrings, quoteOverrides);
  if (entities.some(entity => IFC_BUILDING_MODEL_TYPES.has(entity.type))) {
    throw buildingModel();
  }
  if (content.includes('\\')) {
    const literalByDefault = !stringsAreStepEncoded(entities);
    const literalStepIds = options.literalStepIds;
    if (literalStepIds || stepQuotes || !literalByDefault) {
      const isLiteralText = (id: string, key: string): boolean => literalStepIds
        ? literalStepIds.has(id) || literalStepIds.has(key)
        : literalByDefault || stepQuotes?.literalTextByStepId.get(key) === true;
      decodeEntityStrings(entities, literalStrings, isLiteralText, quoteOverrides);
    }
  }
  const entityMap = new Map<string, StepEntity>();
  for (const e of entities) {
    entityMap.set(e.id, e);
  }

  const taskIdentityByStepId = extractTaskIdentityByStepId(entities, entityMap);

  const project = extractProject(entities, entityMap, labels, options);
  const fileSchemaName = readFileSchemaName(content, literalStrings);
  if (isIfcSchemaId(fileSchemaName)) project.ifcSchema = fileSchemaName;
  const archiveRead = readXerArchiveOrIssue(entities, entityMap, options);
  const xerSource = archiveRead.source;
  const xerSourceArchive = xerSource?.archive;
  const xerSourceProjectId = archiveRead.sourceProjectId;
  const xer = archiveRead.xer;
  const xerArchiveIssue = archiveRead.issue;
  const recordedTimes = xerSourceProjectId
    ? xerSource?.recordedTimesByProject[xerSourceProjectId]
    : undefined;
  const ownAuthored = isOpsAuthoredIfc(entities);
  const importPristine = ownAuthored ? extractImportPristine(entities, entityMap) : undefined;
  const recordedSourceFormat = ownAuthored ? extractRecordedSourceFormat(entities, entityMap) : undefined;
  const recoveryForeignSource = ownAuthored ? extractRecoveryForeignSource(entities, entityMap) : undefined;
  const calendar = extractCalendar(entities, entityMap);
  const baselineTaskStepIds = options.planningTaskStepIds
    ? tasksOutsideSelection(entities, options.planningTaskStepIds)
    : collectBaselineTaskStepIds(entities);
  const milestoneSlotDurations = options.taskTimeReadingsOut ? new Map<string, number>() : undefined;
  const { tasks, taskStepIdMap, taskTimeEntities, recordedFields, runningStatusIds } = extractTasks(
    entities, entityMap, baselineTaskStepIds, taskIdentityByStepId, calendar.hoursPerDay, milestoneSlotDurations,
  );
  const { boundaryGuids: p6BoundarySequenceGuids, dayMeasureLags, exactMinuteLags } = extractSequenceMeta(
    entities, entityMap, new Set(taskStepIdMap.keys()),
  );
  const guidLog: Record<string, string> = {};
  const stepLog: Record<string, string> | undefined = options.stepIdsOut ? {} : undefined;

  extractNesting(entities, entityMap, tasks, taskStepIdMap);
  const { resources, resourceStepIdMap, resourceGuidMap } = extractResources(entities, entityMap, guidLog);
  extractResourceMeta(entities, entityMap, resources, resourceStepIdMap, resourceGuidMap);
  extractCrewNesting(entities, resources, resourceStepIdMap);
  const { calendars: resourceCalendars, idByGuid: calendarIdByGuid } = extractCalendarLibrary(
    entities, entityMap, resources, resourceStepIdMap, tasks, taskStepIdMap, guidLog, stepLog,
  );
  const projectCalendarEntityForGuid = entities.find(e => e.type === 'IFCWORKCALENDAR');
  if (projectCalendarEntityForGuid) {
    calendarIdByGuid.set(stripQuotes(projectCalendarEntityForGuid.args[CALENDAR_SLOT.globalId] || ''), calendar.id);
    const projectCalendarGuid = ifcSlotText(projectCalendarEntityForGuid.args[CALENDAR_SLOT.globalId]);
    if (projectCalendarGuid) guidLog[ifcObjectSeed('cal', calendar.id)] = projectCalendarGuid;
  }
  applyHourModeIFC(tasks, calendar, resourceCalendars, taskTimeEntities);
  for (const cal of [calendar, ...resourceCalendars]) {
    if (cal.ifcTimePeriods?.[0]) cal.ifcTimePeriods[0].layout = ifcCalendarBandLayout(cal);
  }
  fillEmptyComputedDateSlots(tasks, taskTimeEntities, recordedFields);
  const costResourceGuids = new Set(resources.filter(resource => resource.type === 'COST')
    .map(resource => guidLog[ifcObjectSeed('res', resource.id)]).filter(Boolean));
  const assignments = extractAssignments(entities, entityMap, taskStepIdMap, resourceStepIdMap,
    costResourceGuids, options.unusedAssignmentKeysOut);
  normalizeCostResources(resources, assignments);
  reconstructResourceIds(tasks, assignments);
  const libraryPoolOut: { value: import('@/types/library').CompanyPool | undefined } = { value: undefined };
  const projectStartRecorded = { value: false };
  const ifcSchemaMarkers: IfcSchemaMarkers = { confirmed: false };
  const { activityCodeTypes, customFieldDefs } = extractStructure(
    entities, entityMap, project, tasks, taskStepIdMap, libraryPoolOut, projectStartRecorded, ifcSchemaMarkers,
    options.projectDataInSettings === true,
  );
  const ifcSchemaUnconfirmed = ifcSchemaUnconfirmedOnRead(fileSchemaName, ifcSchemaMarkers);
  if (ifcSchemaUnconfirmed) project.ifcSchemaUnconfirmed = ifcSchemaUnconfirmed;
  applyTaskTimeRecords(tasks, taskTimeEntities, calendar, resourceCalendars);
  if (options.taskTimeReadingsOut) {
    for (const task of tasks) {
      const e = taskTimeEntities.get(task.id);
      if (!e) continue;
      const time = Object.fromEntries(TASK_TIME_READING_FIELDS.map(f => [f, task.time[f]])) as TaskTimeReading['time'];
      const slotDuration = milestoneSlotDurations?.get(task.id);
      if (slotDuration !== undefined && time.durationUnit !== 'hours') time.scheduleDuration = slotDuration;
      const minutesPerDay = taskMinutesPerDay(task, effHoursPerDay(resolveCalendar(task.calendarId, resourceCalendars, calendar)));
      const records = { dayMeasure: readDayMeasureDurations(task), exactMinutes: readExactMinutes(task), exactFloat: readExactFloat(task) };
      options.taskTimeReadingsOut.set(task.id, { id: e.id, args: [...e.args], time, minutesPerDay, records });
    }
  }
  for (const task of tasks) reconcileP6SuspendResume(task);
  const customTaskTypes = extractTaskTypeMeta(entities, entityMap, tasks, taskStepIdMap);
  extractTimephasedDurationWalksMeta(entities, entityMap, tasks, taskStepIdMap, calendarIdByGuid);
  remapContourResourceIds(tasks, resourceGuidMap, new Set(resources.map(r => r.id)));

  const { baselines, activeBaselineId, comparedBaselineIds, orphanGuids, rawOrphanGuids } = extractBaselines(entities, entityMap, taskStepIdMap);

  const schedulingOptions = extractSchedulingOptions(entities, entityMap);
  let tasksById: Map<string, Task> | undefined;
  const sequences = extractSequences(
    entities, entityMap, taskStepIdMap, p6BoundarySequenceGuids, dayMeasureLags, exactMinuteLags, calendar.hoursPerDay, guidLog,
    stepLog,
    (predId, succId) => {
      const mode = schedulingOptions?.lagCalendar;
      if (mode === '24hour') return 24;
      const id = mode === 'successor' ? succId : predId;
      tasksById ??= firstById(tasks);
      const task = tasksById.get(id);
      return effHoursPerDay(mode === 'projectDefault' ? calendar : resolveCalendar(task?.calendarId, resourceCalendars, calendar));
    },
  );
  const schedulingProfile = profileAfterRead(extractSchedulingProfile(entities, entityMap), schedulingOptions);
  if (schedulingProfile) project.schedulingProfile = schedulingProfile;
  const projectOptions = optionKeysOnly(schedulingOptions);
  if (projectOptions) {
    remapLevelingResourceIds(projectOptions, resourceGuidMap, new Set(resources.map(r => r.id)));
    project.schedulingOptions = projectOptions;
  }

  if (project.startDate && !projectStartRecorded.value) {
    const earliestTaskStart = tasks
      .filter(t => (recordedFields[t.id] ?? []).includes('scheduleStart'))
      .map(t => (t.time.scheduleStart ?? '').slice(0, 10))
      .filter(Boolean)
      .sort()[0];
    if (earliestTaskStart && earliestTaskStart < project.startDate) project.startDate = earliestTaskStart;
  }
  const missingDates = emptyMissingScheduleDates();
  for (const t of tasks) {
    const present = recordedFields[t.id] ?? [];
    if (!present.includes('scheduleStart')) missingDates.start.add(t.id);
    if (!present.includes('scheduleFinish')) missingDates.finish.add(t.id);
  }
  const startAnchor = resolveMissingScheduleDates(tasks, missingDates, project.startDate,
    (task) => resolveCalendar(task.calendarId, resourceCalendars, calendar));
  if (!project.startDate && !projectStartRecorded.value) project.startDate = startAnchor;

  // Alleen bladtaken volgen de voortgang-invarianten — ná extractStructure zodat
  // project.statusDate (uit OPS_ProjectSettings) beschikbaar is als fallback voor een ontbrekend werkelijk einde bij openen.
  // `runningStatusIds`: taken met `IfcTask.Status` = 'STARTED' — een lopende taak op 100 % blijft
  // dan lopend (eigenaarsbesluit 2026-10-14). Oude bestanden (`$`) lezen als voorheen.
  normalizeImportedProgress(tasks.filter(isLeafTask), project.statusDate, runningStatusIds);
  for (const task of tasks) {
    if (!isSummaryTask(task)) continue;
    const t = task.time;
    task.status = t.actualFinish ? 'COMPLETED'
      : t.actualStart || t.completion > 0 ? 'STARTED' : 'NOT_STARTED';
  }

  const ifcGlobalIds = collectIfcGlobalIds(entities, entityMap, taskStepIdMap, project.id, guidLog);
  if (options.stepIdsOut && stepLog) {
    Object.assign(options.stepIdsOut, collectIfcStepIds(entities, taskStepIdMap, resourceStepIdMap, project.id, calendar.id, stepLog));
  }

  const timeModel = propertySetsNamed(entities, PSET.Project)
    .flatMap(e => parseRefs(e.args[4] || '').map(id => entityMap.get(id)))
    .filter((e): e is StepEntity => !!e && stripQuotes(e.args[0] || '') === PROP.Project.TimeModel)
    .map(e => parseTypedValue(e.args[2] || '')).find((value): value is string => typeof value === 'string');
  const ifcLiteralCalendarIds = [...new Set([calendar, ...resourceCalendars].filter(cal => literalTimeCalendars.has(cal)).map(cal => cal.id))];
  return {
    project, calendar, tasks, sequences, resources, assignments,
    ...(timeModel ? { timeModel } : {}),
    milestonesAtDayEnd: new Set(tasks.filter(milestoneWasAtDayEnd).map(task => task.id)),
    activityCodeTypes, customFieldDefs, customTaskTypes, resourceCalendars,
    baselines, activeBaselineId, comparedBaselineIds,
    libraryPool: libraryPoolOut.value,
    recordedFields,
    ...(recordedTimes ? { recordedTimes, recordedTimesOrigin: 'xer-archive' as const }
      : { recordedTimesOrigin: ownAuthored ? 'ifc-own' as const : 'ifc' as const }),
    ...(importPristine !== undefined ? { importPristine } : {}),
    ...(recordedSourceFormat ? { recordedSourceFormat } : {}),
    ...(recoveryForeignSource ? { recoveryForeignSource } : {}),
    ...(xerSourceArchive ? { xerSourceArchive } : {}),
    ...(xerSourceProjectId ? { xerSourceProjectId } : {}),
    ...(xer ? { xer, xerOrigin: 'xer-archive' as const } : {}),
    ...(xerArchiveIssue ? { xerArchiveIssue } : {}),
    ...(ifcGlobalIds ? { ifcGlobalIds } : {}),
    ...(Object.keys(orphanGuids).length > 0 ? { baselineOrphanGuids: orphanGuids } : {}),
    ...(Object.keys(rawOrphanGuids).length > 0 ? { baselineRawOrphanTaskGuids: { ...rawOrphanGuids } } : {}),
    ...(ifcLiteralCalendarIds.length > 0 ? { ifcLiteralCalendarIds } : {}),
  };
}

function collectIfcGlobalIds(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  projectId: string,
  guidLog: Record<string, string>,
): Record<string, string> | undefined {
  const out = guidLog;
  for (const [stepId, taskId] of taskStepIdMap) {
    const guid = ifcSlotText(entityMap.get(stepId)?.args[TASK_SLOT.globalId]);
    if (guid) out[ifcObjectSeed('task', taskId)] = guid;
  }
  const proj = entities.find(e => e.type === 'IFCPROJECT');
  const projectGuid = proj ? ifcSlotText(proj.args[0]) : '';
  if (projectGuid) out[ifcObjectSeed('proj', projectId)] = projectGuid;
  const plan = entities.find(e => e.type === 'IFCWORKPLAN');
  const planGuid = plan ? ifcSlotText(plan.args[WORK_CONTROL_SLOT.globalId]) : '';
  if (planGuid) out[ifcObjectSeed('wp', projectId)] = planGuid;
  const schedule = entities.find(e => e.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(e.args));
  const scheduleGuid = schedule ? ifcSlotText(schedule.args[WORK_CONTROL_SLOT.globalId]) : '';
  if (scheduleGuid) out[ifcObjectSeed('ws', projectId)] = scheduleGuid;
  return Object.keys(out).length > 0 ? out : undefined;
}

function stableIdFromGuid(
  kind: 'res' | 'cal' | 'seq',
  prefix: string,
  entity: StepEntity,
  usedIds: Set<string>,
  guidLog: Record<string, string>,
  stepLog?: Record<string, string>,
): string {
  const guid = ifcSlotText(entity.args[0]);
  const base = guid ? `${prefix}-ifc-${guid}` : `${prefix}-ifc-step-${entity.id}`;
  let id = base;
  for (let duplicate = 2; usedIds.has(id); duplicate++) id = `${base}-dup-${duplicate}`;
  usedIds.add(id);
  if (guid) guidLog[ifcObjectSeed(kind, id)] = guid;
  if (stepLog) stepLog[ifcObjectSeed(kind, id)] = entity.id;
  return id;
}

function collectIfcStepIds(
  entities: StepEntity[],
  taskStepIdMap: ReadonlyMap<string, string>,
  resourceStepIdMap: ReadonlyMap<string, string>,
  projectId: string,
  projectCalendarId: string,
  stepLog: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = { ...stepLog };
  for (const [stepId, taskId] of taskStepIdMap) out[ifcObjectSeed('task', taskId)] = stepId;
  for (const [stepId, resourceId] of resourceStepIdMap) out[ifcObjectSeed('res', resourceId)] = stepId;
  const calendar = entities.find(e => e.type === 'IFCWORKCALENDAR');
  if (calendar) out[ifcObjectSeed('cal', projectCalendarId)] = calendar.id;
  const proj = entities.find(e => e.type === 'IFCPROJECT');
  if (proj) out[ifcObjectSeed('proj', projectId)] = proj.id;
  const plan = entities.find(e => e.type === 'IFCWORKPLAN');
  if (plan) out[ifcObjectSeed('wp', projectId)] = plan.id;
  const schedule = entities.find(e => e.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(e.args));
  if (schedule) out[ifcObjectSeed('ws', projectId)] = schedule.id;
  return out;
}

function mappedResourceId(
  resourceGuidMap: Map<string, string>, resourceIds: ReadonlySet<string>, writtenId: string,
): string | undefined {
  if (resourceIds.has(writtenId)) return writtenId;
  return resourceGuidMap.get(ifcGuid128(ifcObjectSeed('res', writtenId))) ?? resourceGuidMap.get(ifcGuid(writtenId));
}

class XerArchiveInvalid extends Error {
  readonly code: XerArchiveIssueCode;
  constructor(code: XerArchiveIssueCode, message: string) {
    super(message);
    this.name = 'XerArchiveInvalid';
    this.code = code;
    Object.setPrototypeOf(this, XerArchiveInvalid.prototype);
  }
}

interface XerArchiveRead {
  source?: XerSourceReconstruction;
  sourceProjectId?: string;
  xer?: XerImportMetadata;
  issue?: XerArchiveIssue;
}

function readXerArchiveOrIssue(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  options: IfcReadOptions,
): XerArchiveRead {
  try {
    const source = extractXerSourceArchive(entities, entityMap, options);
    const sourceProjectId = extractXerSourceProjectId(entities, entityMap, source?.archive);
    const xer = extractXerImportMetadata(source?.archive, sourceProjectId);
    return { source, sourceProjectId, xer };
  } catch (error) {
    if (error instanceof IfcParseError) throw error;
    if (error instanceof XerArchiveInvalid) return { issue: { code: error.code, detail: capXerArchiveDetail(error.message) } };
    return {
      issue: {
        code: 'structure',
        detail: capXerArchiveDetail(
          `Ongeldig OPS_XerSourceArchive: onverwachte fout bij het lezen: ${errorText(error)}`,
        ),
      },
    };
  }
}

const XER_ARCHIVE_DETAIL_MAX = 500;
function capXerArchiveDetail(detail: string): string {
  return detail.length <= XER_ARCHIVE_DETAIL_MAX ? detail : `${detail.slice(0, XER_ARCHIVE_DETAIL_MAX - 1)}…`;
}

function extractXerImportMetadata(
  archive: XerSourceArchive | undefined, sourceProjectId: string | undefined,
): XerImportMetadata | undefined {
  if (!archive || !sourceProjectId) return undefined;
  try {
    return bindXerImportMetadataToArchive(archive, sourceProjectId);
  } catch (error) {
    xerArchiveError(error instanceof Error ? error.message : 'selectorview is ongeldig', 'metadata-invalid');
  }
}

function extractXerSourceProjectId(
  entities: StepEntity[], entityMap: Map<string, StepEntity>, archive: XerSourceArchive | undefined,
): string | undefined {
  const props = archiveProps(entities, entityMap, PSET.XerDocument);
  if (!props) {
    if (archive) xerArchiveError('OPS_XerDocument-selector ontbreekt');
    return undefined;
  }
  if (!archive) xerArchiveError('OPS_XerDocument bestaat zonder OPS_XerSourceArchive', 'bytes-missing');
  if (JSON.stringify([...props.keys()]) !== JSON.stringify([PROP.XerDocument.ArchiveSha256, PROP.XerDocument.SourceProjectId])) {
    xerArchiveError('OPS_XerDocument-properties zijn niet exact en deterministisch geordend');
  }
  if (requiredString(props, PROP.XerDocument.ArchiveSha256) !== archive.sha256) xerArchiveError('selector ArchiveSha256 wijst niet naar het archief', 'hash-mismatch');
  return requiredString(props, PROP.XerDocument.SourceProjectId);
}

function xerArchiveError(message: string, code: XerArchiveIssueCode = 'structure'): never {
  throw new XerArchiveInvalid(code, `Ongeldig OPS_XerSourceArchive: ${message}`);
}

function archiveProps(entities: StepEntity[], entityMap: Map<string, StepEntity>, psetName: string): Map<string, unknown> | undefined {
  const sets = propertySetsNamed(entities, psetName);
  if (sets.length === 0) return undefined;
  if (sets.length !== 1) xerArchiveError(`Pset '${psetName}' komt ${sets.length} keer voor`);
  const projects = entities.filter(entity => entity.type === 'IFCPROJECT');
  if (projects.length !== 1) xerArchiveError(`Pset '${psetName}' vereist exact één IFCPROJECT; gevonden: ${projects.length}`);
  const project = projects[0]!;
  const attachments = entities.filter(entity =>
    entity.type === 'IFCRELDEFINESBYPROPERTIES'
    && parseRef(entity.args[5] || '') === sets[0]!.id,
  );
  if (!project || attachments.length !== 1
    || JSON.stringify(parseRefs(attachments[0]!.args[4] || '')) !== JSON.stringify([project.id])) {
    xerArchiveError(`Pset '${psetName}' hangt niet één-op-één aan IFCPROJECT`);
  }
  const values = new Map<string, unknown>();
  for (const ref of parseRefs(sets[0]!.args[4] || '')) {
    const prop = entityMap.get(ref);
    if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') xerArchiveError(`property '${ref}' ontbreekt of is geen single value`);
    const name = stripQuotes(prop.args[0] || '');
    if (!name || values.has(name)) xerArchiveError(`property '${name || ref}' ontbreekt of is dubbel`);
    values.set(name, parseTypedValue(prop.args[2] || ''));
  }
  return values;
}

function validateArchivePropertyOrder(
  props: Map<string, unknown>, manifestNames: readonly string[], chunkCount: number, diagnosticsCount: number,
): void {
  assertSourceBytesPresent(props, chunkCount);
  const propertyBudget = props.size - manifestNames.length;
  if (propertyBudget < 0
    || chunkCount > propertyBudget
    || diagnosticsCount > propertyBudget - chunkCount) {
    xerArchiveError('chunkcounts overschrijden het werkelijk aanwezige propertybudget', 'truncated');
  }
  if (chunkCount + diagnosticsCount !== propertyBudget) {
    xerArchiveError('chunkcounts passen niet exact bij het werkelijk aanwezige propertybudget', 'truncated');
  }
  let position = 0;
  for (const actual of props.keys()) {
    let expected: string;
    if (position < manifestNames.length) {
      expected = manifestNames[position]!;
    } else if (position < manifestNames.length + chunkCount) {
      expected = xerArchiveChunkName(XER_ARCHIVE_CHUNK.bytes, position - manifestNames.length);
    } else {
      expected = xerArchiveChunkName(XER_ARCHIVE_CHUNK.diagnostics, position - manifestNames.length - chunkCount);
    }
    if (actual !== expected) xerArchiveError('properties zijn niet uniek en deterministisch geordend');
    position += 1;
  }
}

function validateCompactArchivePropertyOrder(
  props: Map<string, unknown>, manifestNames: readonly string[], chunkCount: number,
): void {
  assertSourceBytesPresent(props, chunkCount);
  const propertyBudget = props.size - manifestNames.length;
  if (propertyBudget < 0 || chunkCount !== propertyBudget) {
    xerArchiveError('chunkcount past niet exact bij het werkelijk aanwezige propertybudget', 'truncated');
  }
  let position = 0;
  for (const actual of props.keys()) {
    const expected = position < manifestNames.length
      ? manifestNames[position]!
      : xerArchiveChunkName(XER_ARCHIVE_CHUNK.bytes, position - manifestNames.length);
    if (actual !== expected) xerArchiveError('properties zijn niet uniek en deterministisch geordend');
    position += 1;
  }
}

function assertSourceBytesPresent(props: Map<string, unknown>, chunkCount: number): void {
  if (chunkCount === 0) return;
  for (const name of props.keys()) if (isXerArchiveChunkName(name, XER_ARCHIVE_CHUNK.bytes)) return;
  xerArchiveError(`manifest belooft ${chunkCount} bronchunk(s), maar er is er geen enkele aanwezig`, 'bytes-missing');
}

function nonNegativeSafeInteger(value: unknown, name: string, code: XerArchiveIssueCode = 'structure'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) xerArchiveError(`${name} is geen niet-negatief safe integer`, code);
  return value;
}

function requiredString(props: Map<string, unknown>, name: string, code: XerArchiveIssueCode = 'structure'): string {
  const value = props.get(name);
  if (typeof value !== 'string' || !value) xerArchiveError(`${name} ontbreekt of is geen tekenreeks`, code);
  return value;
}

function concatArchiveChunks(props: Map<string, unknown>, prefix: XerArchiveChunkPrefix, count: number, expectedLength: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (let index = 0; index < count; index++) {
    const name = xerArchiveChunkName(prefix, index);
    const raw = requiredString(props, name, 'truncated');
    if (index < count - 1 && raw.includes('=')) xerArchiveError(`${name} bevat verboden base64-padding vóór de laatste chunk`);
    let decoded: Uint8Array;
    try { decoded = decodeXerBase64Chunk(raw); } catch { xerArchiveError(`${name} bevat ongeldige base64`); }
    const expectedChunkLength = index === count - 1 ? expectedLength - index * XER_SOURCE_ARCHIVE_CHUNK_BYTES : XER_SOURCE_ARCHIVE_CHUNK_BYTES;
    if (decoded.length !== expectedChunkLength) xerArchiveError(`${name} heeft ${decoded.length} i.p.v. ${expectedChunkLength} bytes`, 'truncated');
    chunks.push(decoded);
  }
  for (const name of props.keys()) {
    if (!name.startsWith(prefix)) continue;
    if (name === `${prefix}Size` || name === `${prefix}Count`) continue;
    const suffix = name.slice(prefix.length);
    if (!/^\d{6}$/.test(suffix) || Number(suffix) >= count) xerArchiveError(`${name} ligt buiten de aaneengesloten chunkreeks`);
  }
  let output: Uint8Array;
  try { output = new Uint8Array(expectedLength); } catch { xerArchiveError('byteLength kan op dit platform niet worden gealloceerd'); }
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}

const XA = PROP.XerSourceArchive;

function extractXerSourceArchive(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  options: IfcReadOptions,
): XerSourceReconstruction | undefined {
  const props = archiveProps(entities, entityMap, PSET.XerSourceArchive);
  if (!props) return undefined;
  const schemaVersion = nonNegativeSafeInteger(props.get(XA.SchemaVersion), XA.SchemaVersion, 'schema-version');
  if (schemaVersion === XER_SOURCE_ARCHIVE_COMPACT_STORAGE_SCHEMA_VERSION) {
    return extractCompactXerSourceArchive(props, options.reconstructXerArchive);
  }
  if (schemaVersion === XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_SCHEMA_VERSION) {
    return extractReferencedXerSourceArchive(props, options);
  }
  if (schemaVersion !== XER_SOURCE_ARCHIVE_SCHEMA_VERSION) xerArchiveError(`onbekend SchemaVersion ${schemaVersion}`, 'schema-version');
  if (requiredString(props, XA.Format, 'schema-version') !== 'primavera-p6-xer') xerArchiveError('Format is niet primavera-p6-xer', 'schema-version');
  const byteLength = nonNegativeSafeInteger(props.get(XA.ByteLength), XA.ByteLength);
  const chunkSize = nonNegativeSafeInteger(props.get(XA.ByteChunkSize), XA.ByteChunkSize);
  if (chunkSize !== XER_SOURCE_ARCHIVE_CHUNK_BYTES) xerArchiveError(`ByteChunkSize is niet ${XER_SOURCE_ARCHIVE_CHUNK_BYTES}`);
  const chunkCount = nonNegativeSafeInteger(props.get(XA.ByteChunkCount), XA.ByteChunkCount);
  if (chunkCount !== Math.ceil(byteLength / chunkSize)) xerArchiveError('ByteChunkCount past niet bij ByteLength', 'truncated');
  const diagnosticsLength = nonNegativeSafeInteger(props.get(XA.DiagnosticsByteLength), XA.DiagnosticsByteLength);
  const diagnosticsCount = nonNegativeSafeInteger(props.get(XA.DiagnosticsChunkCount), XA.DiagnosticsChunkCount);
  if (diagnosticsCount !== Math.ceil(diagnosticsLength / chunkSize)) xerArchiveError('DiagnosticsChunkCount past niet bij DiagnosticsByteLength', 'truncated');
  const manifestNames = [
    XA.SchemaVersion, XA.Format, XA.ByteLength, XA.Sha256, XA.Encoding, XA.Bom, XA.Newline,
    XA.ByteChunkSize, XA.ByteChunkCount, XA.DiagnosticsByteLength, XA.DiagnosticsSha256, XA.DiagnosticsChunkCount,
  ];
  validateArchivePropertyOrder(props, manifestNames, chunkCount, diagnosticsCount);
  const sourceBytes = concatArchiveChunks(props, XER_ARCHIVE_CHUNK.bytes, chunkCount, byteLength);
  const diagnosticBytes = concatArchiveChunks(props, XER_ARCHIVE_CHUNK.diagnostics, diagnosticsCount, diagnosticsLength);
  const sourceHash = requiredString(props, XA.Sha256);
  const diagnosticsHash = requiredString(props, XA.DiagnosticsSha256);
  if (!/^[0-9a-f]{64}$/.test(sourceHash) || sha256Hex(sourceBytes) !== sourceHash) xerArchiveError('Sha256 is ongeldig of past niet bij de bytes', 'hash-mismatch');
  if (!/^[0-9a-f]{64}$/.test(diagnosticsHash) || sha256Hex(diagnosticBytes) !== diagnosticsHash) xerArchiveError('DiagnosticsSha256 is ongeldig of past niet bij de diagnostics', 'hash-mismatch');
  let archiveMetadata: XerArchiveMetadataPayloadV1;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(diagnosticBytes));
    archiveMetadata = parseXerArchiveMetadataPayload(parsed);
  } catch (error) {
    if (error instanceof XerArchiveInvalid) throw error;
    xerArchiveError(`diagnostics/readmodel is ongeldig: ${error instanceof Error ? error.message : 'geen geldige JSON'}`, 'metadata-invalid');
  }
  const encoding = requiredString(props, XA.Encoding);
  const bom = requiredString(props, XA.Bom);
  const newline = requiredString(props, XA.Newline);
  if (!(['utf-8', 'utf-16le', 'utf-16be', 'windows-1252'] as readonly string[]).includes(encoding)) xerArchiveError('Encoding is onbekend', 'metadata-invalid');
  if (!(['none', 'utf-8', 'utf-16le', 'utf-16be'] as readonly string[]).includes(bom)) xerArchiveError('Bom is onbekend', 'metadata-invalid');
  if (!(['lf', 'crlf', 'cr', 'mixed', 'none'] as readonly string[]).includes(newline)) xerArchiveError('Newline is onbekend', 'metadata-invalid');
  try {
    return {
      archive: createXerSourceArchiveFromOwnedMetadata(sourceBytes, {
        schemaVersion,
        encoding: encoding as XerSourceArchiveEncoding,
        bom: bom as XerSourceArchiveBom,
        newline: newline as XerSourceArchiveNewline,
        diagnostics: archiveMetadata.diagnostics,
        readModel: archiveMetadata.readModel,
      }),
      recordedTimesByProject: {},
    };
  } catch (error) {
    xerArchiveError(`diagnostics/readmodel kon niet worden opgebouwd: ${errorText(error)}`, 'metadata-invalid');
  }
}

function extractReferencedXerSourceArchive(
  props: Map<string, unknown>,
  options: IfcReadOptions,
): XerSourceReconstruction {
  if (requiredString(props, XA.Format, 'schema-version') !== 'primavera-p6-xer') xerArchiveError('Format is niet primavera-p6-xer', 'schema-version');
  if (requiredString(props, XA.StorageFormat, 'schema-version') !== XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT) {
    xerArchiveError('StorageFormat is onbekend', 'schema-version');
  }
  const expected = [XA.SchemaVersion, XA.Format, XA.StorageFormat, XA.ByteLength, XA.Sha256];
  if (JSON.stringify([...props.keys()]) !== JSON.stringify(expected)) {
    xerArchiveError('properties van de archiefverwijzing zijn niet exact en deterministisch geordend');
  }
  const byteLength = nonNegativeSafeInteger(props.get(XA.ByteLength), XA.ByteLength);
  const sourceHash = requiredString(props, XA.Sha256);
  if (!/^[0-9a-f]{64}$/.test(sourceHash)) xerArchiveError('Sha256 is ongeldig', 'hash-mismatch');
  const sourceBytes = options.resolveXerArchiveReference?.(sourceHash);
  if (!sourceBytes) {
    xerArchiveError('de crashherstelopslag heeft geen archiefblob voor deze verwijzing', 'bytes-missing');
  }
  if (sourceBytes.byteLength !== byteLength) {
    xerArchiveError(`archiefblob heeft ${sourceBytes.byteLength} i.p.v. ${byteLength} bytes`, 'truncated');
  }
  if (sha256Hex(sourceBytes) !== sourceHash) xerArchiveError('archiefblob past niet bij Sha256', 'hash-mismatch');
  return reconstructVerifiedXerSource(sourceBytes, byteLength, sourceHash, options.reconstructXerArchive);
}

function extractCompactXerSourceArchive(
  props: Map<string, unknown>,
  reconstructXerArchive: XerArchiveReconstructor | undefined,
): XerSourceReconstruction {
  if (requiredString(props, XA.Format, 'schema-version') !== 'primavera-p6-xer') xerArchiveError('Format is niet primavera-p6-xer', 'schema-version');
  if (requiredString(props, XA.StorageFormat, 'schema-version') !== XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT) {
    xerArchiveError('StorageFormat is onbekend', 'schema-version');
  }
  const byteLength = nonNegativeSafeInteger(props.get(XA.ByteLength), XA.ByteLength);
  const chunkSize = nonNegativeSafeInteger(props.get(XA.ByteChunkSize), XA.ByteChunkSize);
  if (chunkSize !== XER_SOURCE_ARCHIVE_CHUNK_BYTES) xerArchiveError(`ByteChunkSize is niet ${XER_SOURCE_ARCHIVE_CHUNK_BYTES}`);
  const chunkCount = nonNegativeSafeInteger(props.get(XA.ByteChunkCount), XA.ByteChunkCount);
  if (chunkCount !== Math.ceil(byteLength / chunkSize)) xerArchiveError('ByteChunkCount past niet bij ByteLength', 'truncated');
  const manifestNames = [
    XA.SchemaVersion, XA.Format, XA.StorageFormat, XA.ByteLength, XA.Sha256, XA.ByteChunkSize, XA.ByteChunkCount,
  ];
  validateCompactArchivePropertyOrder(props, manifestNames, chunkCount);
  const sourceBytes = concatArchiveChunks(props, XER_ARCHIVE_CHUNK.bytes, chunkCount, byteLength);
  const sourceHash = requiredString(props, XA.Sha256);
  if (!/^[0-9a-f]{64}$/.test(sourceHash) || sha256Hex(sourceBytes) !== sourceHash) {
    xerArchiveError('Sha256 is ongeldig of past niet bij de bytes', 'hash-mismatch');
  }
  return reconstructVerifiedXerSource(sourceBytes, byteLength, sourceHash, reconstructXerArchive);
}

function reconstructVerifiedXerSource(
  sourceBytes: Uint8Array,
  byteLength: number,
  sourceHash: string,
  reconstructXerArchive: XerArchiveReconstructor | undefined,
): XerSourceReconstruction {
  if (!reconstructXerArchive) {
    throw new IfcParseError(
      'xer-source-archive',
      'Ongeldig OPS_XerSourceArchive: compacte bron vereist readIFCWithXerReconstruction; de lage ' +
      'synchrone readIFC-ingang laadt de XER-reader bewust niet zelf',
    );
  }
  let reconstruction: XerSourceReconstruction;
  try {
    reconstruction = reconstructXerArchive(sourceBytes);
  } catch (error) {
    xerArchiveError(`compacte bron kon niet worden gereconstrueerd: ${errorText(error)}`, 'metadata-invalid');
  }
  const archive = reconstruction.archive;
  if (archive.sha256 !== sourceHash || archive.byteLength !== byteLength) {
    xerArchiveError('gereconstrueerd archief past niet bij de canonieke bronbytes', 'hash-mismatch');
  }
  return reconstruction;
}

const CH_QUOTE = 39;
const CH_SLASH = 47;
const CH_HASH = 35;
const CH_LPAREN = 40;
const CH_RPAREN = 41;
const CH_SEMI = 59;
const CH_EQ = 61;
const CH_E = 69;


function startsWithTokenCI(text: string, i: number, token: string): boolean {
  for (let k = 0; k < token.length; k++) {
    let c = text.charCodeAt(i + k);
    c = toUpperAscii(c);
    if (c !== token.charCodeAt(k)) return false;
  }
  return true;
}

function indexOfCode(text: string, token: string, from: number, literalStrings = false): number {
  const first = token.charCodeAt(0);
  for (let i = from; i < text.length;) {
    let c = text.charCodeAt(i);
    if (c === CH_QUOTE || c === CH_SLASH) {
      const skip = skipStepQuotedOrComment(text, i, literalStrings);
      if (skip >= 0) { i = skip; continue; }
    }
    c = toUpperAscii(c);
    if (c === first && startsWithTokenCI(text, i, token)) return i;
    i++;
  }
  return -1;
}

function stepTriviaEnd(text: string, at: number, withComments: boolean): number {
  let i = at;
  for (;;) {
    while (i < text.length && isStepSpaceChar(text.charCodeAt(i))) i++;
    if (!withComments) return i;
    const commentEnd = skipStepComment(text, i);
    if (commentEnd < 0) return i;
    i = commentEnd;
  }
}

function readEntity(
  text: string, at: number, out: StepEntity[], literalStrings: boolean, includeRaw: boolean,
  quoteOverrides?: ReadonlySet<string>,
): number {
  const n = text.length;
  let i = at + 1;
  const idStart = i;
  while (i < n && isStepNameChar(text.charCodeAt(i))) i++;
  if (i === idStart) return -1;
  const id = text.slice(idStart, i);

  const mixed = quoteOverrides !== undefined;
  if (quoteOverrides?.has(id) || quoteOverrides?.has(stepQuoteKey(id))) literalStrings = !literalStrings;
  i = stepTriviaEnd(text, i, mixed);
  if (text.charCodeAt(i) !== CH_EQ) return -1;
  i = stepTriviaEnd(text, i + 1, mixed);

  const typeStart = i;
  while (i < n && isStepNameChar(text.charCodeAt(i))) i++;
  if (i === typeStart) return -1;
  const type = text.slice(typeStart, i);

  i = stepTriviaEnd(text, i, mixed);
  if (text.charCodeAt(i) !== CH_LPAREN) return -1;
  const argsStart = i + 1;

  let depth = 0;
  let argsEnd = -1;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === CH_QUOTE || c === CH_SLASH) {
      const skip = skipStepQuotedOrComment(text, i, literalStrings);
      if (skip >= 0) { i = skip; continue; }
    }
    if (c === CH_LPAREN) depth++;
    else if (c === CH_RPAREN) {
      depth--;
      if (depth === 0) { argsEnd = i; i++; break; }
    }
    i++;
  }
  if (argsEnd < 0) return -1;

  i = stepTriviaEnd(text, i, mixed);
  if (text.charCodeAt(i) !== CH_SEMI) return -1;
  i++;

  const args = text.slice(argsStart, argsEnd);
  const entity: StepEntity = {
    id,
    type: type.toUpperCase(),
    args: splitArgs(mixed ? stripStepComments(args, literalStrings) : args, literalStrings),
  };
  if (includeRaw) entity.raw = text.slice(at, i);
  out.push(entity);
  return i;
}

function indexOfDataSection(content: string, literalStrings = false): number {
  return indexOfStepDataSection(content, literalStrings);
}

export function readStepGrammar(content: string, mode?: StepGrammarRunMode): StepFileGrammar {
  const budget = stepInstanceBudget(content.length);
  return stepFileGrammar(content, {
    dataAt: budget > 0 ? indexOfDataSection(content) : -1,
    budget,
    read: readInstanceLikeClassicLoop,
    endsReading: (keywordAt, semicolonAt) => classicDataEnd(content, keywordAt) === semicolonAt + 1,
  }, mode);
}

function readInstanceLikeClassicLoop(span: string, includeRaw: boolean): StepEntity | undefined {
  const out: StepEntity[] = [];
  readEntity(stripStepComments(span, false), 0, out, false, includeRaw);
  return out[0];
}

function classicDataEnd(content: string, at: number): number {
  if (content.startsWith(CLASSIC_DATA_END, at)) return at + CLASSIC_DATA_END.length;
  for (const character of CLASSIC_DATA_END) {
    while (content.charCodeAt(at) === CH_SLASH) {
      const end = skipStepComment(content, at);
      if (end < 0) break;
      at = end;
    }
    if (content[at++] !== character) return -1;
  }
  return at;
}

export function stepEntitiesFromGrammar(content: string, grammar: StepFileGrammar, includeRaw = true): StepEntity[] | undefined {
  if (!grammar.readsInstances || grammar.source !== content) return undefined;
  return grammar.takeInstances(includeRaw);
}

export function stepEntitiesFromClassicLoop(content: string, grammar: StepFileGrammar, includeRaw = true): StepEntity[] {
  return parseSTEPClassic(content, grammar.failed || grammar.literalStrings, includeRaw);
}

const stepQuoteKey = (id: string) => id.replace(/^0+(?=[0-9])/, '');

function hasStepShiftApostrophe(content: string): boolean {
  for (let at = content.indexOf('\\'); at >= 0; at = content.indexOf('\\', at + 1)) {
    if (stepShiftApostropheAt(content, at)) return true;
  }
  return false;
}

function fitsUtf8ScanBudget(content: string, limit: number): boolean {
  if (content.length > limit) return false;
  if (content.length * 3 <= limit) return true;
  let size = 0;
  for (const character of content) {
    const code = character.codePointAt(0)!;
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (size > limit) return false;
  }
  return true;
}

interface StepQuoteResolution {
  literalStepQuotes: boolean;
  literalStepQuoteOverrides: ReadonlySet<string>;
  literalTextByStepId: ReadonlyMap<string, boolean>;
}

function scanEntityQuoteOverrides(content: string, limit: number): StepQuoteResolution | undefined {
  if (!fitsUtf8ScanBudget(content, limit)) {
    throw new IfcParseError(STEP_AMBIGUOUS_TEXT_BOUNDARIES, 'IFC-tekstgrenzen kunnen boven de scangrens niet worden vastgesteld.');
  }
  try {
    const encoder = new TextEncoder(), decoder = new TextDecoder();
    const bytes = encoder.encode(content);
    const classicDataScope = (index: StepIndex) => {
      const scope = { start: index.count, end: index.count };
      const dataAt = indexOfDataSection(content, index.literalQuotes);
      if (dataAt < 0) return scope;
      const dataByte = encoder.encode(content.slice(0, dataAt)).byteLength;
      for (let i = 0; i < index.count; i++) {
        if (index.kind(i) !== STEP_DATA_CHUNK) continue;
        if (scope.start !== index.count) {
          const separator = decoder.decode(bytes.subarray(index.start(i), index.end(i)));
          if (classicDataEnd(separator, stepTriviaEnd(separator, 0, true)) >= 0) { scope.end = i; break; }
        } else if (index.start(i) <= dataByte && dataByte < index.end(i)) {
          scope.start = i + 1;
        }
      }
      return scope;
    };
    const index = scanStep(bytes, { scope: classicDataScope, preserveLegacyOpsText: true });
    const scope = classicDataScope(index);
    const overrides = new Set<string>();
    const literalTextByStepId = new Map<string, boolean>();
    for (let i = scope.start; i < scope.end; i++) {
      if (!index.isEntity(i) || index.entityLiteralQuotes(i) === index.literalQuotes) continue;
      const id = index.id(i);
      overrides.add(id);
      const dialect = index.authoringDialect(i, undefined, scope);
      if (dialect !== undefined) literalTextByStepId.set(id, dialect);
    }
    if (overrides.size === 0) return undefined;
    return { literalStepQuotes: index.literalQuotes, literalStepQuoteOverrides: overrides, literalTextByStepId };
  } catch (error) {
    if (!(error instanceof StepScanError)) throw error;
    if (error.reason === STEP_AMBIGUOUS_TEXT_BOUNDARIES) throw new IfcParseError(error.reason, error.message);
    return undefined;
  }
}

function parseSTEP(
  content: string, grammar: StepFileGrammar, literalStrings = grammar.failed || grammar.literalStrings,
  quoteOverrides?: ReadonlySet<string>,
): StepEntity[] {
  const mixed = quoteOverrides && quoteOverrides.size > 0 ? quoteOverrides : undefined;
  const entities = literalStrings || mixed ? undefined : stepEntitiesFromGrammar(content, grammar, false);
  if (entities) return entities;
  grammar.releaseInstances();
  return parseSTEPClassic(content, literalStrings, false, mixed);
}

function noDataSection(): IfcParseError {
  return new IfcParseError(
    'no-data-section',
    "Onleesbaar IFC-bestand: de verplichte 'DATA;'-sectiegrens ontbreekt.",
  );
}

function parseSTEPClassic(
  content: string, literalStrings: boolean, includeRaw: boolean, quoteOverrides?: ReadonlySet<string>,
): StepEntity[] {
  const entities: StepEntity[] = [];
  const dataAt = indexOfDataSection(content, literalStrings);
  if (dataAt < 0) throw noDataSection();

  const body = content.slice(dataAt + 'DATA;'.length);
  const data = quoteOverrides ? body : stripStepComments(body, literalStrings);
  for (let i = 0; i < data.length;) {
    const c = data.charCodeAt(i);
    if (c === CH_QUOTE || (quoteOverrides && c === CH_SLASH)) {
      const skip = skipStepQuotedOrComment(data, i, literalStrings);
      if (skip >= 0) { i = skip; continue; }
    }
    if (c === CH_HASH) {
      const next = readEntity(data, i, entities, literalStrings, includeRaw, quoteOverrides);
      i = next > 0 ? next : i + 1;
      continue;
    }
    if (c === CH_E && (quoteOverrides ? classicDataEnd(data, i) >= 0 : data.startsWith(CLASSIC_DATA_END, i))) break;
    i++;
  }

  return entities;
}

export function readFileSchemaName(content: string, literalStrings?: boolean): string | undefined {
  if (literalStrings === undefined) {
    const grammar = stepFileGrammar(content);
    literalStrings = grammar.failed || grammar.literalStrings;
  }
  const dataAt = indexOfDataSection(content, literalStrings);
  const header = dataAt >= 0 ? content.slice(0, dataAt) : content;
  let name: string | undefined;
  const at = indexOfCode(header, 'FILE_SCHEMA', 0, literalStrings);
  if (at >= 0) {
    const m = /^FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(header.slice(at));
    name = m?.[1];
  }
  if (name === undefined) name = /^[ \t]*FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/im.exec(header)?.[1];
  return cleanIfcSchemaName(name);
}

export function readFileSchema(content: string): IfcSchemaId | undefined {
  const name = readFileSchemaName(content);
  return isIfcSchemaId(name) ? name : undefined;
}


function splitArgs(argsStr: string, literalStrings = true): string[] {
  const args: string[] = [];
  let segStart = 0;
  let depth = 0;
  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === "'") {
      i = skipStepQuotedOrComment(argsStr, i, literalStrings) - 1;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      args.push(argsStr.slice(segStart, i).trim());
      segStart = i + 1;
    }
  }
  const tail = argsStr.slice(segStart).trim();
  if (tail) args.push(tail);
  return args;
}

function stringsAreStepEncoded(entities: StepEntity[]): boolean {
  for (const e of entities) {
    if (e.type === 'IFCAPPLICATION' && stripQuotes(e.args[3] || '') === 'OPS') {
      return stripQuotes(e.args[1] || '') !== OPS_LEGACY_LITERAL_APP_VERSION;
    }
  }
  return !isOpsAuthoredIfc(entities);
}

function decodeEntityStrings(
  entities: StepEntity[], literalStrings: boolean, isLiteralText: (id: string, key: string) => boolean,
  quoteOverrides?: ReadonlySet<string>,
): void {
  for (const e of entities) {
    const args = e.args;
    if (!args.some(arg => arg.includes('\\'))) continue;
    const id = stepQuoteKey(e.id);
    if (isLiteralText(e.id, id)) continue;
    const literalQuotes = quoteOverrides?.has(e.id) || quoteOverrides?.has(id) ? !literalStrings : literalStrings;
    for (let k = 0; k < args.length; k++) {
      if (args[k].indexOf('\\') >= 0) args[k] = decodeQuotedSegments(args[k], literalQuotes);
    }
  }
}

function decodeQuotedSegments(arg: string, literalStrings: boolean): string {
  let out = '';
  let i = 0;
  while (i < arg.length) {
    const open = arg.indexOf("'", i);
    if (open < 0) { out += arg.slice(i); break; }
    out += arg.slice(i, open + 1);
    const close = stepStringEnd(arg, open, literalStrings);
    const j = close < 0 ? arg.length : close;
    const body = arg.slice(open + 1, j);
    out += body.indexOf('\\') >= 0
      ? decodeStepText(unescapeStepQuotes(body, literalStrings)).replace(/'/g, "''")
      : body;
    if (j < arg.length) out += "'";
    i = j + 1;
  }
  return out;
}

export { decodeStepText } from './stepText';

function stripQuotes(s: string): string {
  return s.startsWith("'") && s.endsWith("'") ? unquoteStepToken(s) : s;
}

function ifcSlotText(s: string | undefined): string {
  if (!s || s === '$') return '';
  return stripQuotes(s);
}

function parseRef(s: string): string | null {
  const trimmed = s.trim();
  return /^#\w+$/.test(trimmed) ? trimmed.slice(1) : null;
}

function parseRefs(s: string): string[] {
  const refs: string[] = [];
  let at = s.indexOf('#');
  while (at >= 0) {
    let end = at + 1;
    while (isStepNameChar(s.charCodeAt(end))) end++;
    if (end > at + 1) refs.push(s.slice(at + 1, end));
    at = s.indexOf('#', end);
  }
  return refs;
}

function parseDateFromIFC(s: string): string {
  if (!s || s === '$') return localTodayIso();
  const clean = stripQuotes(s);
  return clean.substring(0, 10);
}

function parseDurationDays(s: string, hoursPerDay: number): number {
  if (!s || s === '$') return 0;
  const duration = parseIfcDuration(stripQuotes(s));
  return duration.days + (duration.timeMinutes ?? 0) / (hoursPerDay * 60);
}

function isoDurationLeadingDays(iso: string): number {
  return !iso || iso === '$' ? 0 : parseIfcDuration(iso).days;
}

function parseTaskType(s: string): TaskType {
  const clean = s.replace(/\./g, '').trim();
  return TASK_TYPES.includes(clean as TaskType) ? (clean as TaskType) : 'CONSTRUCTION';
}

function parseSequenceType(s: string): SequenceType {
  const clean = s.replace(/\./g, '').trim();
  return SEQUENCE_TYPES.includes(clean as SequenceType) ? clean as SequenceType : 'FINISH_START';
}

function extractProject(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  labels: ImportLabels,
  options: IfcReadOptions,
): Project {
  const proj = entities.find(e => e.type === 'IFCPROJECT');
  const wp = entities.find(e => e.type === 'IFCWORKPLAN');
  const wpSlots = workControlSlots(wp?.args ?? []);
  const wpTime = (slot: number): string => {
    const raw = (wp?.args[slot] ?? '').trim();
    return raw.startsWith("'") ? raw : '';
  };
  const wpStart = wpTime(wpSlots.startTime);
  const wpFinish = wpTime(wpSlots.finishTime);
  const projectGlobalId = proj ? ifcSlotText(proj.args[0]) : '';

  let author = '';
  let company = '';
  const preferProjectOwner = options.planningTaskStepIds !== undefined;
  const ownOwner = (object: StepEntity | undefined): StepEntity | undefined => {
    const history = entityMap.get(parseRef(object?.args[1] ?? '') ?? '');
    if (history?.type !== 'IFCOWNERHISTORY') return undefined;
    const app = entityMap.get(parseRef(history.args[1] ?? '') ?? '');
    return app?.type === 'IFCAPPLICATION' && ifcSlotText(app.args[3]) === 'OPS' ? history : undefined;
  };
  const owner = (preferProjectOwner ? ownOwner(proj) ?? ownOwner(wp) : undefined)
    ?? entities.find(e => e.type === 'IFCOWNERHISTORY');
  if (owner) {
    const po = entityMap.get(parseRef(owner.args[0] || '') || '');
    if (po && po.type === 'IFCPERSONANDORGANIZATION') {
      const person = entityMap.get(parseRef(po.args[0] || '') || '');
      if (person && person.type === 'IFCPERSON') author = ifcSlotText(person.args[1]);
      const org = entityMap.get(parseRef(po.args[1] || '') || '');
      if (org && org.type === 'IFCORGANIZATION') company = ifcSlotText(org.args[1]);
    }
  }
  if (preferProjectOwner || options.projectDataInSettings === true) {
    for (const set of propertySetsNamed(entities, PSET.ProjectSettings)) {
      for (const ref of parseRefs(set.args[4] || '')) {
        const prop = entityMap.get(ref);
        if (prop?.type !== 'IFCPROPERTYSINGLEVALUE') continue;
        const name = stripQuotes(prop.args[0] || '');
        if (name !== PROP.ProjectSettings.Author && name !== PROP.ProjectSettings.Organization) continue;
        const value = parseTypedValue(prop.args[2] || '');
        if (name === PROP.ProjectSettings.Author) author = typeof value === 'string' ? value : '';
        else company = typeof value === 'string' ? value : '';
      }
    }
  }

  return {
    id: projectGlobalId
      ? `proj-ifc-${projectGlobalId}`
      : `proj-ifc-step-${proj?.id ?? wp?.id ?? 'missing'}`,
    name: proj ? ifcSlotText(proj.args[2]) : (labels.importedProject || DEFAULT_IMPORTED_PROJECT_NAME),
    description: ifcSlotText(wp?.args[wpSlots.description]) || ifcSlotText(proj?.args[3]),
    startDate: ifcSlotText(wpStart) ? parseDateFromIFC(wpStart) : '',
    endDate: ifcSlotText(wpFinish) ? parseDateFromIFC(wpFinish) : '',
    calendarId: 'cal-default',
    createdAt: options.projectTimestampFallback?.createdAt ?? new Date().toISOString(),
    modifiedAt: options.projectTimestampFallback?.modifiedAt ?? new Date().toISOString(),
    author,
    company,
  };
}

function extractCalendar(entities: StepEntity[], entityMap: Map<string, StepEntity>): WorkCalendar {
  const cal = entities.find(e => e.type === 'IFCWORKCALENDAR');
  if (!cal) return createDefaultCalendar();
  return buildCalendarFromEntity(cal, entityMap, entities);
}

function applyHourModeIFC(
  tasks: Task[],
  projectCal: WorkCalendar,
  resourceCalendars: WorkCalendar[],
  taskTimeEntities: Map<string, StepEntity>,
): void {
  const libById = new Map(resourceCalendars.map(c => [c.id, c]));
  const effCalOf = (t: Task): WorkCalendar => (t.calendarId && libById.get(t.calendarId)) || projectCal;

  const subDayCals = new Set<WorkCalendar>();
  for (const t of tasks) {
    const e = taskTimeEntities.get(t.id);
    if (!e) continue;
    const effCal = effCalOf(t);
    const durMin = isoDurationToMinutes(stripQuotes(e.args[TASKTIME_SLOT.scheduleDuration] || ''));
    const durSignal = durMin != null && isSubDayMinutes(durMin, effCal.hoursPerDay);
    const dateSignal = [
      TASKTIME_SLOT.scheduleStart, TASKTIME_SLOT.scheduleFinish,
      TASKTIME_SLOT.earlyStart, TASKTIME_SLOT.earlyFinish,
      TASKTIME_SLOT.lateStart, TASKTIME_SLOT.lateFinish,
      TASKTIME_SLOT.actualStart, TASKTIME_SLOT.actualFinish,
    ].some(i => hasNonAnchorTime(stripQuotes(e.args[i] || ''), IFC_TIME_ANCHOR));
    if (durSignal || dateSignal) subDayCals.add(effCal);
  }

  promoteHourCalendars(
    [projectCal, ...resourceCalendars].filter(cal => !declaredScalarCalendars.has(cal)).map(cal => [cal, cal] as const),
    cal => subDayCals.has(cal),
    true,
  );

  for (const t of tasks) {
    const effCal = effCalOf(t);
    const minutePrecise = literalTimeCalendars.has(effCal) || !!effCal.workTime
      || (declaredScalarCalendars.has(effCal) && t.time.durationUnit === 'hours');
    if (!minutePrecise) {
      if (t.time.durationUnit === 'hours' && t.time.durationMinutes != null && effHoursPerDay(effCal) > 0) {
        t.time.scheduleDuration = hourTaskScheduleDuration(t.time.durationMinutes, effCal);
      }
      if (t.time.durationUnit === 'hours') readRemainingMinutes(t, taskTimeEntities.get(t.id));
      continue;
    }
    const e = taskTimeEntities.get(t.id);
    if (!e) continue;
    const durMin = isoDurationToMinutes(stripQuotes(e.args[TASKTIME_SLOT.scheduleDuration] || ''));
    if (t.time.durationUnit === 'hours') {
      const minutes = durMin != null ? durMin : (t.time.durationMinutes ?? 0);
      t.time.durationMinutes = minutes;
      if (effHoursPerDay(effCal) > 0) t.time.scheduleDuration = hourTaskScheduleDuration(minutes, effCal);
    } else {
      t.time.durationMinutes = undefined;
    }
    const toHour = (raw: string | undefined): string | undefined => {
      const q = stripQuotes(raw || '');
      if (!q || q === '$') return undefined;
      if (isDateOnly(q)) return q;
      return formatInstant(parseImportedInstant(q), 'hour');
    };
    const ss = toHour(e.args[TASKTIME_SLOT.scheduleStart]); if (ss) t.time.scheduleStart = ss;
    const sf = toHour(e.args[TASKTIME_SLOT.scheduleFinish]); if (sf) t.time.scheduleFinish = sf;
    const es = toHour(e.args[TASKTIME_SLOT.earlyStart]); if (es) t.time.earlyStart = es;
    const ef = toHour(e.args[TASKTIME_SLOT.earlyFinish]); if (ef) t.time.earlyFinish = ef;
    const ls = toHour(e.args[TASKTIME_SLOT.lateStart]); if (ls) t.time.lateStart = ls;
    const lf = toHour(e.args[TASKTIME_SLOT.lateFinish]); if (lf) t.time.lateFinish = lf;
    const as = toHour(e.args[TASKTIME_SLOT.actualStart]); if (as) t.time.actualStart = as;
    const af = toHour(e.args[TASKTIME_SLOT.actualFinish]); if (af) t.time.actualFinish = af;
    readRemainingMinutes(t, e);
  }
}

function applyTaskTimeRecords(
  tasks: Task[],
  taskTimeEntities: Map<string, StepEntity>,
  projectCal: WorkCalendar,
  resourceCalendars: WorkCalendar[],
): void {
  for (const task of tasks) {
    const e = taskTimeEntities.get(task.id);
    if (!e) continue;
    const t = task.time;
    const durations = readDayMeasureDurations(task);
    const effCal = resolveCalendar(task.calendarId, resourceCalendars, projectCal);
    const minutesPerDay = taskMinutesPerDay(task, effHoursPerDay(effCal));
    const parsedSlots = new Map<number, ReturnType<typeof parseIfcDuration> | null>();
    const slotDuration = (index: number) => {
      let parsed = parsedSlots.get(index);
      if (parsed === undefined) {
        const iso = stripQuotes(e.args[index] || '');
        parsed = !iso || iso === '$' ? null : parseIfcDuration(iso);
        parsedSlots.set(index, parsed);
      }
      return parsed;
    };
    const slotDays = (index: number) => slotDuration(index)?.days ?? 0;
    const slotMinutes = (index: number) => {
      const parsed = slotDuration(index);
      const minutes = parsed ? parsed.timeMinutes : null;
      const days = minutes === null ? 0 : parsed!.days;
      return minutes === null || days === 0 ? minutes : minutes + days * minutesPerDay;
    };
    if (t.durationUnit === 'hours' && slotDays(TASKTIME_SLOT.scheduleDuration) !== 0) {
      const minutes = slotMinutes(TASKTIME_SLOT.scheduleDuration)!;
      t.durationMinutes = minutes;
      if (effHoursPerDay(effCal) > 0) t.scheduleDuration = hourTaskScheduleDuration(minutes, effCal);
    }

    const durationRecord = durations?.ScheduleDuration;
    if (durationRecord && !task.isMilestone && slotMinutes(TASKTIME_SLOT.scheduleDuration) === durationRecord[1]) {
      t.durationUnit = 'days';
      t.scheduleDuration = durationRecord[0];
      delete t.durationMinutes;
    }

    const restMinutes = slotMinutes(TASKTIME_SLOT.remainingTime);
    if (t.durationUnit === 'hours' && restMinutes !== null && slotDays(TASKTIME_SLOT.remainingTime) !== 0) {
      t.remainingMinutes = restMinutes;
      t.remainingTime = hourRemainingDays(t, restMinutes);
    }
    const restRecord = durations?.RemainingTime;
    if (restMinutes !== null && t.durationUnit !== 'hours') {
      if (restRecord && restRecord[1] === restMinutes) t.remainingTime = restRecord[0];
      else if (minutesPerDay > 0) t.remainingTime = restMinutes / minutesPerDay;
      delete t.remainingMinutes;
    } else if (restMinutes !== null && restRecord && !durationRecord && restRecord[1] === restMinutes) {
      t.remainingTime = restRecord[0];
      delete t.remainingMinutes;
    }

    const exactMinutes = readExactMinutes(task);
    if (exactMinutes && t.durationUnit === 'hours') {
      const dur = exactMinutes.ScheduleDuration;
      if (dur && t.durationMinutes !== undefined && slotMinutes(TASKTIME_SLOT.scheduleDuration) === dur[1]) {
        t.durationMinutes = dur[0];
        if (effHoursPerDay(effCal) > 0) t.scheduleDuration = hourTaskScheduleDuration(dur[0], effCal);
      }
      const rest = exactMinutes.RemainingTime;
      if (rest && t.remainingMinutes !== undefined && restMinutes === rest[1]) {
        t.remainingMinutes = rest[0];
        t.remainingTime = hourRemainingDays(t, rest[0]);
      }
    }

    const actualMinutes = slotMinutes(TASKTIME_SLOT.actualDuration);
    const actualRecord = durations?.ActualDuration;
    if (actualMinutes !== null) {
      if (actualRecord && actualRecord[1] === actualMinutes) t.actualDuration = actualRecord[0];
      else if (minutesPerDay > 0) t.actualDuration = actualMinutes / minutesPerDay;
    }

    for (const [slot, field, minuteField] of [
      [TASKTIME_SLOT.totalFloat, 'totalFloat', 'totalFloatMinutes'],
      [TASKTIME_SLOT.freeFloat, 'freeFloat', 'freeFloatMinutes'],
    ] as const) {
      const minutes = slotMinutes(slot);
      if (minutes !== null && minutesPerDay > 0) {
        t[field] = minutes / minutesPerDay;
        t[minuteField] = minutes;
      }
    }

    const floats = readExactFloat(task);
    if (floats) {
      const exact = (key: 'TotalFloat' | 'FreeFloat', slot: number, apply: (days: number, minutes: number | null) => void) => {
        const record = floats[key];
        const raw = e.args[slot];
        if (!record || !raw || raw === '$' || (slotDuration(slot)?.timeMinutes ?? null) !== null) return;
        apply(record[0], record[1]);
      };
      exact('TotalFloat', TASKTIME_SLOT.totalFloat, (days, minutes) => {
        if (t.totalFloat !== wholeFloatDays(days)) return;
        t.totalFloat = days;
        if (minutes !== null) t.totalFloatMinutes = minutes;
      });
      exact('FreeFloat', TASKTIME_SLOT.freeFloat, (days, minutes) => {
        if (t.freeFloat !== wholeFloatDays(days)) return;
        t.freeFloat = days;
        if (minutes !== null) t.freeFloatMinutes = minutes;
      });
    }
  }
}

function readRemainingMinutes(t: Task, e: StepEntity | undefined): void {
  const remMin = e ? isoDurationToMinutes(stripQuotes(e.args[TASKTIME_SLOT.remainingTime] || '')) : null;
  if (remMin == null) return;
  t.time.remainingMinutes = remMin;
  if (t.time.durationUnit === 'hours') t.time.remainingTime = hourRemainingDays(t.time, remMin);
}

function recordedSlotsOf(e: StepEntity): RecordedFieldKey[] {
  const out: RecordedFieldKey[] = [];
  for (const key of ALL_RECORDED_SLOT_KEYS) {
    const arg = e.args[TASKTIME_SLOT[key]];
    if (arg && arg !== '$') out.push(key);
  }
  return out;
}

function extractTaskIdentityByStepId(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const { pset, objectRefs } of propertySetRelations(entities, entityMap, PSET.TaskIdentity)) {
    let internalId: string | undefined;
    for (const propRef of parseRefs(pset.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE'
        || stripQuotes(prop.args[0] || '') !== PROP.TaskIdentity.InternalTaskId) continue;
      const value = parseTypedValue(prop.args[2] || '');
      if (isValidPersistedIfcId(value)) internalId = value;
    }
    if (!internalId) continue;
    for (const objectRef of objectRefs) {
      if (entityMap.get(objectRef)?.type === 'IFCTASK') out.set(objectRef, internalId);
    }
  }
  return out;
}

function isValidPersistedIfcId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return false;
  }
  return true;
}

function stableIfcTaskId(
  taskEntity: StepEntity,
  persistedIds: Map<string, string>,
  usedIds: Set<string>,
): string {
  const globalId = ifcSlotText(taskEntity.args[TASK_SLOT.globalId]);
  const base = persistedIds.get(taskEntity.id)
    ?? (globalId ? `task-ifc-${globalId}` : `task-ifc-step-${taskEntity.id}`);
  let id = base;
  for (let duplicate = 2; usedIds.has(id); duplicate++) id = `${base}-dup-${duplicate}`;
  usedIds.add(id);
  return id;
}

function extractTasks(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  baselineTaskStepIds: Set<string> = new Set(),
  persistedIds: Map<string, string> = new Map(),
  hoursPerDay = 8,
  milestoneSlotDurations?: Map<string, number>,
): {
  tasks: Task[]; taskStepIdMap: Map<string, string>; taskTimeEntities: Map<string, StepEntity>;
  recordedFields: Record<string, RecordedFieldKey[]>; runningStatusIds: Set<string>;
} {
  const taskEntities = entities.filter(e => e.type === 'IFCTASK' && !baselineTaskStepIds.has(e.id));
  const tasks: Task[] = [];
  const taskStepIdMap = new Map<string, string>();
  const taskTimeEntities = new Map<string, StepEntity>();
  const recordedFields: Record<string, RecordedFieldKey[]> = {};
  const usedIds = new Set<string>();
  const runningStatusIds = new Set<string>();

  for (const te of taskEntities) {
    const id = stableIfcTaskId(te, persistedIds, usedIds);
    taskStepIdMap.set(te.id, id);

    const slots = taskSlots(te.args);

    const taskTimeRef = parseRef(te.args[slots.taskTime] || '');
    const ttEntity = taskTimeRef ? entityMap.get(taskTimeRef) : undefined;
    const time = ttEntity ? parseTaskTime(ttEntity, hoursPerDay) : createDefaultTaskTime(localTodayIso(), 5);
    if (ttEntity) taskTimeEntities.set(id, ttEntity);
    recordedFields[id] = ttEntity ? recordedSlotsOf(ttEntity) : [];

    if (ifcSlotText(te.args[slots.status]) === IFC_TASK_STATUS_RUNNING) runningStatusIds.add(id);

    const isMilestone = te.args[slots.isMilestone]?.includes('T') || false;
    if (isMilestone) {
      milestoneSlotDurations?.set(id, time.scheduleDuration);
      time.scheduleDuration = 0;
    }

    const priorityRaw = (te.args[slots.priority] || '').trim();
    let priority = DEFAULT_PRIORITY;
    if (priorityRaw && priorityRaw !== '$') {
      const p = parseInt(priorityRaw, 10);
      priority = Number.isFinite(p) ? p : DEFAULT_PRIORITY;
    }

    tasks.push({
      id,
      name: ifcSlotText(te.args[slots.name]) || 'Naamloze taak',
      description: ifcSlotText(te.args[slots.description]),
      wbsCode: ifcSlotText(te.args[slots.identification]),
      taskType: te.args[slots.predefinedType] ? parseTaskType(te.args[slots.predefinedType]) : 'CONSTRUCTION',
      customTaskTypeId: undefined,
      status: 'NOT_STARTED',
      isMilestone,
      priority,
      parentId: null,
      childIds: [],
      time,
      resourceIds: [],
    });
  }

  return { tasks, taskStepIdMap, taskTimeEntities, recordedFields, runningStatusIds };
}

/** Lees de OPS-catalogus defensief. Zonder metadata blijft een extern/oud USERDEFINED-bestand
 * gewoon USERDEFINED; ObjectType wordt daarbij niet als id geraden. Een geldige `color` blijft precies
 * zoals ze in het bestand staat; zonder (oud bestand, andere schrijver) krijgt de definitie een vaste,
 * vrije kleur (`withTaskTypeColors`, #856), die het volgende opslaan meeschrijft. */
function extractTaskTypeMeta(
  entities: StepEntity[], entityMap: Map<string, StepEntity>, tasks: Task[], taskStepIdMap: Map<string, string>,
): CustomTaskType[] {
  let raw: unknown;
  for (const pset of propertySetsNamed(entities, PSET.TaskTypes)) {
    for (const ref of parseRefs(pset.args[4] || '')) {
      const prop = entityMap.get(ref);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE' || stripQuotes(prop.args[0] || '') !== PROP.TaskTypes.TaskTypes) continue;
      raw = parseTypedValue(prop.args[2] || '');
    }
  }
  if (typeof raw !== 'string') return [];
  const definitions = readTaskTypeDefinitions(raw, entityMap, tasks, taskStepIdMap);
  return withTaskTypeColors(definitions);
}

function readTaskTypeDefinitions(
  raw: string, entityMap: Map<string, StepEntity>, tasks: Task[], taskStepIdMap: Map<string, string>,
): CustomTaskTypeDraft[] {
  try {
    const parsed = JSON.parse(raw) as { definitions?: unknown; taskTypeIds?: unknown };
    const definitions: CustomTaskTypeDraft[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    if (Array.isArray(parsed.definitions)) {
      for (const rawDefinition of parsed.definitions) {
        if (!rawDefinition || typeof rawDefinition !== 'object'
          || typeof (rawDefinition as CustomTaskType).id !== 'string'
          || typeof (rawDefinition as CustomTaskType).name !== 'string') continue;
        const color = (rawDefinition as { color?: unknown }).color;
        const definition: CustomTaskTypeDraft = {
          id: (rawDefinition as CustomTaskType).id.trim(),
          name: (rawDefinition as CustomTaskType).name.trim(),
          ...(isTaskTypeColor(color) ? { color } : {}),
        };
        const nameKey = definition.name.toLocaleLowerCase();
        if (!definition.id || !definition.name || seenIds.has(definition.id) || seenNames.has(nameKey)) continue;
        seenIds.add(definition.id);
        seenNames.add(nameKey);
        definitions.push(definition);
      }
    }
    if (!parsed.taskTypeIds || typeof parsed.taskTypeIds !== 'object') return definitions;
    const byStep = new Map<string, string>(taskStepIdMap);
    const byTaskId = new Map(tasks.map(t => [t.id, t]));
    for (const [stepId, entity] of entityMap) {
      if (entity.type !== 'IFCTASK') continue;
      const taskId = byStep.get(stepId);
      const typeId = (parsed.taskTypeIds as Record<string, unknown>)[stripQuotes(entity.args[0] || '')];
      const task = taskId ? byTaskId.get(taskId) : undefined;
      if (task && typeof typeId === 'string' && typeId.trim()) {
        task.taskType = 'USERDEFINED';
        task.customTaskTypeId = typeId.trim();
      }
    }
    return definitions;
  } catch { return []; }
}

function workTimeDateRange(wt: StepEntity): { startDate: string; endDate: string } | null {
  const start = optDate(wt.args[4]);
  const end = optDate(wt.args[5]);
  if (!start && !end) return null;
  return { startDate: start ?? end!, endDate: end ?? start! };
}

function fillEmptyComputedDateSlots(
  tasks: Task[],
  taskTimeEntities: Map<string, StepEntity>,
  recordedFields: Record<string, RecordedFieldKey[]>,
): void {
  for (const t of tasks) {
    if (!taskTimeEntities.has(t.id)) continue;
    const present = new Set(recordedFields[t.id] ?? []);
    if (!present.has('earlyStart')) t.time.earlyStart = t.time.scheduleStart;
    if (!present.has('earlyFinish')) t.time.earlyFinish = t.time.scheduleFinish;
    if (!present.has('lateStart')) t.time.lateStart = t.time.scheduleStart;
    if (!present.has('lateFinish')) t.time.lateFinish = t.time.scheduleFinish;
  }
}

function optDate(s: string | undefined): string | undefined {
  return s && s !== '$' ? parseDateFromIFC(s) : undefined;
}
function taskTimeReadHelpers(hoursPerDay: number): TaskTimeReadHelpers {
  return {
    parseDate: (arg) => parseDateFromIFC(arg || ''),
    parseDur: (arg) => parseDurationDays(arg || '', hoursPerDay),
    optDate,
    optDur: (s) => (s && s !== '$' ? parseDurationDays(s, hoursPerDay) : undefined),
  };
}

function parseTaskTime(e: StepEntity, hoursPerDay: number): TaskTime {
  const time = {} as TaskTime;
  const helpers = taskTimeReadHelpers(hoursPerDay);
  for (let i = 0; i < IFC_TASKTIME_SLOTS.length; i++) {
    IFC_TASKTIME_SLOTS[i].read?.(time, e.args[i], helpers);
  }
  const rawDuration = stripQuotes(e.args[TASKTIME_SLOT.scheduleDuration] || '');
  const hasTimeComponent = /^-?P[^T]*T/i.test(rawDuration);
  time.durationUnit = hasTimeComponent ? 'hours' : 'days';
  if (hasTimeComponent) {
    const minutes = isoDurationToMinutes(rawDuration);
    if (minutes != null) time.durationMinutes = minutes;
  }
  return time;
}

function extractSequences(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  p6BoundarySequenceGuids: ReadonlySet<string>,
  dayMeasureLags: ReadonlyMap<string, DayMeasureRecord>,
  exactMinuteLags: ReadonlyMap<string, ExactMinutesRecord>,
  hoursPerDay: number,
  guidLog: Record<string, string>,
  stepLog: Record<string, string> | undefined,
  lagHoursPerDay: (predId: string, succId: string) => number,
): Sequence[] {
  const seqEntities = entities.filter(e => e.type === 'IFCRELSEQUENCE');
  const sequences: Sequence[] = [];
  const usedIds = new Set<string>();

  for (const se of seqEntities) {
    const predRef = parseRef(se.args[SEQUENCE_SLOT.relatingProcess] || '');
    const succRef = parseRef(se.args[SEQUENCE_SLOT.relatedProcess] || '');
    if (!predRef || !succRef) continue;

    const predId = taskStepIdMap.get(predRef);
    const succId = taskStepIdMap.get(succRef);
    if (!predId || !succId) continue;

    let lagDays = 0;
    let lagUnit: Sequence['lagUnit'];
    let lagPercent: number | undefined;
    let lagMinutes: number | undefined;
    const lagRef = parseRef(se.args[SEQUENCE_SLOT.timeLag] || '');
    if (lagRef) {
      const lagEntity = entityMap.get(lagRef);
      if (lagEntity && lagEntity.type === 'IFCLAGTIME') {
        const lagValue = lagValueSlot(lagEntity.args);
        const durType = (lagEntity.args[lagTimeSlots(lagEntity.args).durationType] || '').trim();
        if (lagValue.kind === LAG_SLOT.ratio) {
          lagPercent = Math.round(parseFloat(lagValue.text) * 100 * 1e6) / 1e6;
        } else {
          const raw = stripQuotes(lagValue.text);
          const timeMinutes = isoDurationToMinutes(raw);
          if (timeMinutes != null) {
            lagMinutes = timeMinutes + isoDurationLeadingDays(raw) * (/ELAPSEDTIME/i.test(durType) ? 1440 : lagHoursPerDay(predId, succId) * 60);
            lagDays = 0;
          } else {
            lagMinutes = undefined;
            lagDays = parseDurationDays(lagValue.text, hoursPerDay);
          }
        }
        if (/ELAPSEDTIME/i.test(durType)) lagUnit = 'ELAPSEDTIME';
      }
    }
    const dayRecord = dayMeasureLags.get(stripQuotes(se.args[SEQUENCE_SLOT.globalId] || ''));
    if (dayRecord && lagMinutes !== undefined && lagPercent === undefined && lagMinutes === dayRecord[1]) {
      lagDays = dayRecord[0];
      lagMinutes = undefined;
    }
    const exactRecord = exactMinuteLags.get(stripQuotes(se.args[SEQUENCE_SLOT.globalId] || ''));
    if (exactRecord && lagMinutes !== undefined && lagPercent === undefined && lagMinutes === exactRecord[1]) {
      lagMinutes = exactRecord[0];
    }

    const seq: Sequence = {
      id: stableIdFromGuid('seq', 'seq', se, usedIds, guidLog, stepLog),
      predecessorId: predId,
      successorId: succId,
      type: parseSequenceType(se.args[SEQUENCE_SLOT.sequenceType] || ''),
      lagDays,
    };
    if (lagUnit) seq.lagUnit = lagUnit;
    if (lagPercent !== undefined) seq.lagPercent = lagPercent;
    if (lagMinutes !== undefined) seq.lagMinutes = lagMinutes;
    if (p6BoundarySequenceGuids.has(stripQuotes(se.args[SEQUENCE_SLOT.globalId] || ''))) {
      seq.p6StartAtPredecessorFinishBoundary = true;
    }
    sequences.push(seq);
  }

  return sequences;
}

function extractSequenceMeta(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  liveTaskStepIds: ReadonlySet<string>,
): { boundaryGuids: Set<string>; dayMeasureLags: Map<string, DayMeasureRecord>; exactMinuteLags: Map<string, ExactMinutesRecord> } {
  const relevantScheduleIds = new Set<string>();
  for (const entity of entities) {
    if (entity.type === 'IFCRELNESTS') {
      const scheduleId = parseRef(entity.args[4] || '');
      const schedule = scheduleId ? entityMap.get(scheduleId) : undefined;
      if (schedule?.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(schedule.args)
        && parseRefs(entity.args[5] || '').some(id => liveTaskStepIds.has(id))) {
        relevantScheduleIds.add(scheduleId!);
      }
    } else if (entity.type === 'IFCRELASSIGNSTOCONTROL') {
      const scheduleId = parseRef(entity.args[6] || '');
      const schedule = scheduleId ? entityMap.get(scheduleId) : undefined;
      if (schedule?.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(schedule.args)
        && parseRefs(entity.args[4] || '').some(id => liveTaskStepIds.has(id))) {
        relevantScheduleIds.add(scheduleId!);
      }
    }
  }

  const accepted: Set<string>[] = [];
  const acceptedDayMeasure: Map<string, DayMeasureRecord>[] = [];
  const acceptedExactMinutes: Map<string, ExactMinutesRecord>[] = [];
  for (const { pset: entity, objectRefs: owners } of propertySetRelations(entities, entityMap, PSET.Sequences)) {
    if (owners.length !== 1 || !relevantScheduleIds.has(owners[0])) continue;
    for (const propRef of parseRefs(entity.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const propName = stripQuotes(prop.args[0] || '');
      if (propName === DAY_MEASURE_LAGS_PROP) {
        const records = parseDayMeasureLags(parseTypedValue(prop.args[2] || ''));
        if (records) acceptedDayMeasure.push(records);
        continue;
      }
      if (propName === EXACT_MINUTE_LAGS_PROP) {
        const records = parseDayMeasureLags(parseTypedValue(prop.args[2] || ''));
        if (records) acceptedExactMinutes.push(records);
        continue;
      }
      if (propName !== PROP.Sequences.P6StartAtPredecessorFinishBoundarySequenceGuids) continue;
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string') continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every(value => typeof value === 'string' && value.length > 0)) {
          accepted.push(new Set(parsed));
        }
      } catch { }
    }
  }
  return {
    boundaryGuids: accepted.length === 1 ? accepted[0] : new Set(),
    dayMeasureLags: acceptedDayMeasure.length === 1 ? acceptedDayMeasure[0] : new Map(),
    exactMinuteLags: acceptedExactMinutes.length === 1 ? acceptedExactMinutes[0] : new Map(),
  };
}

function parseTypedValue(s: string): CustomFieldValue | undefined {
  const m = (s || '').trim().match(/^IFC\w+\s*\(([\s\S]*)\)$/i);
  if (!m) return undefined;
  const inner = m[1].trim();
  if (inner === '.T.') return true;
  if (inner === '.F.') return false;
  if (inner.startsWith("'")) return stripQuotes(inner);
  const n = parseFloat(inner);
  return Number.isFinite(n) ? n : undefined;
}

interface IfcSchemaMarkers {
  confirmed: boolean;
  unconfirmed?: string;
}

function extractStructure(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  project: Project,
  tasks: Task[],
  taskStepIdMap: Map<string, string>,
  libraryPoolOut: { value: import('@/types/library').CompanyPool | undefined },
  projectStartRecorded: { value: boolean },
  ifcSchemaMarkers: IfcSchemaMarkers,
  projectDataInSettings: boolean,
): { activityCodeTypes: ActivityCodeType[]; customFieldDefs: CustomFieldDef[] } {
  let activityCodeTypes: ActivityCodeType[] = [];
  let customFieldDefs: CustomFieldDef[] = [];

  for (const e of propertySetsNamed(entities, PSET.StructureMeta)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string') continue;
      try {
        const meta = JSON.parse(raw);
        if (Array.isArray(meta.activityCodeTypes)) activityCodeTypes = meta.activityCodeTypes;
        if (Array.isArray(meta.customFieldDefs)) customFieldDefs = meta.customFieldDefs;
      } catch { }
    }
  }

  if (activityCodeTypes.length === 0 && customFieldDefs.length === 0) {
    for (const e of entities) {
      if (e.type !== 'IFCPROPERTYSETTEMPLATE') continue;
      const setName = stripQuotes(e.args[2] || '');
      for (const tmplRef of parseRefs(e.args[6] || '')) {
        const tmpl = entityMap.get(tmplRef);
        if (!tmpl || tmpl.type !== 'IFCSIMPLEPROPERTYTEMPLATE') continue;
        const name = stripQuotes(tmpl.args[2] || '');
        const templateType = (tmpl.args[4] || '').replace(/\./g, '').trim();
        if (setName === PSET.CustomFields && templateType === 'P_SINGLEVALUE') {
          const measure = stripQuotes(tmpl.args[5] || '').toLowerCase();
          customFieldDefs.push({ id: generateId('cfd'), name, type: MEASURE_TO_FIELD[measure] ?? 'text' });
        } else if (setName === PSET.ActivityCodes && templateType === 'P_ENUMERATEDVALUE') {
          const enumEntity = entityMap.get(parseRef(tmpl.args[7] || '') || '');
          const values = enumEntity && enumEntity.type === 'IFCPROPERTYENUMERATION'
            ? splitArgs((enumEntity.args[1] || '').replace(/^\(|\)$/g, ''))
                .map(v => parseTypedValue(v))
                .filter((v): v is string => typeof v === 'string')
                .map(code => ({ id: generateId('acv'), code }))
            : [];
          activityCodeTypes.push({ id: generateId('act'), name, values });
        }
      }
    }
  }

  const typeByName = new Map(activityCodeTypes.map(t => [t.name, t]));
  const defByName = new Map(customFieldDefs.map(d => [d.name, d]));
  const taskById = new Map(tasks.map(t => [t.id, t]));

  for (const { pset, name: psetName, objectRefs } of propertySetRelations(entities, entityMap)) {
    const props = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p);

    const perTask = PER_TASK_PSET_BY_NAME.get(psetName);
    if (perTask) {
      const singleValueProps = props
        .filter(p => p.type === 'IFCPROPERTYSINGLEVALUE')
        .map(p => ({ name: stripQuotes(p.args[0] || ''), value: parseTypedValue(p.args[2] || ''), raw: p.args[2] || '' }));
      for (const objRef of objectRefs) {
        const taskId = taskStepIdMap.get(objRef);
        const task = taskId ? taskById.get(taskId) : undefined;
        if (task) perTask.apply(task, singleValueProps);
      }
      continue;
    }

    if (psetName === PSET.Library) {
      for (const prop of props) {
        if (prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
        if (stripQuotes(prop.args[0] || '') !== PROP.Library.pool) continue;
        const v = parseTypedValue(prop.args[2] || '');
        if (typeof v === 'string' && v) {
          try {
            libraryPoolOut.value = JSON.parse(v) as import('@/types/library').CompanyPool;
          } catch { }
        }
      }
      continue;
    }

    if (psetName === PSET.ProjectSettings) {
      for (const prop of props) {
        if (prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
        const name = stripQuotes(prop.args[0] || '');
        const v = parseTypedValue(prop.args[2] || '');
        if (name === PROP.ProjectSettings.InternalProjectId) {
          if (isValidPersistedIfcId(v)) project.id = v;
        } else if (name === PROP.ProjectSettings.wbsAutoNumber) {
          if (typeof v === 'boolean') project.wbsAutoNumber = v;
        } else if (name === PROP.ProjectSettings.DefaultTaskDurationUnit) {
          if (v === 'days' || v === 'hours') project.defaultTaskDurationUnit = v;
        } else if (name === PROP.ProjectSettings.DefaultWorkRule) {
          if (typeof v === 'string' && (WORK_RULES as readonly string[]).includes(v)) project.defaultWorkRule = v as WorkRule;
        } else if (name === PROP.ProjectSettings.StatusDate) {
          if (typeof v === 'string' && v) project.statusDate = readIfcDate(prop.args[2] || '', v, importStatusDate);
        } else if (name === PROP.ProjectSettings.ProgressMode) {
          if (v === 'PROGRESS_OVERRIDE' || v === 'RETAINED_LOGIC') project.progressMode = v;
        } else if (name === PROP.ProjectSettings.ProjectStartDate || name === PROP.ProjectSettings.ProjectEndDate) {
          const date = typeof v !== 'string' ? '' : readIfcDate(prop.args[2] || '', v, (x) => x.substring(0, 10));
          if (name === PROP.ProjectSettings.ProjectStartDate) { project.startDate = date; projectStartRecorded.value = true; }
          else project.endDate = date;
        } else if (name === PROP.ProjectSettings.CreatedAt) {
          if (typeof v === 'string' && v) project.createdAt = v;
        } else if (name === PROP.ProjectSettings.ModifiedAt) {
          if (typeof v === 'string' && v) project.modifiedAt = v;
        } else if (name === PROP.ProjectSettings.CompanyId) {
          if (typeof v === 'string' && v) project.companyId = v;
        } else if (name === PROP.ProjectSettings.CompanyName) {
          if (typeof v === 'string' && v) project.companyName = v;
        } else if (name === PROP.ProjectSettings.IfcSchemaConfirmed) {
          if (v === true) ifcSchemaMarkers.confirmed = true;
        } else if (name === PROP.ProjectSettings.IfcSchemaUnconfirmed) {
          if (typeof v === 'string' && v) ifcSchemaMarkers.unconfirmed = v;
        } else if (name === PROP.ProjectSettings.P6ProjectCode) {
          if (typeof v === 'string' && v) project.p6ProjectCode = v;
        } else if (name === PROP.ProjectSettings.DependentProjectsFolder) {
          if (typeof v === 'string' && v) project.dependentProjectsFolder = v;
        } else if (name === PROP.ProjectSettings.AnchorsFromOpenDocuments) {
          if (v === true) project.anchorsFromOpenDocuments = true;
        } else if (projectDataInSettings && name === PROP.ProjectSettings.ProjectName) {
          project.name = typeof v === 'string' ? v : '';
        } else if (projectDataInSettings && name === PROP.ProjectSettings.ProjectDescription) {
          project.description = typeof v === 'string' ? v : '';
        }
      }
      continue;
    }

    if (psetName !== PSET.CustomFields && psetName !== PSET.ActivityCodes) continue;
    for (const objRef of objectRefs) {
      const taskId = taskStepIdMap.get(objRef);
      const task = taskId ? taskById.get(taskId) : undefined;
      if (!task) continue;
      const explicitValueIds = new Map<string, string>();
      if (psetName === PSET.ActivityCodes) {
        for (const prop of props) {
          const name = stripQuotes(prop.args[0] || '');
          if (prop.type !== 'IFCPROPERTYSINGLEVALUE' || !name.endsWith(ACTIVITY_CODE_ID_SUFFIX)) continue;
          const id = parseTypedValue(prop.args[2] || '');
          if (typeof id === 'string') explicitValueIds.set(name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length), id);
        }
      }
      for (const prop of props) {
        const name = stripQuotes(prop.args[0] || '');
        if (psetName === PSET.CustomFields && prop.type === 'IFCPROPERTYSINGLEVALUE') {
          const def = defByName.get(name);
          const parsed = parseTypedValue(prop.args[2] || '');
          const value = def?.type === 'date' && typeof parsed === 'string' ? readIfcDate(prop.args[2] || '', parsed) : parsed;
          if (def && value !== undefined) {
            task.customFields = { ...(task.customFields ?? {}), [def.id]: value };
          }
        } else if (psetName === PSET.ActivityCodes && prop.type === 'IFCPROPERTYENUMERATEDVALUE') {
          const type = typeByName.get(name);
          const codes = splitArgs((prop.args[2] || '').replace(/^\(|\)$/g, ''))
            .map(v => parseTypedValue(v))
            .filter((v): v is string => typeof v === 'string');
          const explicitId = explicitValueIds.get(name);
          const value = (explicitId !== undefined ? type?.values.find(v => v.id === explicitId && v.code === codes[0]) : undefined)
            ?? type?.values.find(v => v.code === codes[0]);
          if (type && value) {
            task.activityCodes = { ...(task.activityCodes ?? {}), [type.id]: value.id };
          }
        }
      }
    }
  }

  return { activityCodeTypes, customFieldDefs };
}

function extractNesting(
  entities: StepEntity[],
  _entityMap: Map<string, StepEntity>,
  tasks: Task[],
  taskStepIdMap: Map<string, string>,
): void {
  const nestEntities = entities.filter(e => e.type === 'IFCRELNESTS');
  const taskById = new Map<string, Task>(tasks.map(t => [t.id, t]));
  const childIdsByParent = new Map<Task, Set<string>>();

  for (const ne of nestEntities) {
    const parentRef = parseRef(ne.args[4] || '');
    if (!parentRef) continue;
    const parentId = taskStepIdMap.get(parentRef);
    if (!parentId) continue;
    const parent = taskById.get(parentId);
    if (!parent) continue;

    let childIds = childIdsByParent.get(parent);
    if (!childIds) {
      childIds = new Set(parent.childIds);
      childIdsByParent.set(parent, childIds);
    }
    const childRefs = parseRefs(ne.args[5] || '');
    for (const childRef of childRefs) {
      const childId = taskStepIdMap.get(childRef);
      if (!childId) continue;
      const child = taskById.get(childId);
      if (!child) continue;
      child.parentId = parentId;
      if (!childIds.has(childId)) {
        childIds.add(childId);
        parent.childIds.push(childId);
      }
    }
  }
}

function extractResources(
  entities: StepEntity[],
  _entityMap: Map<string, StepEntity>,
  guidLog: Record<string, string>,
): { resources: Resource[]; resourceStepIdMap: Map<string, string>; resourceGuidMap: Map<string, string> } {
  const resources: Resource[] = [];
  const usedIds = new Set<string>();
  const resourceStepIdMap = new Map<string, string>();
  const resourceGuidMap = new Map<string, string>();

  for (const e of entities) {
    const mappedType = IFC_TO_RESOURCE_TYPE[e.type];
    if (!mappedType) continue;
    const resType: ResourceType = mappedType === 'MATERIAL'
      && ifcSlotText(e.args[RESOURCE_SLOT.objectType]) === COST_RESOURCE_OBJECT_TYPE
      && (e.args[RESOURCE_SLOT.predefinedType] ?? '').trim().toUpperCase() === '.USERDEFINED.'
      ? 'COST'
      : mappedType;

    const id = stableIdFromGuid('res', 'res', e, usedIds, guidLog);
    resourceStepIdMap.set(e.id, id);
    resourceGuidMap.set(stripQuotes(e.args[RESOURCE_SLOT.globalId] || ''), id);

    resources.push({
      id,
      name: ifcSlotText(e.args[RESOURCE_SLOT.name]) || 'Resource',
      type: resType,
      description: ifcSlotText(e.args[RESOURCE_SLOT.description]),
      maxUnits: 1,
    });
  }

  return { resources, resourceStepIdMap, resourceGuidMap };
}

function extractResourceMeta(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  resources: Resource[],
  resourceStepIdMap: Map<string, string>,
  resourceGuidMap: Map<string, string>,
): void {
  const resourceById = new Map(resources.map(r => [r.id, r]));
  for (const { pset, objectRefs } of propertySetRelations(entities, entityMap, PSET.Resource)) {
    const props = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p && p.type === 'IFCPROPERTYSINGLEVALUE');

    for (const objRef of objectRefs) {
      const resId = resourceStepIdMap.get(objRef);
      const res = resId ? resourceById.get(resId) : undefined;
      if (!res) continue;

      for (const prop of props) {
        const name = stripQuotes(prop.args[0] || '');
        const value = parseTypedValue(prop.args[2] || '');
        if (name === PROP.Resource.MaxUnits && typeof value === 'number') {
          res.maxUnits = value;
        } else if (name === PROP.Resource.CostPerHour && typeof value === 'number') {
          res.costPerHour = value;
        } else if (name === PROP.Resource.UnitOfMeasure && typeof value === 'string') {
          res.unitOfMeasure = value;
        } else if (name === PROP.Resource.Color && typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value)) {
          res.color = value;
        } else if (name === PROP.Resource.AvailabilitySteps && typeof value === 'string') {
          const steps: AvailabilityStep[] = value
            .split(';')
            .map(pair => {
              const [from, maxUnitsStr] = pair.split(':');
              return { from: (from || '').trim(), maxUnits: parseFloat(maxUnitsStr) };
            })
            .filter(s => s.from && Number.isFinite(s.maxUnits));
          if (steps.length > 0) res.availabilitySteps = steps;
        } else if (name === PROP.Resource.ParentGuid && typeof value === 'string' && !res.parentId) {
          const parentId = resourceGuidMap.get(value);
          if (parentId) res.parentId = parentId;
        } else if (name === PROP.Resource.LibraryOrigin && typeof value === 'string' && value && !res.libraryOrigin) {
          try {
            const parsed = JSON.parse(value);
            if (parsed && typeof parsed.companyId === 'string' && typeof parsed.libraryItemId === 'string'
                && typeof parsed.poolVersion === 'number') {
              if ('syncedHash' in parsed && typeof parsed.syncedHash !== 'string') delete parsed.syncedHash;
              res.libraryOrigin = parsed;
            }
          } catch { }
        }
      }
    }
  }
}

function extractCrewNesting(
  entities: StepEntity[],
  resources: Resource[],
  resourceStepIdMap: Map<string, string>,
): void {
  const resourceById = new Map(resources.map(r => [r.id, r]));
  for (const ne of entities) {
    if (ne.type !== 'IFCRELNESTS') continue;
    const parentRef = parseRef(ne.args[4] || '');
    if (!parentRef) continue;
    const parentId = resourceStepIdMap.get(parentRef);
    if (!parentId) continue;

    const childRefs = parseRefs(ne.args[5] || '');
    for (const childRef of childRefs) {
      const childId = resourceStepIdMap.get(childRef);
      const child = childId ? resourceById.get(childId) : undefined;
      if (child) child.parentId = parentId;
    }
  }
}

function parseIntList(s: string): number[] {
  const inner = (s || '').trim().replace(/^\(|\)$/g, '');
  if (!inner) return [];
  return inner.split(',').map(x => parseInt(x.trim(), 10)).filter(Number.isFinite);
}

interface PropertySetRelation {
  pset: StepEntity;
  name: string;
  objectRefs: readonly string[];
}

interface PropertySetIndex {
  all: PropertySetRelation[];
  byName: Map<string, PropertySetRelation[]>;
  calendarsByTarget: Map<string, PropertySetRelation[]>;
}

const propertySetRelationIndex = new WeakMap<StepEntity[], PropertySetIndex>();
const propertySetNameIndex = new WeakMap<StepEntity[], Map<string, StepEntity[]>>();

function propertySetsNamed(entities: StepEntity[], name: string): readonly StepEntity[] {
  let index = propertySetNameIndex.get(entities);
  if (!index) {
    index = new Map();
    for (const e of entities) {
      if (e.type !== 'IFCPROPERTYSET') continue;
      const key = stripQuotes(e.args[2] || '');
      let named = index.get(key);
      if (!named) { named = []; index.set(key, named); }
      named.push(e);
    }
    propertySetNameIndex.set(entities, index);
  }
  return index.get(name) ?? [];
}

function propertySets(entities: StepEntity[], entityMap: Map<string, StepEntity>): PropertySetIndex {
  let index = propertySetRelationIndex.get(entities);
  if (!index) {
    index = { all: [], byName: new Map(), calendarsByTarget: new Map() };
    for (const rel of entities) {
      if (rel.type !== 'IFCRELDEFINESBYPROPERTIES') continue;
      const pset = entityMap.get(parseRef(rel.args[5] || '') || '');
      if (!pset || pset.type !== 'IFCPROPERTYSET') continue;
      const entry = { pset, name: stripQuotes(pset.args[2] || ''), objectRefs: parseRefs(rel.args[4] || '') };
      index.all.push(entry);
      let named = index.byName.get(entry.name);
      if (!named) { named = []; index.byName.set(entry.name, named); }
      named.push(entry);
      if (entry.name === PSET.Calendar) {
        for (const target of new Set(entry.objectRefs)) {
          let targets = index.calendarsByTarget.get(target);
          if (!targets) { targets = []; index.calendarsByTarget.set(target, targets); }
          targets.push(entry);
        }
      }
    }
    propertySetRelationIndex.set(entities, index);
  }
  return index;
}

function propertySetRelations(
  entities: StepEntity[], entityMap: Map<string, StepEntity>, name?: string,
): readonly PropertySetRelation[] {
  const index = propertySets(entities, entityMap);
  return name === undefined ? index.all : index.byName.get(name) ?? [];
}

function* opsCalendarPsetProps(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): Generator<StepEntity[]> {
  for (const { pset } of propertySets(entities, entityMap).calendarsByTarget.get(calStepId) ?? []) {
    yield parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p && p.type === 'IFCPROPERTYSINGLEVALUE');
  }
}

function extractCalendarGeneration(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): CalendarGeneration | undefined {
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    let ruleSetId: HolidayCountry | undefined;
    let region: string | undefined;
    let breakChoice: CalendarGeneration['breakChoice'];
    let generatedFromYear: number | undefined;
    let generatedToYear: number | undefined;
    for (const prop of props) {
      const name = stripQuotes(prop.args[0] || '');
      const value = parseTypedValue(prop.args[2] || '');
      if (name === PROP.Calendar.RuleSetId && typeof value === 'string') ruleSetId = value as HolidayCountry;
      else if (name === PROP.Calendar.Region && typeof value === 'string') region = value;
      else if (name === PROP.Calendar.BreakChoice && typeof value === 'string') breakChoice = value as CalendarGeneration['breakChoice'];
      else if (name === PROP.Calendar.GeneratedFromYear && typeof value === 'number') generatedFromYear = value;
      else if (name === PROP.Calendar.GeneratedToYear && typeof value === 'number') generatedToYear = value;
    }
    if (!ruleSetId || generatedFromYear === undefined || generatedToYear === undefined) continue;

    return {
      ruleSetId,
      ...(region ? { region } : {}),
      ...(breakChoice ? { breakChoice } : {}),
      generatedFromYear,
      generatedToYear,
    };
  }
  return undefined;
}

function extractCalendarLibraryOrigin(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): LibraryOrigin | undefined {
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    for (const prop of props) {
      if (stripQuotes(prop.args[0] || '') !== PROP.Calendar.LibraryOrigin) continue;
      const value = parseTypedValue(prop.args[2] || '');
      if (typeof value !== 'string' || !value) continue;
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed.companyId === 'string' && typeof parsed.libraryItemId === 'string'
            && typeof parsed.poolVersion === 'number') {
          if ('syncedHash' in parsed && typeof parsed.syncedHash !== 'string') delete parsed.syncedHash;
          return parsed as LibraryOrigin;
        }
      } catch { }
    }
  }
  return undefined;
}

function extractCalendarHoursPerDay(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): number | undefined {
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    for (const prop of props) {
      if (stripQuotes(prop.args[0] || '') !== PROP.Calendar.HoursPerDay) continue;
      const value = parseTypedValue(prop.args[2] || '');
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    }
  }
  return undefined;
}

function extractCalendarSimpleBreak(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): Pick<WorkCalendar, 'simpleBreakStartMinute' | 'simpleBreakDurationMinutes'> {
  const result: Pick<WorkCalendar, 'simpleBreakStartMinute' | 'simpleBreakDurationMinutes'> = {};
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    for (const prop of props) {
      const value = parseTypedValue(prop.args[2] || '');
      if (typeof value !== 'number' || !Number.isInteger(value)) continue;
      if (stripQuotes(prop.args[0] || '') === PROP.Calendar.SimpleBreakStart) result.simpleBreakStartMinute = value;
      if (stripQuotes(prop.args[0] || '') === PROP.Calendar.SimpleBreakDuration) result.simpleBreakDurationMinutes = value;
    }
  }
  return result;
}

function extractCalendarHourMeta(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): { hourMode?: boolean; literalTimes?: boolean } & Partial<Pick<WorkCalendar, 'workStartHour' | 'workEndHour'>> {
  const result: { hourMode?: boolean; literalTimes?: boolean } & Partial<Pick<WorkCalendar, 'workStartHour' | 'workEndHour'>> = {};
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    for (const prop of props) {
      const name = stripQuotes(prop.args[0] || '');
      const value = parseTypedValue(prop.args[2] || '');
      if (name === PROP.Calendar.LiteralTimes && value === true) result.literalTimes = true;
      else if (name === PROP.Calendar.IsHourCalendar && typeof value === 'boolean') result.hourMode = value;
      else if (name === PROP.Calendar.WorkStartHour && typeof value === 'number' && value >= 0 && value <= 24) {
        result.workStartHour = value;
      } else if (name === PROP.Calendar.WorkEndHour && typeof value === 'number' && value >= 0 && value <= 24) {
        result.workEndHour = value;
      }
    }
  }
  return result;
}

function legacyScalarFromEffectiveBands(
  periods: { start: number; end: number }[],
  calendar: WorkCalendar,
  hoursPerDayProp: number | undefined,
): Pick<WorkCalendar, 'workStartHour' | 'workEndHour' | 'hoursPerDay'> | undefined {
  const hasSimpleBreak = calendar.simpleBreakStartMinute !== undefined
    || calendar.simpleBreakDurationMinutes !== undefined;
  if (hoursPerDayProp === undefined && !hasSimpleBreak) return undefined;
  if (periods.length !== 2) return undefined;
  const bands = canonicalizeBands({ 1: periods }).bands.byWeekday[1];
  const start = bands[0].start;
  const end = bands[bands.length - 1].end;
  if (end > 24 * 60) return undefined;
  const hoursPerDay = hoursPerDayProp ?? (end - start) / 60;
  const reseeded = seedScalarBands(
    start, end, hoursPerDay, calendar.simpleBreakStartMinute, calendar.simpleBreakDurationMinutes,
  );
  if (JSON.stringify(reseeded) !== JSON.stringify(bands)) return undefined;
  return { workStartHour: start / 60, workEndHour: end / 60, hoursPerDay };
}

const declaredScalarCalendars = new WeakSet<WorkCalendar>();
const literalTimeCalendars = new WeakSet<WorkCalendar>();

function extractCalendarExceptionMetadata(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): {
  workingExceptionIds?: Set<string>;
  workingExceptionKeys?: Set<string>;
  p6Source?: 'XER';
  p6NonWorkPenaltyDates?: string[];
  p6NonWorkPenaltyDatesState?: import('@/types/calendar').P6NonWorkPenaltyDatesState;
} {
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    const result: {
      workingExceptionIds?: Set<string>;
      workingExceptionKeys?: Set<string>;
      p6Source?: 'XER';
      p6NonWorkPenaltyDates?: string[];
      p6NonWorkPenaltyDatesState?: import('@/types/calendar').P6NonWorkPenaltyDatesState;
    } = {};
    let p6SourceSeen = false;
    let rejectedDiagnosticSeen = false;
    let penaltyState: import('@/types/calendar').P6NonWorkPenaltyDatesState = 'ABSENT';
    let candidatePenaltyDates: string[] | undefined;
    for (const prop of props) {
      const name = stripQuotes(prop.args[0] || '');
      if (name !== PROP.Calendar.WorkingExceptionIds && name !== PROP.Calendar.WorkingExceptionKeysV1 && name !== PROP.Calendar.P6Source
        && name !== PROP.Calendar.P6NonWorkPenaltyDates && name !== PROP.Calendar.P6NonWorkPenaltyDatesState) continue;
      if (name === PROP.Calendar.WorkingExceptionKeysV1) result.workingExceptionKeys = new Set();
      const value = parseTypedValue(prop.args[2] || '');
      if (typeof value !== 'string' || !value) continue;
      if (name === PROP.Calendar.P6NonWorkPenaltyDatesState) {
        if (value === 'REJECTED') rejectedDiagnosticSeen = true;
        continue;
      }
      if (name === PROP.Calendar.P6Source) {
        if (value === 'XER') p6SourceSeen = true;
        continue;
      }
      try {
        const parsed = JSON.parse(value);
        if (name === PROP.Calendar.WorkingExceptionKeysV1
          && Array.isArray(parsed) && parsed.every(x => typeof x === 'string')) {
          result.workingExceptionKeys = new Set(parsed);
        } else if (name === PROP.Calendar.WorkingExceptionIds
          && Array.isArray(parsed) && parsed.every(x => typeof x === 'string')) {
          result.workingExceptionIds = new Set(parsed);
        } else if (name === PROP.Calendar.P6NonWorkPenaltyDates && Array.isArray(parsed)) {
          const dates = parsed.filter((candidate): candidate is string => {
            if (typeof candidate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return false;
            const date = new Date(`${candidate}T00:00:00Z`);
            return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === candidate;
          });
          if (dates.length === parsed.length) {
            candidatePenaltyDates = [...new Set(dates)];
            penaltyState = candidatePenaltyDates.length === 0 ? 'VALID_EMPTY' : 'VALID_VALUES';
          } else {
            penaltyState = 'REJECTED';
          }
        } else if (name === PROP.Calendar.P6NonWorkPenaltyDates) {
          penaltyState = 'REJECTED';
        }
      } catch {
        if (name === PROP.Calendar.P6NonWorkPenaltyDates) penaltyState = 'REJECTED';
      }
    }
    if (!rejectedDiagnosticSeen && p6SourceSeen
      && (penaltyState === 'VALID_EMPTY' || penaltyState === 'VALID_VALUES')) {
      result.p6Source = 'XER';
      result.p6NonWorkPenaltyDates = candidatePenaltyDates ?? [];
      result.p6NonWorkPenaltyDatesState = penaltyState;
    } else if (rejectedDiagnosticSeen || p6SourceSeen) {
      result.p6NonWorkPenaltyDatesState = rejectedDiagnosticSeen ? 'REJECTED' : penaltyState;
    }
    return result;
  }
  return {};
}

function unionPeriods(list: ReadonlyArray<{ start: number; end: number }>): { start: number; end: number }[] {
  const sorted = list
    .map(p => ({ start: p.start, end: p.end <= p.start ? p.end + 24 * 60 : p.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { start: number; end: number }[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && p.start < last.end) last.end = Math.max(last.end, p.end);
    else out.push({ ...p });
  }
  return out;
}

const LEGACY_WORK_WEEK_LABEL = 'Standard work week (for older Open Planner Studio versions)';
const LEGACY_WORK_WEEK_DATE_TOKEN = "'1900-01-01'";
const UNIT_RECURRENCE_INTERVAL_TOKEN = '1';
const DAILY_WORK_RECURRENCE = 'DAILY';

function regularWorkRecurrence(rec: StepEntity): { recurrence: 'DAILY' | 'WEEKLY'; weekdays?: number[] } | null {
  const recurrence = rec.args[0]?.toUpperCase();
  const isSet = (i: number) => !!rec.args[i] && rec.args[i] !== '$';
  if ([1, 3, 4, 6].some(isSet) || (isSet(5) && Number(rec.args[5]) !== 1)) return null;
  if (recurrence === '.DAILY.' && !isSet(2)) return { recurrence: DAILY_WORK_RECURRENCE };
  if (recurrence !== '.WEEKLY.') return null;
  const weekdays = parseIntList(rec.args[2] ?? '');
  if (weekdays.length === 0 || weekdays.some(day => day < 1 || day > 7)) return null;
  return { recurrence: 'WEEKLY', weekdays: [...new Set(weekdays)].sort((a, b) => a - b) };
}

function isLegacyFallbackWeek(wt: StepEntity, weeks: readonly StepEntity[], entityMap: Map<string, StepEntity>): boolean {
  if (weeks.length < 2 || ifcSlotText(wt.args[0]) !== LEGACY_WORK_WEEK_LABEL || wt.args[1] !== '.PREDICTED.' || wt.args[2] !== '$'
    || wt.args[4] !== LEGACY_WORK_WEEK_DATE_TOKEN || wt.args[5] !== LEGACY_WORK_WEEK_DATE_TOKEN) return false;
  const fallback = entityMap.get(parseRef(wt.args[3] ?? '') ?? '');
  if (fallback?.type !== 'IFCRECURRENCEPATTERN') return false;
  const fallbackDays = regularWorkRecurrence(fallback)?.weekdays;
  if (!fallbackDays) return false;

  const weekDays = weeks.map(week => regularWorkRecurrence(week)?.weekdays ?? []);
  const weekdays = weekDays.flat();
  if (weekDays.some(days => days.length === 0) || weekdays.length !== fallbackDays.length
    || new Set(weekdays).size !== weekdays.length || weekdays.some(day => !fallbackDays.includes(day))) return false;

  const periods = (recurrence: StepEntity) => parseRefs(recurrence.args[7] ?? '').map(ref => {
    const period = entityMap.get(ref);
    return period?.type === 'IFCTIMEPERIOD' ? period.args : null;
  });
  const fallbackPeriods = periods(fallback);
  const weekPeriods = weeks.map(periods);
  return weekPeriods.every(group => group.length > 0 && group.every(Boolean))
    && JSON.stringify(fallbackPeriods) === JSON.stringify(weekPeriods[0]);
}

function hasLegacyFallbackMarker(
  calendarId: string, workTimeId: string, entities: StepEntity[], entityMap: Map<string, StepEntity>,
): boolean {
  const markers = [...opsCalendarPsetProps(calendarId, entities, entityMap)].flat()
    .filter(prop => stripQuotes(prop.args[0] ?? '') === PROP.Calendar.LegacyWorkTimeIds);
  return markers.length === 1 && parseTypedValue(markers[0].args[2] ?? '') === JSON.stringify([workTimeId]);
}

function readBoundedWorkingTime(
  wt: StepEntity,
  entityMap: Map<string, StepEntity>,
  readPeriod: (period: StepEntity, index: number) => { start: number; end: number } | null,
): BoundedWorkingTime {
  const name = ifcSlotText(wt.args[0]);
  function unsupported(): never {
    throw new IfcParseError('working-time', `Cannot read date-bounded IFC working time #${wt.id} (${name}) exactly`);
  }
  const date = (token: string | undefined) => {
    if (!token || token === '$') return undefined;
    const text = stripQuotes(token);
    if (!isDateOnly(text)) return unsupported();
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime()) || formatDate(parsed) !== text) return unsupported();
    return text;
  };
  const startDate = date(wt.args[4]);
  const endDate = date(wt.args[5]);
  if ((!startDate && !endDate) || (startDate && endDate && startDate > endDate)) return unsupported();
  const rule = { name, ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}) };
  if (!wt.args[3] || wt.args[3] === '$') return startDate && endDate ? rule : unsupported();
  const rec = entityMap.get(parseRef(wt.args[3]) ?? '');
  if (rec?.type !== 'IFCRECURRENCEPATTERN') return unsupported();
  const pattern = regularWorkRecurrence(rec);
  if (!pattern) return unsupported();
  const refs = parseRefs(rec.args[7] ?? '');
  if (rec.args[7] && rec.args[7] !== '$' && refs.length === 0) return unsupported();
  const bands = refs.map((ref, index) => {
    const tp = entityMap.get(ref);
    const band = tp?.type === 'IFCTIMEPERIOD' ? readPeriod(tp, index) : null;
    if (!band || band.start < 0 || band.start >= 1440 || band.end < 0 || band.end > 1440) return unsupported();
    return { start: band.start, end: band.end <= band.start ? band.end + 1440 : band.end };
  });
  return {
    ...rule, ...pattern,
    ...(bands.length > 0 ? { bands } : {}),
  };
}

function buildCalendarFromEntity(
  cal: StepEntity,
  entityMap: Map<string, StepEntity>,
  entities: StepEntity[],
): WorkCalendar {
  const calendar = createDefaultCalendar();
  const calSlots = workCalendarSlots(cal.args);
  calendar.name = ifcSlotText(cal.args[calSlots.name]) || calendar.name;
  calendar.description = ifcSlotText(cal.args[calSlots.description]);
  Object.assign(calendar, extractCalendarSimpleBreak(cal.id, entities, entityMap));
  const hourMeta = extractCalendarHourMeta(cal.id, entities, entityMap);

  const workingTimes = cal.args[calSlots.workingTimes] || '';
  const workTimeRefs = parseRefs(workingTimes);
  if (workingTimes === '$' && hourMeta.hourMode !== undefined) calendar.workDays = [];
  const recurrences: StepEntity[] = [];
  const datedWorkTimes: StepEntity[] = [];
  let undatedWithoutRecurrence = false;
  for (const wtRef of workTimeRefs) {
    const wt = entityMap.get(wtRef);
    if (!wt || wt.type !== 'IFCWORKTIME') continue;
    if (wt.args.slice(4, 6).some(arg => arg !== '$')) {
      datedWorkTimes.push(wt);
      continue;
    }
    const recurrenceRef = parseRef(wt.args[3] || '');
    const rec = recurrenceRef ? entityMap.get(recurrenceRef) : undefined;
    if (rec?.type === 'IFCRECURRENCEPATTERN') recurrences.push(rec);
    else undatedWithoutRecurrence = true;
  }
  const firstDated = datedWorkTimes[0];
  if (firstDated && firstDated.id === workTimeRefs[0] && isLegacyFallbackWeek(firstDated, recurrences, entityMap)
    && hasLegacyFallbackMarker(cal.id, firstDated.id, entities, entityMap)) datedWorkTimes.shift();
  const datedCalendar = datedWorkTimes.length > 0;
  const weekdaysOf = (rec: StepEntity): number[] => {
    if (!datedCalendar) return parseIntList(rec.args[2] || '');
    const pattern = regularWorkRecurrence(rec);
    if (!pattern) throw new IfcParseError('working-time', `Cannot read IFC recurrence #${rec.id} in a date-bounded calendar exactly`);
    return pattern.weekdays ?? [1, 2, 3, 4, 5, 6, 7];
  };
  if (datedCalendar && undatedWithoutRecurrence) {
    throw new IfcParseError('working-time', `Missing IFC recurrence in date-bounded calendar #${cal.id}`);
  }
  const recurrenceDays = recurrences.map(rec => ({ rec, weekdays: weekdaysOf(rec) }));
  const weekRecurrences = recurrenceDays.filter(item => item.weekdays.length > 0);
  const sourcePeriods: (NonNullable<WorkCalendar['ifcTimePeriods']>[number] & { days: readonly number[] })[] = [];
  let secondPrecisionWeek = false;
  let legacyBandWeek = false;
  const readPeriod = (tp: StepEntity, days: readonly number[] = [], binding = ''): { start: number; end: number } | null => {
    const startText = stripQuotes(tp.args[0] || '');
    const endText = stripQuotes(tp.args[1] || '');
    const start = parseIfcClock(startText, datedCalendar);
    const end = parseIfcClock(endText, datedCalendar);
    if (datedCalendar && (!start || !end)) {
      throw new IfcParseError('working-time', `Cannot read IFC time period #${tp.id} in a date-bounded calendar exactly`);
    }
    const s = start?.minutes ?? clockToMinutes(startText);
    const e = end?.minutes ?? clockToMinutes(endText);
    if (s == null || e == null) return null;
    if (days.length > 0 && (start?.hasSeconds || end?.hasSeconds)) secondPrecisionWeek = true;
    if (days.length > 0 && (start?.legacyBand || end?.legacyBand)) legacyBandWeek = true;
    if (!start || !end || start.preserve || end.preserve || start.hasSeconds || end.hasSeconds) {
      const source = { start: s, end: e <= s ? e + 1440 : e, startText, endText, days, binding };
      if (!sourcePeriods.some(p => JSON.stringify(p) === JSON.stringify(source))) sourcePeriods.push(source);
    }
    return { start: s, end: e };
  };
  const readPeriods = (rec: StepEntity, days: readonly number[]): { start: number; end: number }[] => {
    const timePeriodRefs = parseRefs(rec.args[7] || '');
    const out: { start: number; end: number }[] = [];
    for (const tpRef of timePeriodRefs) {
      const tp = entityMap.get(tpRef);
      if (!tp || tp.type !== 'IFCTIMEPERIOD') continue;
      const period = readPeriod(tp, days);
      if (period) out.push(period);
    }
    if (datedCalendar) {
      if (!rec.args[7] || rec.args[7] === '$') return [{ start: 0, end: 1440 }];
      if (out.length === 0 || out.length !== timePeriodRefs.length) {
        throw new IfcParseError('working-time', `Cannot read IFC time periods of recurrence #${rec.id} exactly`);
      }
    }
    return out;
  };
  if (datedWorkTimes.length > 0) {
    calendar.boundedWorkingTimes = datedWorkTimes.map((wt, ruleIndex) => readBoundedWorkingTime(
      wt, entityMap, (tp, bandIndex) => readPeriod(tp, [], `bounded:${ruleIndex}:${bandIndex}`),
    ));
    if (recurrences.length === 0) {
      calendar.workDays = [];
      const bands = calendar.boundedWorkingTimes[0].bands ?? [{ start: 0, end: 1440 }];
      const representative = workDayFromBlocks(unionPeriods(bands));
      if (representative) {
        calendar.workStartHour = representative.startHour;
        calendar.workEndHour = representative.endHour;
        calendar.hoursPerDay = representative.netHours;
      }
    }
  }
  let periods: { start: number; end: number }[] = [];
  const rawByWeekday: Partial<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, { start: number; end: number }[]>> = {};
  const perDayWeek = weekRecurrences.length > 1;
  if (perDayWeek) {
    const listsByDay = new Map<number, { start: number; end: number }[][]>();
    for (const { rec, weekdays } of weekRecurrences) {
      const recPeriods = readPeriods(rec, weekdays);
      for (const d of weekdays) {
        if (d < 1 || d > 7) continue;
        const lists = listsByDay.get(d) ?? [];
        lists.push(recPeriods);
        listsByDay.set(d, lists);
      }
    }
    const byWeekday = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } as WorkTimeBands['byWeekday'];
    for (const [d, lists] of listsByDay) {
      const dayPeriods = lists.length === 1 ? lists[0].map(p => ({ ...p })) : unionPeriods(lists.flat());
      byWeekday[d as 1] = dayPeriods;
      rawByWeekday[d as 1] = dayPeriods;
    }
    const unionDays = [...listsByDay.keys()].sort((a, b) => a - b);
    if (unionDays.length > 0) calendar.workDays = unionDays;
    periods = (firstBlockedDay({ byWeekday }) ?? []).map(p => ({ ...p }));
    if (periods.length === 1) {
      const startHour = periods[0].start / 60;
      const endHour = periods[0].end / 60;
      calendar.workStartHour = startHour;
      calendar.workEndHour = endHour;
      if (endHour > startHour) calendar.hoursPerDay = endHour - startHour;
    }
  } else if (recurrences.length > 0) {
    const { rec, weekdays: workDays } = recurrenceDays[0];
    if (workDays.length > 0) calendar.workDays = workDays;

    const timePeriodRefs = parseRefs(rec.args[7] || '');
    periods = readPeriods(rec, workDays.length > 0 ? workDays : calendar.workDays);
    if ((timePeriodRefs.length === 1 || datedCalendar) && periods.length === 1) {
      const startHour = periods[0].start / 60;
      const endHour = periods[0].end / 60;
      calendar.workStartHour = startHour;
      calendar.workEndHour = endHour;
      if (endHour > startHour) calendar.hoursPerDay = endHour - startHour;
    }
    const days = (workDays.length > 0 ? workDays : calendar.workDays).filter(d => d >= 1 && d <= 7);
    for (const d of days) rawByWeekday[d as 1] = periods.map(p => ({ ...p }));
  } else {
    for (const d of calendar.workDays.filter(d => d >= 1 && d <= 7)) rawByWeekday[d as 1] = [];
  }
  const { bands, deviates } = canonicalizeBands(rawByWeekday);
  const blocked = periods.length > 1 ? workDayFromBlocks(periods) : undefined;
  const netHours = blocked && hourMeta.hourMode !== false ? blocked.netHours : undefined;
  if (blocked) {
    calendar.workStartHour = blocked.startHour;
    calendar.workEndHour = blocked.endHour;
    calendar.hoursPerDay = netHours ?? (blocked.endHour > blocked.startHour ? blocked.endHour - blocked.startHour : calendar.hoursPerDay);
  }
  if (hourMeta.workStartHour !== undefined || hourMeta.workEndHour !== undefined) {
    if (hourMeta.workStartHour !== undefined) calendar.workStartHour = hourMeta.workStartHour;
    if (hourMeta.workEndHour !== undefined) calendar.workEndHour = hourMeta.workEndHour;
    if (netHours !== undefined) calendar.hoursPerDay = netHours;
    else if (calendar.workEndHour > calendar.workStartHour) {
      calendar.hoursPerDay = calendar.workEndHour - calendar.workStartHour;
    }
  }

  registerCalendarBands(calendar, { canonical: bands, deviates });

  const predef = (cal.args[calSlots.predefinedType] || '').toUpperCase();
  if (predef.includes('SECONDSHIFT')) calendar.shift = 'SECOND';
  else if (predef.includes('THIRDSHIFT')) calendar.shift = 'THIRD';
  else if (predef.includes('USERDEFINED')) calendar.shift = 'USERDEFINED';

  const calendarExceptionMetadata = extractCalendarExceptionMetadata(cal.id, entities, entityMap);
  const workingExceptionIds = calendarExceptionMetadata.workingExceptionIds;
  const exceptionRefs = parseRefs(cal.args[calSlots.exceptionTimes] || '');
  const holidays: Holiday[] = [];
  const workingExceptions: WorkingException[] = [];
  for (const ref of exceptionRefs) {
    const wt = entityMap.get(ref);
    if (!wt || wt.type !== 'IFCWORKTIME') continue;
    const range = workTimeDateRange(wt);
    const refuseException = () => {
      throw new IfcParseError('working-time', `Cannot read IFC exception time #${wt.id} in a date-bounded calendar exactly`);
    };
    if (calendar.boundedWorkingTimes && (!range || !optDate(wt.args[4]) || !optDate(wt.args[5]))) refuseException();
    if (!range) continue;
    const bands: { start: number; end: number }[] = [];
    const sourceClocks: [string, string][] = [];
    const excRecRef = parseRef(wt.args[3] || '');
    const recurrence = excRecRef ? entityMap.get(excRecRef) : undefined;
    if (recurrence?.type === 'IFCRECURRENCEPATTERN') {
      for (const bRef of parseRefs(recurrence.args[7] || '')) {
        const tp = entityMap.get(bRef);
        if (!tp || tp.type !== 'IFCTIMEPERIOD') continue;
        const period = readPeriod(tp, [], `exception:${JSON.stringify([range.startDate, range.endDate, ifcSlotText(wt.args[0]) || 'Werkende uitzondering'])}:${bands.length}`);
        if (period) {
          bands.push({ start: period.start, end: period.end <= period.start ? period.end + 1440 : period.end });
          sourceClocks.push([stripQuotes(tp.args[0] || ''), stripQuotes(tp.args[1] || '')]);
        }
      }
    }
    const stableKeys = calendarExceptionMetadata.workingExceptionKeys;
    const identity = { name: ifcSlotText(wt.args[0]), ...range, bands };
    const isWorking = stableKeys !== undefined
      ? recurrence?.type === 'IFCRECURRENCEPATTERN' && recurrence.args[0] === '.DAILY.'
        && (stableKeys.has(calendarExceptionKey(identity))
          || stableKeys.has(calendarExceptionKeyFromClocks(identity, sourceClocks)))
      : workingExceptionIds?.has(ref);
    if (!isWorking) {
      if (calendar.boundedWorkingTimes && excRecRef
        && (recurrence?.type !== 'IFCRECURRENCEPATTERN' || recurrence.args[0] !== '.DAILY.'
          || recurrence.args.slice(1).some((value, i) => value !== '$' && !(i === 4 && value === UNIT_RECURRENCE_INTERVAL_TOKEN)))) refuseException();
      holidays.push({ name: ifcSlotText(wt.args[0]) || 'Feestdag', ...range });
      continue;
    }
    if (datedCalendar && wt.args[3] && wt.args[3] !== '$'
      && (recurrence?.type !== 'IFCRECURRENCEPATTERN' || regularWorkRecurrence(recurrence)?.recurrence !== DAILY_WORK_RECURRENCE)) {
      refuseException();
    }
    workingExceptions.push({
      name: ifcSlotText(wt.args[0]) || 'Werkende uitzondering',
      ...range,
      ...(bands.length > 0 ? { bands } : {}),
    });
  }
  calendar.holidays = holidays;
  if (workingExceptions.length > 0) calendar.workingExceptions = workingExceptions;
  if (calendarExceptionMetadata.p6Source === 'XER') {
    calendar.p6Source = 'XER';
    calendar.p6NonWorkPenaltyDates = calendarExceptionMetadata.p6NonWorkPenaltyDates ?? [];
  }
  if (calendarExceptionMetadata.p6NonWorkPenaltyDatesState) {
    calendar.p6NonWorkPenaltyDatesState = calendarExceptionMetadata.p6NonWorkPenaltyDatesState;
  }

  delete calendar.generation;
  if (hourMeta.literalTimes) literalTimeCalendars.add(calendar);
  calendar.generation = extractCalendarGeneration(cal.id, entities, entityMap);
  calendar.libraryOrigin = extractCalendarLibraryOrigin(cal.id, entities, entityMap);

  const hpdOverride = extractCalendarHoursPerDay(cal.id, entities, entityMap);
  if (hpdOverride != null) calendar.hoursPerDay = hpdOverride;
  const scalarSeconds = secondPrecisionWeek && !legacyBandWeek && hourMeta.hourMode !== true
    && periods.length === 1 && !perDayWeek && !deviates;
  if (scalarSeconds) {
    if (hpdOverride == null && calendar.simpleBreakDurationMinutes === undefined) calendar.simpleBreakDurationMinutes = 0;
    declaredScalarCalendars.add(calendar);
  } else if (hourMeta.hourMode === true || ((secondPrecisionWeek || legacyBandWeek) && hourMeta.hourMode !== false)) {
    promoteHourCalendar(calendar, getCalendarBands(calendar), true, true);
    if (hpdOverride != null) calendar.hoursPerDay = hpdOverride;
  } else if (hourMeta.hourMode === false) {
    declaredScalarCalendars.add(calendar);
  } else if (hourMeta.workStartHour === undefined && hourMeta.workEndHour === undefined) {
    const legacy = legacyScalarFromEffectiveBands(periods, calendar, hpdOverride);
    if (legacy) {
      Object.assign(calendar, legacy);
      declaredScalarCalendars.add(calendar);
    }
  }
  if (datedCalendar && !declaredScalarCalendars.has(calendar) && !calendar.workTime) {
    promoteHourCalendar(calendar, getCalendarBands(calendar), true, true);
    if (hpdOverride != null) calendar.hoursPerDay = hpdOverride;
  }

  const bound: NonNullable<WorkCalendar['ifcTimePeriods']> = [];
  for (const [day, list] of Object.entries(bands.byWeekday)) {
    list.forEach((band, index) => {
      const origins = sourcePeriods.filter(p => p.days.includes(Number(day)));
      const start = origins.find(p => p.start === band.start);
      const end = origins.find(p => p.end === band.end);
      if (start || end) bound.push({
        binding: `week:${day}:${index}`, start: band.start, end: band.end,
        startText: start?.startText ?? '', endText: end?.endText ?? '',
      });
    });
  }
  for (const source of sourcePeriods.filter(p => p.binding)) {
    const { days: _, ...record } = source;
    bound.push(record);
  }
  if (!calendar.workTime && periods.length === 1 && !perDayWeek) {
    const first = periods[0];
    const source = sourcePeriods.find(p => p.days.length > 0 && p.start === first.start);
    if (source) bound.push({
      binding: 'scalar', start: source.start, end: source.end,
      startText: source.startText, endText: source.endText,
      scalarStart: calendar.workStartHour, scalarEnd: calendar.workEndHour,
    });
  }
  if (bound.length > 0) calendar.ifcTimePeriods = bound;

  return calendar;
}

function extractCalendarLibrary(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  resources: Resource[],
  resourceStepIdMap: Map<string, string>,
  tasks: Task[],
  taskStepIdMap: Map<string, string>,
  guidLog: Record<string, string>,
  stepLog?: Record<string, string>,
): { calendars: WorkCalendar[]; idByGuid: Map<string, string> } {
  const projectCalendarEntity = entities.find(e => e.type === 'IFCWORKCALENDAR');
  const usedIds = new Set<string>([DEFAULT_CALENDAR_ID]);
  const resourceById = new Map(resources.map(r => [r.id, r]));
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const calendars: WorkCalendar[] = [];
  const calByStepId = new Map<string, WorkCalendar>();
  const idByGuid = new Map<string, string>();

  for (const ce of entities) {
    if (ce.type !== 'IFCRELASSIGNSTOCONTROL') continue;
    const controlRef = parseRef(ce.args[6] || '');
    if (!controlRef) continue;
    const controlEntity = entityMap.get(controlRef);
    if (!controlEntity || controlEntity.type !== 'IFCWORKCALENDAR') continue;
    if (projectCalendarEntity && controlRef === projectCalendarEntity.id) continue;

    let cal = calByStepId.get(controlRef);
    if (!cal) {
      cal = buildCalendarFromEntity(controlEntity, entityMap, entities);
      cal.id = stableIdFromGuid('cal', 'rescal', controlEntity, usedIds, guidLog, stepLog);
      calByStepId.set(controlRef, cal);
      calendars.push(cal);
      idByGuid.set(stripQuotes(controlEntity.args[CALENDAR_SLOT.globalId] || ''), cal.id);
    }

    const relatedRefs = parseRefs(ce.args[4] || '');
    for (const r of relatedRefs) {
      const resId = resourceStepIdMap.get(r);
      if (resId) {
        const res = resourceById.get(resId);
        if (res) res.calendarId = cal.id;
        continue;
      }
      const taskId = taskStepIdMap.get(r);
      if (taskId) {
        const task = taskById.get(taskId);
        if (task) task.calendarId = cal.id;
      }
    }
  }

  for (const ce of entities) {
    if (ce.type !== 'IFCWORKCALENDAR') continue;
    if (projectCalendarEntity && ce.id === projectCalendarEntity.id) continue;
    if (calByStepId.has(ce.id)) continue;
    const cal = buildCalendarFromEntity(ce, entityMap, entities);
    cal.id = stableIdFromGuid('cal', 'rescal', ce, usedIds, guidLog, stepLog);
    calByStepId.set(ce.id, cal);
    calendars.push(cal);
    idByGuid.set(stripQuotes(ce.args[CALENDAR_SLOT.globalId] || ''), cal.id);
  }

  return { calendars, idByGuid };
}

interface AssignmentMeta {
  unitsPerDay: number;
  curve?: ResourceCurve;
}

interface WindowMeta {
  workWindowStart?: string;
  workWindowFinish?: string;
  curveValues?: number[];
  plannedWorkMinutes?: number;
  actualWorkMinutes?: number;
  remainingWorkMinutes?: number;
  plannedUnitsPerDay?: number;
  costAmount?: number;
}

function workMinutesOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

interface NumberedAssignmentMeta extends AssignmentMeta {
  index: string;
}

interface TaskAssignmentMeta {
  queues: Map<string, NumberedAssignmentMeta[]>;
  legacy: Map<string, AssignmentMeta>;
}

interface AssignmentPlacement {
  taskId: string;
  resourceId: string;
  place: number;
  meta?: AssignmentMeta;
  window?: WindowMeta;
}

type AssignmentWindowRecord = readonly [index: string, window: WindowMeta, propertySet: string];
type AssignmentWindowMatches = (AssignmentWindowRecord | undefined)[];

interface TaskResourceAssignments {
  rows: AssignmentPlacement[];
  numbered: NumberedAssignmentMeta[];
  legacy?: AssignmentMeta;
  windows?: AssignmentWindowRecord[];
}

const NUMBERED_ASSIGNMENT_KEY = /^(.+)#(\d+)$/;
const canonicalAssignmentIndex = (index: string): string => index.replace(/^0+(?=\d)/, '');
const compareAssignmentIndices = (a: string, b: string): number => a.length - b.length || a.localeCompare(b);

function inferTaskAssignmentSlots(groups: readonly TaskResourceAssignments[], count: number) {
  const claimed = new Map<number, TaskResourceAssignments>();
  let incomplete: TaskResourceAssignments | undefined;
  for (const group of groups) {
    const before = claimed.size;
    const hints = [...group.numbered.map(meta => meta.index), ...(group.windows?.map(([index]) => index) ?? [])];
    for (const raw of hints) {
      const index = Number(raw);
      if (!Number.isSafeInteger(index) || index >= count) continue;
      const owner = claimed.get(index);
      if (owner && owner !== group) return null;
      claimed.set(index, group);
    }
    const size = claimed.size - before;
    if (size > group.rows.length) return null;
    if (size === group.rows.length) continue;
    if (incomplete) return null;
    incomplete = group;
  }
  if (!incomplete?.windows) return null;
  const slots: string[] = [];
  for (let i = 0; i < count; i++) {
    const owner = claimed.get(i);
    if (!owner || owner === incomplete) slots.push(String(i));
  }
  return { group: incomplete, slots };
}


function taskSlotsBeforeRemovedCosts(
  resources: ReadonlyMap<string, TaskResourceAssignments>, count: number, taskMeta: TaskAssignmentMeta | undefined,
  costResourceGuids: ReadonlySet<string>,
): string[] | undefined {
  const removed = new Set<number>();
  for (const [guid, numbered] of taskMeta?.queues ?? []) {
    if (resources.has(guid) || !costResourceGuids.has(guid)) continue;
    for (const meta of numbered) {
      const index = Number(meta.index);
      if (!Number.isSafeInteger(index) || removed.has(index)) return undefined;
      removed.add(index);
    }
  }
  if (removed.size === 0) return undefined;
  const previousCount = count + removed.size;
  if ([...removed].some(index => index >= previousCount)) return undefined;
  return Array.from({ length: previousCount }, (_, index) => index)
    .filter(index => !removed.has(index)).map(String);
}

type AssignmentSlotIndex = ReadonlyMap<string, number>;

interface CompactedAssignmentGroup {
  metadata: (NumberedAssignmentMeta | undefined)[];
  windowSlots: string[];
}

function compactedAssignmentLayout(
  groups: readonly TaskResourceAssignments[],
  windowSlots: readonly string[],
  current: AssignmentSlotIndex,
  former: AssignmentSlotIndex,
): Map<TaskResourceAssignments, CompactedAssignmentGroup> | undefined {
  const windowPositions = new Map(windowSlots.map((slot, position) => [slot, position] as const));
  const ownerBySlot = new Map<number, TaskResourceAssignments>();
  const slotsByGroup = new Map(groups.map(group => [group, new Set<number>()] as const));
  const claim = (group: TaskResourceAssignments, slot: number): boolean => {
    const owner = ownerBySlot.get(slot);
    const slots = slotsByGroup.get(group)!;
    if (owner) return owner === group;
    if (slots.size >= group.rows.length) return false;
    ownerBySlot.set(slot, group);
    slots.add(slot);
    return true;
  };

  for (const group of groups) {
    for (const [raw] of group.windows ?? []) {
      const slot = windowPositions.get(canonicalAssignmentIndex(raw));
      if (slot === undefined || !claim(group, slot)) return undefined;
    }
  }

  const metadataOptions = new Map<TaskResourceAssignments, number[][]>();
  for (const group of groups) {
    const numbered = [...group.numbered].reverse();
    const options: number[][] = [];
    for (const source of [current, former]) {
      const slots = numbered.map(meta => source.get(canonicalAssignmentIndex(meta.index)) ?? -1);
      const owned = slotsByGroup.get(group)!;
      if (new Set(slots).size !== slots.length || new Set([...owned, ...slots]).size > group.rows.length
        || slots.some(slot => slot < 0 || (ownerBySlot.has(slot) && ownerBySlot.get(slot) !== group))) continue;
      if (!options.some(option => slots.every((slot, i) => slot === option[i]))) options.push(slots);
    }
    if (options.length === 0) return undefined;
    metadataOptions.set(group, options);
  }
  for (const group of groups) {
    const [first, second] = metadataOptions.get(group)!;
    const alternatives = second && new Set(second);
    for (const slot of first) {
      if ((!alternatives || alternatives.has(slot)) && !claim(group, slot)) return undefined;
    }
  }

  const inferred = groups.filter(group => slotsByGroup.get(group)!.size < group.rows.length);
  if (inferred.length > 1) {
    for (const group of inferred) {
      for (const row of group.rows) {
        if (!ownerBySlot.has(row.place)) claim(group, row.place);
      }
    }
  }
  const remaining = inferred.filter(group => slotsByGroup.get(group)!.size < group.rows.length);
  if (remaining.length > 1) return undefined;
  if (remaining[0]) {
    for (let slot = 0; slot < windowSlots.length; slot++) {
      if (!ownerBySlot.has(slot) && !claim(remaining[0], slot)) return undefined;
    }
  }

  const layout = new Map<TaskResourceAssignments, CompactedAssignmentGroup>();
  for (const group of groups) {
    const owned = slotsByGroup.get(group)!;
    const positions = [...owned].sort((a, b) => a - b);
    const options = metadataOptions.get(group)!.filter(option => option.every(slot => owned.has(slot)));
    const choices = options.length > 1 ? options.filter(option => option.every((slot, i) => slot === positions[i])) : options;
    if (choices.length !== 1) return undefined;
    const [choice] = choices;
    const numbered = [...group.numbered].reverse();
    const rowSlots = numbered.length === group.rows.length ? choice : positions;
    const numberedBySlot = new Map(choice.map((slot, i) => [slot, numbered[i]] as const));
    const metadata = rowSlots.map(slot => numberedBySlot.get(slot));
    layout.set(group, {
      metadata,
      windowSlots: rowSlots.map((slot, i) => {
        const meta = metadata[i];
        return meta && canonicalAssignmentIndex(meta.index) === windowSlots[slot] ? meta.index : windowSlots[slot];
      }),
    });
  }
  return layout;
}

function taskCompactionLayout(
  resources: ReadonlyMap<string, TaskResourceAssignments>, previous: readonly string[],
): Map<TaskResourceAssignments, CompactedAssignmentGroup> | undefined {
  const groups = [...resources.values()];
  const positions = previous.map((_, slot) => String(slot));
  if (previous.every((slot, i) => slot === positions[i])) return undefined;

  const currentSlots = new Set(positions);
  const currentPairsIntact = groups.every(group => {
    if (group.numbered.length !== group.rows.length) return false;
    const keys = new Set(group.numbered.map(meta => meta.index));
    return group.numbered.every(meta => currentSlots.delete(meta.index))
      && (group.windows ?? []).every(([raw]) => keys.delete(raw));
  });
  if (currentPairsIntact) return undefined;

  const formerSlots = new Set(previous);
  const formerPairsIntact = groups.every(group => {
    if (group.numbered.length > group.rows.length
      || (group.windows && group.numbered.length !== group.rows.length)) return false;
    const keys = new Set(group.numbered.map(meta => meta.index));
    return group.numbered.every(meta => formerSlots.delete(canonicalAssignmentIndex(meta.index)))
      && (group.windows ?? []).every(([raw]) => keys.delete(raw));
  });
  if (formerPairsIntact) return undefined;

  const current = new Map(positions.map((id, slot) => [id, slot] as const));
  const former = new Map(previous.map((id, slot) => [id, slot] as const));
  const compacted = compactedAssignmentLayout(groups, positions, current, former);
  const original = compactedAssignmentLayout(groups, previous, current, former);
  if (compacted && original) {
    for (const [guid, group] of resources) {
      if (!group.windows) continue;
      const a = compacted.get(group)!;
      const b = original.get(group)!;
      const left = matchAssignmentWindowSlots(a.windowSlots, group.windows, a.metadata.every(meta => meta !== undefined));
      const right = matchAssignmentWindowSlots(b.windowSlots, group.windows, b.metadata.every(meta => meta !== undefined));
      if (a.metadata.some((meta, row) => meta !== b.metadata[row])
        || left.matches.some((window, row) => window !== right.matches[row])) {
        throw new IfcAssignmentWindowsError(guid);
      }
    }
  }
  if (!compacted && !original) {
    const windowSources = [...resources].flatMap(([guid, group]) =>
      (group.windows ?? []).map(([raw]) => ({ guid, index: canonicalAssignmentIndex(raw) })));
    const evidence = windowSources.find(({ index }) => current.has(index) !== former.has(index))
      ?? (windowSources.every(({ index }) => current.has(index) || former.has(index)) ? windowSources[0] : undefined);
    if (evidence) throw new IfcAssignmentWindowsError(evidence.guid);
  }
  return compacted ?? original;
}

function orderedAssignmentSlots(preferredSlots: readonly string[], indices: readonly string[]): (string | undefined)[] {
  const slots = new Array<string | undefined>(preferredSlots.length).fill(undefined);
  const preferences = new Map(preferredSlots.map((slot, i) => [slot, i] as const));
  let next = 0;
  for (const [offset, index] of indices.entries()) {
    if (next === slots.length) break;
    const preferred = preferences.get(index);
    if (preferred !== undefined && preferred >= next && slots.length - preferred >= indices.length - offset) {
      next = preferred;
    } else if (indices.length === 1) {
      while (next + 1 < slots.length && compareAssignmentIndices(preferredSlots[next + 1], index) <= 0) next++;
    }
    slots[next++] = index;
  }
  return slots;
}

function partialAssignmentSlots(
  rows: readonly AssignmentPlacement[],
  numbered: readonly NumberedAssignmentMeta[],
  legacy: AssignmentMeta | undefined,
  windows: readonly AssignmentWindowRecord[],
  inferredSlots: readonly string[] | undefined,
  fail: () => never,
): { slots: (string | undefined)[]; knownOrder: boolean } {
  const byIndex = new Map<string, NumberedAssignmentMeta>();
  for (const meta of [...numbered].reverse()) {
    const index = canonicalAssignmentIndex(meta.index);
    const previous = byIndex.get(index);
    if (!previous || (previous.index !== index && meta.index === index)) byIndex.set(index, meta);
  }
  const windowSlots = new Set(windows.map(([index]) => canonicalAssignmentIndex(index)));
  const knownSlots = new Set([...byIndex.keys(), ...windowSlots]);
  const readSlots = rows.map(row => String(row.place));
  const positionalSlots = inferredSlots ?? readSlots;
  const compactWindows = knownSlots.size > rows.length && positionalSlots.every(slot => windowSlots.has(slot));
  const knownOrder = knownSlots.size <= rows.length || inferredSlots !== undefined || compactWindows;
  const slots = knownSlots.size === rows.length
    ? [...knownSlots].sort(compareAssignmentIndices)
    : compactWindows || inferredSlots !== undefined ? positionalSlots
      : knownOrder ? orderedAssignmentSlots(readSlots, [...knownSlots].sort(compareAssignmentIndices)) : readSlots;
  const matched = slots.map(slot => slot === undefined ? undefined : byIndex.get(slot));
  const anchors = new Map(matched.flatMap((meta, row) => meta ? [[meta, row] as const] : []));
  const recovered = [...matched];
  if (anchors.size < numbered.length) {
    let next = 0;
    for (let i = numbered.length - 1; i >= 0; i--) {
      const meta = numbered[i];
      const anchor = anchors.get(meta);
      if (anchor !== undefined) {
        if (anchor < next) fail();
        next = anchor + 1;
        continue;
      }
      while (next < rows.length && (matched[next] || (!compactWindows && windowSlots.has(slots[next] ?? '')))) next++;
      if (next === rows.length) fail();
      recovered[next++] = meta;
    }
  }
  const placed = rows.map((row, i) => {
    row.meta = recovered[i] ?? legacy;
    return compactWindows ? matched[i]?.index ?? slots[i] : recovered[i]?.index ?? slots[i];
  });
  return { slots: placed, knownOrder };
}

function assignmentWindowAliasKey([raw, window, propertySet]: AssignmentWindowRecord): string {
  return JSON.stringify([propertySet, canonicalAssignmentIndex(raw), window]);
}

function matchAssignmentWindowSlots(
  slots: readonly (string | undefined)[], windows: readonly AssignmentWindowRecord[], allRowsNumbered: boolean,
): {
  matches: AssignmentWindowMatches;
  selected: readonly AssignmentWindowRecord[];
  unused: AssignmentWindowRecord[];
  distinctNumberedSlots: boolean;
} {
  const byRaw = new Map<string, AssignmentWindowRecord[]>();
  const preferred = new Map<string, AssignmentWindowRecord>();
  for (let i = windows.length - 1; i >= 0; i--) {
    const record = windows[i];
    const raw = record[0];
    const queue = byRaw.get(raw) ?? [];
    queue.push(record);
    byRaw.set(raw, queue);
    const key = assignmentWindowAliasKey(record);
    const index = canonicalAssignmentIndex(raw);
    if (raw === index || preferred.get(key)?.[0] !== index) preferred.set(key, record);
  }
  const matches = slots.map(slot => {
    const queue = slot === undefined ? undefined : byRaw.get(slot);
    return queue?.length === 1 ? queue.pop() : undefined;
  });
  const used = new Set(matches.filter(record => record !== undefined));
  const exact = new Set([...used].map(assignmentWindowAliasKey));
  const matchedIndices = new Set([...used].map(([raw]) => canonicalAssignmentIndex(raw)));
  const distinctSlots = new Set(slots.flatMap(slot => slot === undefined ? [] : [canonicalAssignmentIndex(slot)]));
  const distinctNumberedSlots = allRowsNumbered && distinctSlots.size === slots.length;
  const selected = windows.filter(record => used.has(record)
    || (!exact.has(assignmentWindowAliasKey(record)) && preferred.get(assignmentWindowAliasKey(record)) === record));
  const aliases = new Map<string, AssignmentWindowRecord | undefined>();
  for (const record of selected) {
    const index = canonicalAssignmentIndex(record[0]);
    aliases.set(index, aliases.has(index) ? undefined : record);
  }
  slots.forEach((slot, i) => {
    if (slot === undefined || matches[i]) return;
    const index = canonicalAssignmentIndex(slot);
    if (matchedIndices.has(index)) return;
    const record = aliases.get(index);
    if (!record) return;
    matches[i] = record;
    used.add(record);
    matchedIndices.add(index);
  });

  return { matches, selected, unused: selected.filter(record => !used.has(record)), distinctNumberedSlots };
}

function unambiguousRepeatedWindowOrder(candidates: readonly AssignmentWindowRecord[]): boolean {
  const groups = new Map<string, number>();
  let previousWork: string | undefined;
  let run = 0;
  for (const record of candidates) {
    const work = JSON.stringify(record[1]);
    if (work !== previousWork) {
      previousWork = work;
      run++;
    }
    const key = assignmentWindowAliasKey(record);
    const previousRun = groups.get(key);
    if (previousRun !== undefined) {
      if (previousRun !== run) return false;
      continue;
    }
    groups.set(key, run);
  }
  return true;
}

function orderedRepeatedWindows(
  windows: readonly AssignmentWindowRecord[], required: readonly AssignmentWindowRecord[], capacity: number,
): AssignmentWindowRecord[] | undefined {
  const keys = new Set(required.map(assignmentWindowAliasKey));
  const candidates = windows.filter(record => keys.has(assignmentWindowAliasKey(record)));
  if (capacity === required.length) return unambiguousRepeatedWindowOrder(candidates) ? [...required] : undefined;
  return selectOrderedAssignmentWindows(candidates, required, Math.min(capacity, candidates.length));
}

function selectOrderedAssignmentWindows(
  candidates: readonly AssignmentWindowRecord[], required: readonly AssignmentWindowRecord[], count: number,
): AssignmentWindowRecord[] | undefined {
  const mandatory = new Set(required);
  const result: AssignmentWindowRecord[] = [];
  let optional = count - required.length;
  let requiredBefore = 0;
  let possibleThrough = -1;
  let previousWork: string | undefined;
  for (const [i, record] of candidates.entries()) {
    const needed = mandatory.has(record);
    const requiredAfter = required.length - requiredBefore - Number(needed);
    const first = Math.max(requiredBefore, count - (candidates.length - i));
    const last = Math.min(i, count - 1 - requiredAfter);
    if (first <= last && (needed || count > required.length)) {
      const work = JSON.stringify(record[1]);
      if (first <= possibleThrough && previousWork !== work) return undefined;
      possibleThrough = last;
      previousWork = work;
    }
    if (needed) {
      requiredBefore++;
      result.push(record);
    } else if (optional > 0) {
      optional--;
      result.push(record);
    }
  }
  return result;
}

function placeRepeatedAssignmentWindows(
  selection: ReturnType<typeof matchAssignmentWindowSlots>, windows: readonly AssignmentWindowRecord[],
): boolean {
  const { matches, selected, unused, distinctNumberedSlots } = selection;
  const available = matches.flatMap((record, row) => record === undefined ? [row] : []);
  if (available.length < unused.length) return false;
  if (available.length > unused.length) {
    if (!distinctNumberedSlots) return false;
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const [raw] of selected) {
      const index = canonicalAssignmentIndex(raw);
      if (seen.has(index)) repeated.add(index);
      seen.add(index);
    }
    if (unused.some(([raw]) => !repeated.has(canonicalAssignmentIndex(raw)))) return false;
  }

  const recovered = orderedRepeatedWindows(windows, unused, available.length);
  if (!recovered) return false;
  recovered.forEach((record, i) => { matches[available[i]] = record; });
  return true;
}

function fillFullyCoveredEquivalentRows(
  rows: readonly AssignmentPlacement[], slots: readonly (string | undefined)[],
  matches: AssignmentWindowMatches, anchors: AssignmentWindowMatches, windows: readonly AssignmentWindowRecord[],
): boolean {
  if (matches.some((record, row) => record !== anchors[row])) return false;
  const placed = new Set(matches);
  const remaining = windows.filter(record => !placed.has(record));
  const free = matches.flatMap((record, row) => record ? [] : [row]);
  if (remaining.length === 0 || remaining.length !== free.length) return false;
  const key = assignmentWindowAliasKey(remaining[0]);
  if (!remaining.every(record => assignmentWindowAliasKey(record) === key)) return false;
  const index = canonicalAssignmentIndex(remaining[0][0]);
  const uniqueNumeric = slots.filter(slot => slot !== undefined && canonicalAssignmentIndex(slot) === index).length === 1
    && windows.every(record => canonicalAssignmentIndex(record[0]) !== index || assignmentWindowAliasKey(record) === key);

  const supports = (anchor: number | undefined, row: number): boolean => {
    if (anchor === undefined) return false;
    const record = anchors[anchor], slot = slots[anchor];
    if (!record || slot === undefined || assignmentWindowAliasKey(record) !== key
      || (slot !== record[0] && (!uniqueNumeric || canonicalAssignmentIndex(slot) !== index))) return false;
    const meta = rows[anchor].meta;
    if (meta === undefined) return remaining.length > 1 && rows[row].meta === undefined;
    return 'index' in meta || meta === rows[row].meta;
  };
  const fixed = anchors.flatMap((record, row) => record ? [row] : []);
  let boundary = 0;
  for (const row of free) {
    while (boundary < fixed.length && fixed[boundary] < row) boundary++;
    if (!supports(fixed[boundary - 1], row) && !supports(fixed[boundary], row)) return false;
  }
  free.forEach((row, i) => { matches[row] = remaining[i]; });
  return true;
}

function placeEquivalentAssignmentWindows(
  rows: readonly AssignmentPlacement[],
  slots: readonly (string | undefined)[],
  matches: AssignmentWindowMatches,
  windows: readonly AssignmentWindowRecord[],
  fail: () => never,
  anchors = matches,
  repeatedAliases?: ReadonlySet<AssignmentWindowRecord>,
): void {
  if (windows.length < 2 || new Set(windows.map(([raw]) => canonicalAssignmentIndex(raw))).size === windows.length) return;
  if (fillFullyCoveredEquivalentRows(rows, slots, matches, anchors, windows)) return;
  const placed = new Set(matches);
  const sourceOrder = new Map(windows.map((record, i) => [record, i] as const));
  const slotCounts = new Map<string, number>();
  for (const slot of slots) {
    if (slot === undefined) continue;
    const index = canonicalAssignmentIndex(slot);
    slotCounts.set(index, (slotCounts.get(index) ?? 0) + 1);
  }
  const equivalents = new Map<string, AssignmentWindowRecord[]>();
  const uniqueAliasesByIndex = new Map<string, string | null>();
  for (let i = windows.length - 1; i >= 0; i--) {
    const record = windows[i];
    const key = assignmentWindowAliasKey(record);
    const index = canonicalAssignmentIndex(record[0]);
    const alias = uniqueAliasesByIndex.get(index);
    if (alias === undefined) uniqueAliasesByIndex.set(index, key);
    else if (alias !== key) uniqueAliasesByIndex.set(index, null);
    if (placed.has(record)) continue;
    const group = equivalents.get(key);
    if (group) group.push(record);
    else equivalents.set(key, [record]);
  }

  const isNumberedAnchor = (row: number, record: AssignmentWindowRecord | undefined): boolean => {
    const meta = rows[row].meta;
    if (!record || !meta || !('index' in meta) || typeof meta.index !== 'string') return false;
    if (record[0] === meta.index) return true;
    const index = canonicalAssignmentIndex(meta.index);
    const slot = slots[row];
    return slot !== undefined && canonicalAssignmentIndex(slot) === index
      && slotCounts.get(index) === 1 && canonicalAssignmentIndex(record[0]) === index;
  };

  type Copies = { key: string; before: AssignmentWindowRecord[]; after: AssignmentWindowRecord[]; at: number;
    numbered: boolean; positioned: boolean; bare?: AssignmentMeta; exactKey?: string };
  type Gap = { rows: number[]; unnumberedRows: number[]; occupied: AssignmentWindowRecord[]; left?: Copies; right?: Copies };
  const gaps: Gap[] = [];
  const exactCounts = new Map<string, number>();
  let gap: Gap = { rows: [], unnumberedRows: [], occupied: [] };
  for (const [i, match] of anchors.entries()) {
    const meta = rows[i].meta;
    if (match) {
      const key = assignmentWindowAliasKey(match);
      const pending = equivalents.get(key) ?? [];
      equivalents.delete(key);
      const index = sourceOrder.get(match)!;
      const slot = slots[i];
      const position = slot === undefined ? undefined : canonicalAssignmentIndex(slot);
      const uniquePosition = position !== undefined && slotCounts.get(position) === 1;
      const uniqueNumeric = uniquePosition && uniqueAliasesByIndex.get(position) === key;
      const bare = meta && !('index' in meta) && (slot === match[0] || uniqueNumeric) ? meta : undefined;
      const exactKey = meta && 'index' in meta && meta.index === match[0] ? key : undefined;
      if (exactKey !== undefined) exactCounts.set(exactKey, (exactCounts.get(exactKey) ?? 0) + 1);
      const positioned = meta === undefined && uniquePosition && (slot === match[0] || uniqueNumeric);
      const copies: Copies = { key, before: [], after: [], at: index,
        numbered: isNumberedAnchor(i, match), positioned, bare, exactKey };
      for (const record of pending) {
        (sourceOrder.get(record)! < index ? copies.before : copies.after).push(record);
      }
      gap.right = copies;
      gaps.push(gap);
      gap = { rows: [], unnumberedRows: [], occupied: [], left: copies };
      continue;
    }
    const occupied = matches[i];
    if (!meta || !('index' in meta)) {
      if (!occupied) gap.unnumberedRows.push(i);
      continue;
    }
    const slot = slots[i];
    if (slot === undefined || slotCounts.get(canonicalAssignmentIndex(slot)) !== 1) continue;
    if (!occupied) gap.rows.push(i);
    else if (repeatedAliases?.has(occupied)) gap.occupied.push(occupied);
  }
  gaps.push(gap);

  const placeSoleUnnumberedWindow = (): void => {
    const free = matches.indexOf(undefined);
    if (free < 0 || free !== matches.lastIndexOf(undefined)) return;
    const meta = rows[free].meta;
    if (meta && 'index' in meta) return;
    if (!meta && !anchors.every((record, row) => row === free || isNumberedAnchor(row, record))) return;
    const assigned = new Set(matches);
    const unused = windows.filter(record => !assigned.has(record));
    const candidate = unused[0];
    if (!candidate) return;
    const key = assignmentWindowAliasKey(candidate);
    if (matches.some(record => record && assignmentWindowAliasKey(record) === key)
      && unused.every(record => assignmentWindowAliasKey(record) === key)) {
      matches[free] = candidate;
    }
  };

  const hasPositionalEdge = ({ left, right }: Gap): boolean =>
    (!left || !right) && (left ?? right)?.positioned === true;

  const canIncludeUnnumbered = (gap: Gap, copyCount: number): boolean => {
    const { rows: numberedRows, unnumberedRows, left, right } = gap;
    if (unnumberedRows.length === 0 || copyCount <= (!left || !right ? numberedRows.length : 0)) return false;
    const numberedBounds = (!left || left.numbered) && (!right || right.numbered)
      && (left?.numbered === true || right?.numbered === true);
    const positionalBounds = left && right
      ? (left.numbered || left.positioned) && (right.numbered || right.positioned)
      : hasPositionalEdge(gap) && copyCount > 1;
    const bare = left?.bare ?? right?.bare;
    const bareBounds = bare !== undefined && (!left || left.numbered || left.bare === bare)
      && (!right || right.numbered || right.bare === bare) && unnumberedRows.every(row => rows[row].meta === bare);
    return numberedBounds || positionalBounds || bareBounds;
  };

  const rowsForPlacement = (gap: Gap, includeUnnumbered: boolean, copyCount: number): number[] => {
    if (!includeUnnumbered) return gap.rows;
    const { rows: numberedRows, unnumberedRows, left } = gap;
    if (!hasPositionalEdge(gap)) return [...numberedRows, ...unnumberedRows].sort((a, b) => a - b);
    const numbered = numberedRows.slice(0, copyCount);
    const unnumberedCount = copyCount - numbered.length;
    const neighboringRows = left ? unnumberedRows.slice(0, unnumberedCount)
      : unnumberedRows.slice(unnumberedRows.length - unnumberedCount);
    return [...numbered, ...neighboringRows].sort((a, b) => a - b);
  };

  const pending = windows.filter(record => !placed.has(record));
  const pendingCounts = new Map<string, number>();
  for (const record of pending) {
    const key = assignmentWindowAliasKey(record);
    pendingCounts.set(key, (pendingCounts.get(key) ?? 0) + 1);
  }
  const isShared = (key: string) => (exactCounts.get(key) ?? 0) > 1;
  const contributesToGap = (anchor: Copies): boolean =>
    anchor.before.length > 0 || anchor.after.length > 0 || (anchor.exactKey !== undefined && isShared(anchor.exactKey));
  const sharedGapCanIncludeUnnumbered = (gap: Gap): boolean => {
    if (gap.unnumberedRows.length === 0) return false;
    const { left, right } = gap;
    const leftKey = left && contributesToGap(left) ? left.key : undefined;
    const rightKey = right && contributesToGap(right) ? right.key : undefined;
    const leftCount = leftKey === undefined ? 0 : pendingCounts.get(leftKey) ?? 0;
    const rightCount = rightKey === undefined || rightKey === leftKey ? 0 : pendingCounts.get(rightKey) ?? 0;
    return canIncludeUnnumbered(gap, leftCount + rightCount);
  };
  if ([...pendingCounts.keys()].some(isShared) && gaps.every(gap => gap.occupied.length === 0)) {
    const sharedGaps = gaps.map(gap => {
      const bySourceOrder = sharedGapCanIncludeUnnumbered(gap);
      const capacity = gap.rows.length + (bySourceOrder ? gap.unnumberedRows.length : 0);
      return {
        capacity,
        requireFull: bySourceOrder && !hasPositionalEdge(gap) && capacity > 1,
        bySourceOrder,
        reversedAnchors: !!gap.left && !!gap.right && gap.left.at > gap.right.at,
      };
    });
    const destinations = new Map<string, { gap: number; anchor: number; side: number }[]>();
    for (const [gap, { left, right }] of gaps.entries()) {
      if (!sharedGaps[gap].capacity) continue;
      for (const [side, anchor] of [left, right].entries()) {
        if (!anchor || !contributesToGap(anchor)) continue;
        const choices = destinations.get(anchor.key) ?? [];
        choices.push({ gap, anchor: anchor.at, side });
        destinations.set(anchor.key, choices);
      }
    }
    const chosen = assignSharedWindowGaps(sharedGaps, pending.map(record => {
      const index = sourceOrder.get(record)!;
      const choices = new Map<number, number>();
      for (const { gap, anchor, side } of destinations.get(assignmentWindowAliasKey(record)) ?? []) {
        const preferred = side === 0 ? index > anchor : index < anchor;
        const priority = (preferred ? 0 : 2) + side;
        choices.set(gap, Math.min(choices.get(gap) ?? Infinity, priority));
      }
      return { work: JSON.stringify(record[1]), choices: [...choices].map(([gap, priority]) => ({ gap, priority })) };
    }));
    if (!chosen) fail();
    chosen.forEach((copies, i) => {
      const freeRows = rowsForPlacement(gaps[i], sharedGaps[i].bySourceOrder, copies.length);
      copies.forEach((copy, row) => { matches[freeRows[row]] = pending[copy]; });
    });
    placeSoleUnnumberedWindow();
    return;
  }

  const bySource = (a: AssignmentWindowRecord, b: AssignmentWindowRecord) => sourceOrder.get(a)! - sourceOrder.get(b)!;
  const workOf = (copies: Copies | undefined) => (copies?.before[0] ?? copies?.after[0])?.[1];
  const workSequence = (records: readonly AssignmentWindowRecord[]) => JSON.stringify(records.map(record => record[1]));
  const takeCopies = (copies: readonly AssignmentWindowRecord[], count: number, earliest: boolean) =>
    earliest ? copies.slice(copies.length - count) : copies.slice(0, count);
  const orderedGaps = new Set<number>();
  const placements = assignWindowGaps(gaps.map((gap, i) => {
    const { left, right, unnumberedRows } = gap;
    const leftBefore = left?.before ?? [], leftAfter = left?.after ?? [];
    const rightBefore = right?.before ?? [], rightAfter = right?.after ?? [];
    const count = leftBefore.length + leftAfter.length + rightBefore.length + rightAfter.length;
    const reverseAnchors = !!left && !!right && left.at > right.at;
    const includeUnnumbered = canIncludeUnnumbered(gap, count);
    if (includeUnnumbered) {
      if (gap.occupied.length > 0) fail();
      orderedGaps.add(i);
    }
    const rowCount = gap.rows.length + (includeUnnumbered ? unnumberedRows.length : 0);
    const leftWork = workOf(left), rightWork = workOf(right);
    const differentWork = !!leftWork && !!rightWork && JSON.stringify(leftWork) !== JSON.stringify(rightWork);
    return {
      rowCount,
      leftBefore: leftBefore.length, leftAfter: leftAfter.length,
      rightBefore: rightBefore.length, rightAfter: rightAfter.length,
      differentWork,
      requireFull: includeUnnumbered && !hasPositionalEdge(gap) && rowCount > 1,
      ...(includeUnnumbered && differentWork ? {
        orderedWorkSequence: ([lp, rp, lf, rf]: readonly [number, number, number, number]) => {
          const order = (leftEarliest: boolean) => [
            ...takeCopies(leftAfter, lp, leftEarliest), ...takeCopies(leftBefore, lf, leftEarliest),
            ...takeCopies(rightBefore, rp, !leftEarliest), ...takeCopies(rightAfter, rf, !leftEarliest),
          ].sort(bySource);
          const earliest = order(true);
          const work = workSequence(earliest);
          if (work !== workSequence(order(false))) return null;
          return reverseAnchors && work !== workSequence([...earliest].reverse()) ? null : work;
        },
      } : {}),
    };
  }));
  if (!placements) fail();

  const destinationRows = placements.map((counts, i) =>
    rowsForPlacement(gaps[i], orderedGaps.has(i), counts.reduce((total, count) => total + count, 0)));
  const offsets = gaps.map(() => 0);
  for (const preferred of [true, false]) {
    for (const [i, { left, right }] of gaps.entries()) {
      const freeRows = destinationRows[i];
      const [leftPreferred, rightPreferred, leftFallback, rightFallback] = placements[i];
      const leftCount = preferred ? leftPreferred : leftFallback;
      const rightCount = preferred ? rightPreferred : rightFallback;
      const leftCopies = preferred ? left?.after : left?.before;
      const rightCopies = preferred ? right?.before : right?.after;
      for (let n = 0; n < leftCount; n++) matches[freeRows[offsets[i]++]] = leftCopies?.pop();
      for (let n = 0; n < rightCount; n++) matches[freeRows[offsets[i]++]] = rightCopies?.pop();
    }
  }
  for (const i of orderedGaps) {
    const freeRows = destinationRows[i];
    if (freeRows.length < 2) continue;
    const records = freeRows.map(row => matches[row] ?? fail()).sort(bySource);
    for (const [index, row] of freeRows.entries()) matches[row] = records[index];
  }
  for (const { occupied, left, right } of gaps) {
    const preferred = [left?.after[0], right?.before[0]];
    if (occupied.some(record => preferred.some(candidate => candidate
      && JSON.stringify(candidate[1]) !== JSON.stringify(record[1])))) fail();
  }

  const assigned = new Set(matches);
  const remaining = windows.filter(record => !assigned.has(record));
  const shared = new Map<string, AssignmentWindowRecord[]>();
  for (const record of [...remaining].reverse()) {
    const key = assignmentWindowAliasKey(record);
    if ((exactCounts.get(key) ?? 0) < 2) continue;
    const available = shared.get(key) ?? [];
    available.push(record);
    shared.set(key, available);
  }
  for (const gap of gaps) {
    const left = gap.left?.exactKey === undefined ? undefined : shared.get(gap.left.exactKey);
    const right = gap.right?.exactKey === undefined ? undefined : shared.get(gap.right.exactKey);
    if (left?.length && right?.length && left !== right) continue;
    const available = left?.length ? left : right;
    if (!available?.length) continue;
    for (const row of gap.rows) {
      const meta = rows[row].meta;
      if (matches[row] || !meta || !('index' in meta)) continue;
      const record = available.pop();
      if (!record) break;
      matches[row] = record;
    }
  }

  placeSoleUnnumberedWindow();
}

function placeSparseAssignmentWindows(
  rows: readonly AssignmentPlacement[],
  slots: readonly (string | undefined)[],
  matches: AssignmentWindowMatches,
  windows: readonly AssignmentWindowRecord[],
): boolean {
  const remaining = [...windows].sort(([a], [b]) =>
    compareAssignmentIndices(canonicalAssignmentIndex(a), canonicalAssignmentIndex(b)));
  let first = 0;
  let available: number[] = [];
  for (let i = 0; i <= rows.length; i++) {
    const anchor = matches[i];
    if (!anchor && i < rows.length) {
      const meta = rows[i].meta;
      if (!meta || !('index' in meta)) available.push(i);
      continue;
    }
    let end = first;
    while (end < remaining.length && (!anchor
      || compareAssignmentIndices(canonicalAssignmentIndex(remaining[end][0]), canonicalAssignmentIndex(anchor[0])) < 0)) end++;
    if (end - first > available.length) return false;
    const candidates = remaining.slice(first, end);
    const byIndex = new Map(candidates.map(record => [canonicalAssignmentIndex(record[0]), record]));
    const recovered = orderedAssignmentSlots(available.map(index => canonicalAssignmentIndex(slots[index] ?? String(rows[index].place))),
      [...byIndex.keys()]);
    available.forEach((rowIndex, offset) => {
      const index = recovered[offset];
      if (index !== undefined) matches[rowIndex] = byIndex.get(index);
    });
    first = end;
    available = [];
  }
  return first === remaining.length;
}

function assignmentIndicesInOrder(indices: readonly string[]): boolean {
  return indices.every((index, i) => i === 0
    || compareAssignmentIndices(canonicalAssignmentIndex(indices[i - 1]), canonicalAssignmentIndex(index)) < 0);
}

function resolveAssignmentWindows(
  rows: AssignmentPlacement[],
  numbered: NumberedAssignmentMeta[],
  legacy: AssignmentMeta | undefined,
  windows: readonly AssignmentWindowRecord[],
  resourceReference: string,
  hints: {
    inferred?: readonly string[];
    compaction?: CompactedAssignmentGroup;
  },
): void {
  const fail = (): never => { throw new IfcAssignmentWindowsError(resourceReference); };
  const complete = numbered.length >= rows.length;
  const compacted = hints.compaction;
  if (compacted) rows.forEach((row, i) => { row.meta = compacted.metadata[i] ?? legacy; });
  const { slots, knownOrder } = compacted ? { slots: compacted.windowSlots, knownOrder: true } : complete
    ? { knownOrder: true, slots: rows.map(row => {
      const meta = numbered.pop()!;
      row.meta = meta;
      return meta.index;
    }) }
    : partialAssignmentSlots(rows, numbered, legacy, windows, hints.inferred, fail);

  const anchoredSlots = slots.map((slot, i) => {
    const meta = rows[i].meta;
    if (slot === undefined || (!knownOrder && (!meta || !('index' in meta)))) return undefined;
    return slot;
  });
  const allRowsNumbered = rows.every(row => row.meta && 'index' in row.meta);
  const match = matchAssignmentWindowSlots(anchoredSlots, windows, allRowsNumbered);
  let matches = match.matches;
  let anchors: AssignmentWindowMatches | undefined;
  let repeatedAliases: Set<AssignmentWindowRecord> | undefined;
  if (match.unused.length > 0) {
    const repeated = new Set(match.selected.map(([index]) => canonicalAssignmentIndex(index))).size !== match.selected.length;
    if (repeated) {
      anchors = [...matches];
      if (!placeRepeatedAssignmentWindows(match, windows)) fail();
      const chosen = new Set([...anchors, ...match.unused]);
      repeatedAliases = new Set(matches.flatMap(record => record && !chosen.has(record) ? [record] : []));
    } else if (complete && match.selected.length === rows.length && assignmentIndicesInOrder(slots as string[])
      && assignmentIndicesInOrder(match.selected.map(([index]) => index))) {
      matches = [...match.selected];
    } else {
      const blank = matches.indexOf(undefined);
      const onlyBlank = blank >= 0 && matches.lastIndexOf(undefined) === blank;
      if (onlyBlank && match.unused.length === 1 && matches.every((record, i) => !record
        || compareAssignmentIndices(canonicalAssignmentIndex(record[0]), canonicalAssignmentIndex(match.unused[0][0]))
          * (i < blank ? 1 : -1) < 0)) {
        matches[blank] = match.unused[0];
      } else if (complete || !placeSparseAssignmentWindows(rows, slots, matches, match.unused)) {
        fail();
      }
    }
  }
  placeEquivalentAssignmentWindows(rows, anchoredSlots, matches, windows, fail, anchors, repeatedAliases);
  const retained = new Set(matches.filter(record => record !== undefined));
  if (retained.size < windows.length) {
    const aliases = new Set(Array.from(retained, assignmentWindowAliasKey));
    if (windows.some(record => !retained.has(record) && !aliases.has(assignmentWindowAliasKey(record)))) fail();
  }
  rows.forEach((row, i) => { row.window = matches[i]?.[1]; });
}

function extractAssignments(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  resourceStepIdMap: Map<string, string>,
  costResourceGuids: ReadonlySet<string>,
  unusedKeysOut?: Map<string, string[]>,
): ResourceAssignment[] {
  const metaByTask = new Map<string, TaskAssignmentMeta>();
  const windowsByTask = new Map<string, Map<string, AssignmentWindowRecord[]>>();
  const windowSetsByTask = new Map<string, Set<string>>();
  const keysByTask = unusedKeysOut ? new Map<string, { prop: StepEntity; meta?: AssignmentMeta }[]>() : undefined;
  const usedMeta = new Set<AssignmentMeta>();
  for (const { pset, name: psetName, objectRefs } of propertySetRelations(entities, entityMap)) {

    if (psetName === PSET.Timephased) {
      const windowProp = parseRefs(pset.args[4] || '')
        .map(r => entityMap.get(r))
        .find((p): p is StepEntity =>
          !!p && p.type === 'IFCPROPERTYSINGLEVALUE' && stripQuotes(p.args[0] || '') === PROP.Timephased.Windows);
      if (!windowProp) continue;
      const raw = parseTypedValue(windowProp.args[2] || '');
      if (typeof raw !== 'string' || !raw) continue;
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { continue; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const windows: { guid: string; index: string; meta: WindowMeta }[] = [];
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        const match = NUMBERED_ASSIGNMENT_KEY.exec(key);
        if (!match || !val || typeof val !== 'object') continue;
        const vv = val as Record<string, unknown>;
        const curveValues = normalizeCurveValues(vv.curveValues);
        const planned = workMinutesOf(vv.plannedWorkMinutes);
        const actual = workMinutesOf(vv.actualWorkMinutes);
        const remaining = workMinutesOf(vv.remainingWorkMinutes);
        const plannedUnits = workMinutesOf(vv.plannedUnitsPerDay);
        const costAmount = workMinutesOf(vv.costAmount);
        const meta: WindowMeta = {
          ...(typeof vv.workWindowStart === 'string' ? { workWindowStart: vv.workWindowStart } : {}),
          ...(typeof vv.workWindowFinish === 'string' ? { workWindowFinish: vv.workWindowFinish } : {}),
          ...(curveValues ? { curveValues } : {}),
          ...(planned !== undefined ? { plannedWorkMinutes: planned } : {}),
          ...(actual !== undefined ? { actualWorkMinutes: actual } : {}),
          ...(remaining !== undefined ? { remainingWorkMinutes: remaining } : {}),
          ...(plannedUnits !== undefined ? { plannedUnitsPerDay: plannedUnits } : {}),
          ...(costAmount !== undefined ? { costAmount } : {}),
        };
        if (Object.keys(meta).length === 0) continue;
        windows.push({ guid: match[1], index: match[2], meta });
      }
      if (windows.length === 0) continue;
      windows.sort((a, b) => compareAssignmentIndices(canonicalAssignmentIndex(a.index), canonicalAssignmentIndex(b.index)));
      for (const objRef of objectRefs) {
        let seenSets = windowSetsByTask.get(objRef);
        if (!seenSets) { seenSets = new Set(); windowSetsByTask.set(objRef, seenSets); }
        if (seenSets.has(pset.id)) continue;
        seenSets.add(pset.id);
        let taskWindows = windowsByTask.get(objRef);
        if (!taskWindows) { taskWindows = new Map(); windowsByTask.set(objRef, taskWindows); }
        for (const { guid, index, meta } of windows) {
          let resourceWindows = taskWindows.get(guid);
          if (!resourceWindows) { resourceWindows = []; taskWindows.set(guid, resourceWindows); }
          resourceWindows.push([index, meta, pset.id]);
        }
      }
      continue;
    }

    if (psetName !== PSET.Assignments) continue;

    const props = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p && p.type === 'IFCPROPERTYSINGLEVALUE');

    for (const objRef of objectRefs) {
      let taskMeta = metaByTask.get(objRef);
      if (!taskMeta) {
        taskMeta = { queues: new Map(), legacy: new Map() };
        metaByTask.set(objRef, taskMeta);
      }
      const indexed: { guid: string; index: number; meta: NumberedAssignmentMeta }[] = [];
      let taskKeys = keysByTask?.get(objRef);
      if (keysByTask && !taskKeys) keysByTask.set(objRef, taskKeys = []);
      for (const prop of props) {
        const propName = stripQuotes(prop.args[0] || '');
        const value = parseTypedValue(prop.args[2] || '');
        if (typeof value !== 'string') {
          taskKeys?.push({ prop });
          continue;
        }
        const [unitsRaw, curveRaw] = value.split('|');
        const unitsPerDay = parseFloat(unitsRaw);
        const curve = isResourceCurve(curveRaw) ? curveRaw : undefined;
        const meta: AssignmentMeta = { unitsPerDay: Number.isFinite(unitsPerDay) ? unitsPerDay : 1, curve };
        const match = NUMBERED_ASSIGNMENT_KEY.exec(propName);
        if (match) {
          const numbered = { ...meta, index: match[2] };
          indexed.push({ guid: match[1], index: parseInt(match[2], 10), meta: numbered });
          taskKeys?.push({ prop, meta: numbered });
        } else {
          taskMeta.legacy.set(propName, meta);
          taskKeys?.push({ prop, meta });
        }
      }
      indexed.sort((a, b) => a.index - b.index);
      for (const { guid, meta } of indexed) {
        let queue = taskMeta.queues.get(guid);
        if (!queue) { queue = []; taskMeta.queues.set(guid, queue); }
        queue.push(meta);
      }
    }
  }

  for (const { queues } of metaByTask.values()) for (const queue of queues.values()) queue.reverse();
  const assignEntities = entities.filter(e => e.type === 'IFCRELASSIGNSTOPROCESS');
  const placements: AssignmentPlacement[] = [];
  const groupsByTask = new Map<string, { count: number; resources: Map<string, TaskResourceAssignments> }>();

  for (const ae of assignEntities) {
    const taskRef = parseRef(ae.args[6] || '');
    if (!taskRef) continue;
    const taskId = taskStepIdMap.get(taskRef);
    if (!taskId) continue;
    const taskMeta = metaByTask.get(taskRef);
    const taskWindows = windowsByTask.get(taskRef);
    let grouped = groupsByTask.get(taskRef);
    if (taskWindows && !grouped) {
      grouped = { count: 0, resources: new Map() };
      groupsByTask.set(taskRef, grouped);
    }

    const resRefs = parseRefs(ae.args[4] || '');
    for (const resRef of resRefs) {
      const resId = resourceStepIdMap.get(resRef);
      if (!resId) continue;

      const resEntity = entityMap.get(resRef);
      const resGuid = resEntity ? stripQuotes(resEntity.args[RESOURCE_SLOT.globalId] || '') : '';
      const numbered = taskMeta?.queues.get(resGuid);
      const legacy = taskMeta?.legacy.get(resGuid);
      const placement: AssignmentPlacement = { taskId, resourceId: resId, place: grouped ? grouped.count++ : 0 };
      placements.push(placement);
      if (!grouped) {
        placement.meta = numbered?.pop() ?? legacy;
        continue;
      }
      let group = grouped.resources.get(resGuid);
      if (!group) {
        group = { rows: [], numbered: numbered ?? [], legacy, windows: taskWindows?.get(resGuid) };
        grouped.resources.set(resGuid, group);
      }
      group.rows.push(placement);
    }
  }

  for (const [taskRef, { count, resources }] of groupsByTask) {
    const groups = [...resources.values()];
    const inferred = groups.some(group => group.windows && group.numbered.length < group.rows.length)
      ? inferTaskAssignmentSlots(groups, count) : null;
    const previous = taskSlotsBeforeRemovedCosts(resources, count, metaByTask.get(taskRef), costResourceGuids);
    const compaction = previous && taskCompactionLayout(resources, previous);
    for (const [resourceGuid, group] of resources) {
      const { rows, numbered, legacy, windows } = group;
      if (windows) {
        resolveAssignmentWindows(rows, numbered, legacy, windows, resourceGuid, {
          inferred: inferred?.group === group ? inferred.slots : undefined,
          compaction: compaction?.get(group),
        });
      }
      else for (const row of rows) row.meta = numbered.pop() ?? legacy;
    }
  }

  const assignments = placements.map(({ taskId, resourceId, meta, window }): ResourceAssignment => {
    if (meta && keysByTask) usedMeta.add(meta);
    return {
      id: generateId('asgn'),
      taskId,
      resourceId,
      unitsPerDay: meta?.unitsPerDay ?? 1,
      ...(window?.plannedUnitsPerDay !== undefined ? { plannedUnitsPerDay: window.plannedUnitsPerDay } : {}),
      ...(meta?.curve && meta.curve !== 'UNIFORM' ? { curve: meta.curve } : {}),
      ...(window?.workWindowStart !== undefined ? { workWindowStart: window.workWindowStart } : {}),
      ...(window?.workWindowFinish !== undefined ? { workWindowFinish: window.workWindowFinish } : {}),
      ...(window?.curveValues !== undefined ? { curveValues: window.curveValues } : {}),
      ...(window?.plannedWorkMinutes !== undefined ? { plannedWorkMinutes: window.plannedWorkMinutes } : {}),
      ...(window?.actualWorkMinutes !== undefined ? { actualWorkMinutes: window.actualWorkMinutes } : {}),
      ...(window?.remainingWorkMinutes !== undefined ? { remainingWorkMinutes: window.remainingWorkMinutes } : {}),
      ...(window?.costAmount !== undefined ? { costAmount: window.costAmount } : {}),
    };
  });

  for (const [taskRef, keys] of keysByTask ?? []) {
    if (!taskStepIdMap.has(taskRef)) continue;
    const unused = keys
      .filter(({ prop, meta }) => !(meta && usedMeta.has(meta)) && isAssignmentKeyName(stripQuotes(prop.args[0] || '')))
      .map(({ prop }) => prop.id);
    if (unused.length > 0) unusedKeysOut!.set(taskRef, unused);
  }
  return assignments;
}

function normalizeCostResources(resources: Resource[], assignments: ResourceAssignment[]): void {
  const byId = new Map(resources.map(r => [r.id, r]));
  for (const r of resources) if (r.type === 'COST') clearCostResourceFields(r);
  for (const a of assignments) normalizeAssignmentForResource(a, byId.get(a.resourceId));
}

function remapContourResourceIds(
  tasks: Task[], resourceGuidMap: Map<string, string>, resourceIds: ReadonlySet<string>,
): void {
  for (const task of tasks) {
    if (!task.timephasedContours) continue;
    for (const contour of task.timephasedContours) {
      if (contour.resourceId === undefined) continue;
      const mapped = mappedResourceId(resourceGuidMap, resourceIds, contour.resourceId);
      if (mapped) contour.resourceId = mapped;
    }
  }
}

function remapLevelingResourceIds(
  options: ProjectSchedulingOptions, resourceGuidMap: Map<string, string>, resourceIds: ReadonlySet<string>,
): void {
  for (const entry of options.leveling?.resources ?? []) {
    const mapped = mappedResourceId(resourceGuidMap, resourceIds, entry.resourceId);
    if (mapped) entry.resourceId = mapped;
  }
}


function tasksOutsideSelection(entities: StepEntity[], selected: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const e of entities) if (e.type === 'IFCTASK' && !selected.has(e.id)) out.add(e.id);
  return out;
}

function collectBaselineTaskStepIds(entities: StepEntity[]): Set<string> {
  const baselineSchedIds = new Set<string>();
  const liveSchedIds = new Set<string>();
  for (const e of entities) {
    if (e.type === 'IFCWORKSCHEDULE') (isBaselineWorkControl(e.args) ? baselineSchedIds : liveSchedIds).add(e.id);
  }
  const taskStepIds = new Set<string>();
  if (baselineSchedIds.size === 0 || liveSchedIds.size === 0) return taskStepIds;

  const baselineRoots: string[] = [];
  const liveRoots: string[] = [];
  const nestedUnder = new Map<string, string[]>();
  for (const e of entities) {
    if (e.type === 'IFCRELNESTS') {
      const relating = parseRef(e.args[4] || '');
      if (!relating) continue;
      const related = parseRefs(e.args[5] || '');
      if (baselineSchedIds.has(relating)) baselineRoots.push(...related);
      else if (liveSchedIds.has(relating)) liveRoots.push(...related);
      else nestedUnder.set(relating, [...(nestedUnder.get(relating) ?? []), ...related]);
    } else if (e.type === 'IFCRELASSIGNSTOCONTROL') {
      const control = parseRef(e.args[6] || '');
      if (!control) continue;
      const related = parseRefs(e.args[4] || '');
      if (baselineSchedIds.has(control)) baselineRoots.push(...related);
      else if (liveSchedIds.has(control)) liveRoots.push(...related);
    }
  }
  const tree = (roots: string[]): Set<string> => {
    const seen = new Set<string>();
    const todo = [...roots];
    while (todo.length > 0) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      todo.push(...(nestedUnder.get(id) ?? []));
    }
    return seen;
  };
  const live = tree(liveRoots);
  if (live.size === 0) return taskStepIds;
  for (const id of tree(baselineRoots)) if (!live.has(id)) taskStepIds.add(id);
  return taskStepIds;
}

function extractBaselines(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
): { baselines: Baseline[]; activeBaselineId: string | null; comparedBaselineIds: ComparedBaselineIds;
  orphanGuids: Record<string, string>; rawOrphanGuids: Record<string, unknown> } {
  let baselines: Baseline[] = [];
  let activeBaselineId: string | null = null;
  let comparedRaw: unknown = null;
  let taskGuids: Record<string, unknown> | null = null;

  for (const e of propertySetsNamed(entities, PSET.Baselines)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const name = stripQuotes(prop.args[0] || '');
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string') continue;
      if (name === PROP.Baselines.Baselines) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) baselines = parsed as Baseline[];
        } catch { }
      } else if (name === PROP.Baselines.ActiveBaselineId) {
        activeBaselineId = raw;
      } else if (name === PROP.Baselines.ComparedBaselineIds) {
        try { comparedRaw = JSON.parse(raw); } catch { }
      } else if (name === PROP.Baselines.TaskGuids) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            taskGuids = parsed as Record<string, unknown>;
          }
        } catch { }
      }
    }
  }

  const orphanGuids: Record<string, string> = Object.create(null);
  const rawOrphanGuids: Record<string, unknown> = Object.create(null);
  const guidToTaskId = new Map<string, string>();
  if (baselines.length > 0) {
    for (const e of entities) {
      if (e.type !== 'IFCTASK') continue;
      const newId = taskStepIdMap.get(e.id);
      if (newId) guidToTaskId.set(stripQuotes(e.args[TASK_SLOT.globalId] || ''), newId);
    }
  }
  for (const b of baselines) {
    if (!Array.isArray(b.tasks)) { b.tasks = []; continue; }
    for (const bt of b.tasks as BaselineTask[]) {
      const raw = taskGuids && Object.prototype.hasOwnProperty.call(taskGuids, bt.taskId) ? taskGuids[bt.taskId] : undefined;
      const guid = raw ?? ifcGuid(bt.taskId);
      if (typeof guid === 'string') {
        const remapped = guidToTaskId.get(guid);
        if (remapped) bt.taskId = remapped;
        else if (raw === null) rawOrphanGuids[bt.taskId] = raw;
        else orphanGuids[bt.taskId] = guid;
      } else {
        rawOrphanGuids[bt.taskId] = guid;
      }
    }
  }

  if (activeBaselineId && !baselines.some(b => b.id === activeBaselineId)) {
    activeBaselineId = baselines.length ? baselines[baselines.length - 1].id : null;
  }

  const comparedBaselineIds = normalizeComparedBaselines(
    Array.isArray(comparedRaw) ? comparedRaw.map(v => (typeof v === 'string' ? v : null)) : null,
    baselines, activeBaselineId,
  );

  return { baselines, activeBaselineId, comparedBaselineIds, orphanGuids: { ...orphanGuids }, rawOrphanGuids };
}

function extractTimephasedDurationWalksMeta(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  tasks: Task[],
  taskStepIdMap: Map<string, string>,
  calendarIdByGuid: ReadonlyMap<string, string>,
): void {
  const taskById = new Map(tasks.map(t => [t.id, t]));

  for (const { pset, objectRefs } of propertySetRelations(entities, entityMap, PSET.DurationWalks)) {
    const prop = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .find((p): p is StepEntity =>
        !!p && p.type === 'IFCPROPERTYSINGLEVALUE' && stripQuotes(p.args[0] || '') === PROP.DurationWalks.DurationWalks);
    const raw = prop ? parseTypedValue(prop.args[2] || '') : undefined;
    if (typeof raw !== 'string' || !raw) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { continue; }
    if (!Array.isArray(parsed)) continue;
    const isValidWalk = (w: unknown): w is { anchor: string; resourceCalendarGuid: string; workMinutes?: number } =>
      !!w && typeof w === 'object'
      && typeof (w as { anchor?: unknown }).anchor === 'string'
      && typeof (w as { resourceCalendarGuid?: unknown }).resourceCalendarGuid === 'string'
      && ((w as { workMinutes?: unknown }).workMinutes === undefined || typeof (w as { workMinutes?: unknown }).workMinutes === 'number');
    if (parsed.length === 0 || !parsed.every(isValidWalk)) continue;
    const walks = (parsed as { anchor: string; resourceCalendarGuid: string; workMinutes?: number }[])
      .map(w => ({
        anchor: w.anchor, resourceCalendarId: calendarIdByGuid.get(w.resourceCalendarGuid),
        ...(w.workMinutes !== undefined ? { workMinutes: w.workMinutes } : {}),
      }))
      .filter((w): w is { anchor: string; resourceCalendarId: string; workMinutes?: number } => w.resourceCalendarId !== undefined);
    if (walks.length === 0) continue;
    for (const objRef of objectRefs) {
      const taskId = taskStepIdMap.get(objRef);
      const task = taskId ? taskById.get(taskId) : undefined;
      if (task) task.timephasedDurationWalks = walks;
    }
  }
}

export function readSchedulingProfile(content: string): SchedulingProfile | undefined {
  const entities = parseSTEP(content, readStepGrammar(content));
  const entityMap = new Map<string, StepEntity>();
  for (const e of entities) entityMap.set(e.id, e);
  return extractSchedulingProfile(entities, entityMap);
}

function extractSchedulingProfile(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): SchedulingProfile | undefined {
  for (const e of propertySetsNamed(entities, PSET.SchedulingProfile)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      if (stripQuotes(prop.args[0] || '') !== PROP.SchedulingProfile.SchedulingProfile) continue;
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string' || !raw || raw.length > MAX_PROFILE_JSON_LENGTH) continue;
      try {
        return sanitizeSchedulingProfile(JSON.parse(raw));
      } catch { }
    }
  }
  return undefined;
}

function isOpsAuthoredIfc(entities: StepEntity[]): boolean {
  for (const e of entities) {
    if (e.type === 'IFCAPPLICATION' && stripQuotes(e.args[3] || '') === 'OPS') return true;
    if (e.type === 'IFCPROPERTYSET' && stripQuotes(e.args[2] || '').startsWith('OPS_')) return true;
  }
  return false;
}

function extractImportPristine(entities: StepEntity[], entityMap: Map<string, StepEntity>): boolean {
  for (const e of propertySetsNamed(entities, PSET.ImportProvenance)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      if (stripQuotes(prop.args[0] || '') !== PROP.ImportProvenance.UnchangedSinceImport) continue;
      return (prop.args[2] || '').replace(/\s+/g, '').toUpperCase() === 'IFCBOOLEAN(.T.)';
    }
  }
  return false;
}

function extractRecoveryForeignSource(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): ForeignSourceRecord | undefined {
  for (const e of propertySetsNamed(entities, PSET.RecoveryForeignSource)) {
    let sha256: unknown;
    let byteLength: unknown;
    let filePath: unknown;
    let siteFileId: unknown;
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const name = stripQuotes(prop.args[0] || '');
      if (name === PROP.RecoveryForeignSource.Sha256) sha256 = parseTypedValue(prop.args[2] || '');
      else if (name === PROP.RecoveryForeignSource.ByteLength) byteLength = parseTypedValue(prop.args[2] || '');
      else if (name === PROP.RecoveryForeignSource.SourcePath) filePath = parseTypedValue(prop.args[2] || '');
      else if (name === PROP.RecoveryForeignSource.SourceSiteFileId) siteFileId = parseTypedValue(prop.args[2] || '');
    }
    const fingerprint = parseForeignSourceFingerprint(sha256, byteLength);
    if (!fingerprint) return undefined;
    const target = parseForeignSourceTarget({ filePath, siteFileId });
    return target && (target.filePath || target.siteFileId) ? { ...fingerprint, target } : fingerprint;
  }
  return undefined;
}

function extractRecordedSourceFormat(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): RecordedSourceFormat | undefined {
  for (const e of propertySetsNamed(entities, PSET.ImportProvenance)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      if (stripQuotes(prop.args[0] || '') !== PROP.ImportProvenance.SourceFormat) continue;
      const m = /^IFCLABEL\('([a-z0-9]+)'\)$/i.exec((prop.args[2] || '').trim());
      const v = m?.[1];
      return v === 'xer' || v === 'p6xml' || v === 'mspdi' || v === 'mpp' || v === 'ifc' ? v : undefined;
    }
  }
  return undefined;
}

function extractSchedulingOptions(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): SchedulingOptions | undefined {
  for (const e of propertySetsNamed(entities, PSET.SchedulingOptions)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      if (stripQuotes(prop.args[0] || '') !== PROP.SchedulingOptions.SchedulingOptions) continue;
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string' || !raw) continue;
      try {
        return sanitizeSchedulingOptions(JSON.parse(raw));
      } catch { }
    }
  }
  return undefined;
}
