import { minuteModelWriteView } from './minuteModelWrite';
import { MINUTE_MODEL_TIME_MODEL } from '@/state/migrations/minuteModel';
import { calendarExceptionKey } from './calendarExceptionKey';
import { IfcCalendarTimePrecisionError, IfcCarriedJsonConflictError, IfcMissingReferenceError } from './ifcErrors';
import { invalidBoundedIfcClock, matchesIfcCalendarBaseBandLayout, parseIfcClock } from './ifcClock';
import { periodMinutes } from './workTimeRead';
import { Task } from '@/types/task';
import { Sequence } from '@/types/sequence';
import { Resource } from '@/types/resource';
import { ResourceAssignment } from '@/types/resource';
import { Project, SchedulingOptions, SchedulingProfile, projectIfcSchema } from '@/types/project';
import { carriesProfile, schedulingProfileToJson } from '@/services/ifc/schedulingOptionsRead';
import { legacyOptionsBlobFor } from '@/services/ifc/schedulingProfileMigration';
import { holidayEndDate, WorkCalendar, type WorkTimeBands } from '@/types/calendar';
import { DEFAULT_CALENDAR_ID } from '@/engine/calendar/defaultCalendar';
import { ActivityCodeType, CustomFieldDef, CustomFieldType, CustomFieldValue } from '@/types/structure';
import { Baseline, baselineStart } from '@/types/baseline';
import type { CustomTaskType } from '@/types/taskType';
import { savedCustomTaskTypes } from '@/services/taskTypes/customTaskTypeRules';
import {
  canonicalizeBands, clockToMinutes, deriveHoursPerDay, hoursPerDayDiffers, effectiveCalendarByTask, minutesToClock, minutesToIsoDuration,
  taskMinutesForWrite,
} from '@/services/subdayIo';
import { effectiveWorkTimeBands } from '@/utils/effectiveWorkTime';
import type { CarriedOpsJson, ImportResult, RecordedSourceFormat, UnreadableOpsJson } from '@/services/importTypes';
import type { ForeignSourceRecord } from './foreign/foreignSourceMark';
import { writeRecoveryMarker } from './ifcRecoveryMarker';
import { assignmentKeyName, unusedAssignmentKeyNames, type UnusedAssignmentKey } from './assignmentKeys';
import {
  IFC_TIME_ANCHOR, FIELD_MEASURE, RESOURCE_TYPE_TO_IFC,
} from './ifcConstants';
import { ACTIVITY_CODE_ID_SUFFIX, activityCodeWrittenNames, customFieldWrittenNames, parseWrittenNamesRecord, recordedWrittenNames, writtenNamesRecord, type KeptStructureMembers, PSET, PROP, PER_TASK_PSETS, PER_TASK_PSET_BY_NAME, XER_ARCHIVE_CHUNK, xerArchiveChunkName, OPS_APP_VERSION, ifcStr, ifcJson, asciiJson, encodeStepText, ifcTypedReal, stepReal, ifcDateValue } from './ifcPsets';
import { stepText } from './stepLexical';
import { parsedJson } from './jsonMembers';
import { STRUCTURE_KEYS, needsOriginalStructureValue, stepJsonReading, type StepJsonReading } from './stepJsonMembers';
import { decodeStepText } from './stepText';
import { ifcSchemaQuestionFor } from './ifcSchemaQuestion';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { shownFinish, shownStart } from '@/utils/taskDates';
import { projectFileBase } from '@/utils/documents';
import { normalizeContact } from '@/utils/houseStyle';
import {
  XER_SOURCE_ARCHIVE_CHUNK_BYTES, XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT,
  XER_SOURCE_ARCHIVE_COMPACT_STORAGE_SCHEMA_VERSION, XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT,
  XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_SCHEMA_VERSION, type XerSourceArchive,
} from '@/services/xerSourceArchive';
import {
  ifcDurationExact, IFC_TASK_SLOTS, IFC_TASKTIME_SLOTS, type TaskTimeWriteCtx, type TaskWriteCtx, type WithheldTaskTimeField,
} from './ifcTaskSlots';
import { writeSlots } from './ifcSlotSoort';
import {
  IFC_BASELINE_SCHEDULE_SLOTS, IFC_CALENDAR_SLOTS, IFC_LIVE_SCHEDULE_SLOTS, IFC_WORK_PLAN_SLOTS,
} from './ifcWorkControlSlots';
import { IFC_RESOURCE_SLOTS } from './ifcResourceSlots';
import { IFC_LAG_TIME_SLOTS, IFC_SEQUENCE_SLOTS } from './ifcSequenceSlots';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { groupBy, ownValue } from '@/utils/collections';
import { effHoursPerDay } from '@/utils/taskDuration';
import {
  DAY_MEASURE_LAGS_PROP, ELAPSED_MINUTES_PER_DAY, EXACT_MINUTE_LAGS_PROP, dayMeasureRecord, dayTaskWritesMinutes, exactFloatRecord,
  exactMinutesRecord, isWholeDays, taskMinutesPerDay,
  type DayMeasureDurationKey, type DayMeasureRecord, type ExactFloatKey, type ExactFloatRecord,
  type ExactMinutesKey, type ExactMinutesRecord,
} from './dayMeasureIo';
import type { PerTaskWriteOptions } from './ifcPsets';
import type { HiddenAddressEntries, OrganizationAddressKind } from './foreign/organizationAddresses';

export const WRITER_ENTITY_TYPES: ReadonlySet<string> = new Set([
  'IFCPERSON', 'IFCORGANIZATION', 'IFCPERSONANDORGANIZATION', 'IFCAPPLICATION', 'IFCOWNERHISTORY',
  'IFCPOSTALADDRESS', 'IFCTELECOMADDRESS',
  'IFCSIUNIT', 'IFCUNITASSIGNMENT', 'IFCCARTESIANPOINT', 'IFCAXIS2PLACEMENT3D', 'IFCGEOMETRICREPRESENTATIONCONTEXT',
  'IFCPROJECT', 'IFCWORKPLAN', 'IFCWORKSCHEDULE', 'IFCWORKCALENDAR', 'IFCWORKTIME', 'IFCRECURRENCEPATTERN',
  'IFCTIMEPERIOD', 'IFCTASK', 'IFCTASKTIME', 'IFCRELSEQUENCE', 'IFCLAGTIME',
  'IFCRELNESTS', 'IFCRELASSIGNSTOCONTROL', 'IFCRELASSIGNSTOPROCESS', 'IFCRELAGGREGATES', 'IFCRELDECLARES',
  'IFCRELDEFINESBYPROPERTIES', 'IFCPROPERTYSET', 'IFCPROPERTYSINGLEVALUE', 'IFCPROPERTYENUMERATEDVALUE',
  'IFCPROPERTYSETTEMPLATE', 'IFCSIMPLEPROPERTYTEMPLATE', 'IFCPROPERTYENUMERATION',
  ...Object.values(RESOURCE_TYPE_TO_IFC), 'IFCCONSTRUCTIONPRODUCTRESOURCE',
]);

export function ifcGuid(seed: string): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  let result = '';
  for (let i = 0; i < 22; i++) {
    const idx = Math.abs((hash * (i + 1) * 31 + i * 17) % chars.length);
    result += chars[idx];
    hash = ((hash << 3) ^ (hash >> 2) + i) | 0;
  }
  return result;
}

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

export function ifcGuid128(seed: string): string {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  const words = [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
  const bit = (k: number) => (words[k >>> 5] >>> (31 - (k & 31))) & 1;
  let out = IFC_GUID_CHARS[(bit(0) << 1) | bit(1)];
  for (let c = 0; c < 21; c++) {
    let v = 0;
    for (let b = 0; b < 6; b++) v = (v << 1) | bit(2 + c * 6 + b);
    out += IFC_GUID_CHARS[v];
  }
  return out;
}

export function ifcRequiredStr(s: string): string {
  return s ? ifcStr(s) : "''";
}

function ifcLabelList(values: readonly (string | undefined)[]): string {
  const present = values.filter((v): v is string => !!v);
  return present.length > 0 ? `(${present.map(ifcStr).join(',')})` : '$';
}

function ifcFirstOfList(value: string | undefined, hidden: readonly string[] = []): string {
  const entries = [...(value ? [ifcStr(value)] : []), ...hidden];
  return entries.length > 0 ? `(${entries.join(',')})` : '$';
}

function ifcOptionalStr(value: string | undefined): string {
  return value ? ifcStr(value) : '$';
}

function writeOrganizationAddresses(ctx: WriteContext, raw: Project['contact']): number[] {
  const contact = normalizeContact(raw) ?? {};
  const kept = ctx.merge?.keptAddresses;
  const ids: number[] = [];
  const lines = contact.addressLines ?? [];
  if (lines.length > 0 || contact.town || contact.postalCode || contact.country || kept?.has('postal')) {
    ids.push(addLine(ctx, '_org_postal',
      `IFCPOSTALADDRESS(.OFFICE.,$,$,$,${ifcLabelList(lines)},$,${ifcOptionalStr(contact.town)},$,${ifcOptionalStr(contact.postalCode)},${ifcOptionalStr(contact.country)})`));
  }
  if (contact.phone || contact.email || contact.website || kept?.has('telecom')) {
    const hidden = kept?.get('telecom');
    ids.push(addLine(ctx, '_org_telecom',
      `IFCTELECOMADDRESS(.OFFICE.,$,$,${ifcFirstOfList(contact.phone, hidden?.phone)},$,$,${ifcFirstOfList(contact.email, hidden?.email)},${ifcOptionalStr(contact.website)},$)`));
  }
  return ids;
}

export function ifcDateTimeValue(iso: string): string {
  if (iso.length === 10) return `${iso}T${IFC_TIME_ANCHOR}`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) return `${iso}:00`;
  return iso;
}

export function ifcDateTime(iso: string): string {
  return iso ? ifcStr(ifcDateTimeValue(iso)) : '$';
}

function ifcDateTimeHour(iso: string): string {
  if (!iso) return '$';
  if (iso.length === 10) return ifcStr(`${iso}T00:00:00`);
  if (iso.length === 16) return ifcStr(`${iso}:00`);
  return ifcStr(iso);
}

function taskDateTimeFormatter(task: Task): (iso: string) => string {
  return taskDurationUnit(task) === 'hours' ? ifcDateTimeHour : ifcDateTime;
}

export function ifcTaskSpan(task: Task): { start: string; finish: string } {
  const dt = taskDateTimeFormatter(task);
  if (task.childIds.length === 0 || !task.time.actualStart && !task.time.actualFinish) {
    return { start: dt(shownStart(task)), finish: dt(shownFinish(task)) };
  }
  const iso = (value: string | undefined): string => value ? dt(value).slice(1, -1) : '';
  const normalized: Task = { ...task, time: { ...task.time,
    scheduleStart: iso(task.time.scheduleStart), scheduleFinish: iso(task.time.scheduleFinish),
    earlyStart: iso(task.time.earlyStart), earlyFinish: iso(task.time.earlyFinish),
    actualStart: iso(task.time.actualStart), actualFinish: iso(task.time.actualFinish),
  } };
  return { start: dt(shownStart(normalized)), finish: dt(shownFinish(normalized)) };
}

function ifcDayNumber(days: number): string {
  if (!Number.isFinite(days) || Number.isInteger(days)) return `${days}`;
  return `${Math.round(days * 1e6) / 1e6}`;
}

function ifcDuration(days: number): string {
  if (days < 0) return `'-P0Y0M${ifcDayNumber(-days)}D'`;
  return `'P0Y0M${ifcDayNumber(days)}D'`;
}

function ifcDurationHour(minutes: number): string {
  return `'${minutesToIsoDuration(minutes)}'`;
}

interface WriteContext {
  literalCalendarIds?: ReadonlySet<string>;
  milestonesAtDayEnd?: ReadonlySet<string>;
  lines: string[];
  nextId: number;
  idMap: Map<string, number>;
  emitted?: Map<string, number | number[]>;
  reused?: Map<string, number>;
  guids: Map<string, string>;
  usedGuids: Set<string>;
  preservedGuids: ReadonlyMap<string, string>;
  reservedGuids: ReadonlySet<string>;
  auxSalt: string;
  merge?: WriterMergeIds;
}

export interface WriterMergeIds {
  readonly keep: ReadonlyMap<string, number>;
  readonly reuseAuxiliary?: ReadonlyMap<string, number | readonly number[]>;
  readonly reuseTaskRows?: {
    readonly properties: ReadonlyMap<string, IfcTaskProperties>;
    readonly record: (key: string) => { id: number; line: string } | undefined;
    readonly spans?: ReadonlyMap<string, ReturnType<typeof ifcTaskSpan>>;
    readonly taskIds: ReadonlySet<string>;
  };
  readonly firstId: number;
  readonly reserved: ReadonlySet<number>;
  readonly projectSourceId?: number;
  readonly appSourceId?: number;
  readonly contactCleared?: boolean | null;
  readonly projectPartyInSettings?: boolean;
  readonly baselineHeads: ReadonlyMap<string, number>;
  readonly pinnedPsetGuids?: ReadonlyMap<string, string>;
  readonly reservedGlobalIds?: ReadonlySet<string>;
  readonly sourceTaskTimes?: ReadonlyMap<string, SourceTaskTime>;
  readonly sourceDayLagIds?: ReadonlySet<string>;
  readonly sourceBandCalendarIds?: ReadonlySet<string>;
  readonly sourceWeekRows?: ReadonlyMap<string, readonly SourceWeekRow[]>;
  readonly sourceBaselineHeadGuids?: ReadonlyMap<string, string>;
  readonly rawOrphanTaskGuids?: Readonly<Record<string, unknown>>;
  readonly unusedAssignmentKeys?: ReadonlyMap<string, readonly UnusedAssignmentKey[]>;
  readonly foreignAssignmentKeyNames?: ReadonlyMap<string, readonly string[]>;
  readonly sourceTaskGlobalIds?: ReadonlyMap<string, string>;
  readonly keptAddresses?: ReadonlyMap<OrganizationAddressKind, HiddenAddressEntries>;
  readonly keptStructureMembers?: KeptStructureMembers;
}

export interface SourceWeekRow {
  readonly pattern: number;
  readonly days: readonly number[];
  readonly periods: readonly { readonly id: number; readonly start: number; readonly end: number }[];
}

export interface SourceTaskTime {
  readonly exactDays: ReadonlySet<DayMeasureDurationKey>;
  readonly exactFloat: ReadonlySet<'freeFloat' | 'totalFloat'>;
}

function guidOf(ctx: WriteContext, seed: string): string {
  return issueGuid(ctx, seed, `${ctx.auxSalt}/${seed}`);
}

function issueGuid(ctx: WriteContext, key: string, hashSeed: string): string {
  const cached = ctx.guids.get(key);
  if (cached !== undefined) return cached;
  const kept = ctx.preservedGuids.get(key);
  const source = ctx.merge?.sourceTaskGlobalIds?.get(key);
  let guid: string;
  if (source !== undefined) {
    guid = source;
  } else if (kept !== undefined && !ctx.usedGuids.has(kept)) {
    guid = kept;
  } else {
    guid = ifcGuid128(hashSeed);
    for (let n = 1; ctx.usedGuids.has(guid) || ctx.reservedGuids.has(guid); n++) guid = ifcGuid128(`${hashSeed}#dup${n}`);
  }
  ctx.guids.set(key, guid);
  ctx.usedGuids.add(guid);
  return guid;
}

export type IfcObjectKind = 'task' | 'res' | 'cal' | 'seq' | 'proj' | 'wp' | 'ws' | 'asgn' | 'bl';

export function replacementTaskGlobalId(guid: string, occurrence: number, used: Set<string>): string {
  let salt = 0;
  let replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${salt}`);
  while (used.has(replacement)) replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${++salt}`);
  used.add(replacement);
  return replacement;
}

export function ifcObjectSeed(kind: IfcObjectKind, id: string): string {
  return `${kind}:${id}`;
}

function objectGuid(ctx: WriteContext, kind: IfcObjectKind, id: string): string {
  const key = ifcObjectSeed(kind, id);
  return issueGuid(ctx, key, kind === 'cal' && id === DEFAULT_CALENDAR_ID ? `${key}@${ctx.auxSalt}` : key);
}

function ref(ctx: WriteContext, key: string): string {
  const id = ctx.idMap.get(key);
  if (id === undefined) throw new IfcMissingReferenceError(key);
  return `#${id}`;
}

function optionalRef(ctx: WriteContext, key: string): string | null {
  const id = ctx.idMap.get(key);
  return id === undefined ? null : `#${id}`;
}

function allocId(ctx: WriteContext, key: string, baselineGuid?: string): number {
  const merge = ctx.merge;
  if (!merge) return ctx.nextId++;
  const kept = merge.keep.get(key) ?? (baselineGuid === undefined ? undefined : merge.baselineHeads.get(baselineGuid));
  if (kept !== undefined) return kept;
  let id = ctx.nextId++;
  while (merge.reserved.has(id)) id = ctx.nextId++;
  const choices = merge.reuseAuxiliary?.get(key);
  if (typeof choices === 'number') return choices;
  if (!choices || !ctx.reused) return id;
  const at = ctx.reused.get(key) ?? 0;
  ctx.reused.set(key, at + 1);
  return choices[at] ?? id;
}

function addLine(ctx: WriteContext, key: string, line: string, baselineGuid?: string): number {
  const id = allocId(ctx, key, baselineGuid);
  return recordLine(ctx, key, id, `#${id}=${line};`);
}

function recordLine(ctx: WriteContext, key: string, id: number, line: string): number {
  ctx.idMap.set(key, id);
  if (ctx.emitted) {
    const previous = ctx.emitted.get(key);
    if (typeof previous === 'number') ctx.emitted.set(key, [previous, id]);
    else if (previous) previous.push(id);
    else ctx.emitted.set(key, id);
  }
  ctx.lines.push(line);
  return id;
}

function addKeptTaskRow(ctx: WriteContext, key: string): number {
  const record = ctx.merge?.reuseTaskRows?.record(key);
  const id = allocId(ctx, key);
  if (!record || record.id !== id) throw new Error(`Het bewezen taakrecord ${key} ontbreekt.`);
  return recordLine(ctx, key, id, record.line);
}

export type WriteIFCInput = ImportResult & {
  minuteModelPending?: boolean;
  withheldTaskTimeFields?: Readonly<Record<string, readonly WithheldTaskTimeField[]>>;
  xerSourceArchiveStorage?: 'embedded' | 'recovery-reference';
  recoveryForeignSource?: ForeignSourceRecord;
};

export function writeIFC(input: WriteIFCInput): string {
  return writeIFCWithChoices(input).content;
}

export function writeIFCForComparison(input: WriteIFCInput): string {
  return writeIfcParts(input, undefined, new Date('1970-01-01T00:00:00.000Z')).text;
}

export function writeIFCWithChoices(input: WriteIFCInput, writtenAt?: Date, view?: PlainWriteView): {
  content: string; literalCalendarIds: string[]; issuedGlobalIds: ReadonlyMap<string, string>;
} {
  const { text, literalCalendarIds, issuedGlobalIds } = writeIfcParts(input, undefined, writtenAt, undefined, undefined, view);
  return { content: text, literalCalendarIds, issuedGlobalIds };
}

