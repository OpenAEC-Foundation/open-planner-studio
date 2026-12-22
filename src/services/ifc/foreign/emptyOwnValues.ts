import type { StepIndex } from './stepScanner';
import { psetOwners } from './mergeValidation';
import { isTimephasedDate, OPS_JSON_PROPS, PROP, PSET } from '../ifcPsets';
import { stepText } from '../stepLexical';

export type EmptyForm = 'nothing' | 'blank' | 'space' | 'list' | 'object';

const TYPED = /^IFC\w+\s*\(\s*('[\s\S]*')\s*\)$/i;
const EMPTY_LIST = /^[ \t\n\r]*\[[ \t\n\r]*\][ \t\n\r]*$/;
const EMPTY_OBJECT = /^[ \t\n\r]*\{[ \t\n\r]*\}[ \t\n\r]*$/;

export function emptyForm(token: string | undefined): EmptyForm | undefined {
  const t = (token ?? '').trim();
  if (t === '$') return 'nothing';
  const quoted = TYPED.exec(t)?.[1];
  if (quoted === undefined) return undefined;
  const text = stepText(quoted);
  if (text === '') return 'blank';
  if (text.trim() === '') return 'space';
  if (EMPTY_LIST.test(text)) return 'list';
  if (EMPTY_OBJECT.test(text)) return 'object';
  return undefined;
}

type Forms = 'NB' | 'NBLO' | 'NBSLO';
const NB: Forms = 'NB', NBLO: Forms = 'NBLO', NBSLO: Forms = 'NBSLO';
const LETTER: Readonly<Record<string, EmptyForm>> = { N: 'nothing', B: 'blank', S: 'space', L: 'list', O: 'object' };

type Table = { readonly [K in keyof typeof PROP]?: { readonly [P in keyof (typeof PROP)[K]]?: Forms } };

const TABLE: Table = {
  TaskIdentity: { InternalTaskId: NB },
  Constraints: { ConstraintDate: NB, ConstraintDate2: NB, ConstraintType: NBSLO, ConstraintType2: NBSLO, Deadline: NB, Hard: NBSLO },
  ExternalLink: { Links: NBSLO },
  Hammock: { IsHammock: NBSLO },
  Milestone: { AtDayEnd: NBSLO, Mandatory: NBSLO, MilestoneKind: NBSLO },
  Leveling: { LevelingDelay: NBSLO, LevelingDelayElapsed: NBSLO, LevelingDelayMinutes: NBSLO },
  TaskNotes: { Notes: NBSLO },
  TaskAppearance: { Color: NB },
  Analysis: { ExactFloat: NBSLO, FloatPath: NBSLO, InterferingFloat: NBSLO, IsNearCritical: NBSLO },
  Splits: { Splits: NBSLO },
  Manual: { ManuallyScheduled: NBSLO },
  Resume: { Resume: NB, Stop: NB },
  Window: { FinishFloor: NB, StartAnchor: NB },
  DurationWalks: { DurationWalks: NBSLO },
  Contours: { Contours: NBSLO },
  MspTaskType: { EffortDriven: NBSLO, MspTaskType: NBSLO },
  WorkRule: { DayMeasureDurations: NBSLO, ExactMinutes: NBSLO, WorkRule: NBSLO },
  P6Progress: { ActivityType: NBSLO, CompletePctType: NBSLO, DurationType: NBSLO, ExpectedFinish: NB, ExplicitTargetWindow: NBSLO, ProjectId: NB, SuspendResume: NBSLO, TaskId: NB },
  Summary: { IsSummary: NBSLO },
  ProjectSettings: { AnchorsFromOpenDocuments: NBSLO, CompanyId: NB, CompanyName: NB, CreatedAt: NB, DefaultTaskDurationUnit: NBSLO, DefaultWorkRule: NBSLO, DependentProjectsFolder: NB, IfcSchemaConfirmed: NBSLO, IfcSchemaUnconfirmed: NBSLO, InternalProjectId: NB, ModifiedAt: NB, P6ProjectCode: NB, ProgressMode: NBSLO, ProjectDataInSettings: NBSLO, StatusDate: NB, wbsAutoNumber: NBSLO },
  StructureMeta: { structure: NBLO, structureUpdate: NBSLO },
  TaskTypes: { TaskTypes: NBSLO },
  Resource: { AvailabilitySteps: NBSLO, Color: NBSLO, CostPerHour: NBSLO, LibraryOrigin: NBSLO, MaxUnits: NBSLO, ParentGuid: NBSLO, UnitOfMeasure: NB },
  Timephased: { Windows: NBSLO },
  Baselines: { ActiveBaselineId: NB, Baselines: NBSLO, ComparedBaselineIds: NBSLO, TaskGuids: NBSLO },
  SchedulingOptions: { SchedulingOptions: NBSLO },
  SchedulingProfile: { SchedulingProfile: NBSLO },
  ImportProvenance: { SourceFormat: NBSLO, UnchangedSinceImport: NBSLO },
  XerSourceArchive: { Bom: NBSLO, ByteChunkCount: NBSLO, ByteChunkSize: NBSLO, ByteLength: NBSLO, DiagnosticsByteLength: NBSLO, DiagnosticsChunkCount: NBSLO, DiagnosticsSha256: NBSLO, Encoding: NBSLO, Format: NBSLO, Newline: NBSLO, SchemaVersion: NBSLO, Sha256: NBSLO, StorageFormat: NBSLO },
  XerDocument: { ArchiveSha256: NBSLO, SourceProjectId: NBSLO },
  RecoveryForeignSource: { ByteLength: NBSLO, Sha256: NBSLO, SourcePath: NB, SourceSiteFileId: NB },
  Sequences: { DayMeasureLags: NBSLO, ExactMinuteLags: NBSLO, P6StartAtPredecessorFinishBoundarySequenceGuids: NBSLO },
  Calendar: { BreakChoice: NB, GeneratedFromYear: NBSLO, GeneratedToYear: NBSLO, HoursPerDay: NBSLO, IsHourCalendar: NBSLO, LegacyWorkTimeIds: NBSLO, LibraryOrigin: NBSLO, LiteralTimes: NBSLO, P6NonWorkPenaltyDates: NB, P6NonWorkPenaltyDatesState: NBSLO, P6Source: NBSLO, Region: NB, RuleSetId: NB, SimpleBreakDuration: NBSLO, SimpleBreakStart: NBSLO, WorkEndHour: NBSLO, WorkStartHour: NBSLO, WorkingExceptionIds: NBSLO },
  Library: { pool: NBSLO },
  Project: { TimeModel: NBSLO },
};

