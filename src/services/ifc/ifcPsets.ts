import type {
  Task, ConstraintType, TaskSplitGap, TaskTimephasedContour, TimephasedContourPeriod, MspTaskType, WorkRule,
  P6CompletePctType, P6DurationType, P6ActivityType,
} from '@/types/task';
import { isExistingYmd, isStrictIsoDateTime, parseInstant } from '@/utils/dateUtils';
import { WORK_RULES } from '@/types/workRule';
import { hasValidP6SuspendResume } from '@/utils/p6SuspendResume';
import { importStatusDate } from '@/services/importDates';
import { storedExternalLinks } from '@/engine/externalLinks';
import {
  DAY_MEASURE_DURATIONS_PROP, DAY_MEASURE_DURATION_KEYS, DAY_MEASURE_LAGS_PROP, EXACT_FLOAT_KEYS, EXACT_FLOAT_PROP,
  EXACT_MINUTE_LAGS_PROP, EXACT_MINUTES_KEYS, EXACT_MINUTES_PROP, parseDayMeasureDurations, parseExactFloat, parseExactMinutes,
  type DayMeasureDurationRecords, type ExactFloatRecords, type ExactMinutesRecords,
} from './dayMeasureIo';

export const PSET = {
  TaskIdentity: 'OPS_TaskIdentity',
  Constraints: 'OPS_Constraints',
  ExternalLink: 'OPS_ExternalLink',
  Hammock: 'OPS_Hammock',
  Milestone: 'OPS_Milestone',
  Leveling: 'OPS_Leveling',
  TaskNotes: 'OPS_TaskNotes',
  TaskAppearance: 'OPS_TaskAppearance',
  Analysis: 'OPS_Analysis',
  Splits: 'OPS_TaskSplits',
  Manual: 'OPS_ManualScheduling',
  Resume: 'OPS_Resume',
  Window: 'OPS_TimephasedWindow',
  DurationWalks: 'OPS_TimephasedDurationWalks',
  Contours: 'OPS_TimephasedContours',
  MspTaskType: 'OPS_MspTaskType',
  WorkRule: 'OPS_WorkRule',
  P6Progress: 'OPS_P6Progress',
  Summary: 'OPS_Summary',
  ProjectSettings: 'OPS_ProjectSettings',
  StructureMeta: 'OPS_StructureMeta',
  TaskTypes: 'OPS_TaskTypes',
  CustomFields: 'OPS_CustomFields',
  ActivityCodes: 'OPS_ActivityCodes',
  Resource: 'OPS_Resource',
  Assignments: 'OPS_Assignments',
  Timephased: 'OPS_Timephased',
  Baselines: 'OPS_Baselines',
  SchedulingOptions: 'OPS_SchedulingOptions',
  SchedulingProfile: 'OPS_SchedulingProfile',
  ImportProvenance: 'OPS_ImportProvenance',
  XerSourceArchive: 'OPS_XerSourceArchive',
  XerDocument: 'OPS_XerDocument',
  RecoveryForeignSource: 'OPS_RecoveryForeignSource',
  Sequences: 'OPS_Sequences',
  Calendar: 'OPS_Calendar',
  Library: 'OPS_Library',
  Project: 'OPS_Project',
} as const;

function propNames<const N extends string>(...names: N[]): { readonly [K in N]: K } {
  const out: Record<string, string> = {};
  for (const name of names) out[name] = name;
  return Object.freeze(out) as { readonly [K in N]: K };
}

export const PROP = {
  TaskIdentity: propNames('InternalTaskId'),
  Constraints: propNames('ConstraintType', 'ConstraintDate', 'Hard', 'ConstraintType2', 'ConstraintDate2', 'Deadline'),
  ExternalLink: propNames('Links'),
  Hammock: propNames('IsHammock'),
  Milestone: propNames('AtDayEnd', 'MilestoneKind', 'Mandatory'),
  Leveling: propNames('LevelingDelay', 'LevelingDelayMinutes', 'LevelingDelayElapsed'),
  TaskNotes: propNames('Notes'),
  TaskAppearance: propNames('Color'),
  Analysis: propNames('InterferingFloat', 'IsNearCritical', 'FloatPath', EXACT_FLOAT_PROP),
  Splits: propNames('Splits'),
  Manual: propNames('ManuallyScheduled'),
  Resume: propNames('Resume', 'Stop'),
  Window: propNames('FinishFloor', 'StartAnchor'),
  DurationWalks: propNames('DurationWalks'),
  Contours: propNames('Contours'),
  MspTaskType: propNames('MspTaskType', 'EffortDriven'),
  WorkRule: propNames('WorkRule', DAY_MEASURE_DURATIONS_PROP, EXACT_MINUTES_PROP),
  P6Progress: propNames(
    'ProjectId', 'TaskId', 'ExplicitTargetWindow', 'CompletePctType', 'ExpectedFinish', 'DurationType', 'ActivityType',
    'SuspendResume',
  ),
  Summary: propNames('IsSummary'),
  ProjectSettings: propNames(
    'InternalProjectId', 'wbsAutoNumber', 'DefaultTaskDurationUnit', 'DefaultWorkRule', 'StatusDate', 'ProgressMode',
    'ShowContractWeeks', 'ContractStartDate',
    'ProjectStartDate', 'ProjectEndDate', 'CreatedAt', 'ModifiedAt', 'CompanyId', 'CompanyName', 'IfcSchemaConfirmed',
    'IfcSchemaUnconfirmed', 'P6ProjectCode', 'DependentProjectsFolder', 'AnchorsFromOpenDocuments',
    'ProjectName', 'ProjectDescription', 'Author', 'Organization', 'ProjectDataInSettings', 'ContactCleared', 'LogoFormat', 'LogoData',
  ),
  StructureMeta: propNames('structure', 'structureUpdate', 'propertyNames'),
  TaskTypes: propNames('TaskTypes'),
  CustomFields: propNames(),
  ActivityCodes: propNames(),
  Resource: propNames('MaxUnits', 'CostPerHour', 'UnitOfMeasure', 'Color', 'AvailabilitySteps', 'ParentGuid', 'LibraryOrigin'),
  Assignments: propNames(),
  Timephased: propNames('Windows'),
  Baselines: propNames('Baselines', 'ActiveBaselineId', 'ComparedBaselineIds', 'TaskGuids'),
  SchedulingOptions: propNames('SchedulingOptions'),
  SchedulingProfile: propNames('SchedulingProfile'),
  ImportProvenance: propNames('UnchangedSinceImport', 'SourceFormat'),
  XerSourceArchive: propNames(
    'SchemaVersion', 'Format', 'StorageFormat', 'ByteLength', 'Sha256', 'Encoding', 'Bom', 'Newline', 'ByteChunkSize',
    'ByteChunkCount', 'DiagnosticsByteLength', 'DiagnosticsSha256', 'DiagnosticsChunkCount',
  ),
  XerDocument: propNames('ArchiveSha256', 'SourceProjectId'),
  RecoveryForeignSource: propNames('Sha256', 'ByteLength', 'SourcePath', 'SourceSiteFileId'),
  Sequences: propNames('P6StartAtPredecessorFinishBoundarySequenceGuids', DAY_MEASURE_LAGS_PROP, EXACT_MINUTE_LAGS_PROP),
  Calendar: propNames(
    'LiteralTimes', 'RuleSetId', 'Region', 'BreakChoice', 'GeneratedFromYear', 'GeneratedToYear', 'LibraryOrigin',
    'HoursPerDay', 'WorkStartHour', 'WorkEndHour', 'SimpleBreakStart', 'SimpleBreakDuration', 'IsHourCalendar',
    'WorkingExceptionKeysV1', 'WorkingExceptionIds', 'LegacyWorkTimeIds', 'P6Source', 'P6NonWorkPenaltyDates', 'P6NonWorkPenaltyDatesState',
  ),
  Library: propNames('pool'),
  Project: propNames('TimeModel'),
} as const satisfies { readonly [K in keyof typeof PSET]: Readonly<Record<string, string>> };