export interface IfcTaskPropertyRecord {
  readonly id: number;
  readonly name: string;
  readonly value: string;
}

export type IfcTaskProperties = ReadonlyMap<string, readonly IfcTaskPropertyRecord[]>;

export function writeNewIfcTaskRows(input: WriteIFCInput, tasks: Task[], literalCalendarIds: readonly string[], owner: number, firstId: number) {
  const view = minuteModelWriteView({ ...input, tasks, baselines: [] }, { keepLiteralCalendarIds: literalCalendarIds });
  if (view.literalCalendarIds.size !== literalCalendarIds.length) return undefined;
  const emitted = new Map<string, number | number[]>();
  const ctx: WriteContext = {
    literalCalendarIds: view.literalCalendarIds, milestonesAtDayEnd: view.atDayEnd, lines: [], nextId: firstId, idMap: new Map(),
    emitted, guids: new Map(), usedGuids: new Set(), preservedGuids: new Map(), reservedGuids: new Set(), auxSalt: input.project.id,
  };
  const calendar = effectiveCalendarByTask(view.tasks, input.calendar, input.resourceCalendars ?? []);
  const records = new Map(view.tasks.map(task => [task.id,
    writeTask(ctx, task, owner, input.project.statusDate, effHoursPerDay(calendar.get(task.id) ?? input.calendar))]));
  const properties = new Map<string, Map<string, readonly IfcTaskPropertyRecord[]>>();
  emitPerTaskPsets(ctx, view.tasks, owner, records, properties);
  return { emitted, lines: ctx.lines, properties, spans: view.tasks.map(ifcTaskSpan), high: ctx.nextId - 1 };
}

export function writeIfcResourceRows(input: WriteIFCInput, writeResources: boolean,
  assignmentGroups: ReadonlyMap<string, ResourceAssignment[]>, owner: number, firstId: number,
  keep: ReadonlyMap<string, number>, references: Map<string, number>, auxiliaryGuids: ReadonlyMap<string, string>) {
  const preservedGuids = new Map(auxiliaryGuids);
  for (const resource of input.resources) {
    const key = ifcObjectSeed('res', resource.id), guid = input.ifcGlobalIds?.[key];
    if (guid) preservedGuids.set(key, guid);
  }
  const emitted = new Map<string, number | number[]>();
  const ctx: WriteContext = {
    lines: [], nextId: firstId, idMap: references, emitted,
    guids: new Map(), usedGuids: new Set(), preservedGuids, reservedGuids: new Set(preservedGuids.values()), auxSalt: input.project.id,
    merge: { keep, firstId, reserved: new Set(), baselineHeads: new Map() },
  };
  if (writeResources) {
    for (const resource of input.resources) writeResource(ctx, resource, owner);
    writeResourceMeta(ctx, input.resources, owner);
    writeCrewNesting(ctx, input.resources, owner);
  }
  const resourceRows = ctx.lines;
  const assignmentRows = new Map<string, { links: string[]; metadata: string[]; timephased: string[] }>();
  const tasks = assignmentGroups.size ? new Map(input.tasks.filter(task => assignmentGroups.has(task.id)).map(task => [task.id, task])) : undefined;
  for (const [taskId, assignments] of assignmentGroups) {
    const task = tasks?.get(taskId);
    if (!task || !references.has('task_' + taskId)) return undefined;
    ctx.lines = [];
    writeAssignments(ctx, assignments, owner);
    const links = ctx.lines;
    ctx.lines = [];
    writeAssignmentMeta(ctx, [task], assignments, owner);
    const metadata = ctx.lines;
    ctx.lines = [];
    writeTimephasedMeta(ctx, [task], assignments, owner);
    assignmentRows.set(taskId, { links, metadata, timephased: ctx.lines });
  }
  return { resourceRows, assignmentRows, emitted, high: ctx.nextId - 1 };
}

export function writeIfcTaskTimeRows(input: WriteIFCInput, tasks: Task[], literalCalendarIds: readonly string[]): string[] {
  const view = minuteModelWriteView({ ...input, tasks, baselines: [] }, { keepLiteralCalendarIds: literalCalendarIds });
  const calendar = effectiveCalendarByTask(view.tasks, input.calendar, input.resourceCalendars ?? []);
  return view.tasks.map(task => ifcTaskTimeRow(projectIfcTaskTime(task, input.project.statusDate,
    effHoursPerDay(calendar.get(task.id) ?? input.calendar), undefined, ownValue(input.withheldTaskTimeFields, task.id)).slots));
}

export function writeIfcLibraryCalendarRows(input: WriteIFCInput, calendar: WorkCalendar, owner: number, firstId: number,
  reuseAuxiliary: ReadonlyMap<string, number | readonly number[]>, literalCalendarIds: readonly string[]) {
  const preservedGuids = new Map<string, string>();
  const key = ifcObjectSeed('cal', calendar.id), guid = input.ifcGlobalIds?.[key];
  if (guid) preservedGuids.set(key, guid);
  const references = new Map<string, number>();
  for (const [role, id] of reuseAuxiliary) if (typeof id === 'number') references.set(role, id);
  const emitted = new Map<string, number | number[]>();
  const literal = new Set(literalCalendarIds);
  const ctx: WriteContext = {
    lines: [], nextId: firstId, idMap: references, emitted, reused: new Map(), literalCalendarIds: literal,
    guids: new Map(), usedGuids: new Set(), preservedGuids, reservedGuids: new Set(preservedGuids.values()), auxSalt: input.project.id,
    merge: { keep: new Map(), firstId, reserved: new Set(), baselineHeads: new Map(), reuseAuxiliary },
  };
  writeCalendarLibrary(ctx, [], [], [calendar], owner, literal);
  return { lines: ctx.lines, emitted, high: ctx.nextId - 1 };
}

export function writeIfcProjection(input: WriteIFCInput, writtenAt: Date, merge?: WriterMergeIds): {
  header: string; lines: readonly string[]; footer: string; literalCalendarIds: readonly string[];
  idMap: ReadonlyMap<string, number>; emitted: ReadonlyMap<string, number | readonly number[]>; allocationHigh: number;
  taskSpans: readonly ReturnType<typeof ifcTaskSpan>[];
  taskProperties: ReadonlyMap<string, IfcTaskProperties>;
} {
  const taskProperties = new Map<string, Map<string, readonly IfcTaskPropertyRecord[]>>();
  const emitted = new Map<string, number | number[]>();
  const { header, lines, idMap, allocationHigh, literalCalendarIds, taskSpans } = writeIfcParts(input, merge, writtenAt, taskProperties, emitted);
  const projected: Map<string, IfcTaskProperties> = merge?.reuseTaskRows ? new Map(taskProperties) : taskProperties;
  if (merge?.reuseTaskRows) {
    for (const { id } of input.tasks) {
      const kept = merge.reuseTaskRows.properties.get(id);
      if (kept) projected.set(id, kept);
    }
  }
  return { header, lines, idMap, emitted, allocationHigh, footer: IFC_FOOTER, literalCalendarIds, taskSpans, taskProperties: projected };
}

const IFC_FOOTER = '\nENDSEC;\nEND-ISO-10303-21;\n';

export function writeIfcMergeLines(input: WriteIFCInput, merge: WriterMergeIds, writtenAt?: Date): {
  lines: string[]; idMap: ReadonlyMap<string, number>; literalCalendarIds: readonly string[]; structure: WrittenStructure;
} {
  const { lines, idMap, literalCalendarIds, structure } = writeIfcParts(input, merge, writtenAt);
  return { lines, idMap, literalCalendarIds, structure };
}

function writtenLiteralCalendarIds(calendar: WorkCalendar, resourceCalendars: readonly WorkCalendar[], literal: ReadonlySet<string>): string[] {
  return [...new Set([calendar, ...resourceCalendars].map(cal => cal.id))].filter(id => literal.has(id));
}

export type PlainWriteView = ReturnType<typeof minuteModelWriteView>;

export function plainWriteView(input: WriteIFCInput): PlainWriteView {
  const { tasks, calendar, resourceCalendars = [], baselines = [], ifcLiteralCalendarIds } = input;
  return minuteModelWriteView({ tasks, calendar, resourceCalendars, baselines },
    ifcLiteralCalendarIds ? { keepLiteralCalendarIds: ifcLiteralCalendarIds } : {});
}

export function plainWriteLiteralCalendarIds(input: WriteIFCInput, view: PlainWriteView = plainWriteView(input)): string[] {
  return writtenLiteralCalendarIds(input.calendar, input.resourceCalendars ?? [], view.literalCalendarIds);
}

interface IfcWriteRows {
  structure: WrittenStructure;
  lines: string[];
  idMap: ReadonlyMap<string, number>;
  literalCalendarIds: string[];
  issuedGlobalIds: ReadonlyMap<string, string>;
}

type IfcProofTaskProperties = Map<string, Map<string, readonly IfcTaskPropertyRecord[]>>;
type IfcProjectedRows = IfcWriteRows & { header: string; allocationHigh: number; taskSpans: readonly ReturnType<typeof ifcTaskSpan>[] };

function writeIfcParts(input: WriteIFCInput, merge: WriterMergeIds | undefined, comparisonDate: Date, taskProperties: IfcProofTaskProperties,
  emitted: Map<string, number | number[]>):
  IfcProjectedRows;
function writeIfcParts(input: WriteIFCInput, merge?: WriterMergeIds, comparisonDate?: Date, taskProperties?: undefined, emitted?: undefined,
  plainView?: PlainWriteView): IfcWriteRows & { text: string };
