import type { WriteIFCInput } from '../ifcWriter';
import { ifc5ValueDescription, membersOf, NON_EMPTY_TEXT, objectOf, type IfcxMember, type IfcxValue } from './fieldTable';
import { ATTRIBUTE, PLANNING_NAMESPACE, type IfcxAttributeName, type IfcxLayout } from './profile';
import { LINKS_VALUE, MODEL_SOURCE_VALUE, WORK_REFERENCES_VALUE, WORK_VALUE } from './modelReferences';
import { DOCUMENT_FIELDS, DOCUMENT_FIELDS_WITHOUT_CONTRACT_WEEKS, PROJECT_KEYS_CARRIED, SCHEDULE_SHARED_FIELDS, WORKPLAN_SHARED_FIELDS } from './fields/documentFields';
import { CALENDAR_FIELDS, CALENDAR_KEYS_CARRIED, CALENDAR_SHARED_FIELDS, calendarSchemaValue } from './fields/calendarFields';
import { TASK_FIELDS, TASK_KEYS_CARRIED, TASK_SHARED_FIELDS, TASK_TIME_KEYS_CARRIED } from './fields/taskFields';
import { SEQUENCE_FIELDS, SEQUENCE_KEYS_CARRIED, SEQUENCE_SHARED_FIELDS } from './fields/sequenceFields';
import { RESOURCE_FIELDS, RESOURCE_KEYS_CARRIED, RESOURCE_SHARED_FIELDS } from './fields/resourceFields';
import { ASSIGNMENT_FIELDS, ASSIGNMENT_KEYS_CARRIED, ASSIGNMENT_SHARED_FIELDS } from './fields/assignmentFields';
import {
  BASELINE_FIELDS, BASELINE_KEYS_CARRIED, BASELINE_SHARED_FIELDS, BASELINE_TASK_KEYS_CARRIED, BASELINE_VALUE_1_0,
} from './fields/baselineFields';
import { HOUSE_STYLE_KEYS } from './fields/houseStyleFields';
import { withoutAsapOption } from './fields/schedulingFields';
import { WORKPLAN_LAYOUT } from './fields/documentFields';
import { CALENDAR_LAYOUT } from './fields/calendarFields';
import { TASK_LAYOUT } from './fields/activityFields';
import { SEQUENCE_LAYOUT } from './fields/sequenceFields';
import { RESOURCE_LAYOUT } from './fields/resourceFields';
import { ASSIGNMENT_LAYOUT } from './fields/assignmentFields';
import { BASELINE_LAYOUT } from './fields/baselineFields';

export type NodeKind = 'workplan' | 'schedule' | 'calendar' | 'task' | 'sequence' | 'resource' | 'assignment' | 'baseline';
export type ModelKey = keyof WriteIFCInput;

export interface AttributeRegistration {
  readonly name: IfcxAttributeName;
  readonly fields: readonly (IfcxMember & { readonly key: string })[];
  readonly optional?: boolean;
}

interface CarriedObjectKeys {
  readonly object: string;
  readonly instances: (model: WriteIFCInput) => readonly (readonly [string, object])[];
  readonly keys: readonly string[];
}

interface NodeRegistration {
  readonly kind: NodeKind;
  readonly attributes: readonly AttributeRegistration[];
  readonly modelKeys: readonly ModelKey[];
  readonly objectKeys: readonly CarriedObjectKeys[];
}

