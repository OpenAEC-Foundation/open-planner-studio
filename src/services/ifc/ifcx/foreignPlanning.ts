import { createDefaultCalendar, DEFAULT_CALENDAR_ID } from '@/engine/calendar/defaultCalendar';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { emptyMissingScheduleDates, resolveMissingScheduleDates } from '@/services/importDates';
import { reconstructResourceIds } from '@/services/importNormalize';
import { generateId } from '@/utils/id';
import { MINUTE_MODEL_TIME_MODEL } from '../ifcConstants';
import { DOCUMENT_FIELDS, emptyProject, WORKPLAN_LAYOUT, type DocumentReadTarget } from './fields/documentFields';
import { emptyStructure } from './fields/structureFields';
import { emptySequence } from './fields/sequenceFields';
import type { IfcxImportResult } from './ifcxReader';
import type { IfcxModelReferences } from './modelReferences';
import type { SchemaVersions } from './schemaImport';
import type { NodeKind } from './nodes';
import { ATTRIBUTE } from './profile';
import { uuidOfSourcePath } from './pathUuid';
import { invalidField, readPlanningSource, type ForeignPlanningLoss } from './foreignPlanningSource';
import {
  PlanningIdentities, readAssignment, readBaseline, readCalendar, readResources, readSequence, sharedMoment, supplied,
} from './foreignPlanningObjects';
import { readTasks } from './foreignPlanningTasks';

export interface ForeignIfcxPlanning {
  planning: IfcxImportResult;
  paths: Readonly<Record<NodeKind, ReadonlyMap<string, string>>>;
  references: Pick<IfcxModelReferences, 'elementLinks' | 'work' | 'workReferences' | 'otherImports'>;
  baselineStarts: ReadonlyMap<string, string>;
  planningContent: 'known' | 'unknown-only' | 'none';
  leftBehind: ForeignPlanningLoss;
  origin: { author?: string; id?: string; hasOpsDocument: boolean; schemaVersions: SchemaVersions };
  convertedToManual: number;
}