function writeIfcParts(input: WriteIFCInput, merge?: WriterMergeIds, comparisonDate?: Date, taskProperties?: IfcProofTaskProperties, emitted?: Map<string, number | number[]>,
  plainView?: PlainWriteView): IfcProjectedRows | (IfcWriteRows & { text: string }) {
  const {
    project, calendar, tasks: sourceTasks, sequences, resources, assignments,
    customTaskTypes = [],
    resourceCalendars = [],
    baselines: sourceBaselines = [],
    activeBaselineId = null,
    comparedBaselineIds = undefined,
    libraryPool = undefined,
    xerSourceArchive = undefined,
    xer = undefined,
    xerSourceProjectId = undefined,
    importPristine = undefined,
    withheldTaskTimeFields = undefined,
    recordedSourceFormat = undefined,
    ifcGlobalIds = undefined,
    ifcLiteralCalendarIds = undefined,
    xerSourceArchiveStorage = 'embedded',
    recoveryForeignSource = undefined,
    ifcUnreadableJson = undefined,
  } = input;
  const keptSpans = merge?.reuseTaskRows?.spans;
  const tasksToNormalize = keptSpans ? sourceTasks.filter(task => !keptSpans.has(task.id)) : sourceTasks;
  const writeView = plainView ?? minuteModelWriteView({ tasks: tasksToNormalize, calendar, resourceCalendars, baselines: sourceBaselines }, {
    ...(ifcLiteralCalendarIds ? { keepLiteralCalendarIds: ifcLiteralCalendarIds } : {}),
    ...(merge?.sourceTaskTimes ? {
      sourceDurationTaskIds: new Set([...merge.sourceTaskTimes].filter(([, t]) => t.exactDays.has('ScheduleDuration')).map(([id]) => id)),
    } : {}),
    ...(merge?.sourceBandCalendarIds ? { sourceBandCalendarIds: merge.sourceBandCalendarIds } : {}),
  });
  const { baselines } = writeView;
  let taskAt = 0;
  const tasks = keptSpans ? sourceTasks.map(task => keptSpans.has(task.id) ? task : writeView.tasks[taskAt++]) : writeView.tasks;
  const preservedGuids = new Map(Object.entries(ifcGlobalIds ?? {}));
  for (const [baselineId, guid] of merge?.sourceBaselineHeadGuids ?? []) preservedGuids.set('baseline_ws_' + baselineId, guid);
  for (const [seed, guid] of merge?.pinnedPsetGuids ?? []) preservedGuids.set(seed, guid);
  const ctx: WriteContext = {
    literalCalendarIds: writeView.literalCalendarIds, milestonesAtDayEnd: writeView.atDayEnd,
    lines: [], nextId: merge?.firstId ?? 1, idMap: new Map(), guids: new Map(), usedGuids: new Set(),
    emitted, ...(merge?.reuseAuxiliary ? { reused: new Map() } : {}),
    preservedGuids, reservedGuids: new Set([...preservedGuids.values(), ...merge?.reservedGlobalIds ?? []]), auxSalt: project.id,
    ...(merge ? { merge } : {}),
  };
  const now = (comparisonDate ?? new Date()).toISOString().split('.')[0];

  // eslint-disable-next-line no-control-regex
  const headerText = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, ' ');
  const headerFileName = projectFileBase(headerText(project.name)) + '.ifc';
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [SchedulingView]'),'2;1');",
    `FILE_NAME(${ifcStr(headerFileName)},${ifcStr(now)},(${ifcStr(headerText(project.author || 'Open Planner Studio'))}),(${ifcStr(headerText(project.company || 'OpenAEC Foundation'))}),'Open Planner Studio 0.1','Open Planner Studio','');`,
    `FILE_SCHEMA(('${projectIfcSchema(project)}'));`,
    'ENDSEC;',
    'DATA;',
    '',
  ].join('\n');

  const personId = addLine(ctx, '_person', `IFCPERSON($,${ifcRequiredStr(project.author)},$,$,$,$,$,$)`);
  const addressIds = writeOrganizationAddresses(ctx, project.contact);
  const orgAddresses = addressIds.length > 0 ? `(${addressIds.map(id => `#${id}`).join(',')})` : '$';
  const orgId = addLine(ctx, '_org', `IFCORGANIZATION($,${ifcRequiredStr(project.company)},$,$,${orgAddresses})`);
  const personOrgId = addLine(ctx, '_personorg', `IFCPERSONANDORGANIZATION(#${personId},#${orgId},$)`);
  let appId: number;
  if (merge?.appSourceId !== undefined) {
    appId = merge.appSourceId;
  } else {
    const appOrgId = addLine(ctx, '_apporg', `IFCORGANIZATION($,'OpenAEC Foundation',$,$,$)`);
    appId = addLine(ctx, '_app', `IFCAPPLICATION(#${appOrgId},${ifcStr(OPS_APP_VERSION)},'Open Planner Studio','OPS')`);
  }
  const ownerHistId = addLine(ctx, '_owner', `IFCOWNERHISTORY(#${personOrgId},#${appId},$,.NOCHANGE.,$,$,$,${Math.floor((comparisonDate?.getTime() ?? Date.now()) / 1000)})`);

  if (merge?.projectSourceId !== undefined) {
    ctx.idMap.set('_project', merge.projectSourceId);
  } else {
    const mId = addLine(ctx, '_m', `IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
    const sId = addLine(ctx, '_s', `IFCSIUNIT(*,.TIMEUNIT.,$,.SECOND.)`);
    const unitAssId = addLine(ctx, '_units', `IFCUNITASSIGNMENT((#${mId},#${sId}))`);

    const ptId = addLine(ctx, '_pt', `IFCCARTESIANPOINT((0.,0.,0.))`);
    const axId = addLine(ctx, '_ax', `IFCAXIS2PLACEMENT3D(#${ptId},$,$)`);
    const ctxId = addLine(ctx, '_ctx', `IFCGEOMETRICREPRESENTATIONCONTEXT($,'Plan',3,1.0E-05,#${axId},$)`);

    addLine(ctx, '_project', `IFCPROJECT(${ifcStr(objectGuid(ctx, 'proj', project.id))},#${ownerHistId},${ifcRequiredStr(project.name)},${ifcStr(project.description)},$,$,$,(#${ctxId}),#${unitAssId})`);
  }
  if (!input.minuteModelPending) {
    const prop = addLine(ctx, '_time_model', `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Project.TimeModel)},$,IFCLABEL(${ifcStr(MINUTE_MODEL_TIME_MODEL)}),$)`);
    const pset = addLine(ctx, OWNER_PSET_KEYS.Project.pset, `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.Project.guid))},#${ownerHistId},${ifcStr(PSET.Project)},$,(#${prop}))`);
    addLine(ctx, OWNER_PSET_KEYS.Project.rel, `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'time_model_rel'))},#${ownerHistId},$,$,(${ref(ctx, '_project')}),#${pset})`);
  }
  writeXerSourceArchive(ctx, ownerHistId, xerSourceArchive, xer?.sourceProjectId ?? xerSourceProjectId, xerSourceArchiveStorage);
  if (recoveryForeignSource) {
    writeRecoveryMarker((seed, body) => addLine(ctx, seed, body), seed => guidOf(ctx, seed),
      ownerHistId, ref(ctx, '_project'), recoveryForeignSource);
  }

  const effCalByTask = effectiveCalendarByTask(tasks, calendar, resourceCalendars);
  const hourTaskCalendarIds = merge?.sourceBandCalendarIds?.size
    ? new Set([...writeView.literalCalendarIds, ...merge.sourceBandCalendarIds])
    : writeView.literalCalendarIds;
  const projectCalWritten = writeCalendar(ctx, calendar, ownerHistId, '_calendar', hourTaskCalendarIds.has(calendar.id));
  writeCalendarGenerationMeta(ctx, calendar, ownerHistId, projectCalWritten);

  const taskSpans = tasks.map(task => keptSpans?.get(task.id) ?? ifcTaskSpan(task));
  let earliest: string | undefined, latest: string | undefined;
  for (const { start, finish } of taskSpans) {
    if (start !== '$' && (earliest === undefined || start < earliest)) earliest = start;
    if (finish !== '$' && (latest === undefined || finish > latest)) latest = finish;
  }
  const workControlStartArg = earliest || ifcDateTime(project.startDate || now);
  const workControlFinishArg = latest || ifcDateTime(project.endDate);
  const workPlanId = addLine(ctx, '_workplan', `IFCWORKPLAN(${writeSlots(IFC_WORK_PLAN_SLOTS, {
    guid: objectGuid(ctx, 'wp', project.id), ownerHistId, name: project.name, description: project.description,
    creationDateArg: ifcDateTime(now), startTimeArg: workControlStartArg, finishTimeArg: workControlFinishArg, predefinedType: 'PLANNED',
  })})`);

  const workSchedId = addLine(ctx, '_worksched', `IFCWORKSCHEDULE(${writeSlots(IFC_LIVE_SCHEDULE_SLOTS, {
    guid: objectGuid(ctx, 'ws', project.id), ownerHistId, name: 'Construction schedule v1.0', description: '',
    creationDateArg: ifcDateTime(now), startTimeArg: workControlStartArg, finishTimeArg: workControlFinishArg, predefinedType: 'PLANNED',
  })})`);

  const baselineSchedRefs: string[] = [];
  for (const b of baselines) {
    const start = baselineStart(b);
    const guid = guidOf(ctx, 'baseline_ws_' + b.id);
    const bId = addLine(ctx, `_baseline_ws_${b.id}`, `IFCWORKSCHEDULE(${writeSlots(IFC_BASELINE_SCHEDULE_SLOTS, {
      guid, ownerHistId, name: b.name, description: '',
      creationDateArg: ifcDateTime(b.createdAt || now), startTimeArg: start ? ifcDateTime(start) : workControlStartArg,
      finishTimeArg: ifcDateTime(b.projectEnd),
      predefinedType: 'BASELINE',
    })})`, guid);
    baselineSchedRefs.push(`#${bId}`);
  }

  const schedRefs = [`#${workSchedId}`, ...baselineSchedRefs].join(',');
  addLine(ctx, '_agg_plan_sched',
    `IFCRELAGGREGATES(${ifcStr(guidOf(ctx, 'agg_ps'))},#${ownerHistId},$,$,#${workPlanId},(${schedRefs}))`);

  const taskRecords = new Map<string, PerTaskWriteOptions>();
  for (const task of tasks) {
    const effCal = effCalByTask.get(task.id) ?? calendar;
    taskRecords.set(task.id, writeTask(
      ctx, task, ownerHistId, project.statusDate, effHoursPerDay(effCal),
      customTaskTypes.find(type => type.id === task.customTaskTypeId)?.name,
      ownValue(withheldTaskTimeFields, task.id),
    ));
  }

  writeWBSNesting(ctx, tasks, ownerHistId);

  const rootTasks = tasks.filter(t => !t.parentId);
  if (rootTasks.length > 0) {
    const rootRefs = rootTasks.map(t => ref(ctx, `task_${t.id}`)).join(',');
    addLine(ctx, '_nest_sched',
      `IFCRELNESTS(${ifcStr(guidOf(ctx, 'nest_root'))},#${ownerHistId},'WBS Hoofd',$,#${workSchedId},(${rootRefs}))`);
  }

  const dayMeasureLags: [string, DayMeasureRecord][] = [];
  const exactMinuteLags: [string, ExactMinutesRecord][] = [];
  for (const seq of sequences) {
    const { record, exactMinutes } = writeSequence(ctx, seq, ownerHistId,
      ifcLagMinutesPerDay(seq, project.schedulingOptions?.lagCalendar, calendar, effCalByTask));
    if (record) dayMeasureLags.push([objectGuid(ctx, 'seq', seq.id), record]);
    if (exactMinutes) exactMinuteLags.push([objectGuid(ctx, 'seq', seq.id), exactMinutes]);
  }
  writeSequenceMeta(ctx, workSchedId, sequences, dayMeasureLags, exactMinuteLags, ownerHistId);

  for (const res of resources) {
    writeResource(ctx, res, ownerHistId);
  }
  writeResourceMeta(ctx, resources, ownerHistId);
  writeCrewNesting(ctx, resources, ownerHistId);
  writeCalendarLibrary(
    ctx, resources, tasks,
    resourceCalendars.filter(c => c.id !== project.calendarId),
    ownerHistId,
    hourTaskCalendarIds,
  );

  writeAssignments(ctx, assignments, ownerHistId);
  writeAssignmentMeta(ctx, tasks, assignments, ownerHistId);
  writeTimephasedMeta(ctx, tasks, assignments, ownerHistId);
  writeTimephasedDurationWalksMeta(ctx, tasks, ownerHistId);

  if (tasks.length > 0) {
    const allTaskRefs = tasks.map(t => ref(ctx, `task_${t.id}`)).join(',');
    addLine(ctx, '_ctrl',
      `IFCRELASSIGNSTOCONTROL(${ifcStr(guidOf(ctx, 'ctrl'))},#${ownerHistId},$,$,(${allTaskRefs}),$,#${workSchedId})`);
  }

  const structure = writeStructure(ctx, input, tasks, ownerHistId);
  writeTaskTypeMeta(ctx, tasks, customTaskTypes, ownerHistId);
  writeLibraryPool(ctx, ownerHistId, libraryPool);

  emitPerTaskPsets(ctx, tasks, ownerHistId, taskRecords, taskProperties);
  writeBaselineMeta(ctx, workSchedId, baselines, activeBaselineId, comparedBaselineIds, ownerHistId, tasks);
  writeSchedulingOptionsMeta(ctx, workSchedId, legacyOptionsBlobFor(project), ownerHistId);
  writeSchedulingProfileMeta(ctx, workSchedId, project.schedulingProfile, ownerHistId);
  writeImportProvenanceMeta(ctx, workSchedId, importPristine === true, recordedSourceFormat, ownerHistId);
  if (ifcUnreadableJson) writeCarriedJson(ctx, ifcUnreadableJson.flatMap(entry => entry.values), ownerHistId);

  const literalCalendarIds = writtenLiteralCalendarIds(calendar, resourceCalendars, writeView.literalCalendarIds);
  if (taskProperties) return { header, lines: ctx.lines, idMap: ctx.idMap, allocationHigh: ctx.nextId - 1, literalCalendarIds, issuedGlobalIds: ctx.guids, taskSpans, structure };
  return {
    text: merge ? '' : header + ctx.lines.join('\n') + IFC_FOOTER,
    lines: ctx.lines, idMap: ctx.idMap, literalCalendarIds, issuedGlobalIds: ctx.guids, structure,
  };
}

function writeXerSourceArchive(
  ctx: WriteContext, ownerHistId: number, archive: XerSourceArchive | undefined, sourceProjectId: string | undefined,
  storage: 'embedded' | 'recovery-reference',
): void {
  if (!archive) return;
  if (!sourceProjectId) throw new Error('XER-bronarchief kan niet zonder OPS_XerDocument-selector worden opgeslagen.');
  if (!archive.diagnostics.documentViews[sourceProjectId]) {
    throw new Error('XER-bronarchief kan niet zonder geldige OPS_XerDocument-selector worden opgeslagen.');
  }
  const props: number[] = [];
  const property = (name: string, value: string) => props.push(addLine(ctx, `xerarchive_prop_${name}`, `IFCPROPERTYSINGLEVALUE(${ifcStr(name)},$,${value},$)`));
  if (storage === 'recovery-reference') {
    property(PROP.XerSourceArchive.SchemaVersion, `IFCINTEGER(${XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_SCHEMA_VERSION})`);
    property(PROP.XerSourceArchive.Format, `IFCLABEL(${ifcStr(archive.format)})`);
    property(PROP.XerSourceArchive.StorageFormat, `IFCLABEL(${ifcStr(XER_SOURCE_ARCHIVE_RECOVERY_REFERENCE_FORMAT)})`);
    property(PROP.XerSourceArchive.ByteLength, `IFCINTEGER(${archive.byteLength})`);
    property(PROP.XerSourceArchive.Sha256, `IFCTEXT(${ifcStr(archive.sha256)})`);
  } else {
    property(PROP.XerSourceArchive.SchemaVersion, `IFCINTEGER(${XER_SOURCE_ARCHIVE_COMPACT_STORAGE_SCHEMA_VERSION})`);
    property(PROP.XerSourceArchive.Format, `IFCLABEL(${ifcStr(archive.format)})`);
    property(PROP.XerSourceArchive.StorageFormat, `IFCLABEL(${ifcStr(XER_SOURCE_ARCHIVE_COMPACT_STORAGE_FORMAT)})`);
    property(PROP.XerSourceArchive.ByteLength, `IFCINTEGER(${archive.byteLength})`);
    property(PROP.XerSourceArchive.Sha256, `IFCTEXT(${ifcStr(archive.sha256)})`);
    property(PROP.XerSourceArchive.ByteChunkSize, `IFCINTEGER(${XER_SOURCE_ARCHIVE_CHUNK_BYTES})`);
    property(PROP.XerSourceArchive.ByteChunkCount, `IFCINTEGER(${archive.byteChunks.length})`);
    archive.byteChunks.forEach((chunk, index) => property(xerArchiveChunkName(XER_ARCHIVE_CHUNK.bytes, index), `IFCTEXT(${ifcStr(chunk)})`));
  }
  const setId = addLine(ctx, OWNER_PSET_KEYS.XerSourceArchive.pset, `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.XerSourceArchive.guid))},#${ownerHistId},${ifcStr(PSET.XerSourceArchive)},$,(${props.map(id => `#${id}`).join(',')}))`);
  addLine(ctx, OWNER_PSET_KEYS.XerSourceArchive.rel, `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_xerarchive'))},#${ownerHistId},$,$,(${ref(ctx, '_project')}),#${setId})`);
  const selectorProps: number[] = [];
  const selector = (name: string, value: string) => selectorProps.push(addLine(ctx, `xerdoc_prop_${name}`, `IFCPROPERTYSINGLEVALUE(${ifcStr(name)},$,${value},$)`));
  selector(PROP.XerDocument.ArchiveSha256, `IFCTEXT(${ifcStr(archive.sha256)})`);
  selector(PROP.XerDocument.SourceProjectId, `IFCTEXT(${ifcStr(sourceProjectId)})`);
  const selectorSet = addLine(ctx, OWNER_PSET_KEYS.XerDocument.pset, `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.XerDocument.guid))},#${ownerHistId},${ifcStr(PSET.XerDocument)},$,(${selectorProps.map(id => `#${id}`).join(',')}))`);
  addLine(ctx, OWNER_PSET_KEYS.XerDocument.rel, `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_xerdocument'))},#${ownerHistId},$,$,(${ref(ctx, '_project')}),#${selectorSet})`);
}

export const OWNER_PSET_KEYS = {
  Project: { pset: '_time_model_pset', rel: '_time_model_rel', guid: 'time_model' },
  XerSourceArchive: { pset: 'pset_xerarchive', rel: 'rel_xerarchive', guid: 'pset_xerarchive' },
  XerDocument: { pset: 'pset_xerdocument', rel: 'rel_xerdocument', guid: 'pset_xerdocument' },
  TaskTypes: { pset: '_pset_tasktypes', rel: '_rel_tasktypes', guid: 'pset_tasktypes' },
  ProjectSettings: { pset: '_pset_projset', rel: '_rel_projset', guid: 'pset_projset' },
  StructureMeta: { pset: '_pset_structmeta', rel: '_rel_structmeta', guid: 'pset_structmeta' },
  Library: { pset: '_pset_library', rel: '_rel_library', guid: 'pset_library' },
  Baselines: { pset: '_pset_baselines', rel: '_rel_baselines', guid: 'pset_baselines' },
  SchedulingOptions: { pset: '_pset_schedopts', rel: '_rel_schedopts', guid: 'pset_schedopts' },
  SchedulingProfile: { pset: '_pset_schedprofile', rel: '_rel_schedprofile', guid: 'pset_schedprofile' },
  ImportProvenance: { pset: '_pset_importprov', rel: '_rel_importprov', guid: 'pset_importprov' },
  Sequences: { pset: '_pset_sequences', rel: '_rel_sequences', guid: 'pset_sequences' },
} as const satisfies { readonly [K in keyof typeof PSET]?: { readonly pset: string; readonly rel: string; readonly guid: string } };

export const OWNER_PSET_KEYS_BY_NAME: ReadonlyMap<string, { readonly pset: string; readonly rel: string; readonly guid: string }> = new Map(
  (Object.keys(OWNER_PSET_KEYS) as (keyof typeof OWNER_PSET_KEYS)[]).map(key => [PSET[key], OWNER_PSET_KEYS[key]]),
);

const OBJECT_PSET_KEYS: ReadonlyMap<string, readonly [string, string]> = new Map([
  [PSET.CustomFields, ['cf', 'pset_cf_']], [PSET.ActivityCodes, ['ac', 'pset_ac_']], [PSET.Assignments, ['asgn', 'pset_asgn_']],
  [PSET.Timephased, ['tp', 'pset_tp_']], [PSET.DurationWalks, ['tpdw', 'pset_tpdw_']], [PSET.Resource, ['res', 'pset_res_']],
  [PSET.Calendar, ['opscal', 'pset_opscal_']],
]);

export function registerPsetKeys(name: string, ownerId: string | undefined): { readonly pset: string; readonly rel: string; readonly guid: string } | undefined {
  const fixed = OWNER_PSET_KEYS_BY_NAME.get(name);
  if (fixed || ownerId === undefined) return fixed;
  const desc = PER_TASK_PSET_BY_NAME.get(name);
  if (desc) return { pset: `_pset_${name}_${ownerId}`, rel: `_rel_${name}_${ownerId}`, guid: desc.psetSeed + ownerId };
  const keys = OBJECT_PSET_KEYS.get(name);
  return keys && { pset: `_pset_${keys[0]}_${ownerId}`, rel: `_rel_${keys[0]}_${ownerId}`, guid: keys[1] + ownerId };
}

const CARRIED_OBJECT_LINE = /^#(\d+)=[A-Z0-9_]+\('([^']{22})',/;
const CARRIED_PSET_LINE = /^#(\d+)=IFCPROPERTYSET\('[^']*',#\d+,'((?:[^']|'')*)',.*\(([#\d,]*)\)\);$/;
const CARRIED_REL_LINE = /^#\d+=IFCRELDEFINESBYPROPERTIES\(.*\(([#\d,]*)\),#(\d+)\);$/;
const CARRIED_PROP_LINE = /^#(\d+)=IFCPROPERTYSINGLEVALUE\('((?:[^']|'')*)',/;

interface CarriedLookup {
  readonly psets: Map<number, { line: number; name: string; props: number[] }>;
  readonly psetsOf: Map<number, number[]>;
  readonly props: Map<number, { line: number; name: string }>;
  readonly ownerId: (seed: string) => number | undefined;
}

function carriedLookup(lines: readonly string[], guids: ReadonlyMap<string, string>, projectId: number | undefined): CarriedLookup {
  const refsOf = (list: string) => list.split(',').filter(Boolean).map(ref => Number(ref.slice(1)));
  const objectByGuid = new Map<string, number>();
  const props = new Map<number, { line: number; name: string }>();
  const psets = new Map<number, { line: number; name: string; props: number[] }>();
  const psetsOf = new Map<number, number[]>();
  lines.forEach((line, at) => {
    const pset = CARRIED_PSET_LINE.exec(line);
    if (pset) {
      psets.set(Number(pset[1]), { line: at, name: pset[2].replace(/''/g, "'"), props: refsOf(pset[3]) });
      return;
    }
    const rel = CARRIED_REL_LINE.exec(line);
    if (rel) {
      for (const owner of refsOf(rel[1])) psetsOf.set(owner, [...(psetsOf.get(owner) ?? []), Number(rel[2])]);
      return;
    }
    const prop = CARRIED_PROP_LINE.exec(line);
    if (prop) {
      props.set(Number(prop[1]), { line: at, name: prop[2].replace(/''/g, "'") });
      return;
    }
    const object = CARRIED_OBJECT_LINE.exec(line);
    if (object) objectByGuid.set(object[2], Number(object[1]));
  });
  const ownerId = (seed: string): number | undefined => {
    const guid = guids.get(seed);
    const id = guid === undefined ? undefined : objectByGuid.get(guid);
    return id ?? (seed.startsWith('proj:') ? projectId : undefined);
  };
  return { psets, psetsOf, props, ownerId };
}

function generatedProp(lookup: CarriedLookup, owner: number, value: CarriedOpsJson, name = value.name): { id: number; line: number; name: string } | undefined {
  for (const id of lookup.psetsOf.get(owner) ?? []) {
    const pset = lookup.psets.get(id);
    if (pset?.name !== value.pset) continue;
    for (const prop of pset.props) {
      const found = lookup.props.get(prop);
      if (found?.name === name) return { id: prop, ...found };
    }
  }
  return undefined;
}

const propArgs = (line: string): string => line.slice(line.indexOf('(') + 1, line.lastIndexOf(')'));
const nowName = (value: CarriedOpsJson): string => (isStructureUpdate(value) ? PROP.StructureMeta.structure : value.name);

export function generatedJsonArgs(input: WriteIFCInput): (value: CarriedOpsJson) => (string | null)[] {
  const { lines, idMap, issuedGlobalIds } = writeIfcParts({ ...input, ifcUnreadableJson: undefined });
  const lookup = carriedLookup(lines, issuedGlobalIds, idMap.get('_project'));
  return value => value.owners.map(seed => {
    const owner = lookup.ownerId(seed);
    const prop = owner === undefined ? undefined : generatedProp(lookup, owner, value, nowName(value));
    return prop ? propArgs(lines[prop.line]) : null;
  });
}

function structureMetaArgs(activityCodeTypes: readonly ActivityCodeType[], customFieldDefs: readonly CustomFieldDef[]): string | null {
  if (activityCodeTypes.length === 0 && customFieldDefs.length === 0) return null;
  return `${ifcStr(PROP.StructureMeta.structure)},$,IFCTEXT(${ifcStr(asciiJson(JSON.stringify({ activityCodeTypes, customFieldDefs })))}),$`;
}

function libraryPoolArgs(pool: WriteIFCInput['libraryPool']): string | null {
  return pool ? `${ifcStr(PROP.Library.pool)},$,IFCTEXT(${ifcStr(asciiJson(JSON.stringify(pool)))}),$` : null;
}

function libraryOriginArgs(name: string, origin: WorkCalendar['libraryOrigin']): string | null {
  return origin ? `${ifcStr(name)},$,IFCTEXT(${ifcJson(origin)}),$` : null;
}

export type CarriedJsonSource = Pick<WriteIFCInput,
  'project' | 'calendar' | 'tasks' | 'resources' | 'activityCodeTypes' | 'customFieldDefs' | 'resourceCalendars' | 'libraryPool'>
  & {
    readonly taskField?: <K extends keyof Task>(index: number, key: K) => Task[K] | undefined;
    readonly taskIndexOf?: (id: string, hint: number | undefined) => number | undefined;
  };

type CarriedOwnerKind = 'project-structure' | 'project-library-pool' | 'task' | 'cal' | 'res';

const carriedKey = (pset: string, name: string): string => `${pset}\u0000${name}`;
const CARRIED_OWNER_KIND = new Map<string, CarriedOwnerKind>([
  [carriedKey(PSET.StructureMeta, PROP.StructureMeta.structure), 'project-structure'],
  [carriedKey(PSET.StructureMeta, PROP.StructureMeta.structureUpdate), 'project-structure'],
  [carriedKey(PSET.Library, PROP.Library.pool), 'project-library-pool'],
  [carriedKey(PSET.TaskNotes, PROP.TaskNotes.Notes), 'task'],
  [carriedKey(PSET.ExternalLink, PROP.ExternalLink.Links), 'task'],
  [carriedKey(PSET.Calendar, PROP.Calendar.LibraryOrigin), 'cal'],
  [carriedKey(PSET.Resource, PROP.Resource.LibraryOrigin), 'res'],
]);
const TASK_JSON_PSETS = new Map(PER_TASK_PSETS.map(desc => [desc.name, desc]));
const CARRIED_TASK_FIELD = new Map<string, 'notes' | 'externalLinks'>([[PSET.TaskNotes, 'notes'], [PSET.ExternalLink, 'externalLinks']]);
const ownerHints = new WeakMap<CarriedOpsJson, number[]>();

function uniqueOwner<T extends { readonly id: string }>(list: readonly T[], id: string): T | undefined | null {
  let found: T | undefined;
  for (const item of list) {
    if (item.id !== id) continue;
    if (found) return null;
    found = item;
  }
  return found;
}

function plainTaskIndex(tasks: readonly Task[], id: string, hint: number | undefined): number | undefined {
  if (hint !== undefined && tasks[hint]?.id === id) return hint;
  const at = tasks.findIndex(task => task.id === id);
  return at < 0 ? undefined : at;
}

function taskOwnerIndex(value: CarriedOpsJson, at: number, source: CarriedJsonSource, id: string): number | undefined {
  let hints = ownerHints.get(value);
  if (!hints) ownerHints.set(value, hints = []);
  const index = source.taskIndexOf ? source.taskIndexOf(id, hints[at]) : plainTaskIndex(source.tasks, id, hints[at]);
  if (index !== undefined) hints[at] = index;
  return index;
}

function carriedOwners(value: CarriedOpsJson, source: CarriedJsonSource): readonly unknown[] | null {
  const kind = CARRIED_OWNER_KIND.get(carriedKey(value.pset, value.name));
  if (!kind) return null;
  const owners: unknown[] = [];
  for (let at = 0; at < value.owners.length; at++) {
    const seed = value.owners[at];
    const colon = seed.indexOf(':');
    const ownerKind = seed.slice(0, colon), id = seed.slice(colon + 1);
    if (kind === 'project-structure' || kind === 'project-library-pool') {
      if (ownerKind !== 'proj') return null;
      if (kind === 'project-structure') owners.push(source.activityCodeTypes ?? [], source.customFieldDefs ?? []);
      else owners.push(source.libraryPool, undefined);
      continue;
    }
    if (ownerKind !== kind) return null;
    if (kind === 'task') {
      const field = CARRIED_TASK_FIELD.get(value.pset);
      if (!field) return null;
      const index = taskOwnerIndex(value, at, source, id);
      owners.push(index === undefined ? undefined : source.taskField ? source.taskField(index, field) : source.tasks[index]?.[field], undefined);
      continue;
    }
    const owner = uniqueOwner<{ readonly id: string }>(kind === 'res' ? source.resources
      : [source.calendar, ...(source.resourceCalendars ?? []).filter(cal => cal.id !== source.project.calendarId)], id);
    if (owner === null) return null;
    owners.push(owner, undefined);
  }
  return owners;
}

function ownedJsonArgs(value: CarriedOpsJson, owners: readonly unknown[]): (string | null)[] {
  const kind = CARRIED_OWNER_KIND.get(carriedKey(value.pset, value.name));
  return value.owners.map((_, at) => {
    const owner = owners[2 * at];
    if (kind === 'project-structure') {
      return structureMetaArgs(owner as ActivityCodeType[], owners[2 * at + 1] as CustomFieldDef[]);
    }
    if (kind === 'project-library-pool') return libraryPoolArgs(owner as WriteIFCInput['libraryPool']);
    if (owner === undefined) return null;
    if (kind === 'cal' || kind === 'res') return libraryOriginArgs(value.name, (owner as WorkCalendar | Resource).libraryOrigin);
    const field = CARRIED_TASK_FIELD.get(value.pset);
    const spec = field && TASK_JSON_PSETS.get(value.pset)?.write({ [field]: owner } as Partial<Task> as Task)?.find(candidate => candidate.name === value.name);
    return spec ? propArgs(ifcTaskPropertyRow(spec.name, spec.value)) : null;
  });
}

export function carriedJsonDependencies(value: CarriedOpsJson, source: CarriedJsonSource): readonly unknown[] | null {
  return carriedOwners(value, source);
}

export type CarriedJsonArgs = (value: CarriedOpsJson) => (string | null)[];

export function carriedJsonArgs(source: CarriedJsonSource, full: () => WriteIFCInput): CarriedJsonArgs {
  let written: CarriedJsonArgs | undefined;
  return value => {
    const owners = carriedOwners(value, source);
    return owners ? ownedJsonArgs(value, owners) : (written ??= generatedJsonArgs(full()))(value);
  };
}

export function withRegeneratedJson(input: WriteIFCInput): readonly UnreadableOpsJson[] | undefined {
  const entries = input.ifcUnreadableJson;
  if (!entries?.length || entries.every(entry => entry.values.every(value => value.superseded || value.regenerated))) return entries;
  const generated = carriedJsonArgs(input, () => input);
  return entries.map(entry => ({
    ...entry,
    values: entry.values.map(value => (value.superseded || value.regenerated ? value : { ...value, regenerated: generated(value) })),
  }));
}

const MEMBERWISE_JSON = new Set([`${PSET.StructureMeta}\u0000${PROP.StructureMeta.structure}`]);
const TEXT_OPEN = "IFCTEXT('";

function textSpan(args: string): { start: number; end: number } | undefined {
  const start = args.indexOf(TEXT_OPEN);
  const end = args.lastIndexOf("')");
  return start < 0 || end < start + TEXT_OPEN.length ? undefined : { start: start + TEXT_OPEN.length, end };
}

function writtenJson(args: string): Record<string, unknown> | undefined {
  const span = textSpan(args);
  if (!span) return undefined;
  const parsed = parsedJson(decodeStepText(args.slice(span.start, span.end).replace(/''/g, "'")));
  return parsed.ok && parsed.value !== null && typeof parsed.value === 'object' && !Array.isArray(parsed.value)
    ? parsed.value as Record<string, unknown> : undefined;
}

const NO_STRUCTURE: Record<string, unknown> = Object.fromEntries([...STRUCTURE_KEYS].map(key => [key, []]));

interface CarriedRecord {
  readonly record: string;
  readonly span: { start: number; end: number } | undefined;
  reading?: StepJsonReading;
}

const carriedRecords = new WeakMap<readonly string[], CarriedRecord>();

function carriedRecord(value: CarriedOpsJson): CarriedRecord {
  let found = carriedRecords.get(value.args);
  if (!found) {
    const record = value.args.join(',');
    const raw = value.args[2] ?? '';
    const quoted = /^\s*IFC\w+\s*\(\s*'[\s\S]*'\s*\)\s*$/i.test(raw);
    const at = quoted ? value.args[0].length + value.args[1].length + 2 : 0;
    const span = quoted ? { start: at + raw.indexOf("'") + 1, end: at + raw.lastIndexOf("'") } : undefined;
    carriedRecords.set(value.args, found = { record, span });
  }
  return found;
}

function recordReading(carried: CarriedRecord, span: { start: number; end: number }): StepJsonReading {
  return carried.reading ??= stepJsonReading(carried.record.slice(span.start, span.end), STRUCTURE_KEYS);
}

interface Memberwise {
  readonly args: string | undefined;
  readonly update: readonly string[];
}

function memberwiseCarried(value: CarriedOpsJson, regenerated: string | null, now: string | null): Memberwise {
  const carried = carriedRecord(value);
  const { record, span } = carried;
  const before = regenerated ? writtenJson(regenerated) : NO_STRUCTURE, after = now === null ? NO_STRUCTURE : writtenJson(now);
  const kept = value.companionKeys ?? [];
  if (!span || !before || !after) return { args: record, update: regenerated === now ? kept : [...STRUCTURE_KEYS] };
  const same = (key: string) => JSON.stringify(before[key]) === JSON.stringify(after[key]);
  const update = [...STRUCTURE_KEYS].filter(key => !same(key) || kept.includes(key));
  const reading = recordReading(carried, span);
  const members = reading.members;
  if (!members) {
    const released = regenerated !== now && !reading.unknownMembers && [...reading.unseen].every(key => update.includes(key));
    return released ? { args: undefined, update: [] } : { args: record, update };
  }
  if (regenerated === now) return { args: record, update: kept };
  const fresh = (key: string) => encodeStepText(asciiJson(`${JSON.stringify(key)}:${JSON.stringify(after[key])}`));
  const out: string[] = [];
  const replaced = new Set<string>();
  let carriedKept = false;
  for (const member of members) {
    if (!Object.prototype.hasOwnProperty.call(after, member.key)) {
      if (Object.prototype.hasOwnProperty.call(before, member.key)) continue;
    } else if (!same(member.key)) {
      if (!replaced.has(member.key)) out.push(fresh(member.key));
      replaced.add(member.key);
      continue;
    }
    out.push(member.raw);
    if (!STRUCTURE_KEYS.has(member.key) || needsOriginalStructureValue(member, before[member.key])) carriedKept = true;
  }
  if (!carriedKept) return { args: undefined, update: [] };
  for (const key of Object.keys(after)) if (!members.some(member => member.key === key)) out.push(fresh(key));
  return { args: `${record.slice(0, span.start)}{${out.join(',')}}${record.slice(span.end)}`, update: kept };
}

function readByPlanning(value: CarriedOpsJson): boolean {
  if (!MEMBERWISE_JSON.has(`${value.pset}\u0000${value.name}`)) return false;
  const carried = carriedRecord(value);
  return !!carried.span && [...recordReading(carried, carried.span).unseen].every(key => value.companionKeys?.includes(key));
}

export function noticedUnreadableJson(entries: readonly UnreadableOpsJson[] | null | undefined): readonly UnreadableOpsJson[] {
  return (entries ?? []).filter(entry => entry.values.some(value => !readByPlanning(value)));
}

const isMemberwise = (value: CarriedOpsJson): boolean => MEMBERWISE_JSON.has(`${value.pset}\u0000${value.name}`);
const isStructureUpdate = (value: CarriedOpsJson): boolean =>
  value.pset === PSET.StructureMeta && value.name === PROP.StructureMeta.structureUpdate;
const isNameRecord = (value: CarriedOpsJson): boolean =>
  value.pset === PSET.StructureMeta && value.name === PROP.StructureMeta.propertyNames;

const freshMember = (key: string, value: unknown): string => encodeStepText(asciiJson(`${JSON.stringify(key)}:${JSON.stringify(value)}`));

function updateCarried(
  value: CarriedOpsJson, regenerated: string | null, now: string | null, planned: ReadonlySet<string> | undefined, first: boolean,
): { args: string | undefined; merged: boolean; conflict?: true } {
  const carried = carriedRecord(value);
  const before = regenerated ? writtenJson(regenerated) : NO_STRUCTURE;
  const after = (now === null ? undefined : writtenJson(now)) ?? NO_STRUCTURE;
  const replace = new Set(planned);
  if (before) for (const key of STRUCTURE_KEYS) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) replace.add(key);
  if (replace.size === 0) return { args: carried.record, merged: false };
  const { span } = carried;
  const reading = span && recordReading(carried, span);
  if (!span || !reading?.members) {
    if (reading && !reading.unknownMembers && [...reading.unseen].every(key => replace.has(key))) return { args: undefined, merged: false };
    const stale = reading === undefined || [...replace].some(key => key in reading.values);
    return { args: carried.record, merged: false, ...(stale || (planned?.size ?? 0) > 0 ? { conflict: true as const } : {}) };
  }
  const out = reading.members.filter(member => !replace.has(member.key)).map(member => member.raw);
  if (out.length === 0) return { args: undefined, merged: false };
  if (first) for (const key of STRUCTURE_KEYS) if (replace.has(key)) out.push(freshMember(key, after[key] ?? []));
  return { args: `${carried.record.slice(0, span.start)}{${out.join(',')}}${carried.record.slice(span.end)}`, merged: first };
}

interface CarriedPlan {
  readonly args: ReadonlyMap<CarriedOpsJson, readonly (string | undefined)[]>;
  readonly updates: ReadonlyMap<string, string>;
  readonly conflicts: readonly CarriedOpsJson[];
}

function carriedPlan(values: readonly CarriedOpsJson[], nowOf: (value: CarriedOpsJson) => readonly (string | null)[]): CarriedPlan {
  const args = new Map<CarriedOpsJson, (string | undefined)[]>();
  const keys = new Map<string, { keys: Set<string>; now: string | null }>();
  const updates: CarriedOpsJson[] = [];
  const conflicts: CarriedOpsJson[] = [];
  for (const value of values) {
    if (value.superseded) continue;
    if (isStructureUpdate(value)) { updates.push(value); continue; }
    const original = carriedRecord(value).record;
    if (isNameRecord(value)) {
      args.set(value, value.owners.map(() => original));
      continue;
    }
    const now = nowOf(value);
    args.set(value, value.owners.map((seed, at) => {
      const regenerated = value.regenerated?.[at] ?? null;
      if (!isMemberwise(value)) return regenerated === now[at] ? original : undefined;
      const memberwise = memberwiseCarried(value, regenerated, now[at]);
      if (memberwise.args !== undefined && memberwise.update.length > 0) {
        const found = keys.get(seed) ?? { keys: new Set<string>(), now: now[at] };
        for (const key of memberwise.update) found.keys.add(key);
        keys.set(seed, found);
      }
      return memberwise.args;
    }));
  }
  const merged = new Set<string>();
  for (const value of updates) {
    const now = nowOf(value);
    args.set(value, value.owners.map((seed, at) => {
      const found = keys.get(seed);
      const result = updateCarried(value, value.regenerated?.[at] ?? null, found?.now ?? now[at], found?.keys, !merged.has(seed));
      if (result.merged) merged.add(seed);
      if (result.conflict) conflicts.push(value);
      return result.args;
    }));
  }
  const written = new Map([...keys].filter(([seed]) => !merged.has(seed)).map(([seed, found]) => {
    const after = (found.now === null ? undefined : writtenJson(found.now)) ?? NO_STRUCTURE;
    const update = Object.fromEntries([...STRUCTURE_KEYS].filter(key => found.keys.has(key)).map(key => [key, after[key] ?? []]));
    return [seed, `${ifcStr(PROP.StructureMeta.structureUpdate)},$,IFCTEXT(${ifcStr(asciiJson(JSON.stringify(update)))}),$`] as const;
  }));
  return { args, updates: written, conflicts };
}

export function survivingUnreadableJson(input: WriteIFCInput, keepBaseline = false): readonly UnreadableOpsJson[] | undefined {
  return survivingUnreadableJsonWith(input.ifcUnreadableJson, keepBaseline, carriedJsonArgs(input, () => input));
}

export function survivingUnreadableJsonWith(
  entries: readonly UnreadableOpsJson[] | undefined, keepBaseline: boolean, generated: CarriedJsonArgs,
): readonly UnreadableOpsJson[] | undefined {
  if (!entries?.length) return entries;
  let superseded = false;
  const plan = carriedPlan(entries.flatMap(entry => entry.values), generated);
  const kept = entries.flatMap(entry => {
    const values = entry.values.flatMap((value): CarriedOpsJson[] => {
      if (value.superseded) {
        if (keepBaseline) return [value];
        superseded = true;
        return [];
      }
      const keep = plan.args.get(value)!.map(args => args !== undefined);
      if (keep.every(Boolean)) return [value];
      superseded = true;
      const owners = value.owners.filter((_, at) => keep[at]);
      const replaced = value.owners.filter((_, at) => !keep[at]);
      const { regenerated: _regenerated, ...rest } = value;
      const marker: CarriedOpsJson[] = keepBaseline ? [{ ...rest, owners: replaced, superseded: true }] : [];
      if (owners.length === 0) return marker;
      return [{ ...value, owners, ...(value.regenerated ? { regenerated: value.regenerated.filter((_, at) => keep[at]) } : {}) }, ...marker];
    });
    if (values.length === 0) return [];
    return values.length === entry.values.length && values.every((value, at) => value === entry.values[at]) ? [entry]
      : [{ ...entry, ids: [...new Set(values.flatMap(value => value.owners.map(seed => seed.slice(seed.indexOf(':') + 1))))], values }];
  });
  if (!superseded) return entries;
  return kept.length > 0 ? kept : undefined;
}

export function withoutSupersededJson(entries: readonly UnreadableOpsJson[]): readonly UnreadableOpsJson[] | null {
  const kept = entries.flatMap(entry => {
    const values = entry.values.filter(value => !value.superseded);
    if (values.length === entry.values.length) return [entry];
    return values.length === 0 ? []
      : [{ ...entry, ids: [...new Set(values.flatMap(value => value.owners.map(seed => seed.slice(seed.indexOf(':') + 1))))], values }];
  });
  return kept.length > 0 ? kept : null;
}

export function supersededSince(
  source: readonly UnreadableOpsJson[] | null | undefined, current: readonly UnreadableOpsJson[] | undefined,
): readonly UnreadableOpsJson[] | undefined {
  const at = (value: CarriedOpsJson, seed: string) => `${value.pset}\u0000${value.name}\u0000${seed}`;
  const carried = new Set((current ?? []).flatMap(entry => entry.values.flatMap(value => value.owners.map(seed => at(value, seed)))));
  const markers = (source ?? []).flatMap(entry => {
    const values = entry.values.flatMap((value): CarriedOpsJson[] => {
      const owners = value.owners.filter(seed => !carried.has(at(value, seed)));
      if (owners.length === 0) return [];
      const { regenerated: _regenerated, ...rest } = value;
      return [{ ...rest, owners, superseded: true }];
    });
    return values.length === 0 ? []
      : [{ ...entry, ids: [...new Set(values.flatMap(value => value.owners.map(seed => seed.slice(seed.indexOf(':') + 1))))], values }];
  });
  return markers.length === 0 ? current : [...(current ?? []), ...markers];
}

function writeCarriedJson(ctx: WriteContext, values: readonly CarriedOpsJson[], ownerHistId: number): void {
  if (values.length === 0) return;
  const lookup = carriedLookup(ctx.lines, ctx.guids, ctx.idMap.get('_project'));
  const { psets, psetsOf } = lookup;
  const placeIn = (pset: { line: number; props: number[] }, at: number, ids: readonly number[]) => {
    pset.props.splice(at, 0, ...ids);
    ctx.lines[pset.line] = ctx.lines[pset.line].replace(/\([#\d,]*\)\);$/, `(${pset.props.map(prop => `#${prop}`).join(',')}));`);
  };
  const owners = new Map(values.map(value => [value, value.owners.map(seed => lookup.ownerId(seed))]));
  const generated = new Map(values.map(value => [value, owners.get(value)!.map(owner => (owner === undefined ? undefined : generatedProp(lookup, owner, value)))]));
  const nowArgs = new Map(values.map(value => [value, owners.get(value)!.map(owner => {
    const prop = owner === undefined ? undefined : generatedProp(lookup, owner, value, nowName(value));
    return prop ? propArgs(ctx.lines[prop.line]) : null;
  })]));
  const plan = carriedPlan(values, value => nowArgs.get(value)!);
  if (plan.conflicts.length > 0) throw new IfcCarriedJsonConflictError(plan.conflicts[0].pset, plan.conflicts[0].name);
  interface Group { readonly seed: string; readonly owner: number; readonly value: CarriedOpsJson; readonly members: { readonly value: CarriedOpsJson; readonly at: number }[] }
  const groups = new Map<string, Group>();
  for (const value of values) {
    if (value.superseded) continue;
    value.owners.forEach((seed, at) => {
      const owner = owners.get(value)![at];
      if (owner === undefined) return;
      const key = `${owner}\u0000${value.pset}\u0000${value.name}`;
      const group = groups.get(key) ?? { seed, owner, value, members: [] };
      group.members.push({ value, at });
      groups.set(key, group);
    });
  }
  const shared = new Map<CarriedOpsJson, Map<string, number>>();
  [...groups.values()].forEach(({ seed, owner, value, members }, g) => {
    const generatedLine = generated.get(value)![members[0].at];
    const records: { args: string; value?: CarriedOpsJson }[] = [];
    let replacedAt = -1;
    for (const member of members) {
      const args = plan.args.get(member.value)![member.at];
      if (args === undefined) replacedAt = records.length;
      else records.push({ args, value: member.value });
    }
    if (generatedLine && replacedAt >= 0) records.splice(replacedAt, 0, { args: propArgs(ctx.lines[generatedLine.line]) });
    const update = isMemberwise(value) ? plan.updates.get(seed) : undefined;
    if (records.length === 0 && update === undefined) return;
    const line = (args: string, k: number, record?: CarriedOpsJson) => {
      if (!record) return addLine(ctx, `_carried_json_${g}_${k}`, `IFCPROPERTYSINGLEVALUE(${args})`);
      let ids = shared.get(record);
      if (!ids) shared.set(record, ids = new Map());
      let id = ids.get(args);
      if (id === undefined) ids.set(args, id = addLine(ctx, `_carried_json_${g}_${k}`, `IFCPROPERTYSINGLEVALUE(${args})`));
      return id;
    };
    const updateIds = update === undefined ? [] : [addLine(ctx, `_carried_json_update_${g}`, `IFCPROPERTYSINGLEVALUE(${update})`)];
    if (generatedLine && records.length > 0) {
      const text = ctx.lines[generatedLine.line];
      ctx.lines[generatedLine.line] = `${text.slice(0, text.indexOf('(') + 1)}${records[0].args});`;
      const ids = [...records.slice(1).map((record, k) => line(record.args, k + 1, record.value)), ...updateIds];
      const pset = (psetsOf.get(owner) ?? []).map(setId => psets.get(setId))
        .find(entry => entry?.name === value.pset && entry.props.includes(generatedLine.id));
      if (pset && ids.length > 0) placeIn(pset, pset.props.indexOf(generatedLine.id) + 1, ids);
      return;
    }
    const ids = [...records.map((record, k) => line(record.args, k, record.value)), ...updateIds];
    const named = (psetsOf.get(owner) ?? []).map(id => [id, psets.get(id)] as const)
      .filter((entry): entry is readonly [number, { line: number; name: string; props: number[] }] => entry[1]?.name === value.pset);
    if (named.length > 0) {
      const [, pset] = named[0];
      const next = pset.props.findIndex(prop => value.followedBy.includes(lookup.props.get(prop)?.name ?? ''));
      placeIn(pset, next < 0 ? pset.props.length : next, ids);
      return;
    }
    const setId = addLine(ctx, `_carried_pset_${g}`,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, `carried_pset_${seed}_${value.pset}`))},#${ownerHistId},${ifcStr(value.pset)},$,(${ids.map(id => `#${id}`).join(',')}))`);
    addLine(ctx, `_carried_rel_${g}`,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, `carried_rel_${seed}_${value.pset}`))},#${ownerHistId},$,$,(#${owner}),#${setId})`);
    psets.set(setId, { line: ctx.lines.length - 2, name: value.pset, props: ids });
    psetsOf.set(owner, [...(psetsOf.get(owner) ?? []), setId]);
  });
}

function writeTaskTypeMeta(
  ctx: WriteContext, tasks: Task[], customTaskTypes: CustomTaskType[], ownerHistId: number,
): void {
  if (!tasks.some(t => t.customTaskTypeId)) return;
  const definitions = savedCustomTaskTypes(tasks, customTaskTypes);
  const taskTypeIds: Record<string, string> = {};
  for (const task of tasks) if (task.customTaskTypeId) taskTypeIds[objectGuid(ctx, 'task', task.id)] = task.customTaskTypeId;
  const value = JSON.stringify({ definitions, taskTypeIds });
  const propId = addLine(ctx, '_ps_tasktypes_json',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.TaskTypes.TaskTypes)},$,IFCTEXT(${ifcStr(asciiJson(value))}),$)`);
  const setId = addLine(ctx, OWNER_PSET_KEYS.TaskTypes.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.TaskTypes.guid))},#${ownerHistId},${ifcStr(PSET.TaskTypes)},$,(#${propId}))`);
  addLine(ctx, OWNER_PSET_KEYS.TaskTypes.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_tasktypes'))},#${ownerHistId},$,$,(#${ctx.idMap.get('_project')}),#${setId})`);
}

