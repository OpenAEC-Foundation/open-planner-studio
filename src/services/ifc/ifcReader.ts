import { errorText } from '@/utils/errors';
import { hasShiftedQuote } from './stepText';
import { decodeQuotedSegments, isStepControl, stepStringEnd, skipStepComment, skipStepQuotedOrComment, stripStepComments, unquoteStepToken } from './stepLexical';
import { isStepNameChar, isStepSpaceChar, parseStepRef as parseRef, parseStepRefs as parseRefs, toUpperAscii } from './stepCharClasses';
import { parseIfcDuration } from './isoDuration';
import { ifcCalendarBandLayout, parseIfcClock } from './ifcClock';
import { ACTIVITY_CODE_ID_SUFFIX, milestoneWasAtDayEnd, parseWrittenNamesRecord, recordedWrittenNames, type WrittenNamesRecord } from './ifcPsets';
import { isAssignmentKeyName } from './assignmentKeys';
import { calendarExceptionKey, calendarExceptionKeyFromClocks } from './calendarExceptionKey';
import { Task, TaskTime, TaskType, TASK_TYPES } from '@/types/task';
import { WORK_RULES, type WorkRule } from '@/types/workRule';
import { normalizeCurveValues } from '@/engine/contour/contourEngine';
import type { CustomTaskType, CustomTaskTypeDraft } from '@/types/taskType';
import { isTaskTypeColor, withTaskTypeColors } from '@/services/taskTypes/customTaskTypeColors';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import { effHoursPerDay, hourTaskScheduleDuration } from '@/utils/taskDuration';
import { Sequence, SequenceType, SEQUENCE_TYPES } from '@/types/sequence';
import { Resource, ResourceAssignment, AvailabilityStep, ResourceCurve, isResourceCurve, clearCostResourceFields, normalizeAssignmentForResource, type ResourceType } from '@/types/resource';
import { Project, ProjectSchedulingOptions, SchedulingOptions, SchedulingProfile, isIfcSchemaId, type IfcSchemaId, type ProjectContact } from '@/types/project';
import { logoFromStored, normalizeContact } from '@/utils/houseStyle';
import { WorkCalendar, Holiday, CalendarGeneration, WorkingException, type BoundedWorkingTime, type WorkTimeBands } from '@/types/calendar';
import { DEFAULT_CALENDAR_ID, createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import type { HolidayCountry } from '@/engine/calendar/holidays';
import type { LibraryOrigin } from '@/types/library';
import { ActivityCodeType, CustomFieldDef, CustomFieldValue } from '@/types/structure';
import { Baseline, BaselineTask, isBaselineCostCurve, normalizeComparedBaselines, type ComparedBaselineIds } from '@/types/baseline';
import { generateId } from '@/utils/id';
import { formatDate, formatInstant, localTodayIso } from '@/utils/dateUtils';
import { ifcGuid, ifcGuid128, ifcObjectSeed, replacementTaskGlobalId } from './ifcWriter';
import type { ChooseIfcNests, IfcNestConflict, IfcPlanningRepair } from './planningRepairs';
import { resolveAcyclicParents } from './acyclicParents';
import { baselineTaskIdForRepair, readTaskGuidMetadata, taskGuidMetadataProperties } from './taskGuidMetadata';
import { IfcAssignmentWindowsError, IfcParseError, isBuildingModelRefusal } from './ifcErrors';
import {
  listsTextReadings, literalBoundaryText, readsLiteralText, readsLiterallyAsStandard, stepTextCoding, type StepTextCoding,
} from './stepTextCoding';
import { IFC_BUILDING_MODEL_TYPES } from './ifcBuildingModelTypes';
import { indexOfStepDataSection, startsWithStepHeader, STEP_HEADER } from './stepDataSection';
import { recognizeOldOwnHeader, withoutOldOwnHeaderFields } from './oldOwnHeader';
import { jsonMembers, parsedJson } from './jsonMembers';
import { STRUCTURE_KEYS, fittedStructure, stepJsonReading, type StructureEvidence } from './stepJsonMembers';
import { pushAll } from '@/utils/pushAll';
import { holdsOneValidDataSection, stepFileGrammar, StepFileGrammar, type StepEntity, type StepGrammarRunMode } from './stepFileGrammar';
import { stepInstanceBudget } from './stepInstanceBudget';
import { CALENDAR_SLOT, WORK_CONTROL_SLOT, isBaselineWorkControl, workCalendarSlots, workControlSlots } from './ifcWorkControlSlots';
import { LAG_SLOT, lagValueSlot } from './ifcLagTimeSlots';
import { SEQUENCE_SLOT, lagTimeSlots } from './ifcSequenceSlots';
import { RESOURCE_SLOT } from './ifcResourceSlots';
import { cleanIfcSchemaName, ifcSchemaUnconfirmedOnRead } from './ifcSchemaQuestion';
import { parseForeignSourceFingerprint, parseForeignSourceTarget, type ForeignSourceRecord } from './foreign/foreignSourceMark';
import type { CarriedOpsJson, IfcTextReading, ImportLabels, ImportResult, RecordedSourceFormat, UnreadableOpsJson, XerArchiveIssue, XerArchiveIssueCode } from '@/services/importTypes';
import {
  DEFAULT_PRIORITY, IFC_TIME_ANCHOR, MEASURE_TO_FIELD, IFC_TO_RESOURCE_TYPE, COST_RESOURCE_OBJECT_TYPE,
} from './ifcConstants';
import {
  OPS_JSON_PROPS, encodeStepText, PSET, PROP, readContractWeekValue, PER_TASK_PSET_BY_NAME, XER_ARCHIVE_CHUNK, isOnePerOwnerPset, isXerArchiveChunkName,
  readRegisterPset, registerPsetOwner, xerArchiveChunkName,
  type XerArchiveChunkPrefix, readDayMeasureDurations, readExactFloat, readExactMinutes, readIfcDate,
} from './ifcPsets';
import {
  DAY_MEASURE_LAGS_PROP, EXACT_MINUTE_LAGS_PROP, parseDayMeasureLags, taskMinutesPerDay,
  wholeFloatDays, type DayMeasureDurationRecords, type DayMeasureRecord, type ExactFloatRecords, type ExactMinutesRecord,
  type ExactMinutesRecords,
} from './dayMeasureIo';
import {
  IFC_TASKTIME_SLOTS, ALL_RECORDED_SLOT_KEYS, RECORDED_SPAN_SLOT_KEYS, TASK_SLOT, TASKTIME_SLOT, IFC_TASK_STATUS_RUNNING, taskSlots,
  COMPUTED_DATE_FALLBACKS, type RecordedFieldKey, type TaskTimeReadHelpers,
} from './ifcTaskSlots';
import { importedCompletion, normalizeImportedProgress, reconstructResourceIds } from '@/services/importNormalize';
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
import { calendarExceptionRefs, repairedWorkingExceptionRefs, workingExceptionIdsNeedRepair } from './workingExceptionIds';
import {
  DAILY_WORK_RECURRENCE, WEEKLY_WORK_RECURRENCE, ifcDateToken as optDate, lookupOfDecodedRecords, parseIntList, periodMinutes, recurrencePeriods,
  regularWorkRecurrence, stepAggregateRefs, timePeriodMembers, workTimeDateRange,
} from './workTimeRead';
import {
  canonicalizeBands, firstBlockedDay, getCalendarBands, hasNonAnchorTime,
  isoDurationToMinutes, isSubDayMinutes, promoteHourCalendar, promoteHourCalendars,
  registerCalendarBands, workDayFromBlocks,
} from '@/services/subdayIo';

type XerArchiveReconstructor = (bytes: Uint8Array) => XerSourceReconstruction;

export interface IfcReadOptions {
  projectTimestampFallback?: Pick<Project, 'createdAt' | 'modifiedAt'>;
  reconstructXerArchive?: XerArchiveReconstructor;
  resolveXerArchiveReference?: (sha256: string) => Uint8Array | undefined;
  planningTaskStepIds?: ReadonlySet<string>;
  stepIdsOut?: StepIdsOut;
  unusedAssignmentKeysOut?: Map<string, string[]>;
  projectDataInSettings?: boolean;
  preferProjectOwner?: boolean;
  taskTimeReadingsOut?: Map<string, TaskTimeReading>;
  stepGrammarForContent?: StepFileGrammar;
  stepTextCoding?: StepTextCoding;
  textReadings?: boolean;
  repairPlanning?: boolean;
  preserveTaskGlobalIds?: ReadonlySet<string>;
  planningRepairRecords?: boolean;
  reserveSourceGlobalIds?: () => Iterable<string>;
  chooseIfcNests?: ChooseIfcNests;
  scanFactsOut?: { value?: () => ReaderScanFacts };
}

export interface IfcStepReadResult extends ImportResult {
  ifcPlanningRepairRecords?: number[];
}

export interface StepIdsOut {
  read?: () => Readonly<Record<string, string>>;
}

type StepLog = Record<string, string>;

export interface ReaderScanFacts {
  readonly planningTaskStepIds: ReadonlySet<string>;
}

export class ReaderScanFactsUnknown extends Error {
  constructor() {
    super('De lezer kan de feiten van de scan niet zelf afleiden.');
    this.name = 'ReaderScanFactsUnknown';
  }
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

export function ifcBuildingModelVerdict(content: string): 'model' | 'no-model' | 'unreadable' {
  try {
    readIFC(content);
    return 'no-model';
  } catch (error) {
    return isBuildingModelRefusal(error) ? 'model' : 'unreadable';
  }
}

export function readIFC(
  content: string,
  labels: ImportLabels = {},
  options: IfcReadOptions = {},
  repairPlanning = options.repairPlanning ?? false,
): IfcStepReadResult {
  assertIfcIntegrity(content);
  const buildingModel = () => new IfcParseError('building-model', labels.ifcBuildingModelUnsupported ??
    'This IFC file contains building model objects. Opening is blocked because saving would discard them. Edit the separate planning file and merge it with the building model afterwards.');
  const given = options.stepGrammarForContent;
  const givenGrammar = given?.readsInstances && given.source === content ? given : undefined;
  let coded: StepFileGrammar | undefined;
  const textCoding = options.stepTextCoding ?? stepTextCoding(content,
    () => (coded = givenGrammar?.textFacts ? givenGrammar : readStepGrammar(content, undefined, false, true)));
  const literal = readsLiteralText(textCoding);
  let source = content;
  const read = coded ?? givenGrammar;
  const recordsReadLiterally = literal && read !== undefined && readsLiterallyAsStandard(content, read);
  let grammar = !literal || recordsReadLiterally ? read ?? readStepGrammar(content) : undefined;
  if ((grammar ?? read ?? stepFileGrammar(content)).model) throw buildingModel();
  let boundaryRepaired = false;
  if (grammar?.failed) {
    const bounded = literalBoundaryText(content);
    const checked = withoutOldOwnHeaderFields(bounded);
    const checkedGrammar = checked === content ? undefined : readStepGrammar(checked);
    if (checkedGrammar && !checkedGrammar.failed) {
      if (checkedGrammar.model) throw buildingModel();
      grammar.releaseInstances();
      source = checked;
      grammar = checkedGrammar;
      boundaryRepaired = bounded !== content;
    } else {
      checkedGrammar?.releaseInstances();
      const dataAt = indexOfDataSection(content, literal);
      if (bounded !== content || (dataAt >= 0 && hasShiftedQuote(content, dataAt))) {
        throw new IfcParseError('onduidelijke-tekstgrenzen', labels.ifcAmbiguousTextBoundaries ??
          'The text boundaries in this IFC file cannot be determined. Opening is blocked because part of the schedule would be missing.');
      }
    }
  }
  if (literal && !recordsReadLiterally) {
    given?.releaseInstances();
    coded?.releaseInstances();
  }
  const entities = grammar ? parseSTEP(source, grammar, literal) : parseSTEPClassic(content, false, true);
  if (options.planningTaskStepIds !== undefined || options.scanFactsOut !== undefined) registerPsetsByOwner.add(entities);
  const entityMap = new Map<string, StepEntity>();
  const taskEntities: StepEntity[] = [];
  const nestEntities: StepEntity[] = [];
  const sequenceEntities: StepEntity[] = [];
  for (const entity of entities) {
    const type = entity.type;
    if (IFC_BUILDING_MODEL_TYPES.has(type)) throw buildingModel();
    entityMap.set(entity.id, entity);
    if (type === 'IFCTASK') taskEntities.push(entity);
    else if (type === 'IFCRELNESTS') nestEntities.push(entity);
    else if (type === 'IFCRELSEQUENCE') sequenceEntities.push(entity);
  }
  const decoded = !literal && source.includes('\\') ? decodeEntityStrings(entities) : new Map<StepEntity, readonly string[]>();
  const ifcTextReadings = (listsTextReadings(textCoding) || boundaryRepaired) && options.textReadings !== false
    ? stepTextReadings(source, content, !boundaryRepaired && holdsOneValidDataSection(grammar)) : [];
  const scanFactsOut = options.scanFactsOut;
  if (scanFactsOut && settingsCarryProjectData(entities, entityMap)) throw new ReaderScanFactsUnknown();

  const taskIdentityByStepId = extractTaskIdentityByStepId(entities, entityMap);

  const settings = projectSettingsChoice(entities, entityMap, options);
  const project = extractProject(entities, entityMap, labels, options, settings.party, content, literal);
  const fileSchemaName = readFileSchemaName(content, literal);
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
    ? tasksOutsideSelection(taskEntities, options.planningTaskStepIds)
    : collectBaselineTaskStepIds(entities, scanFactsOut ? entityMap : undefined);
  const milestoneSlotDurations = options.taskTimeReadingsOut ? new Map<string, number>() : undefined;
  const guidLog: Record<string, string> = {};
  const { tasks, taskById, taskStepIdMap, taskTimeEntities, recordedFields, runningStatusIds, inStepIdOrder } = extractTasks(
    taskEntities, entityMap, baselineTaskStepIds, taskIdentityByStepId, calendar.hoursPerDay, milestoneSlotDurations,
  );
  if (scanFactsOut) scanFactsOut.value = scanFactsLater(taskStepIdMap);
  const { boundaryGuids: p6BoundarySequenceGuids, dayMeasureLags, exactMinuteLags } = extractSequenceMeta(
    entities, entityMap, taskStepIdMap,
  );
  const stepLog: StepLog | undefined = options.stepIdsOut ? {} : undefined;

  const order = { followsNests: inStepIdOrder };
  const nesting = extractNesting(nestEntities, taskById, taskStepIdMap, entityMap, options, repairPlanning, order);
  if (!order.followsNests) orderTasksByNests(tasks, entities, nestEntities, entityMap, taskById, taskStepIdMap);
  const { resources, resourceStepIdMap, resourceGuidMap } = extractResources(entities, entityMap, guidLog);
  extractResourceMeta(entities, entityMap, resources, resourceStepIdMap, resourceGuidMap);
  extractCrewNesting(nestEntities, resources, resourceStepIdMap);
  const { calendars: resourceCalendars, idByGuid: calendarIdByGuid } = extractCalendarLibrary(
    entities, entityMap, resources, resourceStepIdMap, taskById, taskStepIdMap, guidLog, stepLog,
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
  const assignments = extractAssignments(entities, entityMap, taskStepIdMap, resourceStepIdMap, options.unusedAssignmentKeysOut);
  normalizeCostResources(resources, assignments);
  reconstructResourceIds(tasks, assignments);
  const libraryPoolOut: { value: import('@/types/library').CompanyPool | undefined } = { value: undefined };
  const projectStartRecorded = { value: false };
  const ifcSchemaMarkers: IfcSchemaMarkers = { confirmed: false };
  const carriedJson = new Set<StepEntity>();
  const { activityCodeTypes, customFieldDefs } = extractStructure(
    entities, entityMap, project, taskById, taskStepIdMap, libraryPoolOut, projectStartRecorded, ifcSchemaMarkers,
    settings.data, decoded, carriedJson,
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
  const taskGuidConflicts = collectTaskGlobalIds(entityMap, taskStepIdMap, guidLog, repairPlanning, options.preserveTaskGlobalIds);
  const customTaskTypes = extractTaskTypeMeta(entities, entityMap, taskById, taskStepIdMap);
  extractTimephasedDurationWalksMeta(entities, entityMap, taskById, taskStepIdMap, calendarIdByGuid);
  remapContourResourceIds(tasks, resourceGuidMap, new Set(resources.map(r => r.id)));

  const { baselines, activeBaselineId, comparedBaselineIds, orphanGuids, rawOrphanGuids } =
    extractBaselines(entities, entityMap, taskStepIdMap, taskGuidConflicts, guidLog);

  const schedulingOptions = extractSchedulingOptions(entities, entityMap);
  const sequences = extractSequences(
    sequenceEntities, entityMap, taskStepIdMap, p6BoundarySequenceGuids, dayMeasureLags, exactMinuteLags, guidLog,
    stepLog,
    (predId, succId) => {
      const mode = schedulingOptions?.lagCalendar;
      if (mode === '24hour') return 24;
      const id = mode === 'successor' ? succId : predId;
      const task = taskById.get(id);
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
    t.completion = importedCompletion(t.completion);
    task.status = t.actualFinish ? 'COMPLETED'
      : t.actualStart || t.completion > 0 ? 'STARTED' : 'NOT_STARTED';
  }

  const taskRepairs = taskGuidConflicts && repairTaskGlobalIds(taskGuidConflicts, entities, entityMap, taskById, guidLog, options);
  const repairs = taskRepairs && nesting ? taskRepairs.concat(nesting.repairs) : taskRepairs ?? nesting?.repairs;
  const repairRecords = options.planningRepairRecords && repairs
    ? planningRepairRecords(taskGuidConflicts, entityMap, taskStepIdMap, nesting?.records) : undefined;
  const ifcGlobalIds = collectIfcGlobalIds(entities, project.id, guidLog);
  if (options.stepIdsOut && stepLog) {
    options.stepIdsOut.read = stepIdsLater(entities, taskStepIdMap, resourceStepIdMap, project.id, calendar.id, stepLog);
  }

  const timeModel = registerPsetsRead(entities, entityMap, PSET.Project)
    .flatMap(e => parseRefs(e.args[4] || '').map(id => entityMap.get(id)))
    .filter((e): e is StepEntity => !!e && stripQuotes(e.args[0] || '') === PROP.Project.TimeModel)
    .map(e => parseTypedValue(e.args[2] || '')).find((value): value is string => typeof value === 'string');
  const ifcLiteralCalendarIds = [...new Set([calendar, ...resourceCalendars].filter(cal => literalTimeCalendars.has(cal)).map(cal => cal.id))];
  const ifcWorkingExceptionRepairs = [...new Set([calendar, ...resourceCalendars])].flatMap(cal => {
    const exceptions = repairedWorkingExceptions.get(cal);
    return exceptions ? [{ calendarId: cal.id, calendar: cal.name, exceptions }] : [];
  });
  const carriedArgs = (prop: StepEntity) => decoded.get(prop)
    ?? (carriedJson.has(prop) ? (literal ? prop.args.map(encodeLiteralSegments) : prop.args) : undefined);
  const ifcUnreadableJson = decoded.size === 0 && carriedJson.size === 0 ? [] : unreadableOpsJson(entities, entityMap, carriedArgs, carriedJson, () => {
    let seedByGuid: Map<string, string> | undefined;
    return (object: StepEntity) => {
      if (object.type === 'IFCPROJECT') return ifcObjectSeed('proj', project.id);
      const resource = resourceStepIdMap.get(object.id);
      if (resource !== undefined) return ifcObjectSeed('res', resource);
      const task = taskStepIdMap.get(object.id);
      if (task !== undefined) return ifcObjectSeed('task', task);
      seedByGuid ??= new Map(Object.entries(guidLog).map(([seed, guid]) => [guid, seed]));
      return seedByGuid.get(ifcSlotText(object.args[0]));
    };
  });
  return {
    project, calendar, tasks, sequences, resources, assignments,
    ...(repairs ? { ifcPlanningRepairs: repairs } : {}),
    ...(repairRecords ? { ifcPlanningRepairRecords: repairRecords } : {}),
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
    ...(ifcUnreadableJson.length > 0 ? { ifcUnreadableJson } : {}),
    ...(ifcTextReadings.length > 0 ? { ifcTextReadings } : {}),
    ...(ifcWorkingExceptionRepairs.length > 0 ? { ifcWorkingExceptionRepairs } : {}),
  };
}

function unreadableOpsJson(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  carriedArgs: (prop: StepEntity) => readonly string[] | undefined,
  carriedJson: ReadonlySet<StepEntity>,
  appSeeds: () => (object: StepEntity) => string | undefined,
): UnreadableOpsJson[] {
  const broken: { pset: StepEntity; psetName: string; name: string; args: readonly string[]; followedBy: string[]; companionKeys: string[] }[] = [];
  const isStructure = (prop: StepEntity) => {
    const name = stripQuotes(prop.args[0] || '');
    return name === PROP.StructureMeta.structure || name === PROP.StructureMeta.structureUpdate;
  };
  for (let e = 0; e < entities.length; e++) {
    const pset = entities[e];
    if (pset.type !== 'IFCPROPERTYSET') continue;
    const psetName = stripQuotes(pset.args[2] || '');
    const jsonProps = OPS_JSON_PROPS.get(psetName);
    if (!jsonProps) continue;
    if (isOnePerOwnerPset(psetName) && registerPsetsByOwner.has(entities) && !registerPsetsRead(entities, entityMap, psetName).includes(pset)) continue;
    const refs = parseRefs(pset.args[4] || '');
    const found: { at: number; prop: StepEntity; name: string; args: readonly string[] }[] = [];
    refs.forEach((ref, at) => {
      const prop = entityMap.get(ref);
      const args = prop && carriedArgs(prop);
      if (!prop || !args) return;
      const name = stripQuotes(prop.args[0] || '');
      if (!jsonProps.has(name)) return;
      const value = parseTypedValue(prop.args[2] || '');
      if (typeof value !== 'string' || !value) return;
      if (parsedJson(value).ok && !carriedJson.has(prop)) return;
      found.push({ at, prop, name, args });
    });
    if (found.length === 0) continue;
    const carried = new Set(found.map(entry => entry.prop));
    const companionKeys = psetName !== PSET.StructureMeta ? [] : [...new Set(refs.flatMap(ref => {
      const next = entityMap.get(ref);
      if (!next || carried.has(next) || !isStructure(next)) return [];
      const text = parseTypedValue(next.args[2] || '');
      const parsed = typeof text === 'string' ? parsedJson(text) : undefined;
      return parsed?.ok && parsed.value !== null && typeof parsed.value === 'object' && !Array.isArray(parsed.value) ? Object.keys(parsed.value) : [];
    }))];
    for (const { at, name, args } of found) {
      const followedBy = refs.slice(at + 1).map(next => entityMap.get(next)).filter((next): next is StepEntity => !!next)
        .map(next => stripQuotes(next.args[0] || '')).filter(Boolean);
      broken.push({ pset, psetName, name, args, followedBy, companionKeys: name === PROP.StructureMeta.structure ? companionKeys : [] });
    }
  }
  if (broken.length === 0) return [];
  const owners = new Map<string, StepEntity[]>(broken.map(({ pset }) => [pset.id, []]));
  const index = propertySets(entities, entityMap);
  for (const relations of [index.all, index.wrapped]) {
    for (let r = 0; r < relations.length; r++) {
      const objects = owners.get(relations[r].pset.id);
      if (!objects) continue;
      for (const ref of relations[r].objectRefs) {
        const object = entityMap.get(ref);
        if (object) objects.push(object);
      }
    }
  }
  const appSeedOf = appSeeds();
  const unreadable = new Map<string, { ids: Set<string>; values: CarriedOpsJson[] }>();
  for (const { pset, psetName, name, args, followedBy, companionKeys } of broken) {
    const objects = owners.get(pset.id) ?? [];
    const names = [...new Set(objects.map(object => stripQuotes(object.args[2] || '') || `#${object.id}`))];
    const label = names.length > 0 ? `${names.join(', ')} (${name})` : name;
    const entry = unreadable.get(label) ?? { ids: new Set<string>(), values: [] };
    const seeds = objects.map(appSeedOf).filter((seed): seed is string => !!seed);
    for (const seed of seeds) entry.ids.add(seed.slice(seed.indexOf(':') + 1));
    entry.values.push({ owners: seeds, pset: psetName, name, args, followedBy, ...(companionKeys.length > 0 ? { companionKeys } : {}) });
    unreadable.set(label, entry);
  }
  return [...unreadable].map(([label, { ids, values }]) => ({ label, ids: [...ids], values }));
}

interface TaskGuidConflict {
  stepId: string;
  taskId: string;
  from: string;
}

function collectTaskGlobalIds(
  entityMap: ReadonlyMap<string, StepEntity>,
  taskStepIdMap: ReadonlyMap<string, string>,
  guidLog: Record<string, string>,
  repairPlanning: boolean,
  preservedGuids: ReadonlySet<string> | undefined,
): TaskGuidConflict[] | undefined {
  const tasksPerGlobalId = repairPlanning && taskStepIdMap.size > 1 ? new Map<string, TaskGuidConflict[]>() : undefined;
  taskStepIdMap.forEach((taskId, stepId) => {
    const from = ifcSlotText(entityMap.get(stepId)?.args[TASK_SLOT.globalId]);
    if (!from) return;
    guidLog[ifcObjectSeed('task', taskId)] = from;
    if (tasksPerGlobalId && !preservedGuids?.has(from)) {
      const tasks = tasksPerGlobalId.get(from);
      if (tasks) tasks.push({ stepId, taskId, from });
      else tasksPerGlobalId.set(from, [{ stepId, taskId, from }]);
    }
  });
  let conflicts: TaskGuidConflict[] | undefined;
  tasksPerGlobalId?.forEach(tasks => {
    if (tasks.length < 2) return;
    tasks.sort((a, b) => Number(a.stepId) - Number(b.stepId));
    pushAll(conflicts ??= [], tasks.slice(1));
  });
  return conflicts?.sort((a, b) => Number(a.stepId) - Number(b.stepId));
}

function repairTaskGlobalIds(
  conflicts: readonly TaskGuidConflict[],
  entities: StepEntity[],
  entityMap: ReadonlyMap<string, StepEntity>,
  taskById: ReadonlyMap<string, Task>,
  guidLog: Record<string, string>,
  { reserveSourceGlobalIds }: Pick<IfcReadOptions, 'reserveSourceGlobalIds'>,
): IfcPlanningRepair[] {
  const reserved = new Set<string>(reserveSourceGlobalIds?.());
  for (const entity of entityMap.values()) {
    const guid = ifcSlotText(entity.args[0]);
    if (guid) reserved.add(guid);
  }
  for (const { pset, property, kind } of taskGuidMetadataProperties) {
    for (const set of propertySetsNamed(entities, pset)) {
      for (const propRef of parseRefs(set.args[4] || '')) {
        const prop = entityMap.get(propRef);
        if (prop?.type !== 'IFCPROPERTYSINGLEVALUE' || stripQuotes(prop.args[0] || '') !== property) continue;
        const metadata = readTaskGuidMetadata(parseTypedValue(prop.args[2] || ''), kind);
        if (!metadata) continue;
        const guids = pset === PSET.TaskTypes ? Object.keys(metadata.guids) : Object.values(metadata.guids);
        for (const guid of guids) if (typeof guid === 'string') reserved.add(guid);
      }
    }
  }
  const repeats = new Map<string, number>();
  const notices: IfcPlanningRepair[] = [];
  for (const { taskId, from } of conflicts) {
    const occurrence = (repeats.get(from) ?? 1) + 1;
    repeats.set(from, occurrence);
    const to = replacementTaskGlobalId(from, occurrence, reserved);
    guidLog[ifcObjectSeed('task', taskId)] = to;
    notices.push({ kind: 'globalId', task: taskById.get(taskId)!.name, from, to });
  }
  return notices;
}

function planningRepairRecords(
  conflicts: readonly TaskGuidConflict[] | undefined,
  entityMap: ReadonlyMap<string, StepEntity>,
  taskStepIdMap: ReadonlyMap<string, string>,
  nests: ReadonlySet<string> | undefined,
): number[] {
  const records = new Set<string>(nests);
  if (conflicts) {
    const shared = new Set(conflicts.map(conflict => conflict.from));
    for (const stepId of taskStepIdMap.keys()) {
      const guid = ifcSlotText(entityMap.get(stepId)?.args[TASK_SLOT.globalId]);
      if (guid && shared.has(guid)) records.add(stepId);
    }
  }
  return Array.from(records, Number).sort((a, b) => a - b);
}

function collectIfcGlobalIds(
  entities: StepEntity[],
  projectId: string,
  guidLog: Record<string, string>,
): Record<string, string> | undefined {
  const out = guidLog;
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
  stepId: string,
  guid: string,
  usedIdsWithoutGuid: Set<string>,
  guidLog: Record<string, string>,
  stepLog?: StepLog,
): string {
  const base = guid ? `${prefix}-ifc-${guid}` : `${prefix}-ifc-step-${stepId}`;
  let id = base;
  let seed = ifcObjectSeed(kind, id);
  for (let duplicate = 2; guidLog[seed] !== undefined || (usedIdsWithoutGuid.size > 0 && usedIdsWithoutGuid.has(id)); duplicate++) {
    id = `${base}-dup-${duplicate}`;
    seed = ifcObjectSeed(kind, id);
  }
  if (guid) guidLog[seed] = guid;
  else usedIdsWithoutGuid.add(id);
  if (stepLog) stepLog[seed] = stepId;
  return id;
}

function scanFactsLater(taskStepIdMap: ReadonlyMap<string, string>): () => ReaderScanFacts {
  return () => ({ planningTaskStepIds: new Set(taskStepIdMap.keys()) });
}

function stepIdsLater(
  entities: StepEntity[],
  taskStepIdMap: ReadonlyMap<string, string>,
  resourceStepIdMap: ReadonlyMap<string, string>,
  projectId: string,
  projectCalendarId: string,
  stepLog: Readonly<StepLog>,
): () => Readonly<Record<string, string>> {
  const calendar = entities.find(e => e.type === 'IFCWORKCALENDAR')?.id;
  const proj = entities.find(e => e.type === 'IFCPROJECT')?.id;
  const plan = entities.find(e => e.type === 'IFCWORKPLAN')?.id;
  const schedule = entities.find(e => e.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(e.args))?.id;
  let made: Record<string, string> | undefined;
  return () => {
    if (made) return made;
    const out: Record<string, string> = { ...stepLog };
    for (const [stepId, taskId] of taskStepIdMap) out[ifcObjectSeed('task', taskId)] = stepId;
    for (const [stepId, resourceId] of resourceStepIdMap) out[ifcObjectSeed('res', resourceId)] = stepId;
    if (calendar) out[ifcObjectSeed('cal', projectCalendarId)] = calendar;
    if (proj) out[ifcObjectSeed('proj', projectId)] = proj;
    if (plan) out[ifcObjectSeed('wp', projectId)] = plan;
    if (schedule) out[ifcObjectSeed('ws', projectId)] = schedule;
    return (made = out);
  };
}

export function mappedResourceId(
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

function indexOfCode(text: string, token: string, from: number, literal = false): number {
  const first = token.charCodeAt(0);
  for (let i = from; i < text.length;) {
    let c = text.charCodeAt(i);
    if (c === CH_QUOTE || c === CH_SLASH) {
      const skip = skipStepQuotedOrComment(text, i, literal);
      if (skip >= 0) { i = skip; continue; }
    }
    c = toUpperAscii(c);
    if (c === first && startsWithTokenCI(text, i, token)) return i;
    i++;
  }
  return -1;
}

function stepTriviaEnd(text: string, at: number): number {
  let i = at;
  while (i < text.length && isStepSpaceChar(text.charCodeAt(i))) i++;
  return i;
}

function readEntity(text: string, at: number, out: StepEntity[], includeRaw: boolean, literal = false): number {
  const n = text.length;
  let i = at + 1;
  const idStart = i;
  while (i < n && isStepNameChar(text.charCodeAt(i))) i++;
  if (i === idStart) return -1;
  const id = text.slice(idStart, i);

  i = stepTriviaEnd(text, i);
  if (text.charCodeAt(i) !== CH_EQ) return -1;
  i = stepTriviaEnd(text, i + 1);

  const typeStart = i;
  while (i < n && isStepNameChar(text.charCodeAt(i))) i++;
  if (i === typeStart) return -1;
  const type = text.slice(typeStart, i);

  i = stepTriviaEnd(text, i);
  if (text.charCodeAt(i) !== CH_LPAREN) return -1;
  const argsStart = i + 1;

  let depth = 0;
  let argsEnd = -1;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === CH_QUOTE || c === CH_SLASH) {
      const skip = skipStepQuotedOrComment(text, i, literal);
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

  i = stepTriviaEnd(text, i);
  if (text.charCodeAt(i) !== CH_SEMI) return -1;
  i++;

  const args = text.slice(argsStart, argsEnd);
  const entity: StepEntity = {
    id,
    type: type.toUpperCase(),
    args: splitArgs(args, literal),
  };
  if (includeRaw) entity.raw = text.slice(at, i);
  out.push(entity);
  return i;
}

function indexOfDataSection(content: string, literal = false): number {
  return indexOfStepDataSection(content, literal);
}

export function readStepGrammar(content: string, mode?: StepGrammarRunMode, stopAtModel = false, textFacts = false): StepFileGrammar {
  const budget = stepInstanceBudget(content.length);
  return stepFileGrammar(content, {
    dataAt: budget > 0 ? indexOfDataSection(content) : -1,
    budget,
    read: readInstanceLikeClassicLoop,
    endsReading: (keywordAt, semicolonAt) => classicDataEnd(content, keywordAt) === semicolonAt + 1,
  }, mode, stopAtModel, textFacts);
}

function readInstanceLikeClassicLoop(span: string, includeRaw: boolean): StepEntity | undefined {
  const out: StepEntity[] = [];
  readEntity(stripStepComments(span), 0, out, includeRaw);
  return out[0];
}

export function readIndexedIfcEntity(span: string): StepEntity | undefined {
  const clean = stripStepComments(span);
  const out: StepEntity[] = [];
  return readEntity(clean, 0, out, false) === clean.length ? out[0] : undefined;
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

export function stepEntitiesFromClassicLoop(content: string, includeRaw = true): StepEntity[] {
  return parseSTEPClassic(content, includeRaw);
}

function parseSTEP(content: string, grammar: StepFileGrammar, literal = false): StepEntity[] {
  const entities = stepEntitiesFromGrammar(content, grammar, false);
  if (entities) return entities;
  grammar.releaseInstances();
  return parseSTEPClassic(content, false, literal);
}

function noDataSection(): IfcParseError {
  return new IfcParseError(
    'no-data-section',
    "Onleesbaar IFC-bestand: de verplichte 'DATA;'-sectiegrens ontbreekt.",
  );
}

function parseSTEPClassic(content: string, includeRaw: boolean, literal = false): StepEntity[] {
  const entities: StepEntity[] = [];
  const dataAt = indexOfDataSection(content, literal);
  if (dataAt < 0) throw noDataSection();

  const data = stripStepComments(content.slice(dataAt + 'DATA;'.length), literal);
  for (let i = 0; i < data.length;) {
    const c = data.charCodeAt(i);
    if (c === CH_QUOTE) {
      const skip = skipStepQuotedOrComment(data, i, literal);
      if (skip >= 0) { i = skip; continue; }
    }
    if (c === CH_HASH) {
      const next = readEntity(data, i, entities, includeRaw, literal);
      i = next > 0 ? next : i + 1;
      continue;
    }
    if (c === CH_E && data.startsWith(CLASSIC_DATA_END, i)) break;
    i++;
  }

  return entities;
}

export function readFileSchemaName(content: string, literal = false): string | undefined {
  const dataAt = indexOfDataSection(content, literal);
  const header = dataAt >= 0 ? content.slice(0, dataAt) : content;
  let name: string | undefined;
  const at = indexOfCode(header, 'FILE_SCHEMA', 0, literal);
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


function splitArgs(argsStr: string, literal = false): string[] {
  const args: string[] = [];
  let segStart = 0;
  let depth = 0;
  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === "'") {
      i = skipStepQuotedOrComment(argsStr, i, literal) - 1;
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

function projectSettingsSets(entities: StepEntity[], entityMap: Map<string, StepEntity>): StepEntity[] {
  if (registerPsetsByOwner.has(entities)) return [...registerPsetsRead(entities, entityMap, PSET.ProjectSettings)];
  const project = entities.find(e => e.type === 'IFCPROJECT');
  if (!project) return [];
  const sets = propertySetsNamed(entities, PSET.ProjectSettings);
  if (sets.length === 0) return [];
  const index = propertySets(entities, entityMap);
  const onProject = new Set((index.byName.get(PSET.ProjectSettings) ?? [])
    .filter(rel => rel.objectRefs.includes(project.id)).map(rel => rel.pset.id));
  for (const rel of index.wrapped) {
    if (rel.name === PSET.ProjectSettings && rel.objectRefs.includes(project.id)) onProject.add(rel.pset.id);
  }
  return sets.filter(set => onProject.has(set.id));
}

interface ProjectSettingsChoice { readonly party: readonly StepEntity[]; readonly data: ReadonlySet<string> }

export function isContactCleared(raw: string | undefined): boolean {
  return parseTypedValue(raw ?? '') === true;
}

export function hasProjectParty(props: ReadonlyMap<string, string>): boolean {
  return parseTypedValue(props.get(PROP.ProjectSettings.ProjectDataInSettings) ?? '') === true
    && props.has(PROP.ProjectSettings.Author) && props.has(PROP.ProjectSettings.Organization);
}

function projectSettingsChoice(entities: StepEntity[], entityMap: Map<string, StepEntity>, options: IfcReadOptions): ProjectSettingsChoice {
  const sets = projectSettingsSets(entities, entityMap);
  const bytesRoute = options.planningTaskStepIds !== undefined || options.scanFactsOut !== undefined;
  if (bytesRoute || options.projectDataInSettings !== undefined) {
    const party = bytesRoute || options.projectDataInSettings === true ? sets : [];
    return { party, data: new Set(options.projectDataInSettings === true ? sets.map(set => set.id) : []) };
  }
  const values = (set: StepEntity) => new Map(parseRefs(set.args[4] || '').flatMap(ref => {
    const prop = entityMap.get(ref);
    return prop?.type === 'IFCPROPERTYSINGLEVALUE' ? [[stripQuotes(prop.args[0] || ''), prop.args[2] || ''] as const] : [];
  }));
  const party = sets.filter(set => hasProjectParty(values(set)));
  const block = [PROP.ProjectSettings.ProjectName, PROP.ProjectSettings.ProjectDescription];
  const data = party.filter(set => block.every(name => values(set).has(name)));
  return { party, data: new Set(data.map(set => set.id)) };
}

function decodeEntityStrings(entities: StepEntity[]): ReadonlyMap<StepEntity, readonly string[]> {
  const decoded = new Map<StepEntity, readonly string[]>();
  for (const e of entities) {
    const args = e.args;
    for (let k = 0; k < args.length; k++) {
      if (args[k].indexOf('\\') < 0) continue;
      if (e.type === 'IFCPROPERTYSINGLEVALUE' && !decoded.has(e)) decoded.set(e, [...args]);
      args[k] = decodeQuotedSegments(args[k]);
    }
  }
  return decoded;
}

function encodeLiteralSegments(arg: string): string {
  return arg.replace(/'((?:[^']|'')*)'/g, (_, body: string) => `'${encodeStepText(body.replace(/''/g, "'"))}'`);
}

function nextAt(text: string, mark: string, from: number): number {
  const at = text.indexOf(mark, from);
  return at < 0 ? text.length : at;
}

function textWithBackslashRecords(text: string): string | undefined {
  const dataAt = indexOfDataSection(text);
  if (dataAt < 0 || indexOfDataSection(text, true) !== dataAt) return undefined;
  const records: string[] = [];
  let recordStart = dataAt + 'DATA;'.length;
  let pending = -1;
  let backslash = text.indexOf('\\', recordStart);
  let end = text.indexOf(CLASSIC_DATA_END, recordStart);
  let quote = -1, slash = -1, semi = -1;
  for (let i = recordStart; ;) {
    if (quote < i) quote = nextAt(text, "'", i);
    if (slash < i) slash = nextAt(text, '/', i);
    if (semi < i) semi = nextAt(text, ';', i);
    const at = Math.min(quote, slash, semi);
    if (end >= 0 && end < at) break;
    if (at === text.length) return undefined;
    const c = text.charCodeAt(at);
    if (c === CH_SEMI) {
      if (pending >= 0) records.push(text.slice(pending, at + 1));
      pending = -1;
      recordStart = i = at + 1;
      continue;
    }
    if (c === CH_SLASH) {
      const comment = skipStepComment(text, at);
      i = comment < 0 ? at + 1 : comment;
      if (end >= 0 && end < i) end = text.indexOf(CLASSIC_DATA_END, i);
      continue;
    }
    const close = stepStringEnd(text, at, true);
    if (close < 0) return undefined;
    while (backslash >= 0 && backslash < at) backslash = text.indexOf('\\', backslash + 1);
    const escaped = backslash >= 0 && backslash < close;
    if ((escaped || isStepControl(text.charCodeAt(close + 1))) && stepStringEnd(text, at) !== close) return undefined;
    if (escaped && pending < 0) pending = recordStart;
    i = close + 1;
    if (end >= 0 && end < i) end = text.indexOf(CLASSIC_DATA_END, i);
  }
  return `${text.slice(0, dataAt + 'DATA;'.length)}\n${records.join('\n')}\n${CLASSIC_DATA_END}\nEND-ISO-10303-21;\n`;
}

export function stepTextReadings(standardText: string, literalText = standardText, wellFormed = false): IfcTextReading[] {
  const reduced = wellFormed && standardText === literalText ? textWithBackslashRecords(standardText) : undefined;
  return comparedTextReadings(reduced ?? standardText, reduced ?? literalText);
}

function comparedTextReadings(standardText: string, literalText: string): IfcTextReading[] {
  const standard = parseSTEPClassic(standardText, true);
  const tokens = standardText === literalText ? undefined : new Map(standard.map(entity => [entity.id, entity.args.map(arg => quotedTokens(arg))]));
  decodeEntityStrings(standard);
  const literal = new Map(parseSTEPClassic(literalText, true, true).map(entity => [entity.id, entity]));
  const seen = new Set<string>();
  const out: IfcTextReading[] = [];
  const whole = (record: string, s: StepEntity | undefined, l: StepEntity | undefined) =>
    out.push({ record, field: 0, standard: s?.raw?.trim() ?? '', literal: l?.raw?.trim() ?? '' });
  for (const s of standard) {
    seen.add(s.id);
    const l = literal.get(s.id);
    const record = `#${s.id}`;
    if (!l || l.type !== s.type || l.args.length !== s.args.length) { whole(record, s, l); continue; }
    for (let k = 0; k < s.args.length; k++) {
      const raw = tokens?.get(s.id)?.[k];
      const literalRaw = raw && quotedTokens(l.args[k]);
      const boundaries = raw && literalRaw && raw.length === literalRaw.length ? raw.map((token, j) => token !== literalRaw[j]) : undefined;
      if (s.args[k] === l.args[k] && !boundaries?.includes(true)) continue;
      const a = quotedTexts(s.args[k]), b = quotedTexts(l.args[k]);
      if (a.length !== b.length) { out.push({ record, field: k + 1, standard: a.join(', '), literal: b.join(', ') }); continue; }
      for (let j = 0; j < a.length; j++) {
        if (boundaries?.[j]) out.push({ record, field: k + 1, standard: a[j], literal: b[j], boundary: true });
        else if (a[j] !== b[j]) out.push({ record, field: k + 1, standard: a[j], literal: b[j] });
      }
    }
  }
  if (!tokens) for (const [id, l] of literal) if (!seen.has(id)) whole(`#${id}`, undefined, l);
  return out;
}

function quotedTokens(arg: string): string[] {
  const out: string[] = [];
  for (let i = arg.indexOf("'"); i >= 0; i = arg.indexOf("'", i)) {
    const close = stepStringEnd(arg, i, true);
    const end = close < 0 ? arg.length - 1 : close;
    out.push(arg.slice(i, end + 1));
    i = end + 1;
  }
  return out;
}

function quotedTexts(arg: string): string[] {
  return quotedTokens(arg).map(token => unquoteStepToken(token));
}

export { decodeStepText } from './stepText';

function stripQuotes(s: string): string {
  return s.startsWith("'") && s.endsWith("'") ? unquoteStepToken(s) : s;
}

function ifcSlotText(s: string | undefined): string {
  if (!s || s === '$') return '';
  return stripQuotes(s);
}

export function indexedIfcSlotText(token: string | undefined): string {
  return ifcSlotText(token?.includes('\\') ? decodeQuotedSegments(token) : token);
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

function parseTaskType(s: string): TaskType {
  const clean = s.replace(/\./g, '').trim();
  return TASK_TYPES.includes(clean as TaskType) ? (clean as TaskType) : 'CONSTRUCTION';
}

function parseSequenceType(s: string): SequenceType {
  const clean = s.replace(/\./g, '').trim();
  return SEQUENCE_TYPES.includes(clean as SequenceType) ? clean as SequenceType : 'FINISH_START';
}

function headerCompany(content: string, literal: boolean): string {
  const legacyHeader = recognizeOldOwnHeader(content);
  if (legacyHeader && typeof legacyHeader === 'object') {
    const [start, end] = legacyHeader.fields[2];
    return content.slice(start, end);
  }
  const data = indexOfDataSection(content, literal);
  if (data < 0) return '';
  const header = stripStepComments(content.slice(0, data));
  const name = indexOfCode(header, 'FILE_NAME', 0, literal);
  if (name < 0) return '';
  const start = stepTriviaEnd(header, name + 'FILE_NAME'.length);
  const end = indexOfCode(header, ';', start, literal);
  if (header[start] !== '(' || end < 0) return '';
  const record = header.slice(start, end).trimEnd();
  if (!record.endsWith(')')) return '';
  const token = splitArgs(record.slice(1, -1), literal)[3];
  if (!token) return '';
  const companies = stepTextList(literal ? token : decodeQuotedSegments(token));
  return companies.length === 1 ? companies[0] : '';
}

function extractProject(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  labels: ImportLabels,
  options: IfcReadOptions,
  settingsParty: readonly StepEntity[],
  content: string,
  literal: boolean,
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
  let contact: ProjectContact | undefined;
  const projectOwner = (object: StepEntity | undefined): StepEntity | undefined => {
    const history = entityMap.get(parseRef(object?.args[1] ?? '') ?? '');
    if (history?.type !== 'IFCOWNERHISTORY') return undefined;
    if (options.preferProjectOwner) return history;
    const app = entityMap.get(parseRef(history.args[1] ?? '') ?? '');
    return app?.type === 'IFCAPPLICATION' && ifcSlotText(app.args[3]) === 'OPS' ? history : undefined;
  };
  const bytesRoute = options.planningTaskStepIds !== undefined || options.scanFactsOut !== undefined;
  const owner = (options.preferProjectOwner || bytesRoute ? projectOwner(proj) ?? projectOwner(wp) : undefined)
    ?? (options.preferProjectOwner ? undefined : entities.find(e => e.type === 'IFCOWNERHISTORY'));
  const ownerParty = (history: StepEntity | undefined) => {
    const party = entityMap.get(parseRef(history?.args[0] ?? '') ?? '');
    return party?.type === 'IFCPERSONANDORGANIZATION' ? party : undefined;
  };
  const organization = (party: StepEntity | undefined) => {
    const org = entityMap.get(parseRef(party?.args[1] ?? '') ?? '');
    return org?.type === 'IFCORGANIZATION' ? org : undefined;
  };
  const party = ownerParty(owner);
  let org = organization(party);
  if (owner) {
    const person = entityMap.get(parseRef(party?.args[0] ?? '') ?? '');
    if (person?.type === 'IFCPERSON') author = ifcSlotText(person.args[1]);
    if (org) company = ifcSlotText(org.args[1]);
  }
  if (!owner && options.preferProjectOwner) {
    const name = headerCompany(content, literal);
    if (name) {
      const identified = entities.some(e => {
        if (e.type !== 'IFCPERSONANDORGANIZATION') return false;
        const candidate = organization(e);
        return candidate && ifcSlotText(candidate.args[1]) === name;
      });
      if (identified) company = name;
    }
  }
  let savedCompany = false;
  let contactCleared = false;
  for (const set of settingsParty) {
    for (const ref of parseRefs(set.args[4] || '')) {
      const prop = entityMap.get(ref);
      if (prop?.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const name = stripQuotes(prop.args[0] || '');
      if (name === PROP.ProjectSettings.ContactCleared) contactCleared = isContactCleared(prop.args[2]);
      if (name !== PROP.ProjectSettings.Author && name !== PROP.ProjectSettings.Organization) continue;
      const value = parseTypedValue(prop.args[2] || '');
      if (name === PROP.ProjectSettings.Author) author = typeof value === 'string' ? value : '';
      else {
        company = typeof value === 'string' ? value : '';
        savedCompany = true;
      }
    }
  }
  if (savedCompany) {
    const planOwner = projectOwner(wp);
    const planOrg = organization(ownerParty(planOwner));
    const separateApplications = owner && planOwner && parseRef(owner.args[1]) !== parseRef(planOwner.args[1]);
    const legacyProjectContact = !contactCleared && separateApplications && planOrg && !parseRefs(planOrg.args[4] ?? '').length;
    const parties = legacyProjectContact ? [org, planOrg] : [planOrg, org];
    org = parties.find(candidate => candidate && ifcSlotText(candidate.args[1]) === company);
  }
  if (org) contact = organizationContact(org, entityMap);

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
    ...(contact ? { contact } : {}),
  };
}

function stepTextList(token: string | undefined): string[] {
  const raw = (token ?? '').trim();
  if (!raw.startsWith('(') || !raw.endsWith(')')) return [];
  return splitArgs(raw.slice(1, -1)).map(ifcSlotText).filter(Boolean);
}

function organizationContact(org: StepEntity, entityMap: Map<string, StepEntity>): ProjectContact | undefined {
  const addresses = parseRefs(org.args[4] ?? '').map(ref => entityMap.get(ref));
  const postal = addresses.find(address => address?.type === 'IFCPOSTALADDRESS');
  const telecom = addresses.find(address => address?.type === 'IFCTELECOMADDRESS');
  const lines = postal ? stepTextList(postal.args[4]) : [];
  const contact: ProjectContact = {
    ...(lines.length > 0 ? { addressLines: lines } : {}),
    town: postal ? ifcSlotText(postal.args[6]) || undefined : undefined,
    postalCode: postal ? ifcSlotText(postal.args[8]) || undefined : undefined,
    country: postal ? ifcSlotText(postal.args[9]) || undefined : undefined,
    phone: telecom ? stepTextList(telecom.args[3]).find(entry => entry.trim()) : undefined,
    email: telecom ? stepTextList(telecom.args[6]).find(entry => entry.trim()) : undefined,
    website: telecom ? ifcSlotText(telecom.args[7]) || undefined : undefined,
  };
  return normalizeContact(contact);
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
  for (const key of [...ALL_RECORDED_SLOT_KEYS, ...RECORDED_SPAN_SLOT_KEYS]) {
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

export function isValidPersistedIfcId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return false;
  }
  return true;
}

function stableIfcTaskId(
  entity: StepEntity,
  persistedId: string | undefined,
  taskById: ReadonlyMap<string, Task>,
): string {
  let base = persistedId;
  if (base === undefined) {
    const globalId = ifcSlotText(entity.args[TASK_SLOT.globalId]);
    base = globalId ? `task-ifc-${globalId}` : `task-ifc-step-${entity.id}`;
  }
  let id = base;
  for (let duplicate = 2; taskById.has(id); duplicate++) id = `${base}-dup-${duplicate}`;
  return id;
}

function extractTasks(
  taskEntities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  baselineTaskStepIds: Set<string>,
  persistedIds: Map<string, string>,
  hoursPerDay: number,
  milestoneSlotDurations: Map<string, number> | undefined,
): {
  tasks: Task[]; taskById: Map<string, Task>; taskStepIdMap: Map<string, string>; taskTimeEntities: Map<string, StepEntity>;
  recordedFields: Record<string, RecordedFieldKey[]>; runningStatusIds: Set<string>; inStepIdOrder: boolean;
} {
  const tasks: Task[] = [];
  const taskById = new Map<string, Task>();
  const taskStepIdMap = new Map<string, string>();
  const taskTimeEntities = new Map<string, StepEntity>();
  const recordedFields: Record<string, RecordedFieldKey[]> = Object.create(null);
  const runningStatusIds = new Set<string>();
  let previous: string | undefined;
  let inStepIdOrder = true;

  for (const te of taskEntities) {
    if (baselineTaskStepIds.has(te.id)) continue;
    if (previous !== undefined && !stepIdBefore(previous, te.id)) inStepIdOrder = false;
    previous = te.id;
    const id = stableIfcTaskId(te, persistedIds.get(te.id), taskById);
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

    const task: Task = {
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
    };
    taskById.set(id, task);
    tasks.push(task);
  }

  return { tasks, taskById, taskStepIdMap, taskTimeEntities, recordedFields, runningStatusIds, inStepIdOrder };
}

/** Lees de OPS-catalogus defensief. Zonder metadata blijft een extern/oud USERDEFINED-bestand
 * gewoon USERDEFINED; ObjectType wordt daarbij niet als id geraden. Een geldige `color` blijft precies
 * zoals ze in het bestand staat; zonder (oud bestand, andere schrijver) krijgt de definitie een vaste,
 * vrije kleur (`withTaskTypeColors`, #856), die het volgende opslaan meeschrijft. */
function extractTaskTypeMeta(
  entities: StepEntity[], entityMap: Map<string, StepEntity>, taskById: ReadonlyMap<string, Task>, taskStepIdMap: Map<string, string>,
): CustomTaskType[] {
  let raw: unknown;
  for (const pset of registerPsetsRead(entities, entityMap, PSET.TaskTypes)) {
    for (const ref of parseRefs(pset.args[4] || '')) {
      const prop = entityMap.get(ref);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE' || stripQuotes(prop.args[0] || '') !== PROP.TaskTypes.TaskTypes) continue;
      raw = parseTypedValue(prop.args[2] || '');
    }
  }
  if (typeof raw !== 'string') return [];
  const definitions = readTaskTypeDefinitions(raw, entityMap, taskById, taskStepIdMap);
  return withTaskTypeColors(definitions);
}

function readTaskTypeDefinitions(
  raw: string, entityMap: Map<string, StepEntity>, taskById: ReadonlyMap<string, Task>, taskStepIdMap: Map<string, string>,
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
    for (const [stepId, entity] of entityMap) {
      if (entity.type !== 'IFCTASK') continue;
      const taskId = taskStepIdMap.get(stepId);
      const typeId = (parsed.taskTypeIds as Record<string, unknown>)[stripQuotes(entity.args[0] || '')];
      const task = taskId ? taskById.get(taskId) : undefined;
      if (task && typeof typeId === 'string' && typeId.trim()) {
        task.taskType = 'USERDEFINED';
        task.customTaskTypeId = typeId.trim();
      }
    }
    return definitions;
  } catch { return []; }
}

function fillEmptyComputedDateSlots(
  tasks: Task[],
  taskTimeEntities: Map<string, StepEntity>,
  recordedFields: Record<string, RecordedFieldKey[]>,
): void {
  for (const t of tasks) {
    if (!taskTimeEntities.has(t.id)) continue;
    const present = recordedFields[t.id] ?? [];
    for (const [field, fallback] of COMPUTED_DATE_FALLBACKS) {
      if (!present.includes(field)) t.time[field] = t.time[fallback];
    }
  }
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
  sequenceEntities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  p6BoundarySequenceGuids: ReadonlySet<string>,
  dayMeasureLags: ReadonlyMap<string, DayMeasureRecord>,
  exactMinuteLags: ReadonlyMap<string, ExactMinutesRecord>,
  guidLog: Record<string, string>,
  stepLog: StepLog | undefined,
  lagHoursPerDay: (predId: string, succId: string) => number,
): Sequence[] {
  const sequences: Sequence[] = [];
  const usedIdsWithoutGuid = new Set<string>();

  for (const se of sequenceEntities) {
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
        const elapsed = /ELAPSEDTIME/i.test(durType);
        if (lagValue.kind === LAG_SLOT.ratio) {
          lagPercent = Math.round(parseFloat(lagValue.text) * 100 * 1e6) / 1e6;
        } else if (lagValue.text && lagValue.text !== '$') {
          const { days, timeMinutes } = parseIfcDuration(stripQuotes(lagValue.text));
          if (timeMinutes === null) lagDays = days;
          else lagMinutes = timeMinutes + days * (elapsed ? 1440 : lagHoursPerDay(predId, succId) * 60);
        }
        if (elapsed) lagUnit = 'ELAPSEDTIME';
      }
    }
    const guidSlot = se.args[SEQUENCE_SLOT.globalId] || '';
    const guid = stripQuotes(guidSlot);
    if (lagMinutes !== undefined && lagPercent === undefined) {
      const dayRecord = dayMeasureLags.get(guid);
      if (dayRecord && lagMinutes === dayRecord[1]) {
        lagDays = dayRecord[0];
        lagMinutes = undefined;
      } else {
        const exactRecord = exactMinuteLags.get(guid);
        if (exactRecord && lagMinutes === exactRecord[1]) lagMinutes = exactRecord[0];
      }
    }

    const seq: Sequence = {
      id: stableIdFromGuid('seq', 'seq', se.id, guidSlot === '$' ? '' : guid, usedIdsWithoutGuid, guidLog, stepLog),
      predecessorId: predId,
      successorId: succId,
      type: parseSequenceType(se.args[SEQUENCE_SLOT.sequenceType] || ''),
      lagDays,
    };
    if (lagUnit) seq.lagUnit = lagUnit;
    if (lagPercent !== undefined) seq.lagPercent = lagPercent;
    if (lagMinutes !== undefined) seq.lagMinutes = lagMinutes;
    if (p6BoundarySequenceGuids.has(guid)) {
      seq.p6StartAtPredecessorFinishBoundary = true;
    }
    sequences.push(seq);
  }

  return sequences;
}

function extractSequenceMeta(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  liveTaskStepIds: ReadonlyMap<string, string>,
): { boundaryGuids: Set<string>; dayMeasureLags: Map<string, DayMeasureRecord>; exactMinuteLags: Map<string, ExactMinutesRecord> } {
  const chosenOnly = registerPsetsByOwner.has(entities);
  const relevantScheduleIds = new Set<string>();
  for (const entity of chosenOnly ? [] : entities) {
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
  const sources = chosenOnly ? registerPsetsRead(entities, entityMap, PSET.Sequences).map(pset => ({ pset, objectRefs: [] as readonly string[] }))
    : propertySetRelations(entities, entityMap, PSET.Sequences);
  for (const { pset: entity, objectRefs: owners } of sources) {
    if (!chosenOnly && (owners.length !== 1 || !relevantScheduleIds.has(owners[0]))) continue;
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

const QUOTED_TYPED_VALUE = /^\s*IFC\w+\s*\(\s*'([\s\S]*)'\s*\)\s*$/;

interface StructureMembers {
  readonly meta: { activityCodeTypes?: unknown; customFieldDefs?: unknown };
  readonly carried: boolean;
}

function structureMembers(raw: string, rawArg: string | undefined, unreadable: Set<string>,
  evidence: () => StructureEvidence): StructureMembers {
  const whole = parsedJson(raw);
  const body = rawArg === undefined ? undefined : QUOTED_TYPED_VALUE.exec(rawArg)?.[1];
  if (whole.ok) {
    if (whole.value === null || typeof whole.value !== 'object' || Array.isArray(whole.value)) return { meta: {}, carried: true };
    const value = whole.value as Record<string, unknown>;
    const meta = body === undefined ? value : fittedStructure(value, body, evidence);
    return { meta, carried: meta !== value || Object.keys(value).some(key => !STRUCTURE_KEYS.has(key)) };
  }
  if (body === undefined) {
    const meta: Record<string, unknown> = {};
    const members = jsonMembers(raw);
    for (const member of members ?? []) {
      const value = parsedJson(member.value);
      if (value.ok) meta[member.key] = value.value;
      else unreadable.add(member.key);
    }
    return { meta, carried: !members || members.some(member => !STRUCTURE_KEYS.has(member.key)) };
  }
  const reading = stepJsonReading(body, STRUCTURE_KEYS, evidence);
  for (const key of reading.unreadable) unreadable.add(key);
  return { meta: reading.values, carried: reading.unknownMembers };
}

function structureTemplates(entities: readonly StepEntity[], entityMap: ReadonlyMap<string, StepEntity>): {
  fields: { name: string; measure: string }[];
  codeTypes: { name: string; codes: string[] }[];
} {
  const fields: { name: string; measure: string }[] = [];
  const codeTypes: { name: string; codes: string[] }[] = [];
  for (const e of entities) {
    if (e.type !== 'IFCPROPERTYSETTEMPLATE') continue;
    const setName = stripQuotes(e.args[2] || '');
    for (const tmplRef of parseRefs(e.args[6] || '')) {
      const tmpl = entityMap.get(tmplRef);
      if (!tmpl || tmpl.type !== 'IFCSIMPLEPROPERTYTEMPLATE') continue;
      const name = stripQuotes(tmpl.args[2] || '');
      const templateType = (tmpl.args[4] || '').replace(/\./g, '').trim();
      if (setName === PSET.CustomFields && templateType === 'P_SINGLEVALUE') {
        fields.push({ name, measure: stripQuotes(tmpl.args[5] || '').toLowerCase() });
      } else if (setName === PSET.ActivityCodes && templateType === 'P_ENUMERATEDVALUE') {
        const enumEntity = entityMap.get(parseRef(tmpl.args[7] || '') || '');
        const codes = enumEntity && enumEntity.type === 'IFCPROPERTYENUMERATION'
          ? splitArgs((enumEntity.args[1] || '').replace(/^\(|\)$/g, ''), true)
              .map(v => parseTypedValue(v))
              .filter((v): v is string => typeof v === 'string')
          : [];
        codeTypes.push({ name, codes });
      }
    }
  }
  return { fields, codeTypes };
}

function extractStructure(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  project: Project,
  taskById: ReadonlyMap<string, Task>,
  taskStepIdMap: Map<string, string>,
  libraryPoolOut: { value: import('@/types/library').CompanyPool | undefined },
  projectStartRecorded: { value: boolean },
  ifcSchemaMarkers: IfcSchemaMarkers,
  projectDataSets: ReadonlySet<string>,
  rawArgs: ReadonlyMap<StepEntity, readonly string[]>,
  carriedJson: Set<StepEntity>,
): { activityCodeTypes: ActivityCodeType[]; customFieldDefs: CustomFieldDef[] } {
  let activityCodeTypes: ActivityCodeType[] = [];
  let customFieldDefs: CustomFieldDef[] = [];
  const unreadableMembers = new Set<string>();
  let writtenNames: WrittenNamesRecord | undefined;
  let nameRecord: StepEntity | undefined;
  let templates: ReturnType<typeof structureTemplates> | undefined;
  const fromTemplates = () => templates ??= structureTemplates(entities, entityMap);
  const evidence = (): StructureEvidence => ({
    activityCodeTypes: fromTemplates().codeTypes.map(t => ({ name: t.name, codes: t.codes })),
    customFieldDefs: fromTemplates().fields.map(f => f.name),
    writtenFieldNames: writtenNames?.customFieldDefs,
    writtenCodeNames: writtenNames?.activityCodeTypes,
  });

  const isUpdate = (prop: StepEntity) => stripQuotes(prop.args[0] || '') === PROP.StructureMeta.structureUpdate;
  for (const e of registerPsetsRead(entities, entityMap, PSET.StructureMeta)) {
    const props = parseRefs(e.args[4] || '').map(ref => entityMap.get(ref))
      .filter((prop): prop is StepEntity => prop?.type === 'IFCPROPERTYSINGLEVALUE');
    const isRecord = (prop: StepEntity) => stripQuotes(prop.args[0] || '') === PROP.StructureMeta.propertyNames;
    for (const prop of props.filter(isRecord)) {
      if (nameRecord) carriedJson.add(nameRecord);
      nameRecord = prop;
      writtenNames = parseWrittenNamesRecord(parseTypedValue(prop.args[2] || ''), () => carriedJson.add(prop));
    }
    const structures = props.filter(prop => !isRecord(prop));
    for (const prop of [...structures.filter(prop => !isUpdate(prop)), ...structures.filter(isUpdate)]) {
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string') continue;
      const { meta, carried } = structureMembers(raw, rawArgs.get(prop)?.[2], unreadableMembers, evidence);
      if (carried || Object.values(meta).some(value => !Array.isArray(value))) carriedJson.add(prop);
      if (Array.isArray(meta.activityCodeTypes)) activityCodeTypes = meta.activityCodeTypes;
      if (Array.isArray(meta.customFieldDefs)) customFieldDefs = meta.customFieldDefs;
    }
  }

  const codesFromTemplates = activityCodeTypes.length === 0 && (customFieldDefs.length === 0 || unreadableMembers.has('activityCodeTypes'));
  const fieldsFromTemplates = customFieldDefs.length === 0 && (activityCodeTypes.length === 0 || unreadableMembers.has('customFieldDefs'));
  if (codesFromTemplates || fieldsFromTemplates) {
    const used = new Set<string>();
    const templateId = (prefix: string, key: string): string => {
      const base = `${prefix}-tmpl-${ifcGuid(`${prefix}\u0000${key}`)}`;
      let id = base;
      for (let duplicate = 2; used.has(id); duplicate++) id = `${base}-${duplicate}`;
      used.add(id);
      return id;
    };
    if (fieldsFromTemplates) {
      for (const field of fromTemplates().fields) {
        customFieldDefs.push({ id: templateId('cfd', field.name), name: field.name, type: MEASURE_TO_FIELD[field.measure] ?? 'text' });
      }
    }
    if (codesFromTemplates) {
      for (const type of fromTemplates().codeTypes) {
        const values = type.codes.map(code => ({ id: templateId('acv', `${type.name}\u0000${code}`), code }));
        activityCodeTypes.push({ id: templateId('act', type.name), name: type.name, values });
      }
    }
  }

  if (nameRecord && writtenNames) {
    for (const [defs, record] of [[customFieldDefs, writtenNames.customFieldDefs], [activityCodeTypes, writtenNames.activityCodeTypes]] as const) {
      if (!record) continue;
      const byId = new Map(defs.map(def => [def.id, def.name]));
      if (Object.entries(record).some(([id, name]) => !byId.has(id) || name === byId.get(id))) carriedJson.add(nameRecord);
    }
  }
  const codeNames = recordedWrittenNames(activityCodeTypes, writtenNames?.activityCodeTypes);
  const typeByName = new Map(activityCodeTypes.map((t, i) => [codeNames[i], t]));
  const fieldNames = recordedWrittenNames(customFieldDefs, writtenNames?.customFieldDefs);
  const defByName = new Map(customFieldDefs.map((d, i) => [fieldNames[i], d]));

  const readSet = (pset: StepEntity, psetName: string, objectRefs: readonly string[]): void => {
    const props = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p);

    const perTask = PER_TASK_PSET_BY_NAME.get(psetName);
    if (perTask) {
      const singleValueProps = props
        .filter(p => p.type === 'IFCPROPERTYSINGLEVALUE')
        .map(p => {
          const raw = p.args[2] || '';
          const unreadable = psetName === PSET.TaskNotes ? () => { carriedJson.add(p); } : undefined;
          return { name: stripQuotes(p.args[0] || ''), value: parseTypedValue(raw), raw, unreadable };
        });
      for (const objRef of objectRefs) {
        const taskId = taskStepIdMap.get(objRef);
        const task = taskId ? taskById.get(taskId) : undefined;
        if (task) perTask.apply(task, singleValueProps);
      }
      return;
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
      return;
    }

    if (psetName === PSET.ProjectSettings) {
      let logoFormat: unknown;
      let logoData: unknown;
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
        } else if (name === PROP.ProjectSettings.ShowContractWeeks || name === PROP.ProjectSettings.ContractStartDate) {
          const contract = readContractWeekValue(name, prop.args[2]);
          if (typeof contract === 'boolean') project.showContractWeeks = contract;
          if (typeof contract === 'string') project.contractStartDate = contract;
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
        } else if (name === PROP.ProjectSettings.LogoFormat) {
          logoFormat = v;
        } else if (name === PROP.ProjectSettings.LogoData) {
          logoData = v;
        } else if (projectDataSets.has(pset.id) && name === PROP.ProjectSettings.ProjectName) {
          project.name = typeof v === 'string' ? v : '';
        } else if (projectDataSets.has(pset.id) && name === PROP.ProjectSettings.ProjectDescription) {
          project.description = typeof v === 'string' ? v : '';
        }
      }
      const logo = logoFromStored(logoFormat, logoData);
      if (logo) project.logo = logo;
      return;
    }

    if (psetName !== PSET.CustomFields && psetName !== PSET.ActivityCodes) return;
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
          const codes = splitArgs((prop.args[2] || '').replace(/^\(|\)$/g, ''), true)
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
  };
  const chosenOnly = registerPsetsByOwner.has(entities);
  for (const { pset, name: psetName, objectRefs } of propertySetRelations(entities, entityMap)) {
    if (psetName === PSET.TaskIdentity || (chosenOnly && isOnePerOwnerPset(psetName))) continue;
    readSet(pset, psetName, objectRefs);
  }
  if (chosenOnly) {
    for (const name of [PSET.Library, PSET.ProjectSettings]) for (const pset of registerPsetsRead(entities, entityMap, name)) readSet(pset, name, []);
  }

  return { activityCodeTypes, customFieldDefs };
}

function stepIdBefore(a: string, b: string): boolean {
  return a.length < b.length || (a.length === b.length && a < b);
}

function extractNesting(
  nestEntities: StepEntity[],
  taskById: ReadonlyMap<string, Task>,
  taskStepIdMap: Map<string, string>,
  entityMap: ReadonlyMap<string, StepEntity>,
  options: Pick<IfcReadOptions, 'chooseIfcNests'>,
  repairPlanning: boolean,
  order: { followsNests: boolean },
): { repairs: IfcPlanningRepair[]; records: Set<string> } | undefined {
  const nestsByParent = new Map<string, Map<string, string>>();
  const lastChild = new Map<string, string>();
  let competingNests: Map<Task, IfcNestConflict> | undefined;
  let possibleCycle = false;

  for (const ne of nestEntities) {
    const parentRef = parseRef(ne.args[4] || '');
    if (!parentRef) continue;
    const parentId = taskStepIdMap.get(parentRef);
    if (!parentId) {
      const schedule = order.followsNests ? entityMap.get(parentRef) : undefined;
      if (schedule?.type !== 'IFCWORKSCHEDULE' || isBaselineWorkControl(schedule.args)) continue;
      let last = lastChild.get(parentRef);
      for (const childRef of parseRefs(ne.args[5] || '')) {
        if (!taskStepIdMap.has(childRef)) continue;
        if (last !== undefined && !stepIdBefore(last, childRef)) order.followsNests = false;
        last = childRef;
      }
      if (last !== undefined) lastChild.set(parentRef, last);
      continue;
    }
    const parent = taskById.get(parentId);
    if (!parent) continue;
    let last = order.followsNests ? lastChild.get(parentRef) : undefined;

    let firstNestOfChild = nestsByParent.get(parentId);
    if (!firstNestOfChild) nestsByParent.set(parentId, firstNestOfChild = new Map());
    const childRefs = parseRefs(ne.args[5] || '');
    for (const childRef of childRefs) {
      const childId = taskStepIdMap.get(childRef);
      if (!childId) continue;
      const child = taskById.get(childId);
      if (!child) continue;
      const firstNest = firstNestOfChild.get(childId);
      const previousParent = child.parentId;
      if (repairPlanning && (parent === child || (parent.parentId !== null && child.childIds.length > 0))) possibleCycle = true;
      if (repairPlanning && previousParent !== null && firstNest !== ne.id) {
        competingNests ??= new Map();
        let conflict = competingNests.get(child);
        if (!conflict) {
          const previousNest = nestsByParent.get(previousParent)!.get(childId)!;
          conflict = { childRef, nests: [{ parent: previousParent, relation: previousNest }], current: previousNest };
          competingNests.set(child, conflict);
        }
        const nests = conflict.nests;
        if (nests[nests.length - 1].relation !== ne.id) nests.push({ parent: parentId, relation: ne.id });
      }
      child.parentId = parentId;
      if (firstNest === undefined) {
        firstNestOfChild.set(childId, ne.id);
        parent.childIds.push(childId);
        if ((previousParent !== null && previousParent !== parentId) || (last !== undefined && !stepIdBefore(last, childRef))) {
          order.followsNests = false;
        }
        last = childRef;
      }
    }
    if (last !== undefined && order.followsNests) lastChild.set(parentRef, last);
  }
  if (possibleCycle || competingNests) order.followsNests = false;
  if (!competingNests) {
    if (possibleCycle && !resolveAcyclicParents(taskById)) throw taskParentCycle();
    return;
  }
  return repairCompetingNests(competingNests, nestsByParent, nestEntities, taskById, taskStepIdMap, options);
}

function repairCompetingNests(
  competingNests: ReadonlyMap<Task, IfcNestConflict>,
  nestsByParent: ReadonlyMap<string, Map<string, string>>,
  nestEntities: StepEntity[],
  taskById: ReadonlyMap<string, Task>,
  taskStepIdMap: ReadonlyMap<string, string>,
  options: Pick<IfcReadOptions, 'chooseIfcNests'>,
): { repairs: IfcPlanningRepair[]; records: Set<string> } {
  for (const [child, conflict] of competingNests) conflict.current = nestsByParent.get(child.parentId!)!.get(child.id)!;
  const preferred = options.chooseIfcNests?.(competingNests.values());
  const preferredParents = new Map<string, string>();
  const alternatives = new Map<string, string[]>();
  let keepPreferred: Set<string> | undefined;
  for (const [child, { childRef, nests, current }] of competingNests) {
    const kept = preferred?.get(childRef);
    if (kept !== undefined) (keepPreferred ??= new Set()).add(child.id);
    const preferredNest = nests.find(nest => nest.relation === (kept ?? current))!;
    preferredParents.set(child.id, preferredNest.parent);
    alternatives.set(child.id, [child.parentId!, ...nests.map(nest => nest.parent)]);
  }
  const changed = resolveAcyclicParents(taskById, alternatives, preferredParents, keepPreferred);
  if (!changed) throw taskParentCycle();
  const repairs: IfcPlanningRepair[] = [];
  const records = new Set<string>();
  const affectedParents = new Map<string, Task>();
  for (const [child, { childRef, nests, current }] of competingNests) {
    const relation = preferred?.get(childRef) ?? current;
    const parentId = changed.get(child.id);
    const keep = (parentId === undefined ? undefined : nests.find(nest => nest.parent === parentId && nest.relation === current)
      ?? nests.find(nest => nest.parent === parentId)) ?? nests.find(nest => nest.relation === relation)!;
    child.parentId = keep.parent;
    const parent = taskById.get(keep.parent)!;
    affectedParents.set(parent.id, parent);
    nestsByParent.get(parent.id)!.set(child.id, keep.relation);
    repairs.push({ kind: 'parent', task: child.name || child.id, parent: parent.name || parent.id });
    for (const nest of nests) {
      records.add(nest.relation);
      if (nest === keep) continue;
      if (nest.parent !== parent.id) {
        affectedParents.set(nest.parent, taskById.get(nest.parent)!);
        nestsByParent.get(nest.parent)!.delete(child.id);
      }
    }
  }
  for (const parent of affectedParents.values()) parent.childIds = [];
  for (const ne of nestEntities) {
    const parentId = taskStepIdMap.get(parseRef(ne.args[4] || '') ?? '');
    const parent = parentId === undefined ? undefined : affectedParents.get(parentId);
    if (!parent) continue;
    const surviving = nestsByParent.get(parent.id)!;
    for (const ref of parseRefs(ne.args[5] || '')) {
      const childId = taskStepIdMap.get(ref);
      if (childId === undefined || surviving.get(childId) !== ne.id) continue;
      parent.childIds.push(childId);
      surviving.delete(childId);
    }
  }
  return { repairs, records };
}

function taskParentCycle(): IfcParseError {
  return new IfcParseError('task-parent-cycle', 'De IFC-taakboom bevat een cyclus zonder bruikbare andere ouder.');
}

function extractResources(
  entities: StepEntity[],
  _entityMap: Map<string, StepEntity>,
  guidLog: Record<string, string>,
): { resources: Resource[]; resourceStepIdMap: Map<string, string>; resourceGuidMap: Map<string, string> } {
  const resources: Resource[] = [];
  const usedIdsWithoutGuid = new Set<string>();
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

    const id = stableIdFromGuid('res', 'res', e.id, ifcSlotText(e.args[0]), usedIdsWithoutGuid, guidLog);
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
  nestEntities: StepEntity[],
  resources: Resource[],
  resourceStepIdMap: Map<string, string>,
): void {
  const resourceById = new Map(resources.map(r => [r.id, r]));
  for (const ne of nestEntities) {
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

interface PropertySetRelation {
  pset: StepEntity;
  name: string;
  objectRefs: readonly string[];
}

interface PropertySetIndex {
  all: PropertySetRelation[];
  byName: Map<string, PropertySetRelation[]>;
  calendarsByTarget: Map<string, PropertySetRelation[]>;
  wrapped: PropertySetRelation[];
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

const registerPsetIndex = new WeakMap<StepEntity[], Map<string, readonly StepEntity[]>>();
const registerPsetsByOwner = new WeakSet<StepEntity[]>();

function registerPsetsRead(entities: StepEntity[], entityMap: Map<string, StepEntity>, name: string): readonly StepEntity[] {
  if (!registerPsetsByOwner.has(entities)) return propertySetsNamed(entities, name);
  let chosen = registerPsetIndex.get(entities);
  if (!chosen) registerPsetIndex.set(entities, chosen = new Map());
  const known = chosen.get(name);
  if (known) return known;
  const owner = registerPsetOwner(name, {
    project: () => entities.find(e => e.type === 'IFCPROJECT'),
    schedule: () => entities.find(e => e.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(e.args)),
  });
  let read: readonly StepEntity[] = [];
  if (owner) {
    const index = propertySets(entities, entityMap);
    const related = new Set<string>();
    for (const rel of index.byName.get(name) ?? []) if (rel.objectRefs.includes(owner.id)) related.add(rel.pset.id);
    for (const rel of index.wrapped) if (rel.name === name && rel.objectRefs.includes(owner.id)) related.add(rel.pset.id);
    const pset = readRegisterPset(propertySetsNamed(entities, name), set => related.has(set.id));
    if (pset) read = [pset];
  }
  chosen.set(name, read);
  return read;
}

function propertySets(entities: StepEntity[], entityMap: Map<string, StepEntity>): PropertySetIndex {
  let index = propertySetRelationIndex.get(entities);
  if (!index) {
    index = { all: [], byName: new Map(), calendarsByTarget: new Map(), wrapped: [] };
    for (const rel of entities) {
      if (rel.type !== 'IFCRELDEFINESBYPROPERTIES') continue;
      const pset = entityMap.get(parseRef(rel.args[5] || '') || '');
      if (!pset || pset.type !== 'IFCPROPERTYSET') {
        const objectRefs = parseRefs(rel.args[4] || '');
        for (const ref of parseRefs(rel.args[5] || '')) {
          const set = entityMap.get(ref);
          if (set?.type === 'IFCPROPERTYSET') index.wrapped.push({ pset: set, name: stripQuotes(set.args[2] || ''), objectRefs });
        }
        continue;
      }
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
const repairedWorkingExceptions = new WeakMap<WorkCalendar, readonly string[]>();
const keyedExceptionRows = new WeakMap<WorkCalendar, { calendar: string; working: string[]; holidays: string[] }>();

export function exceptionRowsOf(calendar: WorkCalendar) {
  return keyedExceptionRows.get(calendar);
}

function extractCalendarExceptionMetadata(
  calStepId: string,
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): {
  workingExceptionIds?: Set<string>;
  workingExceptionKeys?: Map<string, number>;
  p6Source?: 'XER';
  p6NonWorkPenaltyDates?: string[];
  p6NonWorkPenaltyDatesState?: import('@/types/calendar').P6NonWorkPenaltyDatesState;
} {
  for (const props of opsCalendarPsetProps(calStepId, entities, entityMap)) {
    const result: {
      workingExceptionIds?: Set<string>;
      workingExceptionKeys?: Map<string, number>;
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
      if (name === PROP.Calendar.WorkingExceptionKeysV1) result.workingExceptionKeys = new Map();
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
          const counts = new Map<string, number>();
          for (const key of parsed) counts.set(key, (counts.get(key) ?? 0) + 1);
          result.workingExceptionKeys = counts;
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

  const periods = (recurrence: StepEntity) => timePeriodMembers(recurrence).map(ref => {
    const period = ref === null ? undefined : entityMap.get(ref);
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
  const refs = timePeriodMembers(rec);
  if (rec.args[7] && rec.args[7] !== '$' && refs.length === 0) return unsupported();
  const bands = refs.map((ref, index) => {
    const tp = ref === null ? undefined : entityMap.get(ref);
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
  const workTimeRefs = stepAggregateRefs(workingTimes);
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
    const s = periodMinutes(startText, start);
    const e = periodMinutes(endText, end);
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
    const timePeriodRefs = timePeriodMembers(rec);
    const out: { start: number; end: number }[] = [];
    for (const tpRef of timePeriodRefs) {
      const tp = tpRef === null ? undefined : entityMap.get(tpRef);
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

    const timePeriodRefs = timePeriodMembers(rec);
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
  const exceptionRefs = calendarExceptionRefs(cal);
  const lookup = lookupOfDecodedRecords((id: string) => entityMap.get(id));
  const staleIds = calendarExceptionMetadata.workingExceptionKeys === undefined && workingExceptionIds !== undefined
    && workingExceptionIdsNeedRepair(workingExceptionIds, exceptionRefs, lookup);
  const workingIds = staleIds ? new Set(repairedWorkingExceptionRefs(workingExceptionIds!, exceptionRefs, lookup)) : workingExceptionIds;
  const repaired: string[] = [];
  const holidays: Holiday[] = [];
  const workingExceptions: WorkingException[] = [];
  const stableKeys = calendarExceptionMetadata.workingExceptionKeys;
  const resolved = stableKeys?.size ? { calendar: cal.id, working: [] as string[], holidays: [] as string[] } : undefined;
  const matches = new Map<string, { expected: number; count: number; listed: number }>();
  const rows = exceptionRefs.flatMap(ref => {
    const wt = entityMap.get(ref);
    if (!wt || wt.type !== 'IFCWORKTIME') return [];
    const range = workTimeDateRange(wt);
    const refuseException = () => {
      throw new IfcParseError('working-time', `Cannot read IFC exception time #${wt.id} in a date-bounded calendar exactly`);
    };
    if (calendar.boundedWorkingTimes && (!range || !optDate(wt.args[4]) || !optDate(wt.args[5]))) refuseException();
    if (!range) return [];
    const bands: { start: number; end: number }[] = [];
    const sourceClocks: [string, string][] = [];
    const excRecRef = parseRef(wt.args[3] || '');
    const recurrence = excRecRef ? entityMap.get(excRecRef) : undefined;
    if (recurrence?.type === 'IFCRECURRENCEPATTERN') {
      recurrencePeriods(recurrence, lookup, tp => {
        const period = readPeriod(tp, [], `exception:${JSON.stringify([range.startDate, range.endDate, ifcSlotText(wt.args[0]) || 'Werkende uitzondering'])}:${bands.length}`);
        if (period) {
          bands.push({ start: period.start, end: period.end <= period.start ? period.end + 1440 : period.end });
          sourceClocks.push([stripQuotes(tp.args[0] || ''), stripQuotes(tp.args[1] || '')]);
        }
        return period;
      });
    }
    const listed = workingIds?.has(ref) === true;
    const daily = recurrence?.args[0] === '.DAILY.';
    let match;
    if (stableKeys && recurrence?.type === 'IFCRECURRENCEPATTERN'
      && (daily || (bands.length > 0 && regularWorkRecurrence(recurrence)?.recurrence === WEEKLY_WORK_RECURRENCE))) {
      const identity = { name: ifcSlotText(wt.args[0]), ...range, bands };
      const normalized = calendarExceptionKey(identity);
      const key = stableKeys.has(normalized) ? normalized : calendarExceptionKeyFromClocks(identity, sourceClocks);
      const expected = stableKeys.get(key);
      if (expected) {
        match = matches.get(key) ?? { expected, count: 0, listed: 0 };
        match.count++;
        if (listed) match.listed++;
        matches.set(key, match);
      }
    }
    return [{ wt, range, bands, excRecRef, recurrence, refuseException, listed, match }];
  });
  for (const { wt, range, bands, excRecRef, recurrence, refuseException, listed, match } of rows) {
    let isWorking = stableKeys === undefined ? listed : false;
    if (match) {
      if (match.count <= match.expected) isWorking = true;
      else if (match.listed === match.expected) isWorking = listed;
      else throw new IfcParseError('working-time', `Cannot identify the working exceptions matching IFC work time #${wt.id} unambiguously`);
    }
    if (!isWorking) {
      resolved?.holidays.push(wt.id);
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
    const name = ifcSlotText(wt.args[0]) || 'Werkende uitzondering';
    resolved?.working.push(wt.id);
    if (staleIds) repaired.push(name);
    workingExceptions.push({
      name,
      ...range,
      ...(bands.length > 0 ? { bands } : {}),
    });
  }
  calendar.holidays = holidays;
  if (resolved && resolved.working.length > 0) keyedExceptionRows.set(calendar, resolved);
  if (workingExceptions.length > 0) calendar.workingExceptions = workingExceptions;
  if (staleIds) repairedWorkingExceptions.set(calendar, repaired);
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
  taskById: ReadonlyMap<string, Task>,
  taskStepIdMap: Map<string, string>,
  guidLog: Record<string, string>,
  stepLog?: StepLog,
): { calendars: WorkCalendar[]; idByGuid: Map<string, string> } {
  const projectCalendarEntity = entities.find(e => e.type === 'IFCWORKCALENDAR');
  const usedIdsWithoutGuid = new Set<string>([DEFAULT_CALENDAR_ID]);
  const resourceById = new Map(resources.map(r => [r.id, r]));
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
      cal.id = stableIdFromGuid('cal', 'rescal', controlEntity.id, ifcSlotText(controlEntity.args[0]), usedIdsWithoutGuid, guidLog, stepLog);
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
    cal.id = stableIdFromGuid('cal', 'rescal', ce.id, ifcSlotText(ce.args[0]), usedIdsWithoutGuid, guidLog, stepLog);
    calByStepId.set(ce.id, cal);
    calendars.push(cal);
    idByGuid.set(stripQuotes(ce.args[CALENDAR_SLOT.globalId] || ''), cal.id);
  }

  return { calendars, idByGuid };
}

interface AssignmentMeta {
  unitsPerDay: number;
  curve?: ResourceCurve;
  index?: string;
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

interface TaskAssignmentMeta {
  queues: Map<string, AssignmentMeta[]>;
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

const NUMBERED_ASSIGNMENT_KEY = /^(.+)#(\d+)$/;
const canonicalAssignmentIndex = (index: string): string => index.replace(/^0+(?=\d)/, '');
const compareAssignmentIndices = (a: string, b: string): number => a.length - b.length || a.localeCompare(b);

function windowAliasKey([index, window, propertySet]: AssignmentWindowRecord): string {
  return JSON.stringify([propertySet, canonicalAssignmentIndex(index), window]);
}

function resolveAssignmentWindows(
  rows: readonly AssignmentPlacement[],
  windows: readonly AssignmentWindowRecord[],
  resourceGuid: string,
  positionsAgreeWithSettings: boolean,
): void {
  const fail = (): never => { throw new IfcAssignmentWindowsError(resourceGuid); };
  const numbered = new Map<string, AssignmentPlacement | null>();
  const positional = new Map<string, AssignmentPlacement>();
  for (const row of rows) {
    const index = row.meta?.index;
    if (index !== undefined) numbered.set(index, numbered.has(index) ? null : row);
    else if (positionsAgreeWithSettings) positional.set(String(row.place), row);
  }

  const matched = new Map<AssignmentPlacement, AssignmentWindowRecord>();
  const remaining: AssignmentWindowRecord[] = [];
  for (const record of windows) {
    const row = numbered.get(record[0]);
    if (row === undefined) {
      remaining.push(record);
      continue;
    }
    if (row === null || matched.has(row)) return fail();
    matched.set(row, record);
  }
  for (const record of remaining) {
    const row = positional.get(canonicalAssignmentIndex(record[0]));
    if (row && !matched.has(row)) matched.set(row, record);
  }

  if (numbered.size === 0 && windows.length === rows.length
    && new Set(windows.map(([index]) => canonicalAssignmentIndex(index))).size === rows.length
    && rows.every((row, i) => !matched.has(row) || matched.get(row) === windows[i])) {
    rows.forEach((row, i) => { row.window = windows[i][1]; });
    return;
  }

  const retained = new Set(matched.values());
  if (retained.size !== windows.length) {
    if (matched.size !== rows.length) fail();
    const retainedAliases = new Set(Array.from(retained, windowAliasKey));
    if (windows.some(record => !retained.has(record) && !retainedAliases.has(windowAliasKey(record)))) fail();
  }
  for (const [row, record] of matched) row.window = record[1];
}

function extractAssignments(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  resourceStepIdMap: Map<string, string>,
  unusedKeysOut?: Map<string, string[]>,
): ResourceAssignment[] {
  const metaByTask = new Map<string, TaskAssignmentMeta>();
  const windowsByTask = new Map<string, Map<string, AssignmentWindowRecord[]>>();
  const windowSetsByTask = new Map<string, Set<string>>();
  const keysByTask = unusedKeysOut ? new Map<string, { prop: StepEntity; meta?: AssignmentMeta }[]>() : undefined;
  const usedMeta = new Set<AssignmentMeta>();
  const assignmentRelations = [
    ...propertySetRelations(entities, entityMap, PSET.Timephased),
    ...propertySetRelations(entities, entityMap, PSET.Assignments),
  ];
  for (const { pset, name: psetName, objectRefs } of assignmentRelations) {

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

    const props = parseRefs(pset.args[4] || '')
      .map(r => entityMap.get(r))
      .filter((p): p is StepEntity => !!p && p.type === 'IFCPROPERTYSINGLEVALUE');

    for (const objRef of objectRefs) {
      let taskMeta = metaByTask.get(objRef);
      if (!taskMeta) {
        taskMeta = { queues: new Map(), legacy: new Map() };
        metaByTask.set(objRef, taskMeta);
      }
      const indexed: { guid: string; index: number; meta: AssignmentMeta }[] = [];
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
  const placements: AssignmentPlacement[] = [];
  const groupsByTask = new Map<string, { count: number; resources: Map<string, AssignmentPlacement[]> }>();

  for (const ae of entities) {
    if (ae.type !== 'IFCRELASSIGNSTOPROCESS') continue;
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
      const meta = taskMeta?.queues.get(resGuid)?.pop() ?? taskMeta?.legacy.get(resGuid);
      const placement: AssignmentPlacement = { taskId, resourceId: resId, place: grouped ? grouped.count++ : 0, meta };
      placements.push(placement);
      if (!grouped) continue;
      let rows = grouped.resources.get(resGuid);
      if (!rows) grouped.resources.set(resGuid, rows = []);
      rows.push(placement);
    }
  }

  for (const [taskRef, { resources }] of groupsByTask) {
    const taskWindows = windowsByTask.get(taskRef)!;
    const positionsAgreeWithSettings = [...resources.values()].every(rows => rows.every(row => {
      const index = row.meta?.index;
      return index === undefined || canonicalAssignmentIndex(index) === String(row.place);
    }));
    for (const [resourceGuid, rows] of resources) {
      const windows = taskWindows.get(resourceGuid);
      if (windows) resolveAssignmentWindows(rows, windows, resourceGuid, positionsAgreeWithSettings);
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


function settingsCarryProjectData(entities: StepEntity[], entityMap: Map<string, StepEntity>): boolean {
  for (const pset of registerPsetsRead(entities, entityMap, PSET.ProjectSettings)) {
    for (const ref of parseRefs(pset.args[4] || '')) {
      const prop = entityMap.get(ref);
      if (prop?.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const name = stripQuotes(prop.args[0] || '');
      if (name === PROP.ProjectSettings.ProjectName || name === PROP.ProjectSettings.ProjectDescription) return true;
    }
  }
  return false;
}

function orderTasksByNests(
  tasks: Task[], entities: readonly StepEntity[], nestEntities: readonly StepEntity[],
  entityMap: ReadonlyMap<string, StepEntity>, taskById: ReadonlyMap<string, Task>, taskStepIdMap: ReadonlyMap<string, string>,
): void {
  if (tasks.length < 2) return;
  const schedule = entities.find(e => e.type === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(e.args))?.id;
  if (schedule === undefined) return;
  const own = entities.filter(rel => rel.type === 'IFCRELASSIGNSTOCONTROL' && parseRef(rel.args[6] || '') === schedule
    && ownOriginSchedule(rel, entityMap));
  if (own.length !== 1) return;
  const list = own[0].args[4] || '';
  if (refsFollowKeys(list, taskStepIdMap.keys())) return;
  const members = new Set(parseRefs(list));
  if (members.size !== taskStepIdMap.size) return;
  for (const ref of taskStepIdMap.keys()) if (!members.has(ref)) return;
  const rootIds: string[] = [];
  const listed = new Set<string>();
  for (const nest of nestEntities) {
    if (parseRef(nest.args[4] || '') !== schedule) continue;
    for (const ref of parseRefs(nest.args[5] || '')) {
      const id = taskStepIdMap.get(ref);
      if (id === undefined || listed.has(id) || taskById.get(id)?.parentId) continue;
      listed.add(id);
      rootIds.push(id);
    }
  }
  const seen = new Map<string, number>();
  let root = 0;
  let follows = true;
  for (const task of tasks) {
    if (!task.parentId) {
      if (listed.has(task.id) && rootIds[root++] !== task.id) { follows = false; break; }
      continue;
    }
    const k = seen.get(task.parentId) ?? 0;
    if (taskById.get(task.parentId)?.childIds[k] !== task.id) { follows = false; break; }
    seen.set(task.parentId, k + 1);
  }
  if (follows) return;
  root = 0;
  const roots = tasks.filter(task => !task.parentId).map(task => listed.has(task.id) ? taskById.get(rootIds[root++])! : task);
  const ordered: Task[] = [];
  const placed = new Set<string>();
  const place = (top: Task) => {
    const stack = [top];
    while (stack.length > 0) {
      const task = stack.pop()!;
      if (placed.has(task.id)) continue;
      placed.add(task.id);
      ordered.push(task);
      for (let i = task.childIds.length - 1; i >= 0; i--) {
        const child = taskById.get(task.childIds[i]);
        if (child) stack.push(child);
      }
    }
  };
  for (const task of roots) place(task);
  for (const task of tasks) place(task);
  for (let i = 0; i < ordered.length; i++) tasks[i] = ordered[i];
}

function refsFollowKeys(list: string, keys: Iterator<string>): boolean {
  let at = list.indexOf('#');
  while (at >= 0) {
    let end = at + 1;
    while (isStepNameChar(list.charCodeAt(end))) end++;
    if (end > at + 1) {
      const next = keys.next();
      if (next.done || next.value.length !== end - at - 1 || !list.startsWith(next.value, at + 1)) return false;
    }
    at = list.indexOf('#', end);
  }
  return keys.next().done === true;
}

function ownOriginSchedule(schedule: StepEntity | undefined, entityMap: ReadonlyMap<string, StepEntity>): boolean {
  const history = entityMap.get(parseRef(schedule?.args[1] || '') ?? '');
  if (history?.type !== 'IFCOWNERHISTORY') return false;
  const app = entityMap.get(parseRef(history.args[1] || '') ?? '');
  return app?.type === 'IFCAPPLICATION' && ifcSlotText(app.args[3]) === 'OPS';
}

function tasksOutsideSelection(taskEntities: StepEntity[], selected: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const task of taskEntities) if (!selected.has(task.id)) out.add(task.id);
  return out;
}

function collectBaselineTaskStepIds(entities: StepEntity[], ownLiveFrom?: ReadonlyMap<string, StepEntity>): Set<string> {
  const baselineSchedIds = new Set<string>();
  const liveSchedIds = new Set<string>();
  for (const e of entities) {
    if (e.type === 'IFCWORKSCHEDULE') (isBaselineWorkControl(e.args) ? baselineSchedIds : liveSchedIds).add(e.id);
  }
  if (baselineSchedIds.size === 0 || liveSchedIds.size === 0) return new Set();
  const ownLive = !!ownLiveFrom && [...liveSchedIds].some(id => ownOriginSchedule(ownLiveFrom.get(id), ownLiveFrom));
  return baselineTreeOutsideLive(entities, baselineSchedIds, liveSchedIds, ownLive);
}

function baselineTreeOutsideLive(
  entities: readonly StepEntity[], baselineSchedIds: ReadonlySet<string>, liveSchedIds: ReadonlySet<string>, ownLive: boolean,
): Set<string> {
  const taskStepIds = new Set<string>();

  const baselineRoots: string[] = [];
  const liveRoots: string[] = [];
  const nestedUnder = new Map<string, string[]>();
  for (const e of entities) {
    if (e.type === 'IFCRELNESTS') {
      const relating = parseRef(e.args[4] || '');
      if (!relating) continue;
      const related = parseRefs(e.args[5] || '');
      if (baselineSchedIds.has(relating)) pushAll(baselineRoots, related);
      else if (liveSchedIds.has(relating)) pushAll(liveRoots, related);
      else nestedUnder.set(relating, [...(nestedUnder.get(relating) ?? []), ...related]);
    } else if (e.type === 'IFCRELASSIGNSTOCONTROL') {
      const control = parseRef(e.args[6] || '');
      if (!control) continue;
      const related = parseRefs(e.args[4] || '');
      if (baselineSchedIds.has(control)) pushAll(baselineRoots, related);
      else if (liveSchedIds.has(control)) pushAll(liveRoots, related);
    }
  }
  const tree = (roots: string[]): Set<string> => {
    const seen = new Set<string>();
    const todo = [...roots];
    while (todo.length > 0) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      pushAll(todo, nestedUnder.get(id) ?? []);
    }
    return seen;
  };
  const live = tree(liveRoots);
  if (live.size === 0 && !ownLive) return taskStepIds;
  for (const id of tree(baselineRoots)) if (!live.has(id)) taskStepIds.add(id);
  return taskStepIds;
}

function extractBaselines(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
  taskStepIdMap: Map<string, string>,
  taskGuidConflicts: readonly TaskGuidConflict[] | undefined,
  guidLog: Readonly<Record<string, string>>,
): { baselines: Baseline[]; activeBaselineId: string | null; comparedBaselineIds: ComparedBaselineIds;
  orphanGuids: Record<string, string>; rawOrphanGuids: Record<string, unknown> } {
  let baselines: Baseline[] = [];
  let activeBaselineId: string | null = null;
  let comparedRaw: unknown = null;
  let taskGuids: Record<string, unknown> | null = null;

  for (const e of registerPsetsRead(entities, entityMap, PSET.Baselines)) {
    for (const propRef of parseRefs(e.args[4] || '')) {
      const prop = entityMap.get(propRef);
      if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const name = stripQuotes(prop.args[0] || '');
      const raw = parseTypedValue(prop.args[2] || '');
      if (typeof raw !== 'string') continue;
      if (name === PROP.Baselines.Baselines) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            baselines = parsed as Baseline[];
          }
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
  const repaired = baselines.length && taskGuidConflicts ? new Set(taskGuidConflicts.map(conflict => conflict.taskId)) : undefined;
  const shared = repaired && new Set(taskGuidConflicts!.map(conflict => conflict.from));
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
      if (bt.costCurve !== undefined && !isBaselineCostCurve(bt.costCurve)) delete bt.costCurve;
      const raw = taskGuids && Object.prototype.hasOwnProperty.call(taskGuids, bt.taskId) ? taskGuids[bt.taskId] : undefined;
      const guid = raw ?? ifcGuid(bt.taskId);
      if (typeof guid === 'string') {
        const linked = guidToTaskId.get(guid);
        const remapped = repaired ? baselineTaskIdForRepair(bt.taskId, guid, linked,
          guidLog[ifcObjectSeed('task', bt.taskId)], typeof raw === 'string' && repaired.has(bt.taskId), shared!.has(guid)) : linked;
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
  taskById: ReadonlyMap<string, Task>,
  taskStepIdMap: Map<string, string>,
  calendarIdByGuid: ReadonlyMap<string, string>,
): void {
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

function extractSchedulingProfile(
  entities: StepEntity[],
  entityMap: Map<string, StepEntity>,
): SchedulingProfile | undefined {
  for (const e of registerPsetsRead(entities, entityMap, PSET.SchedulingProfile)) {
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
    if (e.type === 'IFCPROPERTYSET') {
      const name = stripQuotes(e.args[2] || '');
      if (name.startsWith('OPS_') && name !== PSET.TaskIdentity) return true;
    }
  }
  return false;
}

function extractImportPristine(entities: StepEntity[], entityMap: Map<string, StepEntity>): boolean {
  for (const e of registerPsetsRead(entities, entityMap, PSET.ImportProvenance)) {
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
  for (const e of registerPsetsRead(entities, entityMap, PSET.RecoveryForeignSource)) {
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
  for (const e of registerPsetsRead(entities, entityMap, PSET.ImportProvenance)) {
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
  for (const e of registerPsetsRead(entities, entityMap, PSET.SchedulingOptions)) {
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
