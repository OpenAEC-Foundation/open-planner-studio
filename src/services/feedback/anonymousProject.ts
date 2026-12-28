import { DEFAULT_CALENDAR_ID } from '@/engine/calendar/defaultCalendar';
import type { AppState } from '@/state/appStore';
import { buildExportIFCInput, type IFCSaveSource } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { Baseline, BaselineTask } from '@/types/baseline';
import type { BoundedWorkingTime, WorkCalendar, WorkingException } from '@/types/calendar';
import type { Holiday } from '@/types/holiday';
import type { Project, SchedulingProfile } from '@/types/project';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Sequence } from '@/types/sequence';
import type {
  ActivityCodeType, ActivityCodeValue, CustomFieldDef, CustomFieldType, CustomFieldValue,
} from '@/types/structure';
import type { Task } from '@/types/task';
import type { CustomTaskType } from '@/types/taskType';
import { deriveWbsCodes } from '@/utils/wbs';

export const FEEDBACK_PROJECT_MAX_BYTES = 2 * 1024 * 1024;

type FieldRule = 'keep' | 'drop';
type FieldRules<T> = { readonly [K in keyof T]-?: FieldRule };

function keptFields<T extends object>(item: T, rules: FieldRules<T>): T {
  return Object.fromEntries(
    Object.entries(item).filter(([key]) => (rules as Record<string, FieldRule | undefined>)[key] === 'keep'),
  ) as T;
}

const TASK_FIELDS: FieldRules<Task> = {
  id: 'keep', name: 'drop', description: 'drop', wbsCode: 'drop', taskType: 'keep', customTaskTypeId: 'keep',
  status: 'keep', isMilestone: 'keep', milestoneKind: 'keep', mandatory: 'keep', priority: 'keep',
  levelingDelay: 'keep', levelingDelayMinutes: 'keep', levelingDelayElapsed: 'keep', splitGaps: 'keep',
  timephasedFinishFloor: 'keep', timephasedStartAnchor: 'keep', timephasedDurationWalks: 'keep',
  timephasedContours: 'keep', manuallyScheduled: 'keep', mspTaskType: 'keep', effortDriven: 'keep', workRule: 'keep',
  p6DurationType: 'keep', p6ActivityType: 'keep', p6ProjectId: 'drop', p6TaskId: 'drop',
  p6ExplicitTargetWindow: 'keep', p6CompletePctType: 'keep', p6ExpectedFinish: 'keep', p6SuspendResume: 'keep',
  isSummary: 'keep', parentId: 'keep', childIds: 'keep', time: 'keep', resourceIds: 'keep', color: 'keep',
  activityCodes: 'keep', customFields: 'drop', constraint: 'keep', constraint2: 'keep', isHammock: 'keep',
  externalLinks: 'drop', deadline: 'keep', calendarId: 'keep', notes: 'drop',
};

const RESOURCE_FIELDS: FieldRules<Resource> = {
  id: 'keep', name: 'drop', type: 'keep', description: 'drop', costPerHour: 'keep', availability: 'keep',
  maxUnits: 'keep', calendarId: 'keep', availabilitySteps: 'keep', unitOfMeasure: 'drop', parentId: 'keep',
  color: 'keep', libraryOrigin: 'drop',
};

const CALENDAR_FIELDS: FieldRules<WorkCalendar> = {
  id: 'keep', name: 'drop', description: 'drop', workDays: 'keep', workStartHour: 'keep', workEndHour: 'keep',
  hoursPerDay: 'keep', simpleBreakStartMinute: 'keep', simpleBreakDurationMinutes: 'keep', holidays: 'drop',
  generation: 'keep', workTime: 'keep', boundedWorkingTimes: 'drop', ifcTimePeriods: 'drop', shift: 'keep',
  libraryOrigin: 'drop', workingExceptions: 'drop', p6Source: 'keep', p6NonWorkPenaltyDates: 'keep',
  p6NonWorkPenaltyDatesState: 'keep',
};