function ifcTypedValue(type: CustomFieldType, value: CustomFieldValue): string {
  switch (type) {
    case 'text': return `IFCTEXT(${ifcRequiredStr(String(value))})`;
    case 'number': return ifcTypedReal('IFCREAL', Number(value));
    case 'integer': return `IFCINTEGER(${Math.round(Number(value))})`;
    case 'cost': return ifcTypedReal('IFCMONETARYMEASURE', Number(value));
    case 'date': return ifcDateValue(String(value));
    case 'boolean': return `IFCBOOLEAN(${value ? '.T.' : '.F.'})`;
    default: {
      const _exhaustive: never = type;
      throw new Error(`Onbekend custom-field-type: ${String(_exhaustive)}`);
    }
  }
}

interface WrittenStructure {
  readonly fields: readonly CustomFieldDef[];
  readonly codes: readonly ActivityCodeType[];
}

function retainedPropertyNames(entries: readonly UnreadableOpsJson[] | undefined) {
  let value: CarriedOpsJson | undefined;
  for (const entry of entries ?? []) {
    for (const v of entry.values) if (!v.superseded && isNameRecord(v) && v.owners.some(seed => seed.startsWith('proj:'))) value = v;
  }
  if (!value) return undefined;
  const { record, span } = carriedRecord(value);
  return parseWrittenNamesRecord(span && stepText(record.slice(span.start - 1, span.end + 1))) ?? {};
}