export const OPS_JSON_PROPS: ReadonlyMap<string, ReadonlySet<string>> = new Map<string, ReadonlySet<string>>([
  [PSET.ExternalLink, new Set([PROP.ExternalLink.Links])],
  [PSET.TaskNotes, new Set([PROP.TaskNotes.Notes])],
  [PSET.Analysis, new Set([EXACT_FLOAT_PROP])],
  [PSET.Splits, new Set([PROP.Splits.Splits])],
  [PSET.DurationWalks, new Set([PROP.DurationWalks.DurationWalks])],
  [PSET.Contours, new Set([PROP.Contours.Contours])],
  [PSET.WorkRule, new Set([DAY_MEASURE_DURATIONS_PROP, EXACT_MINUTES_PROP])],
  [PSET.StructureMeta, new Set([PROP.StructureMeta.structure, PROP.StructureMeta.structureUpdate, PROP.StructureMeta.propertyNames])],
  [PSET.TaskTypes, new Set([PROP.TaskTypes.TaskTypes])],
  [PSET.Resource, new Set([PROP.Resource.LibraryOrigin])],
  [PSET.Timephased, new Set([PROP.Timephased.Windows])],
  [PSET.Baselines, new Set([PROP.Baselines.Baselines, PROP.Baselines.ComparedBaselineIds, PROP.Baselines.TaskGuids])],
  [PSET.SchedulingOptions, new Set([PROP.SchedulingOptions.SchedulingOptions])],
  [PSET.SchedulingProfile, new Set([PROP.SchedulingProfile.SchedulingProfile])],
  [PSET.Sequences, new Set([PROP.Sequences.P6StartAtPredecessorFinishBoundarySequenceGuids, DAY_MEASURE_LAGS_PROP, EXACT_MINUTE_LAGS_PROP])],
  [PSET.Calendar, new Set([
    PROP.Calendar.LibraryOrigin, PROP.Calendar.WorkingExceptionKeysV1, PROP.Calendar.WorkingExceptionIds, PROP.Calendar.P6NonWorkPenaltyDates,
  ])],
  [PSET.Library, new Set([PROP.Library.pool])],
]);

export type OwnValueKind = 'boolean' | 'number' | 'text' | 'json' | 'any';

type OwnValueKinds = { readonly [K in keyof typeof PSET as typeof PSET[K]]: { readonly [N in keyof typeof PROP[K]]: OwnValueKind } };

export const OWN_VALUE_KINDS: OwnValueKinds = {
  OPS_TaskIdentity: { InternalTaskId: 'text' },
  OPS_Constraints: { ConstraintType: 'text', ConstraintDate: 'text', Hard: 'boolean', ConstraintType2: 'text', ConstraintDate2: 'text', Deadline: 'text' },
  OPS_ExternalLink: { Links: 'json' },
  OPS_Hammock: { IsHammock: 'boolean' },
  OPS_Milestone: { AtDayEnd: 'boolean', MilestoneKind: 'text', Mandatory: 'boolean' },
  OPS_Leveling: { LevelingDelay: 'number', LevelingDelayMinutes: 'number', LevelingDelayElapsed: 'boolean' },
  OPS_TaskNotes: { Notes: 'json' },
  OPS_TaskAppearance: { Color: 'text' },
  OPS_Analysis: { InterferingFloat: 'number', IsNearCritical: 'boolean', FloatPath: 'number', ExactFloat: 'json' },
  OPS_TaskSplits: { Splits: 'json' },
  OPS_ManualScheduling: { ManuallyScheduled: 'boolean' },
  OPS_Resume: { Resume: 'text', Stop: 'text' },
  OPS_TimephasedWindow: { FinishFloor: 'text', StartAnchor: 'text' },
  OPS_TimephasedDurationWalks: { DurationWalks: 'json' },
  OPS_TimephasedContours: { Contours: 'json' },
  OPS_MspTaskType: { MspTaskType: 'text', EffortDriven: 'boolean' },
  OPS_WorkRule: { WorkRule: 'text', DayMeasureDurations: 'json', ExactMinutes: 'json' },
  OPS_P6Progress: {
    ProjectId: 'text', TaskId: 'text', ExplicitTargetWindow: 'boolean', CompletePctType: 'text', ExpectedFinish: 'text', DurationType: 'text',
    ActivityType: 'text', SuspendResume: 'boolean',
  },
  OPS_Summary: { IsSummary: 'boolean' },
  OPS_ProjectSettings: {
    InternalProjectId: 'text', wbsAutoNumber: 'boolean', DefaultTaskDurationUnit: 'text', DefaultWorkRule: 'text', StatusDate: 'text',
    ProgressMode: 'text', ProjectStartDate: 'any', ProjectEndDate: 'any', CreatedAt: 'text', ModifiedAt: 'text', CompanyId: 'text',
    CompanyName: 'text', IfcSchemaConfirmed: 'boolean', IfcSchemaUnconfirmed: 'text', P6ProjectCode: 'text', DependentProjectsFolder: 'text',
    AnchorsFromOpenDocuments: 'boolean', ProjectName: 'any', ProjectDescription: 'any', Author: 'any', Organization: 'any',
    ProjectDataInSettings: 'boolean', ContactCleared: 'boolean', LogoFormat: 'text', LogoData: 'text', ShowContractWeeks: 'boolean', ContractStartDate: 'text',
  },
  OPS_StructureMeta: { structure: 'json', structureUpdate: 'json', propertyNames: 'json' },
  OPS_TaskTypes: { TaskTypes: 'json' },
  OPS_CustomFields: {},
  OPS_ActivityCodes: {},
  OPS_Resource: {
    MaxUnits: 'number', CostPerHour: 'number', UnitOfMeasure: 'text', Color: 'text', AvailabilitySteps: 'text', ParentGuid: 'text',
    LibraryOrigin: 'json',
  },
  OPS_Assignments: {},
  OPS_Timephased: { Windows: 'json' },
  OPS_Baselines: { Baselines: 'json', ActiveBaselineId: 'text', ComparedBaselineIds: 'json', TaskGuids: 'json' },
  OPS_SchedulingOptions: { SchedulingOptions: 'json' },
  OPS_SchedulingProfile: { SchedulingProfile: 'json' },
  OPS_ImportProvenance: { UnchangedSinceImport: 'any', SourceFormat: 'any' },
  OPS_XerSourceArchive: {
    SchemaVersion: 'any', Format: 'any', StorageFormat: 'any', ByteLength: 'any', Sha256: 'any', Encoding: 'any', Bom: 'any', Newline: 'any',
    ByteChunkSize: 'any', ByteChunkCount: 'any', DiagnosticsByteLength: 'any', DiagnosticsSha256: 'any', DiagnosticsChunkCount: 'any',
  },
  OPS_XerDocument: { ArchiveSha256: 'any', SourceProjectId: 'any' },
  OPS_RecoveryForeignSource: { Sha256: 'any', ByteLength: 'any', SourcePath: 'any', SourceSiteFileId: 'any' },
  OPS_Sequences: { P6StartAtPredecessorFinishBoundarySequenceGuids: 'json', DayMeasureLags: 'json', ExactMinuteLags: 'json' },
  OPS_Calendar: {
    LiteralTimes: 'boolean', RuleSetId: 'text', Region: 'text', BreakChoice: 'text', GeneratedFromYear: 'number', GeneratedToYear: 'number',
    LibraryOrigin: 'json', HoursPerDay: 'number', WorkStartHour: 'number', WorkEndHour: 'number', SimpleBreakStart: 'number',
    SimpleBreakDuration: 'number', IsHourCalendar: 'boolean', WorkingExceptionKeysV1: 'any', WorkingExceptionIds: 'json',
    LegacyWorkTimeIds: 'any', P6Source: 'text', P6NonWorkPenaltyDates: 'text', P6NonWorkPenaltyDatesState: 'text',
  },
  OPS_Library: { pool: 'json' },
  OPS_Project: { TimeModel: 'text' },
};