export function readForeignIfcxPlanning(input: string | Uint8Array): ForeignIfcxPlanning {
  const { header, nodes, work, otherImports, schemaVersions, leftBehind, planningContent, pathRepairs } = readPlanningSource(input);
  const of = (attribute: string) => nodes.filter(node => node.attributes.has(attribute));
  const ids = new PlanningIdentities(nodes);
  const [workplan, ...otherPlans] = of(ATTRIBUTE.workplan);
  leftBehind.workplans = otherPlans.map(node => node.path);
  const shared = workplan?.attributes.get(ATTRIBUTE.workplan);
  const legacy = workplan?.attributes.get(ATTRIBUTE.document);
  const ops = legacy ?? workplan?.attributes.get(ATTRIBUTE.oneFactDocument);
  const opsName = legacy ? ATTRIBUTE.document : ATTRIBUTE.oneFactDocument;
  const project = emptyProject();
  const document: DocumentReadTarget = {
    project, projectPath: '', calendarPath: '', structure: emptyStructure(), literalCalendarPaths: [],
    minuteModelPending: false, importPristine: false, removedTasks: {}, comparedBaselinePaths: [], p6Source: {},
  };
  if (legacy) supplied(DOCUMENT_FIELDS, legacy, document);
  if (shared) {
    if (legacy) supplied(DOCUMENT_FIELDS, shared, document);
    else {
      supplied(WORKPLAN_LAYOUT.workplan, shared, document);
      supplied(WORKPLAN_LAYOUT.metadata, workplan.attributes.get(ATTRIBUTE.metadata) ?? {}, document);
      supplied(WORKPLAN_LAYOUT.own, ops ?? {}, document);
    }
    project.startDate = sharedMoment(shared.start, project.startDate);
    project.endDate = sharedMoment(shared.finish, project.endDate);
  }
  for (const key of ['author', 'id']) {
    if (header[key] !== undefined && typeof header[key] !== 'string') invalidField({ field: 'header.' + key }, 'Verwacht tekst');
  }
  const headerId = header.id as string | undefined;
  project.id = workplan ? ids.add('workplan', workplan.path, ops?.projectId as string | undefined)
    : headerId ? uuidOfSourcePath(headerId) : generateId('proj');
  const schedules = of(ATTRIBUTE.schedule);
  const schedule = schedules.find(node => node.attributes.get(ATTRIBUTE.schedule)?.workplan === workplan?.path);
  leftBehind.schedules = schedules.filter(node => node !== schedule).map(node => node.path);
  if (schedule) ids.add('schedule', schedule.path, project.id);

  const calendarNodes = of(ATTRIBUTE.calendar);
  const calendarPath = document.calendarPath || calendarNodes[0]?.path;
  const defaults = createDefaultCalendar();
  if (calendarPath) ids.add('calendar', calendarPath, DEFAULT_CALENDAR_ID);
  const calendars = calendarNodes.map(node => readCalendar(node, node.path === calendarPath, defaults, ids));
  const calendar = calendars.find(cal => cal.id === DEFAULT_CALENDAR_ID) ?? defaults;
  if (document.calendarPath && !calendarNodes.some(node => node.path === calendarPath)) {
    invalidField({ path: workplan.path, attribute: ATTRIBUTE.workplan, field: 'calendar' }, 'Projectkalender ontbreekt');
  }
  project.calendarId = calendar.id;
  const resourceCalendars = calendars.filter(cal => cal !== calendar);
  const { tasks, recordedFields, elementLinks, workReferences, convertedToManual, repairs } = readTasks(of(ATTRIBUTE.activity), ids, calendar, resourceCalendars);
  const missing = emptyMissingScheduleDates();
  for (const task of tasks) {
    if (!task.time.scheduleStart) missing.start.add(task.id);
    if (!task.time.scheduleFinish) missing.finish.add(task.id);
  }
  const anchor = resolveMissingScheduleDates(tasks, missing, project.startDate, task => resolveCalendar(task.calendarId, resourceCalendars, calendar));
  if (!project.startDate) project.startDate = anchor;
  for (const task of tasks) {
    const time = task.time;
    if (missing.start.has(task.id) && !time.scheduleStart.includes('T')) {
      const inferred = time.scheduleStart;
      time.scheduleStart = inferred + 'T00:00';
      if (time.earlyStart === inferred) time.earlyStart = time.scheduleStart;
      if (time.lateStart === inferred) time.lateStart = time.scheduleStart;
    }
    if (missing.finish.has(task.id) && !time.scheduleFinish.includes('T')) {
      const inferred = time.scheduleFinish;
      time.scheduleFinish = inferred ? inferred + 'T00:00' : time.scheduleStart;
      if (time.earlyFinish === inferred) time.earlyFinish = time.scheduleFinish;
      if (time.lateFinish === inferred) time.lateFinish = time.scheduleFinish;
    }
  }

  const sequences = of(ATTRIBUTE.sequence).map(node => readSequence(node, ids));
  let unresolvedPredecessors = 0;
  for (const node of of(ATTRIBUTE.activity)) {
    if (node.predecessor === undefined) continue;
    const predecessorId = ids.at('task', node.predecessor);
    const successorId = ids.at('task', node.path);
    if (successorId === undefined) continue;
    if (predecessorId === undefined || predecessorId === successorId) unresolvedPredecessors++;
    else if (!sequences.some(sequence => sequence.predecessorId === predecessorId && sequence.successorId === successorId)) {
      sequences.push({ ...emptySequence(), id: ids.add('sequence', `${node.path}/predecessor`), predecessorId, successorId });
    }
  }
  if (unresolvedPredecessors) leftBehind.fields.push({ attribute: ATTRIBUTE.activity, field: 'predecessor', count: unresolvedPredecessors });
  const resources = readResources(of(ATTRIBUTE.resource), ids);
  const assignments = of(ATTRIBUTE.assignment).map(node => readAssignment(node, ids));
  reconstructResourceIds(tasks, assignments);
  const baselineStarts = new Map<string, string>();
  const baselines = of(ATTRIBUTE.baseline).map(node => readBaseline(node, ids, baselineStarts, document.removedTasks));
  const planningRepairs = pathRepairs && repairs ? [...pathRepairs, ...repairs] : pathRepairs ?? repairs;
  const baselineId = (path: string | undefined, field: string) =>
    path === undefined ? null : ids.reference('baseline', path, workplan, opsName, field);
  const [first, second] = document.comparedBaselinePaths;
  return {
    planning: {
      project, calendar, resourceCalendars, tasks, sequences, resources, assignments, baselines,
      ...document.structure, timeModel: MINUTE_MODEL_TIME_MODEL, recordedFields,
      recordedTimesOrigin: ops ? 'ifc-own' : 'ifc', ifcGlobalIds: ids.globalIds,
      ...(planningRepairs ? { ifcPlanningRepairs: planningRepairs } : {}),
      ...(ops ? { importPristine: document.importPristine } : {}),
      ...(document.recordedSourceFormat !== undefined ? { recordedSourceFormat: document.recordedSourceFormat } : {}),
      activeBaselineId: baselineId(document.activeBaselinePath, 'activeBaseline'),
      comparedBaselineIds: [baselineId(first, 'comparedBaselines.1'), baselineId(second, 'comparedBaselines.2')],
      ...(Object.keys(document.removedTasks).length ? { baselineOrphanGuids: document.removedTasks } : {}),
      ...(document.literalCalendarPaths.length ? { ifcLiteralCalendarIds: document.literalCalendarPaths.map(path =>
        ids.reference('calendar', path, workplan, opsName, 'literalCalendars')) } : {}),
    },
    paths: ids.paths, baselineStarts,
    references: {
      ...(elementLinks.size ? { elementLinks } : {}), ...(work.size ? { work } : {}),
      ...(workReferences.size ? { workReferences } : {}), ...(otherImports.length ? { otherImports } : {}),
    },
    planningContent, leftBehind, convertedToManual,
    origin: { ...(typeof header.author === 'string' ? { author: header.author } : {}), ...(headerId !== undefined ? { id: headerId } : {}),
      hasOpsDocument: ops !== undefined, schemaVersions },
  };
}
