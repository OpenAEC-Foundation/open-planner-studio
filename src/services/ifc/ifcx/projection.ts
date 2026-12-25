import { ifcObjectSeed } from '../ifcWriter';
import type { Task } from '@/types/task';
import { seqTypeFromAbbrev, type Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { effHoursPerDay, hourTaskScheduleDuration } from '@/utils/taskDuration';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import { writeFields } from './fieldTable';
import { globalIdOfPath, pathOfGlobalId } from './identityPath';
import { availablePathGlobalId, uuidOfSourcePath } from './pathUuid';
import { intendedGlobalIds, type GlobalIdOfObject, type PlanningModel } from './identity';
import { placesNeededForOrder } from './childOrder';
import { DOCUMENT_FIELDS, SCHEDULE_SHARED_FIELDS, WORKPLAN_LAYOUT, WORKPLAN_SHARED_FIELDS, type DocumentWriteSource } from './fields/documentFields';
import { CALENDAR_FIELDS, CALENDAR_LAYOUT, CALENDAR_SHARED_FIELDS } from './fields/calendarFields';
import { TASK_LAYOUT } from './fields/activityFields';
import { carriesIfcTimePeriods } from './fields/calendarSourceFields';
import { remainingIsDerived, TASK_FIELDS, TASK_SHARED_FIELDS, type TaskWriteSource } from './fields/taskFields';
import { unrecordedOf } from './recordedFields';
import { SEQUENCE_FIELDS, SEQUENCE_LAYOUT, SEQUENCE_SHARED_FIELDS, sharedLagOf } from './fields/sequenceFields';
import { RESOURCE_FIELDS, RESOURCE_LAYOUT, RESOURCE_SHARED_FIELDS } from './fields/resourceFields';
import { ASSIGNMENT_FIELDS, ASSIGNMENT_LAYOUT, ASSIGNMENT_SHARED_FIELDS } from './fields/assignmentFields';
import { BASELINE_FIELDS, BASELINE_LAYOUT, BASELINE_SHARED_FIELDS } from './fields/baselineFields';
import { oneFactSchemas, ownSchemas, type NodeKind } from './nodes';
import { normalizeContact } from '@/utils/houseStyle';
import { hasOwn } from '@/utils/guards';
import { planningRelationOf, type IfcxModelReferences, type IfcxModelSource, type IfcxSchedulesLink, type IfcxWork, type IfcxWorkReference } from './modelReferences';
import { SCHEMA_IMPORT } from './schemaImport';
import { taskWindow } from './dateProjection';
import type { LibraryHead } from './fields/documentTargets';
import type { CompanyPool } from '@/types/library';
import {
  ATTRIBUTE, BASELINE_COST_PROFILE_VERSION, CANADIAN_CALENDAR_PROFILE_VERSION, CONTRACT_WEEK_PROFILE_VERSION, DEFAULT_HEADER_AUTHOR, EXPLICIT_HOUR_TIME_PROFILE_VERSION, HOUSE_STYLE_PROFILE_VERSION, IFC_TIME_PERIOD_PROFILE_VERSION, IFCX_DATA_VERSION, IFCX_VERSION, MEXICAN_CALENDAR_PROFILE_VERSION,
  ASAP_PROFILE_VERSION, MODEL_PROFILE_VERSION, ONE_FACT_PROFILE_VERSION, OPS_PROFILE_VERSION, PLANNING_MEMBERSHIP_PROFILE_VERSION, OWN_ATTRIBUTE, OWN_HEADER_ID_PREFIX, SCHEMA_IMPORT_PROFILE_VERSION,
  SOURCE_IDENTITY_PROFILE_VERSION, type IfcxAttributeName, type IfcxLayout,
} from './profile';

export interface IfcxHeader {
  readonly id: string;
  readonly ifcxVersion: string;
  readonly dataVersion: string;
  readonly author: string;
  readonly timestamp: string;
}

type PlanningAttribute = Exclude<IfcxAttributeName, typeof ATTRIBUTE.links | typeof ATTRIBUTE.work | typeof ATTRIBUTE.workReference | typeof ATTRIBUTE.modelSource | typeof ATTRIBUTE.sourceIdentity>;
export type IfcxAttributes = Partial<Record<PlanningAttribute, Record<string, unknown>>> & {
  [ATTRIBUTE.links]?: readonly IfcxSchedulesLink[];
  [ATTRIBUTE.work]?: IfcxWork;
  [ATTRIBUTE.workReference]?: readonly IfcxWorkReference[];
  [ATTRIBUTE.modelSource]?: IfcxModelSource;
  [ATTRIBUTE.sourceIdentity]?: { readonly globalId: string; readonly sourcePath?: string };
};

export interface IfcxEntry {
  readonly path: string;
  readonly attributes: Readonly<IfcxAttributes>;
}

export interface IfcxDocument {
  readonly header: IfcxHeader;
  readonly imports: readonly unknown[];
  readonly schemas: Readonly<Record<string, { value: Record<string, unknown> }>>;
  readonly data: readonly IfcxEntry[];
}

export interface IfcxFileForm {
  readonly imports: readonly unknown[];
  readonly beforeSchemaImport: boolean;
  readonly beforePlanningMembership: boolean;
  readonly layout: IfcxLayout;
}

function attributesOf(pairs: readonly [PlanningAttribute, Record<string, unknown>][]): IfcxAttributes {
  const out: IfcxAttributes = {};
  for (const [name, value] of pairs) if (Object.keys(value).length > 0) out[name] = value;
  return out;
}

function childPlaces(tasks: readonly Task[], taskPathById: ReadonlyMap<string, string>): Map<string, number> {
  const entryChildren = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.parentId === null || task.parentId === undefined || !taskPathById.has(task.parentId)) continue;
    const list = entryChildren.get(task.parentId) ?? [];
    list.push(task.id);
    entryChildren.set(task.parentId, list);
  }
  const places = new Map<string, number>();
  const seen = new Set<string>();
  for (const parent of tasks) {
    if (seen.has(parent.id)) continue;
    seen.add(parent.id);
    const needed = placesNeededForOrder(entryChildren.get(parent.id) ?? [], parent.childIds);
    for (const [id, place] of needed ?? []) places.set(id, place);
  }
  return places;
}