const TYPED_VALUE = /^IFC\w+\s*\(([\s\S]*)\)$/i;

export type TypedValueKind = 'boolean' | 'number' | 'text' | 'absent' | 'unknown';

export function typedValueKind(token: string): TypedValueKind {
  const trimmed = token.trim();
  if (!trimmed || trimmed === '$') return 'absent';
  const m = TYPED_VALUE.exec(trimmed);
  if (!m) return 'unknown';
  const inner = m[1].trim();
  if (inner === '$') return 'absent';
  if (inner === '.T.' || inner === '.F.') return 'boolean';
  if (inner.startsWith("'")) return 'text';
  return Number.isFinite(parseFloat(inner)) ? 'number' : 'unknown';
}

export interface OwnValueSource {
  readonly kind: () => TypedValueKind;
  readonly token: () => string;
  readonly text: () => string | undefined;
}

export const OWN_JSON_SPLITS_PARTLY: ReadonlySet<string> = new Set([PROP.StructureMeta.structureUpdate]);
export const OWN_JSON_CARRIED_WHOLE: ReadonlySet<string> = new Set([PROP.StructureMeta.structure, PROP.StructureMeta.propertyNames]);

export function ownValue(
  psetName: string, name: string, source: OwnValueSource,
  json: { readonly parses: (text: string) => boolean; readonly splits: (text: string) => boolean },
): boolean | undefined {
  const kind = (OWN_VALUE_KINDS as Readonly<Record<string, Readonly<Record<string, OwnValueKind>>>>)[psetName]?.[name];
  if (kind === undefined) return undefined;
  if (kind === 'any') return true;
  const found = source.kind();
  if (found === 'absent') return true;
  if (kind !== 'json') return found === kind;
  if (found !== 'text') return false;
  if (psetName === PSET.StructureMeta && OWN_JSON_CARRIED_WHOLE.has(name)) return true;
  if (source.token().includes('\\')) return true;
  const value = source.text();
  if (value === undefined) return false;
  if (json.parses(value)) return true;
  return psetName === PSET.StructureMeta && OWN_JSON_SPLITS_PARTLY.has(name) && json.splits(value);
}

export const XER_ARCHIVE_CHUNK = { bytes: 'ByteChunk', diagnostics: 'DiagnosticsChunk' } as const;
export type XerArchiveChunkPrefix = typeof XER_ARCHIVE_CHUNK[keyof typeof XER_ARCHIVE_CHUNK];
export function xerArchiveChunkName(prefix: XerArchiveChunkPrefix, index: number): string {
  return `${prefix}${String(index).padStart(6, '0')}`;
}
export function isXerArchiveChunkName(name: string, prefix?: XerArchiveChunkPrefix): boolean {
  return (prefix ? [prefix] : Object.values(XER_ARCHIVE_CHUNK)).some(p =>
    name.length === p.length + 6 && name.startsWith(p) && /^\d{6}$/.test(name.slice(p.length)));
}

const propList = (names: Readonly<Record<string, string>>): readonly string[] => Object.freeze(Object.values(names));

export function ifcStr(s: string): string {
  if (!s) return '$';
  return `'${encodeStepText(s)}'`;
}