export const NODES: readonly NodeRegistration[] = [
  {
    kind: 'workplan',
    attributes: [{ name: ATTRIBUTE.workplan, fields: WORKPLAN_SHARED_FIELDS }, { name: ATTRIBUTE.document, fields: DOCUMENT_FIELDS }],
    modelKeys: [
      'project', 'timeModel', 'minuteModelPending', 'importPristine', 'ifcLiteralCalendarIds', 'recordedTimesOrigin',
      'activityCodeTypes', 'customFieldDefs', 'customTaskTypes', 'recordedSourceFormat', 'xerSourceArchive', 'xerSourceProjectId',
      'libraryPool',
    ],
    objectKeys: [{ object: 'project', instances: model => [['het project', model.project]], keys: PROJECT_KEYS_CARRIED }],
  },
  {
    kind: 'schedule',
    attributes: [{ name: ATTRIBUTE.schedule, fields: SCHEDULE_SHARED_FIELDS }],
    modelKeys: [],
    objectKeys: [],
  },
  {
    kind: 'calendar',
    attributes: [{ name: ATTRIBUTE.calendar, fields: CALENDAR_SHARED_FIELDS }, { name: ATTRIBUTE.opsCalendar, fields: CALENDAR_FIELDS }],
    modelKeys: ['calendar', 'resourceCalendars'],
    objectKeys: [{
      object: 'calendar', keys: CALENDAR_KEYS_CARRIED,
      instances: model => [model.calendar, ...(model.resourceCalendars ?? [])].map(calendar => [`kalender ${calendar.id}`, calendar] as const),
    }],
  },
  {
    kind: 'task',
    attributes: [{ name: ATTRIBUTE.activity, fields: TASK_SHARED_FIELDS }, { name: ATTRIBUTE.opsTask, fields: TASK_FIELDS }],
    modelKeys: ['tasks', 'recordedFields'],
    objectKeys: [
      { object: 'task', instances: model => model.tasks.map(task => [`taak ${task.id}`, task] as const), keys: TASK_KEYS_CARRIED },
      { object: 'task.time', instances: model => model.tasks.map(task => [`taak ${task.id}`, task.time] as const), keys: TASK_TIME_KEYS_CARRIED },
    ],
  },
  {
    kind: 'sequence',
    attributes: [{ name: ATTRIBUTE.sequence, fields: SEQUENCE_SHARED_FIELDS }, { name: ATTRIBUTE.opsSequence, fields: SEQUENCE_FIELDS }],
    modelKeys: ['sequences'],
    objectKeys: [{ object: 'sequence', instances: model => model.sequences.map(sequence => [`relatie ${sequence.id}`, sequence] as const), keys: SEQUENCE_KEYS_CARRIED }],
  },
  {
    kind: 'resource',
    attributes: [{ name: ATTRIBUTE.resource, fields: RESOURCE_SHARED_FIELDS }, { name: ATTRIBUTE.opsResource, fields: RESOURCE_FIELDS }],
    modelKeys: ['resources'],
    objectKeys: [{ object: 'resource', instances: model => (model.resources ?? []).map(resource => [`resource ${resource.id}`, resource] as const), keys: RESOURCE_KEYS_CARRIED }],
  },
  {
    kind: 'assignment',
    attributes: [{ name: ATTRIBUTE.assignment, fields: ASSIGNMENT_SHARED_FIELDS }, { name: ATTRIBUTE.opsAssignment, fields: ASSIGNMENT_FIELDS }],
    modelKeys: ['assignments'],
    objectKeys: [{
      object: 'assignment', keys: ASSIGNMENT_KEYS_CARRIED,
      instances: model => (model.assignments ?? []).map(assignment => [`toewijzing ${assignment.id}`, assignment] as const),
    }],
  },
  {
    kind: 'baseline',
    attributes: [{ name: ATTRIBUTE.baseline, fields: BASELINE_SHARED_FIELDS }, { name: ATTRIBUTE.opsBaseline, fields: BASELINE_FIELDS }],
    modelKeys: ['baselines', 'activeBaselineId', 'comparedBaselineIds', 'baselineOrphanGuids'],
    objectKeys: [
      { object: 'baseline', instances: model => (model.baselines ?? []).map(baseline => [`baseline ${baseline.id}`, baseline] as const), keys: BASELINE_KEYS_CARRIED },
      {
        object: 'baseline.tasks', keys: BASELINE_TASK_KEYS_CARRIED,
        instances: model => (model.baselines ?? []).flatMap(baseline => baseline.tasks.map(row => [`baseline ${baseline.id}`, row] as const)),
      },
    ],
  },
];

export const ONE_FACT_ATTRIBUTES: Readonly<Record<NodeKind, readonly AttributeRegistration[]>> = {
  workplan: [
    { name: ATTRIBUTE.workplan, fields: WORKPLAN_LAYOUT.workplan },
    { name: ATTRIBUTE.metadata, fields: WORKPLAN_LAYOUT.metadata, optional: true },
    { name: ATTRIBUTE.embeddedFile, fields: WORKPLAN_LAYOUT.source, optional: true },
    { name: ATTRIBUTE.oneFactP6Source, fields: WORKPLAN_LAYOUT.p6Source, optional: true },
    { name: ATTRIBUTE.oneFactDocument, fields: WORKPLAN_LAYOUT.own },
  ],
  schedule: [{ name: ATTRIBUTE.schedule, fields: SCHEDULE_SHARED_FIELDS }],
  calendar: [{ name: ATTRIBUTE.calendar, fields: CALENDAR_LAYOUT.shared }, { name: ATTRIBUTE.oneFactCalendar, fields: CALENDAR_LAYOUT.own, optional: true }],
  task: [{ name: ATTRIBUTE.activity, fields: TASK_LAYOUT.shared }, { name: ATTRIBUTE.oneFactTask, fields: TASK_LAYOUT.own, optional: true }],
  sequence: [{ name: ATTRIBUTE.sequence, fields: SEQUENCE_LAYOUT.shared }, { name: ATTRIBUTE.oneFactSequence, fields: SEQUENCE_LAYOUT.own, optional: true }],
  resource: [{ name: ATTRIBUTE.resource, fields: RESOURCE_LAYOUT.shared }, { name: ATTRIBUTE.oneFactResource, fields: RESOURCE_LAYOUT.own, optional: true }],
  assignment: [
    { name: ATTRIBUTE.assignment, fields: ASSIGNMENT_LAYOUT.shared },
    { name: ATTRIBUTE.oneFactAssignment, fields: ASSIGNMENT_LAYOUT.own, optional: true },
  ],
  baseline: [{ name: ATTRIBUTE.baseline, fields: BASELINE_LAYOUT.shared }, { name: ATTRIBUTE.oneFactBaseline, fields: BASELINE_LAYOUT.own, optional: true }],
};