const libraryHeadOf = (pool: CompanyPool, items: LibraryHead['items']): LibraryHead => ({
  companyId: pool.companyId, companyName: pool.companyName, poolVersion: pool.poolVersion, modifiedAt: pool.modifiedAt,
  ...(pool.seedVersion !== undefined ? { seedVersion: pool.seedVersion } : {}), items,
});

export function hourDurationIsDerived(task: Task, calendar: WorkCalendar): boolean {
  return task.time.durationUnit === 'hours' && task.time.durationMinutes !== undefined && effHoursPerDay(calendar) > 0;
}

function derivesDays(task: Task, calendar: WorkCalendar): boolean {
  return hourDurationIsDerived(task, calendar) && task.time.scheduleDuration === hourTaskScheduleDuration(task.time.durationMinutes!, calendar);
}

function derivesRemaining(task: Task): boolean {
  return remainingIsDerived(task.time) && task.time.remainingTime === hourRemainingDays(task.time, task.time.remainingMinutes!);
}

interface HourTimes {
  readonly derivesDays: boolean;
  readonly derivesRemaining: boolean;
  readonly explicit: boolean;
}

function hourTimesOf(task: Task, calendar: WorkCalendar): HourTimes {
  const days = derivesDays(task, calendar);
  const remaining = derivesRemaining(task);
  const explicitDays = !days && hourDurationIsDerived(task, calendar) && task.time.scheduleDuration !== undefined;
  const explicitRemaining = !remaining && remainingIsDerived(task.time) && task.time.remainingTime !== undefined;
  return { derivesDays: days, derivesRemaining: remaining, explicit: explicitDays || explicitRemaining };
}