export function asciiJson(json: string): string {
  return json.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function ifcJson(value: unknown): string {
  const json: string | undefined = JSON.stringify(value);
  return ifcStr(json === undefined ? '' : asciiJson(json));
}

const IFC_DATE_FORM = /^(\d{4})-(\d{2})-(\d{2})$/;
const IFC_DATE_TIME_FORM = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isTimephasedDate(value: unknown): value is string {
  return typeof value === 'string'
    && isStrictIsoDateTime(value, { maxFractionDigits: Infinity, offsetColonOptional: true, allowEndOfDay: true })
    && Number.isFinite(parseInstant(value).getTime());
}

function isCalendarDate(m: RegExpExecArray): boolean {
  return isExistingYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

function typedDate(m: RegExpExecArray | null): boolean {
  return !!m && Number(m[1]) >= 100 && isCalendarDate(m);
}

export function readContractWeekValue(name: string, raw = ''): boolean | string | undefined {
  if (name === PROP.ProjectSettings.ShowContractWeeks) {
    const value = /^IFCBOOLEAN\s*\(\s*(\.[TF]\.)\s*\)$/i.exec(raw.trim());
    return value ? value[1].toUpperCase() === ifcBool(true) : undefined;
  }
  if (name !== PROP.ProjectSettings.ContractStartDate) return undefined;
  const field = /^(IFCDATE|IFCTEXT)\s*\(\s*'([^']+)'\s*\)$/i.exec(raw.trim());
  if (!field) return undefined;
  const date = IFC_DATE_FORM.exec(field[2]);
  if (!date || !isCalendarDate(date)) return undefined;
  return field[1].toUpperCase() === (typedDate(date) ? 'IFCDATE' : 'IFCTEXT') ? field[2] : undefined;
}

export function ifcDateValue(value: string): string {
  const date = IFC_DATE_FORM.exec(value);
  if (typedDate(date)) return `IFCDATE(${ifcStr(value)})`;
  const dateTime = IFC_DATE_TIME_FORM.exec(value);
  if (typedDate(dateTime)) return `IFCDATETIME(${ifcStr(`${value}:00`)})`;
  return `IFCTEXT(${value ? ifcStr(value) : "''"})`;
}

export function readIfcDate(rawArg: string, value: string, legacy: (v: string) => string = (v) => v): string {
  return /^IFCDATETIME\s*\(/i.test(rawArg.trim()) ? importStatusDate(value) : legacy(value);
}

export const OPS_APP_VERSION = '0.2';

const STEP_PLAIN = /^[\x20-\x26\x28-\x5B\x5D-\x7E]*$/;
const hex = (n: number, width: number) => n.toString(16).toUpperCase().padStart(width, '0');

export function encodeStepText(s: string): string {
  if (STEP_PLAIN.test(s)) return s;
  const parts: string[] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7E) {
      if (c === 0x27) { parts.push("''"); i++; continue; }
      if (c === 0x5C) { parts.push('\\\\'); i++; continue; }
      let j = i + 1;
      while (j < n) {
        const d = s.charCodeAt(j);
        if (d < 0x20 || d > 0x7E || d === 0x27 || d === 0x5C) break;
        j++;
      }
      parts.push(s.slice(i, j));
      i = j;
      continue;
    }
    const cp = s.codePointAt(i)!;
    if (cp > 0xFFFF) {
      let run = '\\X4\\';
      while (i < n) {
        const q = s.codePointAt(i)!;
        if (q <= 0xFFFF) break;
        run += hex(q, 8);
        i += 2;
      }
      parts.push(run + '\\X0\\');
    } else {
      let run = '\\X2\\';
      while (i < n) {
        const q = s.charCodeAt(i);
        if (q >= 0x20 && q <= 0x7E) break;
        if (q >= 0xD800 && q <= 0xDBFF && i + 1 < n) {
          const lo = s.charCodeAt(i + 1);
          if (lo >= 0xDC00 && lo <= 0xDFFF) break;
        }
        run += hex(q, 4);
        i++;
      }
      parts.push(run + '\\X0\\');
    }
  }
  return parts.join('');
}
export function ifcBool(b: boolean): string {
  return b ? '.T.' : '.F.';
}

export function stepReal(n: number): string | undefined {
  if (!Number.isFinite(n)) return undefined;
  const [mantissa, exponent] = String(n).split('e');
  const withPoint = mantissa.includes('.') ? mantissa : `${mantissa}.`;
  return exponent === undefined ? withPoint : `${withPoint}E${exponent}`;
}

export function ifcTypedReal(type: 'IFCREAL' | 'IFCMONETARYMEASURE', n: number): string {
  const real = stepReal(n);
  return real === undefined ? '$' : `${type}(${real})`;
}

export interface PropSpec {
  name: string;
  value: string;
}

interface ReadProp {
  name: string;
  value: unknown;
  raw: string;
  unreadable?: () => void;
}

export interface PerTaskWriteOptions {
  atDayEnd?: boolean;
  dayMeasureDurations?: DayMeasureDurationRecords;
  exactFloat?: ExactFloatRecords;
  exactMinutes?: ExactMinutesRecords;
}

interface PerTaskPset {
  name: string;
  psetSeed: string;
  relSeed: string;
  readProps: readonly string[];
  write(task: Task, options?: PerTaskWriteOptions): PropSpec[] | null;
  apply(task: Task, props: ReadProp[]): void;
}

const CONSTRAINT_VALID: ConstraintType[] = ['ASAP', 'ALAP', 'SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO'];

const milestonesAtDayEnd = new WeakSet<Task>();
export const milestoneWasAtDayEnd = (task: Task): boolean => milestonesAtDayEnd.has(task);

const dayMeasureDurationsRead = new WeakMap<Task, DayMeasureDurationRecords>();
const exactFloatRead = new WeakMap<Task, ExactFloatRecords>();
const exactMinutesRead = new WeakMap<Task, ExactMinutesRecords>();
export const readDayMeasureDurations = (task: Task): DayMeasureDurationRecords | undefined => dayMeasureDurationsRead.get(task);
export const readExactFloat = (task: Task): ExactFloatRecords | undefined => exactFloatRead.get(task);
export const readExactMinutes = (task: Task): ExactMinutesRecords | undefined => exactMinutesRead.get(task);

function recordsJson<K extends string>(keys: readonly K[], records: Partial<Record<K, unknown>>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (records[key] !== undefined) out[key] = records[key];
  return Object.keys(out).length > 0 ? out : null;
}