const READS_ABSENT: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<EmptyForm>>> = new Map(Object.entries(TABLE).map(([key, props]) => [
  PSET[key as keyof typeof PSET],
  new Map(Object.entries(props as Record<string, Forms>).map(([prop, forms]) => [prop, new Set([...forms].map(c => LETTER[c]))])),
]));

export function isEmptyOwnValue(pset: string, prop: string, args: readonly string[] | undefined): boolean {
  if (pset === PSET.Window && (prop === PROP.Window.FinishFloor || prop === PROP.Window.StartAnchor)) {
    const quoted = TYPED.exec(args?.[2]?.trim() ?? '')?.[1];
    if (quoted !== undefined) return !isTimephasedDate(stepText(quoted));
  }
  const form = emptyForm(args?.[2]);
  if (form === undefined || READS_ABSENT.get(pset)?.get(prop)?.has(form) !== true) return false;
  return form !== 'space' || OPS_JSON_PROPS.get(pset)?.has(prop) !== true || !args!.some(arg => arg.includes('\\'));
}

function emptyMember(index: StepIndex, pset: string, prop: number): boolean {
  return index.type(prop) === 'IFCPROPERTYSINGLEVALUE' && isEmptyOwnValue(pset, index.name(prop) ?? '', index.argTokens(prop));
}

export function holdsOnlyEmptyValues(index: StepIndex, pset: number, member: (prop: number) => boolean): boolean {
  const name = index.name(pset) ?? '';
  const props = index.refsAt(pset, 4).filter(p => p >= 0 && member(p));
  return READS_ABSENT.has(name) && props.length > 0 && props.every(p => emptyMember(index, name, p));
}

export interface EmptyOwnPset {
  readonly pset: number;
  readonly rel: number;
  readonly rels: readonly number[];
  readonly owners: readonly number[];
  readonly props: readonly number[];
  readonly onlyEmpty: boolean;
}

export function emptyOwnPsets(index: StepIndex, classes: Uint8Array): EmptyOwnPset[] {
  const out: EmptyOwnPset[] = [];
  for (let pset = 0; pset < index.count; pset++) {
    if (classes[pset] !== 1 || index.type(pset) !== 'IFCPROPERTYSET') continue;
    const name = index.name(pset) ?? '';
    if (!READS_ABSENT.has(name)) continue;
    const members = [...new Set(index.refsAt(pset, 4).filter(p => p >= 0 && classes[p] === 1))];
    const props = members.filter(p => emptyMember(index, name, p));
    if (props.length === 0) continue;
    const rels: number[] = [];
    for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
      const from = index.inSource(k);
      if (from >= 0 && index.inArg(k) === 5 && index.type(from) === 'IFCRELDEFINESBYPROPERTIES') rels.push(from);
    }
    out.push({ pset, rel: rels.length === 1 && classes[rels[0]] === 1 ? rels[0] : -1, rels: rels.filter(rel => classes[rel] === 1),
      owners: psetOwners(index, pset).filter(o => o >= 0), props,
      onlyEmpty: props.length === members.length });
  }
  return out;
}