function pathsById<T extends { readonly id: string }>(items: readonly T[], pathOf: (item: T) => string): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of items) if (!out.has(item.id)) out.set(item.id, pathOf(item));
  return out;
}

function pathsOf(input: PlanningModel & IfcxModelReferences, globalIdOf: GlobalIdOfObject) {
  const sources = input.sourcePaths;
  const sourceIds = new Map<string, string>();
  const byId = new Map<string, string>();
  if (sources) {
    const projectId = globalIdOf('proj', input.project.id);
    const reserved = new Set(Object.values(input.ifcGlobalIds ?? {}).filter(id => id !== projectId && !hasOwn(sources, id)).map(pathOfGlobalId));
    const entries = Object.entries(sources).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    for (const [guid, path] of entries) {
      if (reserved.has(path) || sourceIds.has(path)) continue;
      byId.set(guid, path);
      sourceIds.set(path, guid);
    }
    for (const [guid] of entries) {
      if (byId.has(guid)) continue;
      const base = pathOfGlobalId(guid);
      let path = base;
      for (let n = 2; reserved.has(path) || sourceIds.has(path); n++) path = `${base}-${n}`;
      byId.set(guid, path);
      sourceIds.set(path, guid);
    }
  }
  const pathOf: GlobalIdOfObject = (kind, id) => {
    const guid = globalIdOf(kind, id);
    return byId.get(guid) ?? pathOfGlobalId(guid);
  };
  return { pathOf, sourceIds };
}

function planningRelationsOf(input: PlanningModel & IfcxModelReferences, taskPathById: ReadonlyMap<string, string>): IfcxEntry[] {
  return input.tasks.flatMap(task => (task.externalLinks ?? []).flatMap(link => {
    const found = planningRelationOf(input.planningRelations, link);
    const own = taskPathById.get(task.id);
    if (!found || own === undefined) return [];
    const relation = { task: found.task, sequence: found.sequence ?? uuidOfSourcePath(`relation:${link.id}`) };
    const sequence: Sequence = { id: link.id, predecessorId: '', successorId: '', type: seqTypeFromAbbrev(link.relType)!, lagDays: link.lagDays ?? 0,
      ...(link.lagMinutes !== undefined ? { lagMinutes: link.lagMinutes } : {}) };
    const [predecessorPath, successorPath] = link.direction === 'predecessor' ? [relation.task, own] : [own, relation.task];
    const source = { sequence, path: relation.sequence, predecessorPath, successorPath, shared: sharedLagOf(sequence) };
    return [{ path: relation.sequence, attributes: attributesOf([[ATTRIBUTE.sequence, writeFields(SEQUENCE_LAYOUT.shared, source)]]) }];
  }));
}

function withoutPlanningRelations(task: Task, relations: IfcxModelReferences['planningRelations']): Task {
  if (!task.externalLinks?.some(link => planningRelationOf(relations, link))) return task;
  const externalLinks = task.externalLinks.filter(link => !planningRelationOf(relations, link));
  return externalLinks.length ? { ...task, externalLinks } : { ...task, externalLinks: undefined };
}