export const PER_TASK_PSETS: PerTaskPset[] = [
  {
    name: PSET.TaskIdentity, psetSeed: 'pset_tid_', relSeed: 'rel_tid_',
    readProps: propList(PROP.TaskIdentity),
    write(task) {
      return [{ name: PROP.TaskIdentity.InternalTaskId, value: `IFCTEXT(${ifcStr(task.id)})` }];
    },
    apply() {
    },
  },
  {
    name: PSET.Constraints, psetSeed: 'pset_cst_', relSeed: 'rel_cst_',
    readProps: propList(PROP.Constraints),
    write(task) {
      const props: PropSpec[] = [];
      const c = task.constraint;
      if (c && c.type !== 'ASAP') {
        props.push({ name: PROP.Constraints.ConstraintType, value: `IFCLABEL(${ifcStr(c.type)})` });
        if (c.date) props.push({ name: PROP.Constraints.ConstraintDate, value: ifcDateValue(c.date) });
        if (c.hard) props.push({ name: PROP.Constraints.Hard, value: 'IFCBOOLEAN(.T.)' });
      }
      const c2 = task.constraint2;
      if (c2 && c2.type !== 'ASAP') {
        props.push({ name: PROP.Constraints.ConstraintType2, value: `IFCLABEL(${ifcStr(c2.type)})` });
        if (c2.date) props.push({ name: PROP.Constraints.ConstraintDate2, value: ifcDateValue(c2.date) });
      }
      if (task.deadline) props.push({ name: PROP.Constraints.Deadline, value: ifcDateValue(task.deadline) });
      return props;
    },
    apply(task, props) {
      let ctype: string | undefined; let cdate: string | undefined; let hard = false;
      let ctype2: string | undefined; let cdate2: string | undefined;
      for (const { name, value, raw } of props) {
        if (name === PROP.Constraints.Hard) { if (value === true) hard = true; continue; }
        if (typeof value !== 'string') continue;
        if (name === PROP.Constraints.ConstraintType) ctype = value;
        else if (name === PROP.Constraints.ConstraintDate) cdate = readIfcDate(raw, value);
        else if (name === PROP.Constraints.ConstraintType2) ctype2 = value;
        else if (name === PROP.Constraints.ConstraintDate2) cdate2 = readIfcDate(raw, value);
        else if (name === PROP.Constraints.Deadline) task.deadline = readIfcDate(raw, value);
      }
      if (ctype && CONSTRAINT_VALID.includes(ctype as ConstraintType)) {
        task.constraint = {
          type: ctype as ConstraintType,
          ...(cdate ? { date: cdate } : {}),
          ...(hard ? { hard: true } : {}),
        };
      }
      if (ctype2 && CONSTRAINT_VALID.includes(ctype2 as ConstraintType)) {
        task.constraint2 = { type: ctype2 as ConstraintType, ...(cdate2 ? { date: cdate2 } : {}) };
      }
    },
  },
  {
    name: PSET.ExternalLink, psetSeed: 'pset_extl_', relSeed: 'rel_extl_',
    readProps: propList(PROP.ExternalLink),
    write(task) {
      const links = task.externalLinks;
      if (!links || links.length === 0) return null;
      return [{ name: PROP.ExternalLink.Links, value: `IFCTEXT(${ifcJson(links)})` }];
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name !== PROP.ExternalLink.Links || typeof value !== 'string' || !value) continue;
        try {
          const links = storedExternalLinks(JSON.parse(value));
          if (links) task.externalLinks = links;
        } catch { }
      }
    },
  },
  {
    name: PSET.Hammock, psetSeed: 'pset_hmk_', relSeed: 'rel_hmk_',
    readProps: propList(PROP.Hammock),
    write(task) {
      return task.isHammock ? [{ name: PROP.Hammock.IsHammock, value: 'IFCBOOLEAN(.T.)' }] : null;
    },
    apply(task, props) {
      for (const { name, value } of props) if (name === PROP.Hammock.IsHammock && value === true) task.isHammock = true;
    },
  },
  {
    name: PSET.Milestone, psetSeed: 'pset_ms_', relSeed: 'rel_ms_',
    readProps: propList(PROP.Milestone),
    write(task, options) {
      if (!task.isMilestone) return null;
      const props: PropSpec[] = [];
      if (options?.atDayEnd) props.push({ name: PROP.Milestone.AtDayEnd, value: 'IFCBOOLEAN(.T.)' });
      if (task.milestoneKind === 'START' || task.milestoneKind === 'FINISH') {
        props.push({ name: PROP.Milestone.MilestoneKind, value: `IFCLABEL(${ifcStr(task.milestoneKind)})` });
      }
      if (task.mandatory) props.push({ name: PROP.Milestone.Mandatory, value: 'IFCBOOLEAN(.T.)' });
      return props;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Milestone.MilestoneKind && (value === 'START' || value === 'FINISH')) task.milestoneKind = value;
        else if (name === PROP.Milestone.AtDayEnd && value === true) milestonesAtDayEnd.add(task);
        else if (name === PROP.Milestone.Mandatory && value === true) task.mandatory = true;
      }
    },
  },
  {
    name: PSET.Leveling, psetSeed: 'pset_lvl_', relSeed: 'rel_lvl_',
    readProps: propList(PROP.Leveling),
    write(task) {
      const props: PropSpec[] = [];
      if (task.levelingDelay) props.push({ name: PROP.Leveling.LevelingDelay, value: `IFCINTEGER(${Math.round(task.levelingDelay)})` });
      if (task.levelingDelayMinutes != null) {
        props.push({ name: PROP.Leveling.LevelingDelayMinutes, value: `IFCINTEGER(${Math.round(task.levelingDelayMinutes)})` });
      }
      if (task.levelingDelayElapsed) props.push({ name: PROP.Leveling.LevelingDelayElapsed, value: 'IFCBOOLEAN(.T.)' });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Leveling.LevelingDelay) {
          if (typeof value === 'number' && Number.isFinite(value)) task.levelingDelay = Math.round(value);
        } else if (name === PROP.Leveling.LevelingDelayMinutes) {
          if (typeof value === 'number' && Number.isFinite(value)) task.levelingDelayMinutes = Math.round(value);
        } else if (name === PROP.Leveling.LevelingDelayElapsed) {
          if (value === true) task.levelingDelayElapsed = true;
        }
      }
    },
  },
  {
    name: PSET.TaskNotes, psetSeed: 'pset_notes_', relSeed: 'rel_notes_',
    readProps: propList(PROP.TaskNotes),
    write(task) {
      const notes = task.notes;
      if (!notes || notes.length === 0) return null;
      return [{ name: PROP.TaskNotes.Notes, value: `IFCTEXT(${ifcJson(notes)})` }];
    },
    apply(task, props) {
      for (const { name, value, unreadable } of props) {
        if (name !== PROP.TaskNotes.Notes || typeof value !== 'string' || !value) continue;
        try {
          const parsed: unknown = JSON.parse(value);
          if (Array.isArray(parsed) && parsed.every(note => typeof note?.text === 'string'
            && (note.id === undefined || typeof note.id === 'string') && (note.done === undefined || typeof note.done === 'boolean'))) {
            if (parsed.length > 0) task.notes = parsed;
            continue;
          }
        } catch { }
        unreadable?.();
      }
    },
  },
  {
    name: PSET.TaskAppearance, psetSeed: 'pset_appear_', relSeed: 'rel_appear_',
    readProps: propList(PROP.TaskAppearance),
    write(task) {
      return task.color ? [{ name: PROP.TaskAppearance.Color, value: `IFCTEXT(${ifcStr(task.color)})` }] : null;
    },
    apply(task, props) {
      for (const { name, value } of props) if (name === PROP.TaskAppearance.Color && typeof value === 'string' && value) task.color = value;
    },
  },
  {
    name: PSET.Analysis, psetSeed: 'pset_ana_', relSeed: 'rel_ana_',
    readProps: propList(PROP.Analysis),
    write(_task, options) {
      const floats = options?.exactFloat && recordsJson(EXACT_FLOAT_KEYS, options.exactFloat);
      return floats ? [{ name: EXACT_FLOAT_PROP, value: `IFCTEXT(${ifcJson(floats)})` }] : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Analysis.InterferingFloat && typeof value === 'number') task.time.interferingFloat = value;
        else if (name === PROP.Analysis.IsNearCritical && typeof value === 'boolean') task.time.isNearCritical = value;
        else if (name === PROP.Analysis.FloatPath && typeof value === 'number') task.time.floatPath = Math.round(value);
        else if (name === EXACT_FLOAT_PROP) {
          const floats = parseExactFloat(value);
          if (floats) exactFloatRead.set(task, floats);
        }
      }
    },
  },
  {
    name: PSET.Splits, psetSeed: 'pset_splits_', relSeed: 'rel_splits_',
    readProps: propList(PROP.Splits),
    write(task) {
      const gaps = task.splitGaps;
      if (!gaps || gaps.length === 0) return null;
      return [{ name: PROP.Splits.Splits, value: `IFCTEXT(${ifcJson(gaps)})` }];
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name !== PROP.Splits.Splits || typeof value !== 'string' || !value) continue;
        try {
          const parsed: unknown = JSON.parse(value);
          const isValidGap = (g: unknown): g is TaskSplitGap =>
            !!g && typeof g === 'object'
            && typeof (g as TaskSplitGap).afterMinutes === 'number'
            && typeof (g as TaskSplitGap).gapMinutes === 'number';
          if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isValidGap)) {
            task.splitGaps = parsed.map(g => g.source === 'leveling' || g.source === 'user'
              ? { afterMinutes: g.afterMinutes, gapMinutes: g.gapMinutes, source: g.source }
              : { afterMinutes: g.afterMinutes, gapMinutes: g.gapMinutes });
          }
        } catch { }
      }
    },
  },
  {
    name: PSET.Manual, psetSeed: 'pset_man_', relSeed: 'rel_man_',
    readProps: propList(PROP.Manual),
    write(task) {
      return task.manuallyScheduled ? [{ name: PROP.Manual.ManuallyScheduled, value: 'IFCBOOLEAN(.T.)' }] : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Manual.ManuallyScheduled) { if (value === true) task.manuallyScheduled = true; }
      }
    },
  },
  {
    name: PSET.Resume, psetSeed: 'pset_resume_', relSeed: 'rel_resume_',
    readProps: propList(PROP.Resume),
    write(task) {
      const t = task.time;
      const props: PropSpec[] = [];
      if (t.resume) props.push({ name: PROP.Resume.Resume, value: `IFCTEXT(${ifcStr(t.resume)})` });
      if (t.stop) props.push({ name: PROP.Resume.Stop, value: `IFCTEXT(${ifcStr(t.stop)})` });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Resume.Resume && typeof value === 'string' && value) task.time.resume = value;
        else if (name === PROP.Resume.Stop && typeof value === 'string' && value) task.time.stop = value;
      }
    },
  },
  {
    name: PSET.Window, psetSeed: 'pset_win_', relSeed: 'rel_win_',
    readProps: propList(PROP.Window),
    write(task) {
      const props: PropSpec[] = [];
      if (task.timephasedFinishFloor) props.push({ name: PROP.Window.FinishFloor, value: `IFCTEXT(${ifcStr(task.timephasedFinishFloor)})` });
      if (task.timephasedStartAnchor) props.push({ name: PROP.Window.StartAnchor, value: `IFCTEXT(${ifcStr(task.timephasedStartAnchor)})` });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (!isTimephasedDate(value)) continue;
        if (name === PROP.Window.FinishFloor) task.timephasedFinishFloor = value;
        else if (name === PROP.Window.StartAnchor) task.timephasedStartAnchor = value;
      }
    },
  },
  {
    name: PSET.Contours, psetSeed: 'pset_contours_', relSeed: 'rel_contours_',
    readProps: propList(PROP.Contours),
    write(task) {
      const contours = task.timephasedContours;
      if (!contours || contours.length === 0) return null;
      return [{ name: PROP.Contours.Contours, value: `IFCTEXT(${ifcJson(contours)})` }];
    },
    apply(task, props) {
      const isValidPeriod = (p: unknown): p is TimephasedContourPeriod =>
        !!p && typeof p === 'object'
        && typeof (p as TimephasedContourPeriod).afterMinutes === 'number'
        && typeof (p as TimephasedContourPeriod).minutes === 'number'
        && typeof (p as TimephasedContourPeriod).workMinutes === 'number'
        && ((p as TimephasedContourPeriod).kind === 'actual' || (p as TimephasedContourPeriod).kind === 'remaining');
      const isValidContour = (c: unknown): c is TaskTimephasedContour =>
        !!c && typeof c === 'object'
        && (typeof (c as TaskTimephasedContour).resourceUid === 'number' || (c as TaskTimephasedContour).resourceUid === null)
        && ((c as TaskTimephasedContour).resourceId === undefined || typeof (c as TaskTimephasedContour).resourceId === 'string')
        && Array.isArray((c as TaskTimephasedContour).periods)
        && (c as TaskTimephasedContour).periods.every(isValidPeriod);
      for (const { name, value } of props) {
        if (name !== PROP.Contours.Contours || typeof value !== 'string' || !value) continue;
        try {
          const parsed: unknown = JSON.parse(value);
          if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isValidContour)) {
            task.timephasedContours = parsed;
          }
        } catch { }
      }
    },
  },
  {
    name: PSET.MspTaskType, psetSeed: 'pset_mtt_', relSeed: 'rel_mtt_',
    readProps: propList(PROP.MspTaskType),
    write(task) {
      const props: PropSpec[] = [];
      if (task.mspTaskType) props.push({ name: PROP.MspTaskType.MspTaskType, value: `IFCLABEL(${ifcStr(task.mspTaskType)})` });
      if (task.effortDriven) props.push({ name: PROP.MspTaskType.EffortDriven, value: 'IFCBOOLEAN(.T.)' });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      const valid: readonly MspTaskType[] = ['FIXED_UNITS', 'FIXED_DURATION', 'FIXED_WORK'];
      for (const { name, value } of props) {
        if (name === PROP.MspTaskType.EffortDriven) { if (value === true) task.effortDriven = true; continue; }
        if (name === PROP.MspTaskType.MspTaskType && typeof value === 'string' && (valid as readonly string[]).includes(value)) {
          task.mspTaskType = value as MspTaskType;
        }
      }
    },
  },
  {
    name: PSET.P6Progress, psetSeed: 'pset_p6prog_', relSeed: 'rel_p6prog_',
    readProps: propList(PROP.P6Progress),
    write(task) {
      const props: PropSpec[] = [];
      if (task.p6ProjectId) props.push({ name: PROP.P6Progress.ProjectId, value: `IFCTEXT(${ifcStr(task.p6ProjectId)})` });
      if (task.p6TaskId) props.push({ name: PROP.P6Progress.TaskId, value: `IFCTEXT(${ifcStr(task.p6TaskId)})` });
      if (task.p6ExplicitTargetWindow === true) props.push({ name: PROP.P6Progress.ExplicitTargetWindow, value: 'IFCBOOLEAN(.T.)' });
      if (task.p6CompletePctType) props.push({ name: PROP.P6Progress.CompletePctType, value: `IFCLABEL(${ifcStr(task.p6CompletePctType)})` });
      if (task.p6ExpectedFinish) props.push({ name: PROP.P6Progress.ExpectedFinish, value: `IFCTEXT(${ifcStr(task.p6ExpectedFinish)})` });
      if (task.p6DurationType) props.push({ name: PROP.P6Progress.DurationType, value: `IFCLABEL(${ifcStr(task.p6DurationType)})` });
      if (task.p6ActivityType) props.push({ name: PROP.P6Progress.ActivityType, value: `IFCLABEL(${ifcStr(task.p6ActivityType)})` });
      if (task.p6SuspendResume === false) props.push({ name: PROP.P6Progress.SuspendResume, value: 'IFCBOOLEAN(.F.)' });
      else if (hasValidP6SuspendResume(task)) props.push({ name: PROP.P6Progress.SuspendResume, value: 'IFCBOOLEAN(.T.)' });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      const completePctTypes: readonly P6CompletePctType[] = ['CP_Drtn', 'CP_Phys', 'CP_Units'];
      const durationTypes: readonly P6DurationType[] = ['DT_FixedDrtn', 'DT_FixedDUR2', 'DT_FixedRate', 'DT_FixedQty'];
      const activityTypes: readonly P6ActivityType[] = ['TT_Task', 'TT_Rsrc', 'TT_LOE', 'TT_Mile', 'TT_FinMile', 'TT_WBS'];
      for (const { name, value } of props) {
        if (name === PROP.P6Progress.ExplicitTargetWindow) { if (value === true) task.p6ExplicitTargetWindow = true; continue; }
        if (name === PROP.P6Progress.SuspendResume) { if (typeof value === 'boolean') task.p6SuspendResume = value; continue; }
        if (typeof value !== 'string' || !value) continue;
        if (name === PROP.P6Progress.ProjectId) task.p6ProjectId = value;
        else if (name === PROP.P6Progress.TaskId) task.p6TaskId = value;
        else if (name === PROP.P6Progress.ExpectedFinish) task.p6ExpectedFinish = value;
        else if (name === PROP.P6Progress.DurationType && (durationTypes as readonly string[]).includes(value)) task.p6DurationType = value as P6DurationType;
        else if (name === PROP.P6Progress.ActivityType && (activityTypes as readonly string[]).includes(value)) task.p6ActivityType = value as P6ActivityType;
        else if (name === PROP.P6Progress.CompletePctType && (completePctTypes as readonly string[]).includes(value)) {
          task.p6CompletePctType = value as P6CompletePctType;
        }
      }
    },
  },
  {
    name: PSET.Summary, psetSeed: 'pset_sum_', relSeed: 'rel_sum_',
    readProps: propList(PROP.Summary),
    write(task) {
      return task.isSummary === true
        ? [{ name: PROP.Summary.IsSummary, value: 'IFCBOOLEAN(.T.)' }]
        : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.Summary.IsSummary && value === true) task.isSummary = true;
      }
    },
  },
  {
    name: PSET.WorkRule, psetSeed: 'pset_wrl_', relSeed: 'rel_wrl_',
    readProps: propList(PROP.WorkRule),
    write(task, options) {
      const props: PropSpec[] = [];
      if (task.workRule) props.push({ name: PROP.WorkRule.WorkRule, value: `IFCLABEL(${ifcStr(task.workRule)})` });
      const records = options?.dayMeasureDurations && recordsJson(DAY_MEASURE_DURATION_KEYS, options.dayMeasureDurations);
      if (records) props.push({ name: DAY_MEASURE_DURATIONS_PROP, value: `IFCTEXT(${ifcJson(records)})` });
      const exact = options?.exactMinutes && recordsJson(EXACT_MINUTES_KEYS, options.exactMinutes);
      if (exact) props.push({ name: EXACT_MINUTES_PROP, value: `IFCTEXT(${ifcJson(exact)})` });
      return props.length > 0 ? props : null;
    },
    apply(task, props) {
      for (const { name, value } of props) {
        if (name === PROP.WorkRule.WorkRule && typeof value === 'string' && (WORK_RULES as readonly string[]).includes(value)) {
          task.workRule = value as WorkRule;
        } else if (name === DAY_MEASURE_DURATIONS_PROP) {
          const records = parseDayMeasureDurations(value);
          if (records) dayMeasureDurationsRead.set(task, records);
        } else if (name === EXACT_MINUTES_PROP) {
          const records = parseExactMinutes(value);
          if (records) exactMinutesRead.set(task, records);
        }
      }
    },
  },
];

