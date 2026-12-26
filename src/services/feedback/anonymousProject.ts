import type { AppState } from '@/state/appStore';
import { buildExportIFCInput, type IFCSaveSource } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { Baseline, BaselineTask } from '@/types/baseline';
import type { WorkCalendar } from '@/types/calendar';
import type { Project, SchedulingProfile } from '@/types/project';
import type { Resource } from '@/types/resource';
import type { ActivityCodeType, ActivityCodeValue, CustomFieldValue } from '@/types/structure';
import type { Task } from '@/types/task';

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
  generation: 'keep', workTime: 'keep', boundedWorkingTimes: 'drop', ifcTimePeriods: 'keep', shift: 'keep',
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

const OUTLINE_NUMBER = /^[\d.]*$/;

const anonymousText = (value: CustomFieldValue): CustomFieldValue => (typeof value === 'string' ? 'Text' : value);

function anonymousTask(task: Task, index: number): Task {
  return {
    ...keptFields(task, TASK_FIELDS),
    name: `Task ${index + 1}`,
    description: '',
    wbsCode: OUTLINE_NUMBER.test(task.wbsCode) ? task.wbsCode : '',
    ...(task.customFields ? {
      customFields: Object.fromEntries(Object.entries(task.customFields).map(([id, value]) => [id, anonymousText(value)])),
    } : {}),
  };
}

function anonymousCalendar(calendar: WorkCalendar, name: string): WorkCalendar {
  return {
    ...keptFields(calendar, CALENDAR_FIELDS),
    name,
    description: '',
    holidays: calendar.holidays.map(holiday => ({ ...holiday, name: '' })),
    ...(calendar.workingExceptions ? {
      workingExceptions: calendar.workingExceptions.map(exception => ({ ...exception, name: '' })),
    } : {}),
    ...(calendar.boundedWorkingTimes ? {
      boundedWorkingTimes: calendar.boundedWorkingTimes.map(time => ({ ...time, name: '' })),
    } : {}),
  };
}

function anonymousActivityCodeType(type: ActivityCodeType, index: number): ActivityCodeType {
  return {
    id: type.id,
    name: `Code ${index + 1}`,
    values: type.values.map((value, valueIndex) => ({
      ...keptFields(value, ACTIVITY_CODE_VALUE_FIELDS),
      code: `V${valueIndex + 1}`,
    })),
  };
}

function anonymousProjectInfo(project: Project): Project {
  return {
    ...keptFields(project, PROJECT_FIELDS),
    name: 'Project',
    description: '',
    author: '',
    company: '',
    ...(project.schedulingProfile ? {
      schedulingProfile: { ...keptFields(project.schedulingProfile, SCHEDULING_PROFILE_FIELDS), name: 'Profile' },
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
  const calendarNames = new Map(
    [state.calendar, ...state.calendars].map(({ id }, index) => [id, `Calendar ${index + 1}`]));
  const calendarName = (calendar: WorkCalendar) => calendarNames.get(calendar.id) ?? 'Calendar';
  return {
    project: anonymousProjectInfo(state.project),
    calendar: anonymousCalendar(state.calendar, calendarName(state.calendar)),
    calendars: state.calendars.map(calendar => anonymousCalendar(calendar, calendarName(calendar))),
    tasks: state.tasks.map(anonymousTask),
    sequences: state.sequences,
    resources: state.resources.map((resource, index) => ({
      ...keptFields(resource, RESOURCE_FIELDS), name: `Resource ${index + 1}`, description: '',
    })),
    assignments: state.assignments,
    activityCodeTypes: state.activityCodeTypes.map(anonymousActivityCodeType),
    customFieldDefs: state.customFieldDefs.map((field, index) => ({ ...field, name: `Field ${index + 1}` })),
    customTaskTypes: state.customTaskTypes.map((type, index) => ({ ...type, name: `Type ${index + 1}` })),
    baselines: state.baselines.map((baseline, index) => ({
      ...keptFields(baseline, BASELINE_FIELDS),
      name: `Baseline ${index + 1}`,
      tasks: baseline.tasks.map(task => keptFields(task, BASELINE_TASK_FIELDS)),
    })),
    activeBaselineId: state.activeBaselineId,
    comparedBaselineIds: state.comparedBaselineIds,
    recordedDates: state.recordedDates,
    datesAsRecorded: state.datesAsRecorded,
    minuteModelPending: state.minuteModelPending,
    ifcGlobalIds: null,
    ifcLiteralCalendarIds: state.ifcLiteralCalendarIds,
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
