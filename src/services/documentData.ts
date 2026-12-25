import { ifcGuid128, ifcObjectSeed, withRegeneratedJson, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { WithheldTaskTimeField } from '@/services/ifc/ifcTaskSlots';
import type { ReadImportResult, RecordedTimesOrigin } from '@/services/importTypes';
import type { DocumentPayload } from '@/state/documentContract';
import { migrateToMinuteModel } from '@/state/migrations/minuteModel';
import { unrecordedExportFields } from '@/state/recordedDatesSelectors';
import { hasTaskTypeData } from '@/state/taskTypesVisibility';
import { normalizeComparedBaselines } from '@/types/baseline';
import type { Project } from '@/types/project';
import { projectForWbsRoundTrip } from '@/utils/wbs';
import { isInheritedKey } from '@/utils/guards';
import { recordById } from '@/utils/collections';
import { xerProjectCode } from '@/utils/xerDocumentName';

type ImportedDocumentData = Pick<DocumentPayload,
  | 'project' | 'calendar' | 'tasks' | 'sequences' | 'resources' | 'assignments' | 'calendars'
  | 'activityCodeTypes' | 'customFieldDefs' | 'customTaskTypes' | 'baselines' | 'activeBaselineId' | 'comparedBaselineIds'
  | 'xerImportMetadata' | 'xerSourceArchive' | 'xerSourceProjectId' | 'ifcSource' | 'foreignSourceMark' | 'ifcxReferences'
  | 'taskTypesVisible' | 'importPristine' | 'xerArchiveIssue' | 'ifcGlobalIds' | 'ifcLiteralCalendarIds' | 'ifcUnreadableJson' | 'minuteModelPending'>;

function withoutUnsafeCompany(project: Project): Project {
  if (!project.companyId || !isInheritedKey(project.companyId)) return project;
  const { companyId: _companyId, companyName: _companyName, ...rest } = project;
  return rest;
}

export function documentDataFromImport(parsed: ReadImportResult): ImportedDocumentData {
  const data: ImportedDocumentData = {
    project: withoutUnsafeCompany(parsed.project),
    calendar: parsed.calendar,
    tasks: parsed.tasks,
    sequences: parsed.sequences,
    resources: parsed.resources,
    assignments: parsed.assignments,
    calendars: parsed.resourceCalendars ?? [],
    activityCodeTypes: parsed.activityCodeTypes ?? [],
    customFieldDefs: parsed.customFieldDefs ?? [],
    customTaskTypes: parsed.customTaskTypes ?? [],
    baselines: parsed.baselines ?? [],
    activeBaselineId: parsed.activeBaselineId ?? null,
    comparedBaselineIds: normalizeComparedBaselines(parsed.comparedBaselineIds, parsed.baselines ?? [], parsed.activeBaselineId ?? null),
    xerImportMetadata: parsed.xer ?? null,
    xerSourceArchive: parsed.xerSourceArchive ?? null,
    xerSourceProjectId: parsed.xer?.sourceProjectId ?? parsed.xerSourceProjectId ?? null,
    ifcSource: parsed.ifcSource ?? null,
    ifcxReferences: parsed.ifcxReferences ?? null,
    foreignSourceMark: null,
    taskTypesVisible: hasTaskTypeData(parsed.tasks, parsed.assignments, parsed.project),
    importPristine: parsed.importPristine ?? isFreshImportOrigin(parsed.recordedTimesOrigin),
    xerArchiveIssue: parsed.xerArchiveIssue ?? null,
    ifcGlobalIds: parsed.ifcGlobalIds ?? xerTaskGlobalIds(parsed),
    ifcLiteralCalendarIds: parsed.ifcLiteralCalendarIds ?? null,
    ifcUnreadableJson: parsed.ifcUnreadableJson ?? null,
    minuteModelPending: false,
  };
  const migrated = migrateToMinuteModel(data, { timeModel: parsed.timeModel, milestonesAtDayEnd: parsed.milestonesAtDayEnd });
  const opened = { ...migrated.payload, minuteModelPending: migrated.report.conversionPending };
  if (!opened.ifcUnreadableJson?.length) return opened;
  return { ...opened, ifcUnreadableJson: withRegeneratedJson(buildWriteIFCInput(opened, 'merge')) ?? null };
}

function xerTaskGlobalIds({ tasks, xer }: ReadImportResult): Record<string, string> | null {
  if (!xer?.sourceProjectId) return null;
  const schedule = `xer:${xer.sourceProjectId}:${xerProjectCode(xer) ?? ''}`;
  return Object.fromEntries(tasks.map(({ id }) => [ifcObjectSeed('task', id), ifcGuid128(`${schedule}:${id}`)]));
}

export function isFreshImportOrigin(origin: RecordedTimesOrigin | undefined): boolean {
  return origin === 'xer' || origin === 'p6xml' || origin === 'mspdi' || origin === 'mpp' || origin === 'csv' || origin === 'ifc';
}

export type IFCSaveSource = Pick<
  DocumentPayload,
  | 'project'
  | 'calendar'
  | 'tasks'
  | 'sequences'
  | 'resources'
  | 'assignments'
  | 'activityCodeTypes'
  | 'customFieldDefs'
  | 'customTaskTypes'
  | 'calendars'
  | 'baselines'
  | 'activeBaselineId'
  | 'comparedBaselineIds'
  | 'ifcGlobalIds'
  | 'ifcLiteralCalendarIds'
  | 'ifcUnreadableJson'
  | 'ifcSource'
  | 'minuteModelPending'
>
  & Partial<Pick<DocumentPayload,
    | 'xerImportMetadata' | 'xerSourceArchive' | 'xerSourceProjectId' | 'importPristine'
    | 'recordedDates' | 'datesAsRecorded'
    | 'foreignSourceMark' | 'ifcxReferences'>>;

const IFC_SAVE_SOURCE_KEYS = {
  project: true, calendar: true, tasks: true, sequences: true, resources: true, assignments: true, activityCodeTypes: true,
  customFieldDefs: true, customTaskTypes: true, calendars: true, baselines: true, activeBaselineId: true, comparedBaselineIds: true,
  ifcGlobalIds: true, ifcLiteralCalendarIds: true, ifcUnreadableJson: true, ifcSource: true, minuteModelPending: true,
  xerImportMetadata: true, xerSourceArchive: true, xerSourceProjectId: true, importPristine: true, recordedDates: true,
  datesAsRecorded: true, foreignSourceMark: true, ifcxReferences: true,
} as const satisfies Record<keyof IFCSaveSource, true>;

export const IFC_SAVE_SOURCE_FIELDS = Object.keys(IFC_SAVE_SOURCE_KEYS) as readonly (keyof IFCSaveSource)[];

export type IFCWriteMode = 'merge' | 'planOnly';

export type IFCWriteInput = WriteIFCInput & { readonly writeMode: IFCWriteMode };

const ALL_COMPUTED_SLOTS: readonly WithheldTaskTimeField[] = [
  'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical',
];
function withheldFieldsFor(src: IFCSaveSource): WriteIFCInput['withheldTaskTimeFields'] {
  const recorded = src.recordedDates;
  if (!src.datesAsRecorded || !recorded) return undefined;
  const out: Record<string, readonly WithheldTaskTimeField[]> = recordById();
  for (const task of src.tasks) {
    const rec = recorded.times[task.id];
    const fields = rec ? unrecordedExportFields(rec) : ALL_COMPUTED_SLOTS;
    if (fields.length > 0) out[task.id] = fields;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildWriteIFCInput(src: IFCSaveSource, mode: IFCWriteMode): IFCWriteInput {
  const withheld = withheldFieldsFor(src);
  return {
    writeMode: mode,
    project: projectForWbsRoundTrip(src.project, src.tasks),
    minuteModelPending: src.minuteModelPending,
    calendar: src.calendar,
    tasks: src.tasks,
    sequences: src.sequences,
    resources: src.resources,
    assignments: src.assignments,
    activityCodeTypes: src.activityCodeTypes,
    customFieldDefs: src.customFieldDefs,
    customTaskTypes: src.customTaskTypes,
    resourceCalendars: src.calendars,
    baselines: src.baselines,
    activeBaselineId: src.activeBaselineId,
    comparedBaselineIds: src.comparedBaselineIds,
    xer: src.xerImportMetadata ?? undefined,
    xerSourceArchive: src.xerSourceArchive ?? undefined,
    xerSourceProjectId: src.xerSourceProjectId ?? undefined,
    ...(src.importPristine ? { importPristine: true } : {}),
    ...(withheld ? { withheldTaskTimeFields: withheld } : {}),
    ...(src.ifcGlobalIds ? { ifcGlobalIds: src.ifcGlobalIds } : {}),
    ...(src.ifcLiteralCalendarIds?.length ? { ifcLiteralCalendarIds: src.ifcLiteralCalendarIds } : {}),
    ...(src.ifcUnreadableJson?.length ? { ifcUnreadableJson: src.ifcUnreadableJson } : {}),
    ...(src.datesAsRecorded && src.recordedDates?.sourceFormat
      ? { recordedSourceFormat: src.recordedDates.sourceFormat } : {}),
  };
}