export function attributesOfKind(layout: IfcxLayout, kind: NodeKind): readonly AttributeRegistration[] {
  return layout === 'one-fact' ? ONE_FACT_ATTRIBUTES[kind] : NODES.find(node => node.kind === kind)!.attributes;
}

export const PATH_MODEL_KEYS: readonly ModelKey[] = ['ifcGlobalIds'];

export const LOAD_BOUNDARY_MODEL_KEYS: readonly ModelKey[] = ['milestonesAtDayEnd'];

export const OPEN_NOTICE_MODEL_KEYS: readonly ModelKey[] = ['ifcTextReadings', 'ifcWorkingExceptionRepairs', 'ifcPlanningRepairs'];

const MODEL_KEYS = {
  project: true, calendar: true, tasks: true, sequences: true, resources: true, assignments: true, resourceCalendars: true,
  activityCodeTypes: true, customFieldDefs: true, customTaskTypes: true, baselines: true, activeBaselineId: true,
  comparedBaselineIds: true, libraryPool: true, timeModel: true, milestonesAtDayEnd: true, sourceScheduleNotes: true,
  recordedFields: true, recordedTimes: true, recordedTimesOrigin: true, importPristine: true, ifcGlobalIds: true,
  baselineOrphanGuids: true, baselineRawOrphanTaskGuids: true, ifcLiteralCalendarIds: true, recordedSourceFormat: true, suggestedProfileId: true, xer: true,
  xerOrigin: true, xerSourceArchive: true, ifcSource: true, pendingIfcSource: true, ifcLegacySchemaLoss: true, ifcUnreadableJson: true, ifcTextReadings: true, recoveryForeignSource: true,
  xerSourceProjectId: true, xerArchiveIssue: true, xerMissingPlannedStarts: true, p6xmlReport: true, msProjectReport: true,
  minuteModelPending: true, withheldTaskTimeFields: true, xerSourceArchiveStorage: true,
  ifcPlanningRepairs: true, ifcWorkingExceptionRepairs: true,
} as const satisfies Record<ModelKey, true>;

export const ALL_MODEL_KEYS = Object.keys(MODEL_KEYS) as ModelKey[];

const CARRIED_MODEL_KEYS = new Set<ModelKey>([...NODES.flatMap(node => node.modelKeys), ...PATH_MODEL_KEYS, ...LOAD_BOUNDARY_MODEL_KEYS, ...OPEN_NOTICE_MODEL_KEYS]);

export const STEP_WRITER_INPUT_NOT_CARRIED: readonly ModelKey[] = ALL_MODEL_KEYS.filter(key => !CARRIED_MODEL_KEYS.has(key));

const REFERENCE_ATTRIBUTE_VALUES: readonly (readonly [IfcxAttributeName, IfcxValue])[] = [
  [ATTRIBUTE.modelSource, MODEL_SOURCE_VALUE],
  [ATTRIBUTE.sourceIdentity, objectOf({ globalId: { value: NON_EMPTY_TEXT }, sourcePath: { value: NON_EMPTY_TEXT, optional: true } })],
  [ATTRIBUTE.links, LINKS_VALUE],
  [ATTRIBUTE.work, WORK_VALUE],
  [ATTRIBUTE.workReference, WORK_REFERENCES_VALUE],
];

export const OWN_ATTRIBUTE_VALUES: ReadonlyMap<IfcxAttributeName, IfcxValue> = new Map([
  ...NODES.flatMap(node => node.attributes.map(attribute => [attribute.name, objectOf(membersOf(attribute.fields))] as const)),
  ...REFERENCE_ATTRIBUTE_VALUES,
]);