const BASELINE_FIELDS: FieldRules<Baseline> = {
  id: 'keep', sourceProjectId: 'drop', name: 'drop', createdAt: 'keep', tasks: 'drop', projectEnd: 'keep',
  projectDuration: 'keep',
};

const BASELINE_TASK_FIELDS: FieldRules<BaselineTask> = {
  taskId: 'keep', sourceTaskId: 'drop', sourceTaskCode: 'drop', start: 'keep', finish: 'keep', duration: 'keep',
  isMilestone: 'keep', milestoneKind: 'keep', costCurve: 'keep',
};

const ACTIVITY_CODE_VALUE_FIELDS: FieldRules<ActivityCodeValue> = {
  id: 'keep', code: 'drop', description: 'drop', color: 'keep',
};

const HOLIDAY_FIELDS: FieldRules<Holiday> = { name: 'drop', startDate: 'keep', endDate: 'keep' };

const WORKING_EXCEPTION_FIELDS: FieldRules<WorkingException> = {
  name: 'drop', startDate: 'keep', endDate: 'keep', bands: 'keep',
};

const BOUNDED_WORKING_TIME_FIELDS: FieldRules<BoundedWorkingTime> = {
  name: 'drop', startDate: 'keep', endDate: 'keep', recurrence: 'keep', weekdays: 'keep', bands: 'keep',
};

const SEQUENCE_FIELDS: FieldRules<Sequence> = {
  id: 'keep', predecessorId: 'keep', successorId: 'keep', type: 'keep', lagDays: 'keep', lagMinutes: 'keep',
  lagUnit: 'keep', p6StartAtPredecessorFinishBoundary: 'keep', lagPercent: 'keep',
};

const ASSIGNMENT_FIELDS: FieldRules<ResourceAssignment> = {
  id: 'keep', taskId: 'keep', resourceId: 'keep', unitsPerDay: 'keep', plannedUnitsPerDay: 'keep', curve: 'keep',
  curveValues: 'keep', workWindowStart: 'keep', workWindowFinish: 'keep', plannedWorkMinutes: 'keep',
  actualWorkMinutes: 'keep', remainingWorkMinutes: 'keep', costAmount: 'keep',
};

const CUSTOM_FIELD_FIELDS: FieldRules<CustomFieldDef> = { id: 'keep', name: 'drop', type: 'keep' };

const CUSTOM_TASK_TYPE_FIELDS: FieldRules<CustomTaskType> = { id: 'keep', name: 'drop', color: 'keep' };

const SCHEDULING_PROFILE_FIELDS: FieldRules<SchedulingProfile> = {
  baseId: 'keep', id: 'keep', name: 'drop', overrides: 'keep',
};

const PROJECT_FIELDS: FieldRules<Project> = {
  id: 'keep', name: 'drop', description: 'drop', startDate: 'keep', endDate: 'keep', calendarId: 'keep',
  createdAt: 'keep', modifiedAt: 'keep', author: 'drop', company: 'drop', defaultTaskDurationUnit: 'keep',
  defaultWorkRule: 'keep', wbsAutoNumber: 'keep', showContractWeeks: 'keep', contractStartDate: 'keep',
  statusDate: 'keep', progressMode: 'keep', schedulingOptions: 'keep', schedulingProfile: 'drop', companyId: 'drop',
  companyName: 'drop', ifcSchema: 'keep', ifcSchemaUnconfirmed: 'drop', p6ProjectCode: 'drop',
  dependentProjectsFolder: 'drop', anchorsFromOpenDocuments: 'keep', contact: 'drop', logo: 'drop',
};

const P6_COLUMN = /^[a-z_]+$/;
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+)?$/;

function renumber(prefix: string, ids: readonly string[], unchanged?: string): (id: string) => string {
  const numbered = new Map<string, string>();
  const next = (id: string) => {
    if (id === '' || id === unchanged) return id;
    const local = numbered.get(id) ?? `${prefix}-${numbered.size + 1}`;
    numbered.set(id, local);
    return local;
  };
  ids.forEach(next);
  return next;
}