function namedDefinitions<T extends { id: string; name: string }>(defs: T[], recorded: Readonly<Record<string, string>> | undefined): T[] {
  if (!recorded) return defs;
  const names = recordedWrittenNames(defs, recorded);
  return defs.map((def, i) => ({ ...def, name: names[i] ?? def.name }));
}

function writeStructure(ctx: WriteContext, input: WriteIFCInput, tasks: Task[], ownerHistId: number): WrittenStructure {
  const { project, activityCodeTypes = [], customFieldDefs = [] } = input;
  const projRef = ref(ctx, '_project');
  const relDefines = (key: string, objRef: string, setId: number) =>
    addLine(ctx, key,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, key))},#${ownerHistId},$,$,(${objRef}),#${setId})`);

  const projSettingProps: number[] = [];
  projSettingProps.push(addLine(ctx, '_ps_projectid',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.InternalProjectId)},$,IFCTEXT(${ifcStr(project.id)}),$)`));
  if (project.wbsAutoNumber !== undefined) {
    projSettingProps.push(addLine(ctx, '_ps_wbsauto',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.wbsAutoNumber)},$,IFCBOOLEAN(${project.wbsAutoNumber ? '.T.' : '.F.'}),$)`));
  }
  if (project.defaultTaskDurationUnit) {
    projSettingProps.push(addLine(ctx, '_ps_defaultdurationunit',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.DefaultTaskDurationUnit)},$,IFCLABEL(${ifcStr(project.defaultTaskDurationUnit)}),$)`));
  }
  if (project.defaultWorkRule) {
    projSettingProps.push(addLine(ctx, '_ps_defaultworkrule',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.DefaultWorkRule)},$,IFCLABEL(${ifcStr(project.defaultWorkRule)}),$)`));
  }
  if (project.statusDate) {
    projSettingProps.push(addLine(ctx, '_ps_statusdate',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.StatusDate)},$,${ifcDateValue(project.statusDate)},$)`));
  }
  if (project.progressMode && project.progressMode !== 'RETAINED_LOGIC') {
    projSettingProps.push(addLine(ctx, '_ps_progressmode',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.ProgressMode)},$,IFCLABEL(${ifcStr(project.progressMode)}),$)`));
  }
  const contractDateProp = (key: string, name: string, value: string): number =>
    addLine(ctx, key,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(name)},$,${value ? ifcDateValue(value) : '$'},$)`);
  projSettingProps.push(contractDateProp('_ps_projstart', PROP.ProjectSettings.ProjectStartDate, project.startDate));
  projSettingProps.push(contractDateProp('_ps_projend', PROP.ProjectSettings.ProjectEndDate, project.endDate));

  if (project.createdAt) {
    projSettingProps.push(addLine(ctx, '_ps_createdat',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.CreatedAt)},$,IFCTEXT(${ifcStr(project.createdAt)}),$)`));
  }
  if (project.modifiedAt) {
    projSettingProps.push(addLine(ctx, '_ps_modifiedat',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.ModifiedAt)},$,IFCTEXT(${ifcStr(project.modifiedAt)}),$)`));
  }
  if (project.companyId) {
    projSettingProps.push(addLine(ctx, '_ps_companyid',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.CompanyId)},$,IFCTEXT(${ifcStr(project.companyId)}),$)`));
  }
  if (project.companyName) {
    projSettingProps.push(addLine(ctx, '_ps_companyname',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.CompanyName)},$,IFCTEXT(${ifcStr(project.companyName)}),$)`));
  }
  const schemaQuestion = ifcSchemaQuestionFor(project);
  projSettingProps.push(schemaQuestion
    ? addLine(ctx, '_ps_ifcschemaunconfirmed',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.IfcSchemaUnconfirmed)},$,IFCLABEL(${ifcStr(schemaQuestion.fileSchema)}),$)`)
    : addLine(ctx, '_ps_ifcschemaconfirmed',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.IfcSchemaConfirmed)},$,IFCBOOLEAN(.T.),$)`));
  if (project.p6ProjectCode) {
    projSettingProps.push(addLine(ctx, '_ps_p6projectcode',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.P6ProjectCode)},$,IFCTEXT(${ifcStr(project.p6ProjectCode)}),$)`));
  }
  if (project.dependentProjectsFolder) {
    projSettingProps.push(addLine(ctx, '_ps_dependentfolder',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.DependentProjectsFolder)},$,IFCTEXT(${ifcStr(project.dependentProjectsFolder)}),$)`));
  }
  if (ctx.merge?.projectSourceId !== undefined || ctx.merge?.projectPartyInSettings) {
    const projectData: [string, string, string][] = [
      ...(ctx.merge?.projectSourceId !== undefined ? [
        ['_ps_projectname', PROP.ProjectSettings.ProjectName, project.name],
        ['_ps_projectdescription', PROP.ProjectSettings.ProjectDescription, project.description],
      ] as [string, string, string][] : []),
      ['_ps_author', PROP.ProjectSettings.Author, project.author],
      ['_ps_organization', PROP.ProjectSettings.Organization, project.company],
    ];
    for (const [key, name, value] of projectData) {
      projSettingProps.push(addLine(ctx, key,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(name)},$,${value ? `IFCTEXT(${ifcStr(value)})` : '$'},$)`));
    }
    const cleared = ctx.merge.contactCleared;
    if (cleared !== undefined && (cleared !== true || !normalizeContact(project.contact))) {
      const marker = cleared === null ? '$' : cleared ? 'IFCBOOLEAN(.T.)' : 'IFCBOOLEAN(.F.)';
      projSettingProps.push(addLine(ctx, '_ps_contactcleared',
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.ContactCleared)},$,${marker},$)`));
    }
    projSettingProps.push(addLine(ctx, '_ps_projectdatainsettings',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.ProjectDataInSettings)},$,IFCBOOLEAN(.T.),$)`));
  }
  if (project.logo) {
    projSettingProps.push(addLine(ctx, '_ps_logoformat',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.LogoFormat)},$,IFCLABEL(${ifcStr(project.logo.mime)}),$)`));
    projSettingProps.push(addLine(ctx, '_ps_logodata',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.LogoData)},$,IFCTEXT(${ifcStr(project.logo.data)}),$)`));
  }
  if (project.anchorsFromOpenDocuments) {
    projSettingProps.push(addLine(ctx, '_ps_anchorsfromopen',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.AnchorsFromOpenDocuments)},$,IFCBOOLEAN(.T.),$)`));
  }
  if (project.showContractWeeks !== undefined) {
    projSettingProps.push(addLine(ctx, '_ps_showcontractweeks',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ProjectSettings.ShowContractWeeks)},$,IFCBOOLEAN(${project.showContractWeeks ? '.T.' : '.F.'}),$)`));
  }
  if (project.contractStartDate) {
    projSettingProps.push(contractDateProp('_ps_contractstart', PROP.ProjectSettings.ContractStartDate, project.contractStartDate));
  }
  if (projSettingProps.length > 0) {
    const setId = addLine(ctx, OWNER_PSET_KEYS.ProjectSettings.pset,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.ProjectSettings.guid))},#${ownerHistId},${ifcStr(PSET.ProjectSettings)},$,(${projSettingProps.map(i => `#${i}`).join(',')}))`);
    relDefines(OWNER_PSET_KEYS.ProjectSettings.rel, projRef, setId);
  }

  const metaArgs = structureMetaArgs(activityCodeTypes, customFieldDefs);
  if (metaArgs === null) return { fields: [], codes: [] };

  const retained = retainedPropertyNames(input.ifcUnreadableJson);
  const fields = namedDefinitions(customFieldDefs, retained?.customFieldDefs);
  const codes = namedDefinitions(activityCodeTypes, retained?.activityCodeTypes);
  const fieldNames = customFieldWrittenNames(fields, tasks, ctx.merge?.keptStructureMembers);
  const codeNames = activityCodeWrittenNames(codes, ctx.merge?.keptStructureMembers);
  const metaPropId = addLine(ctx, '_ps_structmeta', `IFCPROPERTYSINGLEVALUE(${metaArgs})`);
  const record = (fieldNames || codeNames) && writtenNamesRecord({
    customFieldDefs: fieldNames && { defs: fields, names: fieldNames },
    activityCodeTypes: codeNames && { defs: codes, names: codeNames },
  });
  if (retained && record) throw new IfcCarriedJsonConflictError(PSET.StructureMeta, PROP.StructureMeta.propertyNames);
  const namesRef = record ? `,#${addLine(ctx, '_ps_structnames',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.StructureMeta.propertyNames)},$,IFCTEXT(${ifcStr(asciiJson(JSON.stringify(record)))}),$)`)}` : '';
  const metaSetId = addLine(ctx, OWNER_PSET_KEYS.StructureMeta.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.StructureMeta.guid))},#${ownerHistId},${ifcStr(PSET.StructureMeta)},$,(#${metaPropId}${namesRef}))`);
  relDefines(OWNER_PSET_KEYS.StructureMeta.rel, projRef, metaSetId);

  const templateIds: number[] = [];
  const writtenDefs = fieldNames ? fields.map((def, i) => ({ ...def, name: fieldNames[i] })) : fields;
  if (writtenDefs.length > 0) {
    const fieldTmplRefs = writtenDefs.map(def => {
      const id = addLine(ctx, `_cft_${def.id}`,
        `IFCSIMPLEPROPERTYTEMPLATE(${ifcStr(guidOf(ctx, 'cft_' + def.id))},#${ownerHistId},${ifcStr(def.name)},$,.P_SINGLEVALUE.,${ifcStr(FIELD_MEASURE[def.type])},$,$,$,$,$,$)`);
      return `#${id}`;
    });
    templateIds.push(addLine(ctx, '_psett_fields',
      `IFCPROPERTYSETTEMPLATE(${ifcStr(guidOf(ctx, 'psett_fields'))},#${ownerHistId},${ifcStr(PSET.CustomFields)},$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(${fieldTmplRefs.join(',')}))`));
  }
  const writtenTypes = codeNames ? codes.map((type, i) => ({ ...type, name: codeNames[i] })) : codes;
  if (writtenTypes.length > 0) {
    const codeTmplRefs = writtenTypes.map(t => {
      const labels = t.values.map(v => `IFCLABEL(${ifcRequiredStr(v.code)})`).join(',');
      const enumRef = t.values.length > 0
        ? `#${addLine(ctx, `_acte_${t.id}`, `IFCPROPERTYENUMERATION(${ifcRequiredStr(t.name)},(${labels}),$)`)}`
        : '$';
      const id = addLine(ctx, `_actt_${t.id}`,
        `IFCSIMPLEPROPERTYTEMPLATE(${ifcStr(guidOf(ctx, 'actt_' + t.id))},#${ownerHistId},${ifcStr(t.name)},$,.P_ENUMERATEDVALUE.,$,$,${enumRef},$,$,$,$)`);
      return `#${id}`;
    });
    templateIds.push(addLine(ctx, '_psett_codes',
      `IFCPROPERTYSETTEMPLATE(${ifcStr(guidOf(ctx, 'psett_codes'))},#${ownerHistId},${ifcStr(PSET.ActivityCodes)},$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(${codeTmplRefs.join(',')}))`));
  }
  if (templateIds.length > 0) {
    addLine(ctx, '_decl_templates',
      `IFCRELDECLARES(${ifcStr(guidOf(ctx, 'decl_templates'))},#${ownerHistId},$,$,${projRef},(${templateIds.map(i => `#${i}`).join(',')}))`);
  }

  const typeById = new Map(writtenTypes.map(t => [t.id, t]));
  const defById = new Map(writtenDefs.map(d => [d.id, d]));
  for (const task of tasks) {
    const fieldEntries = Object.entries(task.customFields ?? {}).filter(([defId]) => defById.has(defId));
    if (fieldEntries.length > 0) {
      const propRefs = fieldEntries.map(([defId, value]) => {
        const def = defById.get(defId)!;
        const id = addLine(ctx, `_cfv_${task.id}_${defId}`,
          `IFCPROPERTYSINGLEVALUE(${ifcRequiredStr(def.name)},$,${ifcTypedValue(def.type, value)},$)`);
        return `#${id}`;
      });
      const setId = addLine(ctx, `_pset_cf_${task.id}`,
        `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_cf_' + task.id))},#${ownerHistId},${ifcStr(PSET.CustomFields)},$,(${propRefs.join(',')}))`);
      relDefines(`_rel_cf_${task.id}`, ref(ctx, `task_${task.id}`), setId);
    }

    const codeEntries = Object.entries(task.activityCodes ?? {}).filter(([typeId, valueId]) => {
      const t = typeById.get(typeId);
      return !!t && t.values.some(v => v.id === valueId);
    });
    if (codeEntries.length > 0) {
      const propRefs = codeEntries.flatMap(([typeId, valueId]) => {
        const t = typeById.get(typeId)!;
        const v = t.values.find(x => x.id === valueId)!;
        const id = addLine(ctx, `_acv_${task.id}_${typeId}`,
          `IFCPROPERTYENUMERATEDVALUE(${ifcRequiredStr(t.name)},$,(IFCLABEL(${ifcRequiredStr(v.code)})),$)`);
        const refs = [`#${id}`];
        if (t.values.some(x => x.id !== v.id && x.code === v.code)) {
          refs.push(`#${addLine(ctx, `_acid_${task.id}_${typeId}`,
            `IFCPROPERTYSINGLEVALUE(${ifcRequiredStr(t.name + ACTIVITY_CODE_ID_SUFFIX)},$,IFCTEXT(${ifcStr(v.id)}),$)`)}`);
        }
        return refs;
      });
      const setId = addLine(ctx, `_pset_ac_${task.id}`,
        `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_ac_' + task.id))},#${ownerHistId},${ifcStr(PSET.ActivityCodes)},$,(${propRefs.join(',')}))`);
      relDefines(`_rel_ac_${task.id}`, ref(ctx, `task_${task.id}`), setId);
    }
  }
  return { fields: writtenDefs, codes: writtenTypes };
}