export function composeIfcxDocument(input: PlanningModel & IfcxModelReferences, writtenAt: Date, globalIdOf: GlobalIdOfObject,
  form: IfcxFileForm = { imports: [SCHEMA_IMPORT, ...input.otherImports ?? []], beforeSchemaImport: false, beforePlanningMembership: false, layout: 'one-fact' }): IfcxDocument {
  const oneFact = form.layout === 'one-fact';
  const ownName = OWN_ATTRIBUTE[form.layout];
  const { pathOf, sourceIds } = pathsOf(input, globalIdOf);
  const { project, modelSource, elementLinks } = input;
  const projectPath = pathOf('proj', project.id);
  const workplanPath = pathOf('wp', project.id);
  const schedulePath = pathOf('ws', project.id);
  const resourceCalendars = input.resourceCalendars ?? [];

  const calendars: { calendar: WorkCalendar; isProjectCalendar: boolean; path: string }[] = [
    { calendar: input.calendar, isProjectCalendar: true, path: pathOf('cal', input.calendar.id) },
    ...resourceCalendars.map(calendar => ({ calendar, isProjectCalendar: false, path: pathOf('cal', calendar.id) })),
  ];
  const canadianGeneration = calendars.some(({ calendar }) => calendar.generation?.ruleSetId === 'CA');
  const mexicanGeneration = calendars.some(({ calendar }) => calendar.generation?.ruleSetId === 'MX');
  const ifcTimePeriods = calendars.some(({ calendar }) => carriesIfcTimePeriods(calendar));
  const calendarPathById = new Map<string, string>();
  for (const node of calendars) if (!calendarPathById.has(node.calendar.id)) calendarPathById.set(node.calendar.id, node.path);

  const taskPaths = input.tasks.map(task => pathOf('task', task.id));
  const taskPathById = new Map<string, string>();
  input.tasks.forEach((task, index) => { if (!taskPathById.has(task.id)) taskPathById.set(task.id, taskPaths[index]); });
  const places = childPlaces(input.tasks, taskPathById);
  const resources = input.resources ?? [];
  const resourcePathById = pathsById(resources, resource => pathOf('res', resource.id));
  const baselines = input.baselines ?? [];
  const baselineCosts = baselines.some(baseline => baseline.tasks.some(row => row.costCurve !== undefined));
  const houseStyle = normalizeContact(project.contact) !== undefined || project.logo !== undefined;
  const asapOption = project.schedulingOptions?.keepPlannedStartForAsap !== undefined;
  const baselinePathById = pathsById(baselines, baseline => pathOf('bl', baseline.id));
  const [comparedFirst, comparedSecond] = input.comparedBaselineIds ?? [null, null];
  const baselinePath = (id: string | null | undefined) => (id ? baselinePathById.get(id) : undefined);

  const data: IfcxEntry[] = [];
  const hasModelReferences = modelSource !== undefined || (elementLinks && input.tasks.some(task => elementLinks.get(task.id)?.length));
  const contractWeeks = input.project.showContractWeeks !== undefined || input.project.contractStartDate !== undefined;
  const hourTimes = input.tasks.map(task => hourTimesOf(task, resolveCalendar(task.calendarId, resourceCalendars, input.calendar)));
  const explicitHourTimes = hourTimes.some(times => times.explicit);
  const documentSource: DocumentWriteSource = {
    formatVersion: oneFact ? form.beforePlanningMembership ? ONE_FACT_PROFILE_VERSION : PLANNING_MEMBERSHIP_PROFILE_VERSION
      : !form.beforeSchemaImport ? SCHEMA_IMPORT_PROFILE_VERSION
      : explicitHourTimes ? EXPLICIT_HOUR_TIME_PROFILE_VERSION
      : ifcTimePeriods ? IFC_TIME_PERIOD_PROFILE_VERSION
      : asapOption ? ASAP_PROFILE_VERSION
      : mexicanGeneration ? MEXICAN_CALENDAR_PROFILE_VERSION
      : contractWeeks ? CONTRACT_WEEK_PROFILE_VERSION
      : houseStyle ? HOUSE_STYLE_PROFILE_VERSION
      : baselineCosts ? BASELINE_COST_PROFILE_VERSION
      : hasModelReferences ? MODEL_PROFILE_VERSION
      : canadianGeneration ? CANADIAN_CALENDAR_PROFILE_VERSION : OPS_PROFILE_VERSION,
    project, projectPath, workplanPath, projectCalendarPath: calendars[0].path,
    ...(input.timeModel !== undefined ? { timeModel: input.timeModel } : {}),
    minuteModelPending: input.minuteModelPending === true,
    importPristine: input.importPristine === true,
    literalCalendarPaths: (input.ifcLiteralCalendarIds ?? []).flatMap(id => calendarPathById.get(id) ?? []),
    structure: {
      activityCodeTypes: input.activityCodeTypes ?? [], customFieldDefs: input.customFieldDefs ?? [], customTaskTypes: input.customTaskTypes ?? [],
    },
    ...(input.recordedSourceFormat !== undefined ? { recordedSourceFormat: input.recordedSourceFormat } : {}),
    ...(baselinePath(input.activeBaselineId) !== undefined ? { activeBaselinePath: baselinePath(input.activeBaselineId) } : {}),
    comparedBaselinePaths: [baselinePath(comparedFirst), baselinePath(comparedSecond)],
    removedTasks: input.baselineOrphanGuids ?? {},
    ...(oneFact && input.p6Source ? { p6Source: input.p6Source } : {}),
    ...(oneFact && input.libraryPool ? { library: libraryHeadOf(input.libraryPool, Object.entries(input.libraryItemIds ?? {}).flatMap(([id, item]) => {
      const node = calendarPathById.get(id) ?? resourcePathById.get(id);
      return node === undefined ? [] : [{ node, id: item }];
    })) } : {}),
  };
  const workplanAttributes = attributesOf(oneFact ? [
    [ownName.document, writeFields(WORKPLAN_LAYOUT.own, documentSource)],
    [ATTRIBUTE.workplan, writeFields(WORKPLAN_LAYOUT.workplan, documentSource)],
    [ATTRIBUTE.metadata, writeFields(WORKPLAN_LAYOUT.metadata, documentSource)],
    [ATTRIBUTE.embeddedFile, writeFields(WORKPLAN_LAYOUT.source, documentSource)],
    [ATTRIBUTE.oneFactP6Source, writeFields(WORKPLAN_LAYOUT.p6Source, documentSource)],
  ] : [
    [ATTRIBUTE.workplan, writeFields(WORKPLAN_SHARED_FIELDS, documentSource)],
    [ownName.document, writeFields(DOCUMENT_FIELDS, documentSource)],
  ]);
  if (modelSource) workplanAttributes[ATTRIBUTE.modelSource] = { fileName: modelSource.fileName, sha256: modelSource.sha256 };
  const usedIds = new Set([globalIdOf('proj', project.id)]);
  function add(kind: NodeKind, path: string, attributes: IfcxAttributes): void {
    if (input.sourcePaths) {
      const globalId = sourceIds.get(path) ?? globalIdOfPath(path)!;
      const sourcePath = hasOwn(input.sourcePaths, globalId) ? input.sourcePaths[globalId] : undefined;
      const moved = sourcePath !== undefined && path !== sourcePath;
      if (moved || availablePathGlobalId(path, kind, usedIds) !== globalId) {
        attributes[ATTRIBUTE.sourceIdentity] = moved ? { globalId, sourcePath } : { globalId };
        if (form.beforeSchemaImport) workplanAttributes[ownName.document]!.formatVersion = SOURCE_IDENTITY_PROFILE_VERSION;
      }
      usedIds.add(globalId);
    }
    data.push({ path, attributes });
  }
  add('workplan', workplanPath, workplanAttributes);
  add('schedule', schedulePath, attributesOf([[ATTRIBUTE.schedule, writeFields(SCHEDULE_SHARED_FIELDS, documentSource)]]));

  for (const node of calendars) {
    add('calendar', node.path, attributesOf([
      [ATTRIBUTE.calendar, writeFields(oneFact ? CALENDAR_LAYOUT.shared : CALENDAR_SHARED_FIELDS, node)],
      [ownName.calendar, writeFields(oneFact ? CALENDAR_LAYOUT.own : CALENDAR_FIELDS, node)],
    ]));
  }

  input.tasks.forEach((task, index) => {
    const parentPath = task.parentId === null || task.parentId === undefined ? undefined : taskPathById.get(task.parentId);
    const calendarPath = task.calendarId === undefined ? undefined : calendarPathById.get(task.calendarId);
    const place = places.get(task.id);
    const source: TaskWriteSource = {
      task: oneFact ? withoutPlanningRelations(task, input.planningRelations) : task, path: taskPaths[index], span: taskWindow(task),
      derivesDays: hourTimes[index].derivesDays,
      derivesRemaining: hourTimes[index].derivesRemaining,
      unrecorded: unrecordedOf(task, input.recordedFields && hasOwn(input.recordedFields, task.id) ? input.recordedFields[task.id] : undefined),
      ...(parentPath !== undefined ? { parentPath } : form.beforePlanningMembership ? {} : { schedulePath }),
      ...(calendarPath !== undefined ? { calendarPath } : {}),
      ...(place !== undefined ? { place } : {}),
    };
    const attributes = attributesOf([
      [ATTRIBUTE.activity, writeFields(oneFact ? TASK_LAYOUT.shared : TASK_SHARED_FIELDS, source)],
      [ownName.task, writeFields(oneFact ? TASK_LAYOUT.own : TASK_FIELDS, source)],
    ]);
    const links = elementLinks?.get(task.id);
    if (links?.length) attributes[ATTRIBUTE.links] = links.map(({ target }) => ({ relation: 'schedules', target }));
    const workReferences = input.workReferences?.get(task.id);
    if (workReferences?.length) attributes[ATTRIBUTE.workReference] = workReferences;
    add('task', source.path, attributes);
  });

  for (const sequence of input.sequences) {
    const source = {
      sequence, path: pathOf('seq', sequence.id),
      predecessorPath: taskPathById.get(sequence.predecessorId)!, successorPath: taskPathById.get(sequence.successorId)!,
      shared: sharedLagOf(sequence),
    };
    add('sequence', source.path, attributesOf([
      [ATTRIBUTE.sequence, writeFields(oneFact ? SEQUENCE_LAYOUT.shared : SEQUENCE_SHARED_FIELDS, source)],
      [ownName.sequence, writeFields(oneFact ? SEQUENCE_LAYOUT.own : SEQUENCE_FIELDS, source)],
    ]));
  }
  if (oneFact) data.push(...planningRelationsOf(input, taskPathById));

  for (const resource of resources) {
    const parentPath = resource.parentId === undefined ? undefined : resourcePathById.get(resource.parentId);
    const calendarPath = resource.calendarId === undefined ? undefined : calendarPathById.get(resource.calendarId);
    const source = {
      resource, path: resourcePathById.get(resource.id)!,
      ...(parentPath !== undefined ? { parentPath } : {}),
      ...(calendarPath !== undefined ? { calendarPath } : {}),
    };
    add('resource', source.path, attributesOf([
      [ATTRIBUTE.resource, writeFields(oneFact ? RESOURCE_LAYOUT.shared : RESOURCE_SHARED_FIELDS, source)],
      [ownName.resource, writeFields(oneFact ? RESOURCE_LAYOUT.own : RESOURCE_FIELDS, source)],
    ]));
  }

  for (const assignment of input.assignments ?? []) {
    const source = {
      assignment, path: pathOf('asgn', assignment.id),
      taskPath: taskPathById.get(assignment.taskId)!, resourcePath: resourcePathById.get(assignment.resourceId)!,
    };
    add('assignment', source.path, attributesOf([
      [ATTRIBUTE.assignment, writeFields(oneFact ? ASSIGNMENT_LAYOUT.shared : ASSIGNMENT_SHARED_FIELDS, source)],
      [ownName.assignment, writeFields(oneFact ? ASSIGNMENT_LAYOUT.own : ASSIGNMENT_FIELDS, source)],
    ]));
  }

  for (const baseline of baselines) {
    const source = { baseline, path: baselinePathById.get(baseline.id)!, taskPathById, ...(form.beforePlanningMembership ? {} : { workplanPath }), sourceStart: input.baselineStarts?.[baseline.id] };
    add('baseline', source.path, attributesOf([
      [ATTRIBUTE.baseline, writeFields(oneFact ? BASELINE_LAYOUT.shared : BASELINE_SHARED_FIELDS, source)],
      [ownName.baseline, writeFields(oneFact ? BASELINE_LAYOUT.own : BASELINE_FIELDS, source)],
    ]));
  }

  if (input.work?.size) {
    const entryAt = new Map(data.map(entry => [entry.path, entry.attributes as IfcxAttributes]));
    for (const [path, work] of input.work) {
      const shared = entryAt.get(path);
      if (shared) shared[ATTRIBUTE.work] = work;
      else data.push({ path, attributes: { [ATTRIBUTE.work]: work } });
    }
  }

  const used = new Set<string>(data.flatMap(entry => Object.keys(entry.attributes)));
  return {
    header: {
      id: `${OWN_HEADER_ID_PREFIX}${projectPath}`, ifcxVersion: IFCX_VERSION, dataVersion: IFCX_DATA_VERSION,
      author: project.author || DEFAULT_HEADER_AUTHOR, timestamp: writtenAt.toISOString(),
    },
    imports: form.imports,
    schemas: oneFact ? oneFactSchemas(used)
      : ownSchemas(used, { canadianGeneration, mexicanGeneration, ifcTimePeriods, baselineCosts, houseStyle, contractWeeks, asapOption }),
    data,
  };
}