function localIds(state: ProjectSnapshot) {
  const idsOf = (items: readonly { id: string }[]) => items.map(({ id }) => id);
  return {
    task: renumber('task', idsOf(state.tasks)),
    sequence: renumber('relation', idsOf(state.sequences)),
    resource: renumber('resource', idsOf(state.resources)),
    assignment: renumber('assignment', idsOf(state.assignments)),
    calendar: renumber('calendar', idsOf([state.calendar, ...state.calendars]), DEFAULT_CALENDAR_ID),
    codeType: renumber('code', idsOf(state.activityCodeTypes)),
    codeValue: renumber('value', state.activityCodeTypes.flatMap(({ values }) => idsOf(values))),
    customField: renumber('field', idsOf(state.customFieldDefs)),
    taskType: renumber('type', idsOf(state.customTaskTypes)),
    baseline: renumber('baseline', idsOf(state.baselines)),
    p6Project: renumber('source', []),
  };
}

type LocalIds = ReturnType<typeof localIds>;

function anonymousValue(value: CustomFieldValue, type: CustomFieldType | undefined): CustomFieldValue {
  if (typeof value !== 'string' || (type === 'date' && DATE_VALUE.test(value))) return value;
  return 'Text';
}

function anonymousTasks(state: ProjectSnapshot, ids: LocalIds): Task[] {
  const wbsCodes = deriveWbsCodes(state.tasks);
  const fieldTypes = new Map(state.customFieldDefs.map(({ id, type }) => [id, type]));
  return state.tasks.map((task, index) => ({
    ...keptFields(task, TASK_FIELDS),
    id: ids.task(task.id),
    name: `Task ${index + 1}`,
    description: '',
    wbsCode: wbsCodes.get(task.id) ?? '',
    parentId: task.parentId === null ? null : ids.task(task.parentId),
    childIds: task.childIds.map(ids.task),
    resourceIds: task.resourceIds.map(ids.resource),
    ...(task.calendarId ? { calendarId: ids.calendar(task.calendarId) } : {}),
    ...(task.customTaskTypeId ? { customTaskTypeId: ids.taskType(task.customTaskTypeId) } : {}),
    ...(task.p6ProjectId ? { p6ProjectId: ids.p6Project(task.p6ProjectId) } : {}),
    ...(task.p6TaskId ? { p6TaskId: ids.task(task.id) } : {}),
    ...(task.timephasedDurationWalks ? {
      timephasedDurationWalks: task.timephasedDurationWalks.map(walk => ({
        ...walk, resourceCalendarId: ids.calendar(walk.resourceCalendarId),
      })),
    } : {}),
    ...(task.timephasedContours ? {
      timephasedContours: task.timephasedContours.map(contour => ({
        ...contour, ...(contour.resourceId ? { resourceId: ids.resource(contour.resourceId) } : {}),
      })),
    } : {}),
    ...(task.activityCodes ? {
      activityCodes: Object.fromEntries(Object.entries(task.activityCodes)
        .map(([type, value]) => [ids.codeType(type), ids.codeValue(value)])),
    } : {}),
    ...(task.customFields ? {
      customFields: Object.fromEntries(Object.entries(task.customFields)
        .map(([id, value]) => [ids.customField(id), anonymousValue(value, fieldTypes.get(id))])),
    } : {}),
  }));
}

function anonymousClockLayout(layout: string): string {
  const withoutNames = (rules: unknown) => (Array.isArray(rules)
    ? rules.map((rule: unknown) => (Array.isArray(rule) ? ['', ...rule.slice(1)] : rule)) : rules);
  try {
    const saved: unknown = JSON.parse(layout);
    if (!Array.isArray(saved)) return '';
    const [workDays, weekBands, exceptions, ...bounded] = saved;
    return JSON.stringify([workDays, weekBands, withoutNames(exceptions), ...bounded.map(withoutNames)]);
  } catch {
    return '';
  }
}