export const PER_TASK_PSET_BY_NAME: Map<string, PerTaskPset> =
  new Map(PER_TASK_PSETS.map(d => [d.name, d]));

export const OWN_PSET_PROPERTY_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.fromEntries(
  (Object.keys(PROP) as (keyof typeof PROP)[])
    .filter(key => !PER_TASK_PSET_BY_NAME.has(PSET[key]))
    .map(key => [PSET[key], propList(PROP[key])]),
));

export const ACTIVITY_CODE_ID_SUFFIX = ' #id';

export const IFC_NAME_LIMIT = 255;

const suffixed = (label: string, n: number, limit: number): string => {
  const suffix = ` (${n})`;
  const chars = [...label];
  return (chars.length + suffix.length <= limit ? label : chars.slice(0, limit - suffix.length).join('')) + suffix;
};

export function distinctPropertyNames(labels: readonly string[], options: {
  readonly reserved?: Iterable<string>;
  readonly keepsLabel?: (index: number) => boolean;
  readonly needsValueId?: (index: number) => boolean;
  readonly boundTo?: (index: number) => string | undefined;
} = {}): string[] {
  const lastAt = new Map<string, number>();
  labels.forEach((label, i) => lastAt.set(label, i));
  const bound = labels.map((_, i) => options.boundTo?.(i));
  const boundNames = new Set(bound.filter((name): name is string => name !== undefined));
  const taken = new Set<string>([...labels, ...(options.reserved ?? []), ...boundNames]);
  const next = new Map<string, number>();
  return labels.map((label, i) => {
    const boundName = bound[i];
    if (boundName !== undefined) return boundName;
    const withId = options.needsValueId?.(i);
    const limit = IFC_NAME_LIMIT - (withId ? ACTIVITY_CODE_ID_SUFFIX.length : 0);
    const freeId = (name: string) => !withId || !taken.has(name + ACTIVITY_CODE_ID_SUFFIX);
    if (lastAt.get(label) === i && (label.length <= limit || [...label].length <= limit)
      && !boundNames.has(label) && freeId(label) && (options.keepsLabel?.(i) ?? true)) return label;
    let n = next.get(label) ?? 2;
    let written = suffixed(label, n, limit);
    while (taken.has(written) || !freeId(written)) written = suffixed(label, ++n, limit);
    next.set(label, n + 1);
    taken.add(written);
    return written;
  });
}