export function objectLabels(input: PlanningModel & IfcxModelReferences, globalIdOf: GlobalIdOfObject): Map<string, string> {
  const { pathOf } = pathsOf(input, globalIdOf);
  const labels = new Map<string, string>([
    [pathOf('wp', input.project.id), 'het werkplan'],
    [pathOf('ws', input.project.id), 'het werkschema'],
  ]);
  for (const calendar of [input.calendar, ...(input.resourceCalendars ?? [])]) labels.set(pathOf('cal', calendar.id), `kalender ${calendar.id}`);
  for (const task of input.tasks) labels.set(pathOf('task', task.id), `taak ${task.id} (${task.name})`);
  for (const sequence of input.sequences) labels.set(pathOf('seq', sequence.id), `relatie ${sequence.id}`);
  for (const resource of input.resources ?? []) labels.set(pathOf('res', resource.id), `resource ${resource.id} (${resource.name})`);
  for (const assignment of input.assignments ?? []) labels.set(pathOf('asgn', assignment.id), `toewijzing ${assignment.id}`);
  for (const baseline of input.baselines ?? []) labels.set(pathOf('bl', baseline.id), `baseline ${baseline.id} (${baseline.name})`);
  return labels;
}

export function taskIdsByPath(input: PlanningModel & IfcxModelReferences): Map<string, string> {
  const { pathOf } = pathsOf(input, globalIdsOf(input));
  return new Map(input.tasks.map(task => [pathOf('task', task.id), task.id]));
}

export function workplanPathOf(input: PlanningModel & IfcxModelReferences): string {
  return pathsOf(input, globalIdsOf(input)).pathOf('wp', input.project.id);
}

export function sharedGlobalIds(input: PlanningModel): Record<string, string> {
  return Object.fromEntries(intendedGlobalIds(input, new Set(['cal', 'res'])));
}

export function globalIdsOf(input: PlanningModel): GlobalIdOfObject {
  const intended = intendedGlobalIds(input);
  return (kind, id) => intended.get(ifcObjectSeed(kind, id))!;
}

function indented(json: string): string {
  return json.replace(/\n/g, '\n  ');
}

export function serializeIfcx(document: IfcxDocument): string {
  return [
    '{',
    `  "header": ${indented(JSON.stringify(document.header, null, 2))},`,
    `  "imports": ${indented(JSON.stringify(document.imports, null, 2))},`,
    `  "schemas": ${indented(JSON.stringify(document.schemas, null, 2))},`,
    '  "data": [',
    document.data.map(entry => `    ${JSON.stringify(entry)}`).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}