function writeLibraryPool(
  ctx: WriteContext,
  ownerHistId: number,
  pool: import('@/types/library').CompanyPool | undefined,
): void {
  const poolArgs = libraryPoolArgs(pool);
  if (poolArgs === null) return;
  const projRef = ref(ctx, '_project');
  const propId = addLine(ctx, '_ps_library', `IFCPROPERTYSINGLEVALUE(${poolArgs})`);
  const setId = addLine(ctx, OWNER_PSET_KEYS.Library.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.Library.guid))},#${ownerHistId},${ifcStr(PSET.Library)},$,(#${propId}))`);
  addLine(ctx, OWNER_PSET_KEYS.Library.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_library'))},#${ownerHistId},$,$,(${projRef}),#${setId})`);
}

function emitPerTaskPsets(
  ctx: WriteContext, tasks: Task[], ownerHistId: number, taskRecords: ReadonlyMap<string, PerTaskWriteOptions>,
  taskProperties?: Map<string, Map<string, readonly IfcTaskPropertyRecord[]>>,
): void {
  for (const desc of PER_TASK_PSETS) {
    for (const task of tasks) {
      const kept = ctx.merge?.reuseTaskRows?.properties.get(task.id);
      if (kept) {
        const members = kept.get(desc.name);
        if (members) {
          for (let i = 0; i < members.length; i++) addKeptTaskRow(ctx, `_prop_${desc.name}_${task.id}_${i}`);
          addKeptTaskRow(ctx, `_pset_${desc.name}_${task.id}`);
          addKeptTaskRow(ctx, `_rel_${desc.name}_${task.id}`);
        }
        continue;
      }
      const specs = desc.write(task, {
        atDayEnd: ctx.milestonesAtDayEnd?.has(task.id) === true,
        ...taskRecords.get(task.id),
      });
      if (!specs || specs.length === 0) continue;
      const records: IfcTaskPropertyRecord[] | undefined = taskProperties ? [] : undefined;
      const propRefs = specs.map((s, i) => {
        const id = addLine(ctx, `_prop_${desc.name}_${task.id}_${i}`, ifcTaskPropertyRow(s.name, s.value));
        records?.push({ id, name: s.name, value: s.value });
        return `#${id}`;
      });
      if (records && taskProperties) {
        let groups = taskProperties.get(task.id);
        if (!groups) taskProperties.set(task.id, groups = new Map());
        groups.set(desc.name, records);
      }
      const setId = addLine(ctx, `_pset_${desc.name}_${task.id}`,
        `IFCPROPERTYSET(${ifcStr(guidOf(ctx, desc.psetSeed + task.id))},#${ownerHistId},${ifcStr(desc.name)},$,(${propRefs.join(',')}))`);
      addLine(ctx, `_rel_${desc.name}_${task.id}`,
        `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, desc.relSeed + task.id))},#${ownerHistId},$,$,(${ref(ctx, `task_${task.id}`)}),#${setId})`);
    }
  }
}

function writeBaselineMeta(
  ctx: WriteContext,
  workSchedId: number,
  baselines: Baseline[],
  activeBaselineId: string | null,
  comparedBaselineIds: readonly (string | null)[] | undefined,
  ownerHistId: number,
  tasks: readonly Task[],
): void {
  if (baselines.length === 0) return;
  const json = JSON.stringify(baselines);
  const props: number[] = [];
  props.push(addLine(ctx, '_ps_baselines_json',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.Baselines)},$,IFCTEXT(${ifcStr(asciiJson(json))}),$)`));
  const raw = ctx.merge?.rawOrphanTaskGuids;
  const liveTaskIds = raw && new Set(tasks.map(task => task.id));
  const baselineTaskGuids: Record<string, unknown> = Object.create(null);
  for (const b of baselines) {
    for (const bt of b.tasks ?? []) {
      const id = bt.taskId;
      if (!id) continue;
      const rawOrphan = raw && Object.prototype.hasOwnProperty.call(raw, id) ? raw[id] : undefined;
      baselineTaskGuids[id] = rawOrphan !== undefined && !liveTaskIds?.has(id) && !ctx.preservedGuids.has(ifcObjectSeed('task', id))
        ? rawOrphan : objectGuid(ctx, 'task', id);
    }
  }
  if (Object.keys(baselineTaskGuids).length > 0) {
    props.push(addLine(ctx, '_ps_baselines_guids',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.TaskGuids)},$,IFCTEXT(${ifcJson(baselineTaskGuids)}),$)`));
  }
  if (activeBaselineId) {
    props.push(addLine(ctx, '_ps_baselines_active',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.ActiveBaselineId)},$,IFCTEXT(${ifcStr(activeBaselineId)}),$)`));
  }
  if (comparedBaselineIds?.some(id => !!id)) {
    props.push(addLine(ctx, '_ps_baselines_compared',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.ComparedBaselineIds)},$,IFCTEXT(${ifcJson([comparedBaselineIds[0] ?? null, comparedBaselineIds[1] ?? null])}),$)`));
  }
  const setId = addLine(ctx, OWNER_PSET_KEYS.Baselines.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.Baselines.guid))},#${ownerHistId},${ifcStr(PSET.Baselines)},$,(${props.map(i => `#${i}`).join(',')}))`);
  addLine(ctx, OWNER_PSET_KEYS.Baselines.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_baselines'))},#${ownerHistId},$,$,(#${workSchedId}),#${setId})`);
}

function writeSchedulingOptionsMeta(
  ctx: WriteContext,
  workSchedId: number,
  options: SchedulingOptions | undefined,
  ownerHistId: number,
): void {
  if (!options || Object.keys(options).length === 0) return;
  const json = JSON.stringify(options);
  const propId = addLine(ctx, '_ps_schedopts',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.SchedulingOptions.SchedulingOptions)},$,IFCTEXT(${ifcStr(asciiJson(json))}),$)`);
  const setId = addLine(ctx, OWNER_PSET_KEYS.SchedulingOptions.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.SchedulingOptions.guid))},#${ownerHistId},${ifcStr(PSET.SchedulingOptions)},$,(#${propId}))`);
  addLine(ctx, OWNER_PSET_KEYS.SchedulingOptions.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_schedopts'))},#${ownerHistId},$,$,(#${workSchedId}),#${setId})`);
}

export function writeSchedulingProfileMeta(
  ctx: WriteContext,
  workSchedId: number,
  profile: SchedulingProfile | undefined,
  ownerHistId: number,
): void {
  if (!carriesProfile(profile)) return;
  const json = JSON.stringify(schedulingProfileToJson(profile));
  const propId = addLine(ctx, '_ps_schedprofile',
    `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.SchedulingProfile.SchedulingProfile)},$,IFCTEXT(${ifcStr(asciiJson(json))}),$)`);
  const setId = addLine(ctx, OWNER_PSET_KEYS.SchedulingProfile.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.SchedulingProfile.guid))},#${ownerHistId},${ifcStr(PSET.SchedulingProfile)},$,(#${propId}))`);
  addLine(ctx, OWNER_PSET_KEYS.SchedulingProfile.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_schedprofile'))},#${ownerHistId},$,$,(#${workSchedId}),#${setId})`);
}

function writeImportProvenanceMeta(
  ctx: WriteContext,
  workSchedId: number,
  importPristine: boolean,
  sourceFormat: RecordedSourceFormat | undefined,
  ownerHistId: number,
): void {
  if (!importPristine && !sourceFormat) return;
  const propIds: number[] = [];
  if (importPristine) {
    propIds.push(addLine(ctx, '_ps_importprov',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ImportProvenance.UnchangedSinceImport)},$,IFCBOOLEAN(.T.),$)`));
  }
  if (sourceFormat) {
    propIds.push(addLine(ctx, '_ps_importprov_source',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.ImportProvenance.SourceFormat)},$,IFCLABEL(${ifcStr(sourceFormat)}),$)`));
  }
  const setId = addLine(ctx, OWNER_PSET_KEYS.ImportProvenance.pset,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, OWNER_PSET_KEYS.ImportProvenance.guid))},#${ownerHistId},${ifcStr(PSET.ImportProvenance)},$,(${propIds.map(id => `#${id}`).join(',')}))`);
  addLine(ctx, OWNER_PSET_KEYS.ImportProvenance.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_importprov'))},#${ownerHistId},$,$,(#${workSchedId}),#${setId})`);
}

interface WriteCalendarResult {
  calStepId: number;
  workingExceptionStepIds: number[];
  readerScalarHours: { start: number; end: number } | undefined;
  materializedScalarBands: boolean;
  scalarPeriodReadsAsHour: boolean;
  perDayWeek: boolean;
  readerHourCalendarHoursPerDay: number | undefined;
}

interface WeekBandGroup {
  days: number[];
  bands: ReadonlyArray<{ start: number; end: number }>;
}

const ISO_DAY_LABEL: Record<number, string> = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' };

function weekBandGroups(workDays: readonly number[], workTime: WorkTimeBands, cal: WorkCalendar): WeekBandGroup[] {
  const ownBands = (day: number) => (day >= 1 && day <= 7 ? workTime.byWeekday[day as 1] : undefined) ?? [];
  const firstDayBands = workDays.length > 0 ? ownBands(workDays[0]) : [];
  const groups: WeekBandGroup[] = [];
  const byKey = new Map<string, WeekBandGroup>();
  for (const day of workDays) {
    const own = ownBands(day);
    const bands = own.length > 0 ? own : firstDayBands;
    const key = [...bands].sort((a, b) => a.start - b.start || a.end - b.end)
      .map((b, i) => `${b.start}-${b.end}:${JSON.stringify(cal.ifcTimePeriods?.filter(p => p.binding === `week:${day}:${i}`).map(p => [p.startText, p.endText]))}`).join(',');
    let group = byKey.get(key);
    if (!group) {
      group = { days: [], bands };
      byKey.set(key, group);
      groups.push(group);
    }
    group.days.push(day);
  }
  return groups;
}

const weekRowLabel = (days: readonly number[]) => `Standard work week (${days.map(d => ISO_DAY_LABEL[d] ?? String(d)).join(', ')})`;