function anonymousCalendar(calendar: WorkCalendar, name: string, ids: LocalIds): WorkCalendar {
  return {
    ...keptFields(calendar, CALENDAR_FIELDS),
    id: ids.calendar(calendar.id),
    name,
    description: '',
    holidays: calendar.holidays.map(holiday => ({ ...keptFields(holiday, HOLIDAY_FIELDS), name: '' })),
    ...(calendar.workingExceptions ? {
      workingExceptions: calendar.workingExceptions
        .map(exception => ({ ...keptFields(exception, WORKING_EXCEPTION_FIELDS), name: '' })),
    } : {}),
    ...(calendar.boundedWorkingTimes ? {
      boundedWorkingTimes: calendar.boundedWorkingTimes
        .map(time => ({ ...keptFields(time, BOUNDED_WORKING_TIME_FIELDS), name: '' })),
    } : {}),
    ...(calendar.ifcTimePeriods ? {
      ifcTimePeriods: calendar.ifcTimePeriods
        .map(period => ({ ...period, ...(period.layout ? { layout: anonymousClockLayout(period.layout) } : {}) })),
    } : {}),
  };
}

function anonymousActivityCodeType(type: ActivityCodeType, index: number, ids: LocalIds): ActivityCodeType {
  return {
    id: ids.codeType(type.id),
    name: `Code ${index + 1}`,
    values: type.values.map((value, valueIndex) => ({
      ...keptFields(value, ACTIVITY_CODE_VALUE_FIELDS),
      id: ids.codeValue(value.id),
      code: `V${valueIndex + 1}`,
    })),
  };
}

function anonymousBaseline(baseline: Baseline, index: number, ids: LocalIds): Baseline {
  return {
    ...keptFields(baseline, BASELINE_FIELDS),
    id: ids.baseline(baseline.id),
    name: `Baseline ${index + 1}`,
    tasks: baseline.tasks.map(task => ({
      ...keptFields(task, BASELINE_TASK_FIELDS), taskId: ids.task(task.taskId),
    })),
  };
}

function anonymousRecordedDates(recorded: ProjectSnapshot['recordedDates'], ids: LocalIds): ProjectSnapshot['recordedDates'] {
  return recorded && {
    ...recorded,
    times: Object.fromEntries(Object.entries(recorded.times).map(([id, time]) => [ids.task(id), time])),
    ...(recorded.shiftedTaskIds ? { shiftedTaskIds: recorded.shiftedTaskIds.map(ids.task) } : {}),
  };
}

function anonymousProjectInfo(project: Project, ids: LocalIds): Project {
  const profile = project.schedulingProfile;
  const leveling = project.schedulingOptions?.leveling;
  return {
    ...keptFields(project, PROJECT_FIELDS),
    id: 'project',
    calendarId: ids.calendar(project.calendarId),
    name: 'Project',
    description: '',
    author: '',
    company: '',
    ...(leveling ? {
      schedulingOptions: {
        ...project.schedulingOptions,
        leveling: {
          preserveScheduledDates: leveling.preserveScheduledDates,
          levelAllResources: leveling.levelAllResources,
          priority: leveling.priority?.map(({ field, direction }) => ({
            field: P6_COLUMN.test(field) ? field : 'other', direction,
          })),
          ...(leveling.resources ? {
            resources: leveling.resources.map(({ resourceId, maxUnitsPerHour }) => ({
              resourceId: ids.resource(resourceId), maxUnitsPerHour,
            })),
          } : {}),
        },
      },
    } : {}),
    ...(profile ? {
      schedulingProfile: {
        ...keptFields(profile, SCHEDULING_PROFILE_FIELDS),
        ...(profile.id === profile.baseId ? {} : { id: 'profile' }),
        name: 'Profile',
      },
    } : {}),
  };
}