export const ONE_FACT_ATTRIBUTE_VALUES: ReadonlyMap<IfcxAttributeName, IfcxValue> = new Map([
  ...Object.values(ONE_FACT_ATTRIBUTES).flatMap(attributes => attributes.map(attribute => [attribute.name, objectOf(membersOf(attribute.fields))] as const)),
  ...REFERENCE_ATTRIBUTE_VALUES,
]);

export function attributeValuesOf(layout: IfcxLayout): ReadonlyMap<IfcxAttributeName, IfcxValue> {
  return layout === 'one-fact' ? ONE_FACT_ATTRIBUTE_VALUES : OWN_ATTRIBUTE_VALUES;
}

const EXTRA_ATTRIBUTES: Partial<Record<NodeKind, readonly IfcxAttributeName[]>> = {
  workplan: [ATTRIBUTE.modelSource],
  task: [ATTRIBUTE.links, ATTRIBUTE.workReference],
};

function shapeOf(kind: NodeKind, attributes: readonly AttributeRegistration[]) {
  const required = attributes.filter(attribute => !attribute.optional).map(attribute => attribute.name);
  const named = attributes.map(attribute => attribute.name);
  return { kind, required, allowed: new Set([...named, ...EXTRA_ATTRIBUTES[kind] ?? [], ATTRIBUTE.sourceIdentity, ATTRIBUTE.work]) };
}

export const NODE_SHAPES = NODES.map(({ kind, attributes }) => shapeOf(kind, attributes));
const ONE_FACT_NODE_SHAPES = NODES.map(({ kind }) => shapeOf(kind, ONE_FACT_ATTRIBUTES[kind]));

export function nodeShapesOf(layout: IfcxLayout): typeof NODE_SHAPES {
  return layout === 'one-fact' ? ONE_FACT_NODE_SHAPES : NODE_SHAPES;
}

export function isOwnAttributeName(name: string, layout: IfcxLayout = 'legacy'): name is IfcxAttributeName {
  return attributeValuesOf(layout).has(name as IfcxAttributeName);
}

export interface SchemaChoice {
  readonly canadianGeneration: boolean;
  readonly mexicanGeneration: boolean;
  readonly ifcTimePeriods: boolean;
  readonly baselineCosts: boolean;
  readonly houseStyle: boolean;
  readonly contractWeeks: boolean;
  readonly asapOption: boolean;
}

function definitionFor(name: IfcxAttributeName, value: IfcxValue, choice: SchemaChoice): IfcxValue {
  if (name === ATTRIBUTE.document) {
    const fields = choice.contractWeeks ? DOCUMENT_FIELDS : DOCUMENT_FIELDS_WITHOUT_CONTRACT_WEEKS;
    const active = choice.houseStyle ? fields : fields.filter(field => !(HOUSE_STYLE_KEYS as readonly string[]).includes(field.key));
    return objectOf(membersOf(choice.asapOption ? active : active.map(withoutAsapOption)));
  }
  if (name === ATTRIBUTE.opsCalendar) return calendarSchemaValue(choice);
  if (name === ATTRIBUTE.opsBaseline && !choice.baselineCosts) return BASELINE_VALUE_1_0;
  return value;
}

export function oneFactSchemas(used: ReadonlySet<string>): Record<string, { value: Record<string, unknown> }> {
  const schemas: Record<string, { value: Record<string, unknown> }> = {};
  for (const [name, value] of ONE_FACT_ATTRIBUTE_VALUES) if (used.has(name)) schemas[name] = { value: ifc5ValueDescription(value) };
  return schemas;
}

export function ownSchemas(used: ReadonlySet<string>, choice: SchemaChoice): Record<string, { value: Record<string, unknown> }> {
  const schemas: Record<string, { value: Record<string, unknown> }> = {};
  for (const [name, value] of OWN_ATTRIBUTE_VALUES) {
    if (!used.has(name)) continue;
    const definition = definitionFor(name, value, choice);
    schemas[name] = { value: ifc5ValueDescription(definition) };
  }
  return schemas;
}

const FIELDS_READ_BEFORE_ONE_FACT = new Map([...OWN_ATTRIBUTE_VALUES]
  .filter(([name]) => name.startsWith(PLANNING_NAMESPACE))
  .map(([name, value]) => [name as string, new Set(value.dataType === 'Object' ? Object.keys(value.members) : [])]));

export function readBeforeOneFact(attribute: string, field: string): boolean {
  return FIELDS_READ_BEFORE_ONE_FACT.get(attribute)?.has(field) ?? false;
}