export interface KeptSetMember {
  readonly name: string;
  readonly type: string;
  readonly template: boolean;
  readonly ownSet: boolean;
  readonly replaceable: boolean;
  readonly task?: string;
}

export interface KeptStructureMembers {
  readonly members: ReadonlyMap<string, readonly KeptSetMember[]>;
  readonly sourceFieldIds: ReadonlySet<string>;
  readonly sharedNames: ReadonlyMap<string, SharedDefinitionName>;
}

export interface SharedDefinitionName {
  readonly title: string;
  readonly written: string;
}

function sharedNameOf(structure: KeptStructureMembers | undefined, def: { readonly id: string; readonly name: string }): string | undefined {
  const shared = structure?.sharedNames.get(def.id);
  return shared && (def.name === shared.title || def.name === shared.written) ? shared.written : undefined;
}

export function customFieldWrittenNames(
  defs: readonly { readonly id: string; readonly name: string }[],
  tasks: readonly { readonly id: string; readonly customFields?: Readonly<Record<string, unknown>> }[],
  structure?: KeptStructureMembers,
): string[] | undefined {
  const kept = structure?.members.get(PSET.CustomFields) ?? [];
  const boundTo = (i: number) => sharedNameOf(structure, defs[i]);
  if (kept.length === 0 && defs.every((_, i) => boundTo(i) === undefined)) {
    const labels = defs.map(def => def.name);
    return new Set(labels).size === labels.length && labels.every(l => l.length <= IFC_NAME_LIMIT) ? undefined : distinctPropertyNames(labels);
  }
  const fieldsOf = new Map(tasks.map(task => [task.id, task.customFields]));
  const replaces = (member: KeptSetMember, defId: string) => member.ownSet && member.replaceable && !structure!.sourceFieldIds.has(defId) && (member.template
    ? member.type === 'IFCSIMPLEPROPERTYTEMPLATE'
    : member.type === 'IFCPROPERTYSINGLEVALUE' && member.task !== undefined && Object.prototype.hasOwnProperty.call(fieldsOf.get(member.task) ?? {}, defId));
  return distinctPropertyNames(defs.map(def => def.name), {
    reserved: kept.map(member => member.name),
    keepsLabel: i => kept.every(member => member.name !== defs[i].name || replaces(member, defs[i].id)),
    boundTo,
  });
}