const SNAPSHOT_FIELDS = [
  'project', 'calendar', 'calendars', 'tasks', 'sequences', 'resources', 'assignments', 'activityCodeTypes',
  'customFieldDefs', 'customTaskTypes', 'baselines', 'activeBaselineId', 'comparedBaselineIds', 'recordedDates',
  'datesAsRecorded', 'minuteModelPending', 'ifcLiteralCalendarIds',
] as const satisfies readonly (keyof AppState)[];

export type ProjectSnapshot = Pick<AppState, typeof SNAPSHOT_FIELDS[number]>;

export function projectSnapshot(state: AppState): ProjectSnapshot | null {
  if (state.tasks.length === 0) return null;
  return Object.fromEntries(SNAPSHOT_FIELDS.map(field => [field, state[field]])) as ProjectSnapshot;
}

export function anonymousProject(state: ProjectSnapshot): IFCSaveSource {
  const ids = localIds(state);
  const calendarNames = new Map([...new Set([state.calendar, ...state.calendars].map(({ id }) => id))]
    .map((id, index) => [id, `Calendar ${index + 1}`]));
  const anonymous = (calendar: WorkCalendar) =>
    anonymousCalendar(calendar, calendarNames.get(calendar.id) ?? 'Calendar', ids);
  const optional = (id: string | null) => id && ids.baseline(id);
  const [comparedFirst, comparedSecond] = state.comparedBaselineIds;
  return {
    project: anonymousProjectInfo(state.project, ids),
    calendar: anonymous(state.calendar),
    calendars: state.calendars.map(anonymous),
    tasks: anonymousTasks(state, ids),
    sequences: state.sequences.map(sequence => ({
      ...keptFields(sequence, SEQUENCE_FIELDS),
      id: ids.sequence(sequence.id),
      predecessorId: ids.task(sequence.predecessorId),
      successorId: ids.task(sequence.successorId),
    })),
    resources: state.resources.map((resource, index) => ({
      ...keptFields(resource, RESOURCE_FIELDS),
      id: ids.resource(resource.id),
      ...(resource.parentId ? { parentId: ids.resource(resource.parentId) } : {}),
      ...(resource.calendarId ? { calendarId: ids.calendar(resource.calendarId) } : {}),
      name: `Resource ${index + 1}`,
      description: '',
    })),
    assignments: state.assignments.map(assignment => ({
      ...keptFields(assignment, ASSIGNMENT_FIELDS),
      id: ids.assignment(assignment.id),
      taskId: ids.task(assignment.taskId),
      resourceId: ids.resource(assignment.resourceId),
    })),
    activityCodeTypes: state.activityCodeTypes.map((type, index) => anonymousActivityCodeType(type, index, ids)),
    customFieldDefs: state.customFieldDefs.map((field, index) => ({
      ...keptFields(field, CUSTOM_FIELD_FIELDS), id: ids.customField(field.id), name: `Field ${index + 1}`,
    })),
    customTaskTypes: state.customTaskTypes.map((type, index) => ({
      ...keptFields(type, CUSTOM_TASK_TYPE_FIELDS), id: ids.taskType(type.id), name: `Type ${index + 1}`,
    })),
    baselines: state.baselines.map((baseline, index) => anonymousBaseline(baseline, index, ids)),
    activeBaselineId: optional(state.activeBaselineId),
    comparedBaselineIds: [optional(comparedFirst), optional(comparedSecond)],
    recordedDates: anonymousRecordedDates(state.recordedDates, ids),
    datesAsRecorded: state.datesAsRecorded,
    minuteModelPending: state.minuteModelPending,
    ifcGlobalIds: null,
    ifcLiteralCalendarIds: state.ifcLiteralCalendarIds?.map(ids.calendar) ?? null,
    ifcUnreadableJson: null,
    ifcSource: null,
  };
}

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}

export async function packedProject(snapshot: ProjectSnapshot): Promise<Blob | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const packed = await gzip(writeIFC(buildExportIFCInput(anonymousProject(snapshot), 'planOnly')));
  return packed.size <= FEEDBACK_PROJECT_MAX_BYTES ? packed : null;
}