function calendarClock(minutes: number, endOfDay = false): string {
  const text = minutesToClock(minutes, endOfDay);
  const parsed = parseIfcClock(text);
  const normalized = minutes % 1440 < 0 ? minutes % 1440 + 1440 : minutes % 1440;
  if (!Number.isFinite(normalized)) throw new IfcCalendarTimePrecisionError(minutes);
  if (parsed && normalized === parsed.minutes % 1440) return text;
  const whole = Math.floor(normalized);
  let seconds = String((normalized - whole) * 60);
  if (seconds.includes('e')) {
    const [coefficient, exponent] = seconds.split('e');
    const digits = coefficient.replace('.', '');
    const point = (coefficient.indexOf('.') < 0 ? coefficient.length : coefficient.indexOf('.')) + Number(exponent);
    seconds = point <= 0 ? `0.${'0'.repeat(-point)}${digits}`
      : point >= digits.length ? digits + '0'.repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  const [ss, fraction] = seconds.split('.');
  const exact = `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}:${ss.padStart(2, '0')}${fraction ? `.${fraction}` : ''}`;
  if (parseIfcClock(exact)?.minutes !== normalized) {
    throw new IfcCalendarTimePrecisionError(minutes);
  }
  return exact;
}

function calendarPeriodClocks(cal: WorkCalendar, band: { start: number; end: number }, binding: string, scalarSides: readonly ('start' | 'end')[] = []): [string, string] {
  const source = cal.ifcTimePeriods?.find(p => p.binding === binding);
  const scalarSource = cal.ifcTimePeriods?.find(p => p.binding === 'scalar');
  const SOURCE_PERIOD_TOLERANCE_MINUTES = 1e-9;
  const clock = (side: 'start' | 'end'): string => {
    const original = scalarSides.includes(side) ? scalarSource ?? source : source;
    const text = original?.[side === 'start' ? 'startText' : 'endText'];
    if (original && text) {
      const unchanged = scalarSides.includes(side) && scalarSource !== undefined
        ? original[side === 'start' ? 'scalarStart' : 'scalarEnd'] === cal[side === 'start' ? 'workStartHour' : 'workEndHour']
        : original[side] === band[side];
      const samePeriod = original.scalarStart !== undefined && original.scalarEnd !== undefined
        && band.start === original.scalarStart * 60 && band.end === original.scalarEnd * 60;
      if (unchanged) {
        if (side === 'start' || samePeriod) return text;
        const start = parseIfcClock(writtenStart)?.minutes ?? clockToMinutes(writtenStart);
        const end = parseIfcClock(text)?.minutes ?? clockToMinutes(text);
        if (start !== null && end !== null) {
          const period = canonicalizeBands({ 1: [{ start, end }] }).bands.byWeekday[1][0];
          if (Math.abs((period.end - period.start) - (band.end - band.start)) <= SOURCE_PERIOD_TOLERANCE_MINUTES) return text;
        }
      }
      if (parseIfcClock(text)?.zoned ?? true) throw new IfcCalendarTimePrecisionError(band[side]);
    }
    return calendarClock(band[side], side === 'end');
  };
  const writtenStart = clock('start');
  const writtenEnd = clock('end');
  if (cal.boundedWorkingTimes?.length) {
    if (!parseIfcClock(writtenStart, true)) throw new IfcCalendarTimePrecisionError(band.start);
    if (!parseIfcClock(writtenEnd, true)) throw new IfcCalendarTimePrecisionError(band.end);
  }
  return [writtenStart, writtenEnd];
}

function writeCalendar(
  ctx: WriteContext,
  cal: WorkCalendar,
  ownerHistId: number,
  key: string = '_calendar',
  includeEffectiveScalarBands = false,
): WriteCalendarResult {
  const invalidBoundedClock = invalidBoundedIfcClock(cal);
  if (invalidBoundedClock) throw new IfcCalendarTimePrecisionError(invalidBoundedClock.start);
  const originalLayout = cal.ifcTimePeriods?.[0]?.layout;
  if (originalLayout !== undefined && !matchesIfcCalendarBaseBandLayout(cal)) {
    const protectedSource = cal.ifcTimePeriods?.find(p => !p.binding.startsWith('bounded:') && [p.startText, p.endText].some((text, side) => {
      if (!text) return false;
      const clock = parseIfcClock(text);
      if (!clock || clock.zoned) return true;
      if (clock.twelveHour || clock.legacyBand || /[.e]/i.test(text.split(':')[0])) return false;
      return clock.preserve && calendarClock(clock.minutes, side === 1) !== text;
    }));
    if (protectedSource) throw new IfcCalendarTimePrecisionError(protectedSource.start);
  }
  let firstPeriod: [string, string] | undefined;
  let multiplePeriods = false;
  let perDayWeek = false;
  let scalarPeriodReadsAsHour = false;
  const bounded = cal.boundedWorkingTimes ?? [];
  const workTime = cal.workTime ?? (includeEffectiveScalarBands || bounded.length > 0 ? effectiveWorkTimeBands(cal) : undefined);
  const groups = workTime ? weekBandGroups(cal.workDays, workTime, cal) : [];
  const omitEmptyBaseWeek = bounded.length > 0 && workTime !== undefined && groups.every(group => group.bands.length === 0);
  const workTimeIds: number[] = [];
  const clocks = (band: { start: number; end: number }, day: number, i: number, count: number) => calendarPeriodClocks(cal, band, !cal.workTime && cal.ifcTimePeriods?.some(p => p.binding === 'scalar') ? 'scalar-derived' : `week:${day}:${i}`, !cal.workTime ? [
    ...(i === 0 && band.start === cal.workStartHour * 60 ? ['start' as const] : []),
    ...(i === count - 1 && band.end === cal.workEndHour * 60 ? ['end' as const] : []),
  ] : []);
  const writePeriod = (values: [string, string], periodKey: string) => {
    const [start, end] = values;
    return addLine(ctx, periodKey, `IFCTIMEPERIOD(${ifcStr(start)},${ifcStr(end)})`);
  };
  const writeWeek = (days: readonly number[], bands: WeekBandGroup['bands'], label: string): number => {
    const ids = bands.map((b, i) => writePeriod(clocks(b, days[0], i, bands.length), '_timeperiod'));
    if (!firstPeriod && bands[0]) {
      firstPeriod = clocks(bands[0], days[0], 0, bands.length);
      multiplePeriods = bands.length > 1;
    }
    const recurrenceId = addLine(ctx, '_recurrence',
      `IFCRECURRENCEPATTERN(.WEEKLY.,$,(${days.join(',')}),$,$,$,$,(${ids.map((i) => `#${i}`).join(',')}))`);
    return addLine(ctx, '_worktime', `IFCWORKTIME(${ifcStr(label)},.PREDICTED.,$,#${recurrenceId},$,$)`);
  };
  const writeSourceRows = (rows: readonly SourceWeekRow[]): number[] => {
    const periodIds = new Map<number, number>(), patternIds = new Map<number, number>();
    const once = (written: Map<number, number>, source: number, write: () => number): number => {
      const known = written.get(source);
      if (known !== undefined) return known;
      const id = write();
      written.set(source, id);
      return id;
    };
    return rows.map(({ pattern, days, periods }) => {
      const dayBands = workTime?.byWeekday[days[0] as 1] ?? [];
      const recurrenceId = once(patternIds, pattern, () => {
        const ids = periods.map(period => once(periodIds, period.id, () => {
          const at = dayBands.findIndex(band => band.start === period.start && band.end === period.end);
          return writePeriod(calendarPeriodClocks(cal, period, `week:${days[0]}:${at}`), '_timeperiod');
        }));
        return addLine(ctx, '_recurrence',
          `IFCRECURRENCEPATTERN(.WEEKLY.,$,(${days.join(',')}),$,$,$,$,(${ids.map(id => `#${id}`).join(',')}))`);
      });
      return addLine(ctx, '_worktime', `IFCWORKTIME(${ifcStr(weekRowLabel(days))},.PREDICTED.,$,#${recurrenceId},$,$)`);
    });
  };
  const sourceRows = ctx.merge?.sourceWeekRows?.get(cal.id);
  if (sourceRows) {
    perDayWeek = true;
    workTimeIds.push(...writeSourceRows(sourceRows));
  } else if (groups.length > 1) {
    const written = groups.filter((g) => g.bands.length > 0);
    perDayWeek = written.length > 1;
    for (const group of written) {
      workTimeIds.push(writeWeek(group.days, group.bands, weekRowLabel(group.days)));
    }
  } else if (cal.workDays.length > 0 && !omitEmptyBaseWeek) {
    const dayNums = cal.workDays.join(',');
    let timePeriodRefs: string;
    if (workTime) {
      const firstDay = cal.workDays[0] as 1 | 2 | 3 | 4 | 5 | 6 | 7 | undefined;
      const bands = (firstDay && workTime.byWeekday[firstDay]) || [];
      const ids = bands.map((b, i) => writePeriod(clocks(b, firstDay!, i, bands.length), '_timeperiod'));
      timePeriodRefs = ids.map((i) => `#${i}`).join(',');
      if (bands[0]) {
        firstPeriod = clocks(bands[0], firstDay!, 0, bands.length);
        multiplePeriods = bands.length > 1;
        }
    } else {
      const scalarBand = { start: cal.workStartHour * 60, end: cal.workEndHour * 60 };
      const [startTime, endTime] = calendarPeriodClocks(cal, scalarBand, 'scalar', ['start', 'end']);
      const timePeriodId = writePeriod([startTime, endTime], '_timeperiod');
      timePeriodRefs = `#${timePeriodId}`;
      firstPeriod = [startTime, endTime];
      const s = periodMinutes(startTime);
      const e = periodMinutes(endTime);
      scalarPeriodReadsAsHour = parseIfcClock(startTime)?.legacyBand === true
        || parseIfcClock(endTime)?.legacyBand === true
        || (s != null && e != null && canonicalizeBands({ 1: [{ start: s, end: e }] }).deviates);
    }
    const recurrenceId = addLine(ctx, '_recurrence',
      `IFCRECURRENCEPATTERN(.WEEKLY.,$,(${dayNums}),$,$,$,$,${timePeriodRefs ? `(${timePeriodRefs})` : '$'})`);
    workTimeIds.push(addLine(ctx, '_worktime', `IFCWORKTIME('Standard work week',.PREDICTED.,$,#${recurrenceId},$,$)`));
  }

  for (const [ruleIndex, rule] of bounded.entries()) {
    let pattern = '$';
    if (rule.recurrence) {
      const ids = (rule.bands ?? []).map((band, bandIndex) =>
        writePeriod(calendarPeriodClocks(cal, band, `bounded:${ruleIndex}:${bandIndex}`), '_timeperiod'));
      const weekdays = rule.weekdays?.length ? `(${[...new Set(rule.weekdays)].join(',')})` : '$';
      const periods = ids.length > 0 ? `(${ids.map(id => `#${id}`).join(',')})` : '$';
      const id = addLine(ctx, '_recurrence', `IFCRECURRENCEPATTERN(.${rule.recurrence}.,$,${weekdays},$,$,$,$,${periods})`);
      pattern = `#${id}`;
    }
    workTimeIds.push(addLine(ctx, '_worktime',
      `IFCWORKTIME(${rule.name ? ifcStr(rule.name) : '$'},.PREDICTED.,$,${pattern},${rule.startDate ? ifcStr(rule.startDate) : '$'},${rule.endDate ? ifcStr(rule.endDate) : '$'})`));
  }

  const holidayRefs: string[] = [];
  for (const holiday of cal.holidays) {
    const hId = addLine(ctx, `_holiday_${holiday.name}`,
      `IFCWORKTIME(${ifcStr(holiday.name)},.PREDICTED.,$,$,${ifcStr(holiday.startDate)},${ifcStr(holidayEndDate(holiday))})`);
    holidayRefs.push(`#${hId}`);
  }

  const workingExceptionRefs: string[] = [];
  const workingExceptionStepIds: number[] = [];
  for (const exc of cal.workingExceptions ?? []) {
    const bandIds = (exc.bands ?? []).map((b, i) => writePeriod(calendarPeriodClocks(cal, b, `exception:${JSON.stringify([exc.startDate, exc.endDate, exc.name])}:${i}`), '_excband'));
    const bandRefs = bandIds.length > 0 ? `(${bandIds.map((i) => `#${i}`).join(',')})` : '$';
    const excRecId = addLine(ctx, '_excrecurrence', `IFCRECURRENCEPATTERN(.DAILY.,$,$,$,$,$,$,${bandRefs})`);
    const wId = addLine(ctx, `_workexc_${exc.name}`,
      `IFCWORKTIME(${ifcStr(exc.name)},.PREDICTED.,$,#${excRecId},${ifcStr(exc.startDate)},${ifcStr(exc.endDate)})`);
    workingExceptionRefs.push(`#${wId}`);
    workingExceptionStepIds.push(wId);
  }

  const allExceptionRefs = [...holidayRefs, ...workingExceptionRefs];
  const exceptStr = allExceptionRefs.length > 0 ? `(${allExceptionRefs.join(',')})` : '$';
  const workingTimesArg = workTimeIds.length > 0 ? `(${workTimeIds.map((id) => `#${id}`).join(',')})` : '$';
  const calStepId = addLine(ctx, key, `IFCWORKCALENDAR(${writeSlots(IFC_CALENDAR_SLOTS, {
    calendar: cal, ownerHistId, guidArg: ifcStr(objectGuid(ctx, 'cal', cal.id)),
    workingTimesArg, exceptionTimesArg: exceptStr,
  })})`);
  return {
    calStepId,
    workingExceptionStepIds,
    readerScalarHours: firstPeriod
      ? {
        start: multiplePeriods ? Math.floor(parseFloat(firstPeriod[0].split(':')[0])) : parseFloat(firstPeriod[0].split(':')[0]),
        end: parseFloat(firstPeriod[1].split(':')[0]),
      }
      : undefined,
    materializedScalarBands: !cal.workTime && workTime !== undefined,
    scalarPeriodReadsAsHour,
    perDayWeek,
    readerHourCalendarHoursPerDay: cal.workTime ? writtenWeekHoursPerDay(groups) : undefined,
  };
}

function writtenWeekHoursPerDay(groups: readonly WeekBandGroup[]): number {
  const byWeekday: Record<number, WeekBandGroup['bands']> = {};
  for (const group of groups) for (const day of group.days) byWeekday[day] = group.bands;
  return deriveHoursPerDay({ byWeekday } as WorkTimeBands, NaN);
}

function writeCalendarGenerationMeta(
  ctx: WriteContext,
  cal: WorkCalendar,
  ownerHistId: number,
  written: WriteCalendarResult,
): void {
  const {
    calStepId, workingExceptionStepIds, readerScalarHours, materializedScalarBands, perDayWeek,
    readerHourCalendarHoursPerDay, scalarPeriodReadsAsHour,
  } = written;
  const markScalar = materializedScalarBands || scalarPeriodReadsAsHour
    || cal.workDays.length === 0 || !!cal.boundedWorkingTimes?.length;
  const literalTimes = ctx.literalCalendarIds?.has(cal.id) === true;
  const gen = cal.generation;
  const derivedHoursPerDay = cal.workTime
    ? readerHourCalendarHoursPerDay
    : cal.workEndHour - cal.workStartHour;
  const needsHoursPerDayOverride = hoursPerDayDiffers(cal.hoursPerDay, derivedHoursPerDay);
  const hasWorkingExceptions = workingExceptionStepIds.length > 0;
  const hasP6Source = cal.p6Source === 'XER';
  const hasRejectedPenaltyDiagnostic = cal.p6NonWorkPenaltyDatesState === 'REJECTED';
  const hasSimpleBreak = !cal.workTime
    && (cal.simpleBreakStartMinute !== undefined || cal.simpleBreakDurationMinutes !== undefined);
  const isHourCalendar = cal.workTime !== undefined;
  const needsWorkStartHour = Number.isFinite(cal.workStartHour)
    && (perDayWeek || readerScalarHours?.start !== cal.workStartHour);
  const needsWorkEndHour = Number.isFinite(cal.workEndHour)
    && (perDayWeek || readerScalarHours?.end !== cal.workEndHour);
  if (!gen && !cal.libraryOrigin && !needsHoursPerDayOverride && !hasWorkingExceptions
    && !hasSimpleBreak && !isHourCalendar && !markScalar && !needsWorkStartHour && !needsWorkEndHour
    && !hasP6Source && !hasRejectedPenaltyDiagnostic && !literalTimes) return;
  const props: number[] = [];
  if (literalTimes) props.push(addLine(ctx, `_opscal_literal_${cal.id}`, `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.LiteralTimes)},$,IFCBOOLEAN(.T.),$)`));
  if (gen) {
    props.push(addLine(ctx, `_opscal_ruleset_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.RuleSetId)},$,IFCLABEL(${ifcStr(gen.ruleSetId)}),$)`));
    if (gen.region) {
      props.push(addLine(ctx, `_opscal_region_${cal.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.Region)},$,IFCLABEL(${ifcStr(gen.region)}),$)`));
    }
    if (gen.breakChoice) {
      props.push(addLine(ctx, `_opscal_break_${cal.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.BreakChoice)},$,IFCLABEL(${ifcStr(gen.breakChoice)}),$)`));
    }
    props.push(addLine(ctx, `_opscal_from_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.GeneratedFromYear)},$,IFCINTEGER(${gen.generatedFromYear}),$)`));
    props.push(addLine(ctx, `_opscal_to_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.GeneratedToYear)},$,IFCINTEGER(${gen.generatedToYear}),$)`));
  }
  const libraryOrigin = libraryOriginArgs(PROP.Calendar.LibraryOrigin, cal.libraryOrigin);
  if (libraryOrigin !== null) props.push(addLine(ctx, `_opscal_lo_${cal.id}`, `IFCPROPERTYSINGLEVALUE(${libraryOrigin})`));
  if (needsHoursPerDayOverride) {
    props.push(addLine(ctx, `_opscal_hpd_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.HoursPerDay)},$,${ifcTypedReal('IFCREAL', cal.hoursPerDay)},$)`));
  }
  if (needsWorkStartHour) {
    props.push(addLine(ctx, `_opscal_workstart_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.WorkStartHour)},$,${ifcTypedReal('IFCREAL', cal.workStartHour)},$)`));
  }
  if (needsWorkEndHour) {
    props.push(addLine(ctx, `_opscal_workend_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.WorkEndHour)},$,${ifcTypedReal('IFCREAL', cal.workEndHour)},$)`));
  }
  if (hasSimpleBreak) {
    if (cal.simpleBreakStartMinute !== undefined) {
      props.push(addLine(ctx, `_opscal_breakstart_${cal.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.SimpleBreakStart)},$,IFCINTEGER(${cal.simpleBreakStartMinute}),$)`));
    }
    if (cal.simpleBreakDurationMinutes !== undefined) {
      props.push(addLine(ctx, `_opscal_breakduration_${cal.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.SimpleBreakDuration)},$,IFCINTEGER(${cal.simpleBreakDurationMinutes}),$)`));
    }
  }
  if (isHourCalendar) {
    props.push(addLine(ctx, `_opscal_hourmode_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.IsHourCalendar)},$,IFCBOOLEAN(.T.),$)`));
  } else if (markScalar) {
    props.push(addLine(ctx, `_opscal_hourmode_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.IsHourCalendar)},$,IFCBOOLEAN(.F.),$)`));
  }
  if (hasWorkingExceptions) {
    props.push(addLine(ctx, `_opscal_wexckeys_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.WorkingExceptionKeysV1)},$,IFCTEXT(${ifcJson((cal.workingExceptions ?? []).map(calendarExceptionKey))}),$)`));
    const idJson = JSON.stringify(workingExceptionStepIds.map(String));
    props.push(addLine(ctx, `_opscal_wexc_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.WorkingExceptionIds)},$,IFCTEXT(${ifcStr(asciiJson(idJson))}),$)`));
  }
  if (hasP6Source) {
    props.push(addLine(ctx, `_opscal_p6source_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.P6Source)},$,IFCLABEL('XER'),$)`));
  }
  if (hasP6Source) {
    props.push(addLine(ctx, `_opscal_p6penalty_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.P6NonWorkPenaltyDates)},$,IFCTEXT(${ifcJson(cal.p6NonWorkPenaltyDates ?? [])}),$)`));
  }
  if (hasRejectedPenaltyDiagnostic) {
    props.push(addLine(ctx, `_opscal_p6penaltystate_${cal.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Calendar.P6NonWorkPenaltyDatesState)},$,IFCLABEL('REJECTED'),$)`));
  }
  const setId = addLine(ctx, `_pset_opscal_${cal.id}`,
    `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_opscal_' + cal.id))},#${ownerHistId},${ifcStr(PSET.Calendar)},$,(${props.map(i => `#${i}`).join(',')}))`);
  addLine(ctx, `_rel_opscal_${cal.id}`,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_opscal_' + cal.id))},#${ownerHistId},$,$,(#${calStepId}),#${setId})`);
}

function writeCalendarLibrary(
  ctx: WriteContext,
  resources: Resource[],
  tasks: Task[],
  calendars: WorkCalendar[],
  ownerHistId: number,
  hourTaskCalendarIds: Set<string>,
): void {
  if (calendars.length === 0) return;
  const resourcesByCalendar = groupBy(resources, r => r.calendarId);
  const tasksByCalendar = groupBy(tasks, t => t.calendarId);
  for (const cal of calendars) {
    const written = writeCalendar(ctx, cal, ownerHistId, `calendar_${cal.id}`, hourTaskCalendarIds.has(cal.id));
    const { calStepId } = written;
    writeCalendarGenerationMeta(ctx, cal, ownerHistId, written);

    if (Number.isNaN(cal.id)) continue;

    const resRefs = (resourcesByCalendar.get(cal.id) ?? [])
      .map(r => optionalRef(ctx, `res_${r.id}`))
      .filter((r): r is string => r !== null);
    if (resRefs.length > 0) {
      addLine(ctx, `resctrl_${cal.id}`,
        `IFCRELASSIGNSTOCONTROL(${ifcStr(guidOf(ctx, 'resctrl_' + cal.id))},#${ownerHistId},$,$,(${resRefs.join(',')}),$,#${calStepId})`);
    }

    const taskRefs = (tasksByCalendar.get(cal.id) ?? [])
      .map(t => optionalRef(ctx, `task_${t.id}`))
      .filter((r): r is string => r !== null);
    if (taskRefs.length > 0) {
      addLine(ctx, `taskctrl_${cal.id}`,
        `IFCRELASSIGNSTOCONTROL(${ifcStr(guidOf(ctx, 'taskctrl_' + cal.id))},#${ownerHistId},$,$,(${taskRefs.join(',')}),$,#${calStepId})`);
    }
  }
}

function writeTask(
  ctx: WriteContext, task: Task, ownerHistId: number, statusDate: string | undefined,
  workHoursPerDay: number, customTaskTypeLabel?: string,
  withheld?: readonly WithheldTaskTimeField[],
): PerTaskWriteOptions {
  const projection = ctx.merge?.reuseTaskRows?.properties.has(task.id) ? undefined
    : projectIfcTaskTime(task, statusDate, workHoursPerDay, ctx.merge?.sourceTaskTimes?.get(task.id), withheld);
  const timeKey = `tasktime_${task.id}`;
  const taskTimeId = projection ? addLine(ctx, timeKey, ifcTaskTimeRow(projection.slots)) : addKeptTaskRow(ctx, timeKey);
  if (ctx.merge?.reuseTaskRows?.taskIds.has(task.id) && !projection) {
    addKeptTaskRow(ctx, `task_${task.id}`);
    return {};
  }
  const taskCtx: TaskWriteCtx = {
    task, ownerHistId, guidArg: ifcStr(objectGuid(ctx, 'task', task.id)), taskTimeId, customTaskTypeLabel,
  };
  addLine(ctx, `task_${task.id}`,
    `IFCTASK(${writeSlots(IFC_TASK_SLOTS, taskCtx)})`);
  return projection?.properties ?? {};
}

export function ifcTaskTimeRow(slots: TaskTimeWriteCtx): string {
  return `IFCTASKTIME(${writeSlots(IFC_TASKTIME_SLOTS, slots)})`;
}

export function ifcTaskPropertyRow(name: string, value: string): string {
  return `IFCPROPERTYSINGLEVALUE(${ifcStr(name)},$,${value},$)`;
}

export function projectIfcTaskTime(task: Task, statusDate: string | undefined, workHoursPerDay: number,
  source?: SourceTaskTime, withheld?: readonly WithheldTaskTimeField[]): {
  slots: TaskTimeWriteCtx; properties: PerTaskWriteOptions;
} {
  const t = task.time;
  const isHour = taskDurationUnit(task) === 'hours';
  const exactDays = isHour ? undefined : source?.exactDays;
  const sourceFloat = source?.exactFloat;
  const sourceDays = exactDays?.has('ScheduleDuration') === true;
  const dt = taskDateTimeFormatter(task);
  const minutesPerDay = taskMinutesPerDay(task, workHoursPerDay);
  const dayMeasureDurations: { [K in DayMeasureDurationKey]?: DayMeasureRecord } = {};
  const daysAsMinutes = (key: DayMeasureDurationKey, days: number): string => {
    const record = dayMeasureRecord(days, minutesPerDay);
    dayMeasureDurations[key] = record;
    return ifcDurationHour(record[1]);
  };
  const daysField = (key: DayMeasureDurationKey, days: number): string =>
    exactDays?.has(key) ? ifcDurationExact(days) : isWholeDays(days) ? ifcDuration(days) : daysAsMinutes(key, days);
  const exactMinutes: { [K in ExactMinutesKey]?: ExactMinutesRecord } = {};
  const hourMinutes = (key: ExactMinutesKey, minutes: number): string => {
    const record = exactMinutesRecord(minutes);
    if (record) exactMinutes[key] = record;
    return ifcDurationHour(minutes);
  };
  const dayAsMinutes = !isHour && !sourceDays && dayTaskWritesMinutes(task);
  const schedDurArg = isHour
    ? hourMinutes('ScheduleDuration', taskMinutesForWrite(task, workHoursPerDay))
    : sourceDays ? ifcDurationExact(t.scheduleDuration)
    : dayAsMinutes ? daysAsMinutes('ScheduleDuration', t.scheduleDuration) : ifcDuration(t.scheduleDuration);
  const hasActuals = !!(t.actualStart || t.actualFinish);
  const statusTimeArg = hasActuals && statusDate ? dt(statusDate) : '$';
  const actualDurationArg = t.actualDuration != null ? daysField('ActualDuration', t.actualDuration) : '$';
  const actualStartArg = t.actualStart ? dt(t.actualStart) : '$';
  const actualFinishArg = t.actualFinish ? dt(t.actualFinish) : '$';
  const remainingArg = isHour && t.remainingMinutes != null
    ? hourMinutes('RemainingTime', t.remainingMinutes)
    : t.remainingTime == null ? '$'
    : dayAsMinutes ? daysAsMinutes('RemainingTime', t.remainingTime) : daysField('RemainingTime', t.remainingTime);
  const exactFloat: { [K in ExactFloatKey]?: ExactFloatRecord } = {};
  const withheldSet = new Set(withheld ?? []);
  if (!sourceFloat?.has('totalFloat') && !withheldSet.has('totalFloat')) {
    const record = exactFloatRecord(t.totalFloat, t.totalFloatMinutes);
    if (record) exactFloat.TotalFloat = record;
  }
  if (!sourceFloat?.has('freeFloat') && !withheldSet.has('freeFloat')) {
    const record = exactFloatRecord(t.freeFloat, t.freeFloatMinutes);
    if (record) exactFloat.FreeFloat = record;
  }

  const ttCtx: TaskTimeWriteCtx = {
    task, dt, ifcDuration, schedDurArg, statusTimeArg,
    actualDurationArg, actualStartArg, actualFinishArg, remainingArg,
    ...(sourceFloat?.size ? { exactFloat: sourceFloat } : {}),
    ...(withheld && withheld.length > 0 ? { withheld: new Set(withheld) } : {}),
  };
  return { slots: ttCtx, properties: {
    ...(Object.keys(dayMeasureDurations).length > 0 ? { dayMeasureDurations } : {}),
    ...(Object.keys(exactFloat).length > 0 ? { exactFloat } : {}),
    ...(Object.keys(exactMinutes).length > 0 ? { exactMinutes } : {}),
  } };
}

function writeWBSNesting(ctx: WriteContext, tasks: Task[], ownerHistId: number): void {
  for (const task of tasks) {
    if (!isSummaryTask(task)) continue;
    const childRefs = task.childIds
      .map(cid => optionalRef(ctx, `task_${cid}`))
      .filter((r): r is string => r !== null)
      .join(',');
    if (childRefs) {
      addLine(ctx, `nest_${task.id}`, ifcTaskNestRow(guidOf(ctx, 'nest_' + task.id), ownerHistId, task.name, ref(ctx, `task_${task.id}`), childRefs));
    }
  }
}

export function ifcTaskNestRow(guid: string, owner: number, name: string, taskRef: string, childRefs: string): string {
  return `IFCRELNESTS(${ifcStr(guid)},#${owner},${ifcStr('WBS ' + name)},$,${taskRef},( ${childRefs}))`;
}

function ifcLagValue(seq: Sequence, minutesPerDay: number, sourceDays = false): { value: string; record?: DayMeasureRecord; exactMinutes?: ExactMinutesRecord } {
  if (typeof seq.lagPercent === 'number' && Number.isFinite(seq.lagPercent)) {
    return { value: `IFCRATIOMEASURE(${stepReal(seq.lagPercent / 100)!})` };
  }
  if (typeof seq.lagMinutes === 'number' && Number.isFinite(seq.lagMinutes)) {
    const exactMinutes = exactMinutesRecord(seq.lagMinutes);
    return { value: `IFCDURATION('${minutesToIsoDuration(seq.lagMinutes)}')`, ...(exactMinutes ? { exactMinutes } : {}) };
  }
  const d = Number.isFinite(seq.lagDays) ? seq.lagDays : 0;
  if (sourceDays) return { value: d < 0 ? `IFCDURATION('-P${-d}D')` : `IFCDURATION('P${d}D')` };
  if (!isWholeDays(d)) {
    const record = dayMeasureRecord(d, minutesPerDay);
    return { value: `IFCDURATION('${minutesToIsoDuration(record[1])}')`, record };
  }
  return { value: d < 0 ? `IFCDURATION('-P${ifcDayNumber(-d)}D')` : `IFCDURATION('P${ifcDayNumber(d)}D')` };
}

export function ifcLagMinutesPerDay(
  seq: Sequence,
  lagCalendar: NonNullable<Project['schedulingOptions']>['lagCalendar'],
  projectCalendar: WorkCalendar,
  effCalByTask: ReadonlyMap<string, WorkCalendar>,
): number {
  if (seq.lagUnit === 'ELAPSEDTIME' || lagCalendar === '24hour') return ELAPSED_MINUTES_PER_DAY;
  const cal = lagCalendar === 'projectDefault' ? projectCalendar
    : lagCalendar === 'successor' ? effCalByTask.get(seq.successorId) ?? projectCalendar
    : effCalByTask.get(seq.predecessorId) ?? projectCalendar;
  return effHoursPerDay(cal) * 60;
}

export function projectIfcSequenceLag(seq: Sequence, minutesPerDay: number, sourceDays: boolean): {
  body: string; record?: DayMeasureRecord; exactMinutes?: ExactMinutesRecord;
} | undefined {
  const hasPercent = typeof seq.lagPercent === 'number' && Number.isFinite(seq.lagPercent);
  const hasMinutes = typeof seq.lagMinutes === 'number' && Number.isFinite(seq.lagMinutes) && seq.lagMinutes !== 0;
  if (seq.lagDays === 0 && !hasPercent && !hasMinutes) return undefined;
  const durationType = seq.lagUnit === 'ELAPSEDTIME' ? 'ELAPSEDTIME' : 'WORKTIME';
  const { value, record, exactMinutes } = ifcLagValue(seq, minutesPerDay, sourceDays);
  return { body: `IFCLAGTIME(${writeSlots(IFC_LAG_TIME_SLOTS, { lagValueArg: value, durationType })})`,
    ...(record ? { record } : {}), ...(exactMinutes ? { exactMinutes } : {}) };
}

export function ifcSequenceRow(seq: Sequence, guid: string, ownerHistId: number, predecessor: string, successor: string, lagRef: string): string {
  return `IFCRELSEQUENCE(${writeSlots(IFC_SEQUENCE_SLOTS, { guidArg: ifcStr(guid), ownerHistId,
    relatingProcessArg: predecessor, relatedProcessArg: successor, timeLagArg: lagRef, sequenceType: seq.type,
  })})`;
}

function writeSequence(ctx: WriteContext, seq: Sequence, ownerHistId: number, minutesPerDay: number):
  { record?: DayMeasureRecord; exactMinutes?: ExactMinutesRecord } {
  const lag = projectIfcSequenceLag(seq, minutesPerDay, ctx.merge?.sourceDayLagIds?.has(seq.id) === true);
  const lagRef = lag ? `#${addLine(ctx, `lag_${seq.id}`, lag.body)}` : '$';
  addLine(ctx, `seq_${seq.id}`, ifcSequenceRow(seq, objectGuid(ctx, 'seq', seq.id), ownerHistId,
    ref(ctx, `task_${seq.predecessorId}`), ref(ctx, `task_${seq.successorId}`), lagRef));
  return lag ?? {};
}

function writeSequenceMeta(
  ctx: WriteContext,
  workSchedId: number,
  sequences: readonly Sequence[],
  dayMeasureLags: readonly (readonly [string, DayMeasureRecord])[],
  exactMinuteLags: readonly (readonly [string, ExactMinutesRecord])[],
  ownerHistId: number,
): void {
  const boundarySequenceGuids = sequences
    .filter(sequence => sequence.p6StartAtPredecessorFinishBoundary === true)
    .map(sequence => objectGuid(ctx, 'seq', sequence.id));
  emitIfcSequenceMetadata(boundarySequenceGuids, dayMeasureLags, exactMinuteLags, ownerHistId, workSchedId,
    (key, body) => addLine(ctx, key, body), key => guidOf(ctx, key));
}

export function emitIfcSequenceMetadata(
  boundarySequenceGuids: readonly string[], dayMeasureLags: readonly (readonly [string, DayMeasureRecord])[],
  exactMinuteLags: readonly (readonly [string, ExactMinutesRecord])[], ownerHistId: number, workSchedId: number,
  add: (key: string, body: string) => number, guid: (key: string) => string,
): void {
  const propIds: number[] = [];
  if (boundarySequenceGuids.length > 0) {
    propIds.push(add('_ps_seq_boundary',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Sequences.P6StartAtPredecessorFinishBoundarySequenceGuids)},$,IFCTEXT(${ifcJson(boundarySequenceGuids)}),$)`));
  }
  if (dayMeasureLags.length > 0) {
    propIds.push(add('_ps_seq_daymeasure',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(DAY_MEASURE_LAGS_PROP)},$,IFCTEXT(${ifcJson(Object.fromEntries(dayMeasureLags))}),$)`));
  }
  if (exactMinuteLags.length > 0) {
    propIds.push(add('_ps_seq_exactminutes',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(EXACT_MINUTE_LAGS_PROP)},$,IFCTEXT(${ifcJson(Object.fromEntries(exactMinuteLags))}),$)`));
  }
  if (propIds.length === 0) return;
  const setId = add(OWNER_PSET_KEYS.Sequences.pset,
    `IFCPROPERTYSET(${ifcStr(guid(OWNER_PSET_KEYS.Sequences.guid))},#${ownerHistId},${ifcStr(PSET.Sequences)},$,(${propIds.map(id => `#${id}`).join(',')}))`);
  add(OWNER_PSET_KEYS.Sequences.rel,
    `IFCRELDEFINESBYPROPERTIES(${ifcStr(guid('rel_sequences'))},#${ownerHistId},$,$,(#${workSchedId}),#${setId})`);
}

function writeResource(ctx: WriteContext, res: Resource, ownerHistId: number): void {
  const entityName = RESOURCE_TYPE_TO_IFC[res.type] ?? 'IFCCONSTRUCTIONMATERIALRESOURCE';
  addLine(ctx, `res_${res.id}`, `${entityName}(${writeSlots(IFC_RESOURCE_SLOTS, {
    resource: res, ownerHistId, guidArg: ifcStr(objectGuid(ctx, 'res', res.id)),
  })})`);
}

function writeResourceMeta(ctx: WriteContext, resources: Resource[], ownerHistId: number): void {
  for (const res of resources) {
    const props: string[] = [];
    if (res.maxUnits !== 1) {
      const id = addLine(ctx, `_resmu_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.MaxUnits)},$,${ifcTypedReal('IFCREAL', res.maxUnits)},$)`);
      props.push(`#${id}`);
    }
    if (res.costPerHour !== undefined) {
      const id = addLine(ctx, `_resch_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.CostPerHour)},$,${ifcTypedReal('IFCMONETARYMEASURE', res.costPerHour)},$)`);
      props.push(`#${id}`);
    }
    if (res.unitOfMeasure) {
      const id = addLine(ctx, `_resuom_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.UnitOfMeasure)},$,IFCLABEL(${ifcStr(res.unitOfMeasure)}),$)`);
      props.push(`#${id}`);
    }
    if (res.color) {
      const id = addLine(ctx, `_rescol_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.Color)},$,IFCTEXT(${ifcStr(res.color)}),$)`);
      props.push(`#${id}`);
    }
    if (res.availabilitySteps && res.availabilitySteps.length > 0) {
      const encoded = [...res.availabilitySteps]
        .sort((a, b) => a.from.localeCompare(b.from))
        .map(s => `${s.from}:${s.maxUnits}`)
        .join(';');
      const id = addLine(ctx, `_resas_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.AvailabilitySteps)},$,IFCTEXT(${ifcStr(encoded)}),$)`);
      props.push(`#${id}`);
    }
    if (res.parentId) {
      const id = addLine(ctx, `_respg_${res.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Resource.ParentGuid)},$,IFCTEXT(${ifcStr(objectGuid(ctx, 'res', res.parentId))}),$)`);
      props.push(`#${id}`);
    }
    const libraryOrigin = libraryOriginArgs(PROP.Resource.LibraryOrigin, res.libraryOrigin);
    if (libraryOrigin !== null) props.push(`#${addLine(ctx, `_reslo_${res.id}`, `IFCPROPERTYSINGLEVALUE(${libraryOrigin})`)}`);
    if (props.length === 0) continue;
    const setId = addLine(ctx, `_pset_res_${res.id}`,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_res_' + res.id))},#${ownerHistId},${ifcStr(PSET.Resource)},$,(${props.join(',')}))`);
    addLine(ctx, `_rel_res_${res.id}`,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_res_' + res.id))},#${ownerHistId},$,$,(${ref(ctx, `res_${res.id}`)}),#${setId})`);
  }
}

function writeCrewNesting(ctx: WriteContext, resources: Resource[], ownerHistId: number): void {
  const crews = resources.filter(r => r.type === 'CREW');
  if (crews.length === 0) return;
  const resourcesByParent = groupBy(resources, r => r.parentId);
  for (const crew of crews) {
    if (Number.isNaN(crew.id)) continue;
    const memberRefs = (resourcesByParent.get(crew.id) ?? [])
      .map(r => optionalRef(ctx, `res_${r.id}`))
      .filter((r): r is string => r !== null);
    if (memberRefs.length === 0) continue;
    addLine(ctx, `nest_res_${crew.id}`,
      `IFCRELNESTS(${ifcStr(guidOf(ctx, 'nest_res_' + crew.id))},#${ownerHistId},${ifcStr('Ploeg ' + crew.name)},$,${ref(ctx, `res_${crew.id}`)},(${memberRefs.join(',')}))`);
  }
}

function writtenAssignmentsByTask(ctx: WriteContext, assignments: ResourceAssignment[]): Map<string, ResourceAssignment[]> {
  return groupBy(assignments.filter(a => optionalRef(ctx, `res_${a.resourceId}`) !== null), a => a.taskId);
}

function writeAssignments(ctx: WriteContext, assignments: ResourceAssignment[], ownerHistId: number): void {
  for (const [taskId, list] of writtenAssignmentsByTask(ctx, assignments)) {
    const taskRef = optionalRef(ctx, `task_${taskId}`);
    if (taskRef === null) continue;
    const resRefs = list.map(a => ref(ctx, `res_${a.resourceId}`));
    addLine(ctx, `assign_${taskId}`,
      `IFCRELASSIGNSTOPROCESS(${ifcStr(guidOf(ctx, 'assign_' + taskId))},#${ownerHistId},$,$,(${resRefs.join(',')}),$,${taskRef},$)`);
  }
}

function writeAssignmentMeta(
  ctx: WriteContext,
  tasks: Task[],
  assignments: ResourceAssignment[],
  ownerHistId: number,
): void {
  const byTask = writtenAssignmentsByTask(ctx, assignments);
  for (const task of tasks) {
    const list = byTask.get(task.id) ?? [];
    const unused = ctx.merge?.unusedAssignmentKeys?.get(task.id) ?? [];
    if (list.length === 0 && unused.length === 0) continue;
    const props = list.map((a, index) => {
      const resGuid = objectGuid(ctx, 'res', a.resourceId);
      const propName = assignmentKeyName(resGuid, index);
      const val = `${a.unitsPerDay}|${a.curve ?? 'UNIFORM'}`;
      const propId = addLine(ctx, `_asgn_${task.id}_${a.id}`,
        `IFCPROPERTYSINGLEVALUE(${ifcStr(propName)},$,IFCTEXT(${ifcStr(val)}),$)`);
      return `#${propId}`;
    });
    if (unused.length > 0) {
      const ownNames = list.map((a, index) => assignmentKeyName(objectGuid(ctx, 'res', a.resourceId), index));
      const unusedNames = unusedAssignmentKeyNames(ownNames, unused.map(key => key.name),
        ctx.merge?.foreignAssignmentKeyNames?.get(task.id) ?? []);
      unused.forEach((key, k) => {
        props.push(`#${addLine(ctx, `_asgn_unused_${task.id}_${k}`, `IFCPROPERTYSINGLEVALUE(${ifcStr(unusedNames[k])},$,${key.value},$)`)}`);
      });
    }
    const setId = addLine(ctx, `_pset_asgn_${task.id}`,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_asgn_' + task.id))},#${ownerHistId},${ifcStr(PSET.Assignments)},$,(${props.join(',')}))`);
    addLine(ctx, `_rel_asgn_${task.id}`,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_asgn_' + task.id))},#${ownerHistId},$,$,(${ref(ctx, `task_${task.id}`)}),#${setId})`);
  }
}

function writeTimephasedMeta(
  ctx: WriteContext,
  tasks: Task[],
  assignments: ResourceAssignment[],
  ownerHistId: number,
): void {
  const byTask = writtenAssignmentsByTask(ctx, assignments);
  for (const task of tasks) {
    const list = byTask.get(task.id);
    if (!list) continue;
    const windows: Record<string, {
      workWindowStart?: string; workWindowFinish?: string; curveValues?: number[];
      plannedWorkMinutes?: number; actualWorkMinutes?: number; remainingWorkMinutes?: number;
      plannedUnitsPerDay?: number; costAmount?: number;
    }> = {};
    list.forEach((a, index) => {
      if (a.workWindowStart === undefined && a.workWindowFinish === undefined && a.curveValues === undefined
        && a.plannedWorkMinutes === undefined && a.actualWorkMinutes === undefined && a.remainingWorkMinutes === undefined
        && a.plannedUnitsPerDay === undefined && a.costAmount === undefined) return;
      const resGuid = objectGuid(ctx, 'res', a.resourceId);
      const propName = assignmentKeyName(resGuid, index);
      windows[propName] = {
        ...(a.workWindowStart !== undefined ? { workWindowStart: a.workWindowStart } : {}),
        ...(a.workWindowFinish !== undefined ? { workWindowFinish: a.workWindowFinish } : {}),
        ...(a.curveValues !== undefined ? { curveValues: [...a.curveValues] } : {}),
        ...(a.plannedWorkMinutes !== undefined ? { plannedWorkMinutes: a.plannedWorkMinutes } : {}),
        ...(a.actualWorkMinutes !== undefined ? { actualWorkMinutes: a.actualWorkMinutes } : {}),
        ...(a.remainingWorkMinutes !== undefined ? { remainingWorkMinutes: a.remainingWorkMinutes } : {}),
        ...(a.plannedUnitsPerDay !== undefined ? { plannedUnitsPerDay: a.plannedUnitsPerDay } : {}),
        ...(a.costAmount !== undefined ? { costAmount: a.costAmount } : {}),
      };
    });
    if (Object.keys(windows).length === 0) continue;
    const propId = addLine(ctx, `_ps_tp_${task.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Timephased.Windows)},$,IFCTEXT(${ifcJson(windows)}),$)`);
    const setId = addLine(ctx, `_pset_tp_${task.id}`,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_tp_' + task.id))},#${ownerHistId},${ifcStr(PSET.Timephased)},$,(#${propId}))`);
    addLine(ctx, `_rel_tp_${task.id}`,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_tp_' + task.id))},#${ownerHistId},$,$,(${ref(ctx, `task_${task.id}`)}),#${setId})`);
  }
}

function writeTimephasedDurationWalksMeta(
  ctx: WriteContext,
  tasks: Task[],
  ownerHistId: number,
): void {
  for (const task of tasks) {
    const walks = task.timephasedDurationWalks;
    if (!walks || walks.length === 0) continue;
    const json = walks.map(w => ({
      anchor: w.anchor,
      resourceCalendarGuid: objectGuid(ctx, 'cal', w.resourceCalendarId),
      ...(w.workMinutes !== undefined ? { workMinutes: w.workMinutes } : {}),
    }));
    const propId = addLine(ctx, `_ps_tpdw_${task.id}`,
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.DurationWalks.DurationWalks)},$,IFCTEXT(${ifcJson(json)}),$)`);
    const setId = addLine(ctx, `_pset_tpdw_${task.id}`,
      `IFCPROPERTYSET(${ifcStr(guidOf(ctx, 'pset_tpdw_' + task.id))},#${ownerHistId},${ifcStr(PSET.DurationWalks)},$,(#${propId}))`);
    addLine(ctx, `_rel_tpdw_${task.id}`,
      `IFCRELDEFINESBYPROPERTIES(${ifcStr(guidOf(ctx, 'rel_tpdw_' + task.id))},#${ownerHistId},$,$,(${ref(ctx, `task_${task.id}`)}),#${setId})`);
  }
}