export function activityCodeWrittenNames(
  types: readonly { readonly id: string; readonly name: string; readonly values: readonly { readonly code: string }[] }[],
  structure?: KeptStructureMembers,
): string[] | undefined {
  if (!types.length) return undefined;
  const kept = new Set<string>();
  for (const member of structure?.members.get(PSET.ActivityCodes) ?? []) {
    kept.add(member.name);
    if (member.type === 'IFCPROPERTYSINGLEVALUE' && member.name.endsWith(ACTIVITY_CODE_ID_SUFFIX)) {
      kept.add(member.name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length));
    }
  }
  const labels = types.map(type => type.name);
  const boundTo = (i: number) => sharedNameOf(structure, types[i]);
  if (!kept.size && types.every((_, i) => boundTo(i) === undefined) && new Set(labels).size === labels.length
    && labels.every(l => l.length <= IFC_NAME_LIMIT - ACTIVITY_CODE_ID_SUFFIX.length && !l.endsWith(ACTIVITY_CODE_ID_SUFFIX))) return undefined;
  return distinctPropertyNames(labels, {
    reserved: kept,
    keepsLabel: i => !kept.has(labels[i]),
    boundTo,
    needsValueId: i => {
      const values = types[i].values;
      return values.length > 1 && new Set(values.map(v => v.code)).size !== values.length;
    },
  });
}

export interface WrittenNamesRecord {
  readonly customFieldDefs?: Readonly<Record<string, string>>;
  readonly activityCodeTypes?: Readonly<Record<string, string>>;
}

type WrittenSet = { readonly defs: readonly { readonly id: string; readonly name: string }[]; readonly names: readonly string[] };

export function writtenNamesRecord(sets: { readonly [K in keyof WrittenNamesRecord]?: WrittenSet }): WrittenNamesRecord | undefined {
  const record: Record<string, Record<string, string>> = {};
  for (const [key, set] of Object.entries(sets)) {
    if (!set) continue;
    const differing = set.defs.flatMap((def, i) => (set.names[i] === def.name ? [] : [[def.id, set.names[i]] as const]));
    if (differing.length > 0) record[key] = Object.fromEntries(differing);
  }
  return Object.keys(record).length > 0 ? record : undefined;
}

export function parseWrittenNamesRecord(value: unknown, carry?: () => void): WrittenNamesRecord | undefined {
  if (typeof value !== 'string') return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { carry?.(); return undefined; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) { carry?.(); return undefined; }
  const out: Record<string, Record<string, string>> = {};
  let expected = 0;
  for (const key of ['customFieldDefs', 'activityCodeTypes'] as const) {
    const names = (parsed as Record<string, unknown>)[key];
    if (names === null || typeof names !== 'object' || Array.isArray(names)) continue;
    const usable = Object.entries(names).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0);
    if (usable.length === 0) continue;
    out[key] = Object.fromEntries(usable);
    expected += 1 + usable.length;
  }
  if (carry && (!expected || value.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length !== expected + 1)) carry();
  return out;
}

export function recordedWrittenNames(
  defs: readonly { readonly id?: unknown; readonly name?: unknown }[],
  recorded: Readonly<Record<string, string>> | undefined,
): (string | undefined)[] {
  return defs.map(def => {
    if (typeof def.name !== 'string') return undefined;
    const written = recorded && typeof def.id === 'string' && Object.prototype.hasOwnProperty.call(recorded, def.id) ? recorded[def.id] : undefined;
    return written ?? def.name;
  });
}

export const OWN_TEMPLATE_NAMES: readonly string[] = [PSET.CustomFields, PSET.ActivityCodes];

export type PsetOwnerKind = 'project' | 'schedule' | 'calendar' | 'resource' | 'task';

export const PSET_OWNER_KIND: { readonly [K in keyof typeof PSET]: PsetOwnerKind } = {
  TaskIdentity: 'task',
  Constraints: 'task',
  ExternalLink: 'task',
  Hammock: 'task',
  Milestone: 'task',
  Leveling: 'task',
  TaskNotes: 'task',
  TaskAppearance: 'task',
  Analysis: 'task',
  Splits: 'task',
  Manual: 'task',
  Resume: 'task',
  Window: 'task',
  DurationWalks: 'task',
  Contours: 'task',
  MspTaskType: 'task',
  WorkRule: 'task',
  P6Progress: 'task',
  Summary: 'task',
  ProjectSettings: 'project',
  StructureMeta: 'project',
  TaskTypes: 'project',
  CustomFields: 'task',
  ActivityCodes: 'task',
  Resource: 'resource',
  Assignments: 'task',
  Timephased: 'task',
  Baselines: 'schedule',
  SchedulingOptions: 'schedule',
  SchedulingProfile: 'schedule',
  ImportProvenance: 'schedule',
  XerSourceArchive: 'project',
  XerDocument: 'project',
  RecoveryForeignSource: 'project',
  Sequences: 'schedule',
  Calendar: 'calendar',
  Library: 'project',
  Project: 'project',
};

export const PSET_OWNER_KIND_BY_NAME: ReadonlyMap<string, PsetOwnerKind> = new Map(
  (Object.keys(PSET) as (keyof typeof PSET)[]).map(key => [PSET[key], PSET_OWNER_KIND[key]]),
);

const ONE_PSET_PER_OWNER_KINDS: ReadonlySet<PsetOwnerKind> = new Set<PsetOwnerKind>(['project', 'schedule']);

export function isOnePerOwnerPset(name: string): boolean {
  const kind = PSET_OWNER_KIND_BY_NAME.get(name);
  return kind !== undefined && ONE_PSET_PER_OWNER_KINDS.has(kind);
}

export type OnePerOwnerKind = 'project' | 'schedule';

export function registerPsetOwner<T>(name: string, owners: { readonly [K in OnePerOwnerKind]: () => T | undefined }): T | undefined {
  const kind = PSET_OWNER_KIND_BY_NAME.get(name);
  return kind !== undefined && ONE_PSET_PER_OWNER_KINDS.has(kind) ? owners[kind as OnePerOwnerKind]() : undefined;
}

export function readRegisterPset<P>(psetsInFileOrder: Iterable<P>, relatedToOwner: (pset: P) => boolean): P | undefined {
  for (const pset of psetsInFileOrder) if (relatedToOwner(pset)) return pset;
  return undefined;
}
