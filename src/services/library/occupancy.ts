import { contourSiblings, costResourceIds, resourceHasLoad, type Resource, type ResourceAssignment } from '@/types/resource';
import { exceedsCapacity } from '@/engine/scheduler/capacityTolerance';
import type { Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import type { CompanyPool } from '@/types/library';
import {
  assignmentDaily, computeResourceLoad, contourLookup, loadProgressOf, maxUnitsOn, taskLoadPlacement, type LoadOptions,
} from '@/engine/scheduler/ResourceLoad';
import { createTaskEngineCache } from '@/engine/scheduler/taskEngineCache';
import { groupBy } from '@/utils/collections';
import { isLeafTask } from '@/utils/taskHierarchy';
import { solveProject, cloneTasksForSolve } from '@/engine/scheduler/solveProject';
import { solveOptionsFor, type ProjectSolveOptions, type SolveProjectFields } from '@/engine/scheduler/solveInput';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';

export interface OccupancySolveInput {
  tasks: Task[];
  sequences: Sequence[];
  options: ProjectSolveOptions;
}

export function occupancySolveInputFor(
  payload: { tasks: Task[]; sequences: Sequence[]; project: SolveProjectFields },
): OccupancySolveInput {
  return {
    tasks: payload.tasks,
    sequences: payload.sequences,
    options: solveOptionsFor(payload.project),
  };
}

export interface OccupancyDocInput {
  docId: string;
  title: string;
  scheduleStale: boolean;
  companyId: string | null;
  resources: Resource[];
  assignments: ResourceAssignment[];
  tasks: Task[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  loadOptions: LoadOptions;
  statusDate?: string;
  remainingStartByTaskId?: Readonly<Record<string, string>>;
  solveInput?: OccupancySolveInput;
  skipEphemeralSolve?: boolean;
}

export type OccupancyEphemeralSolve = (doc: OccupancyDocInput) => Task[] | null;

export const ephemeralSolve: OccupancyEphemeralSolve = (doc) => {
  const input = doc.solveInput;
  if (!input) return null;
  const { tasks, result } = solveClone(input, doc.calendar, doc.calendars);
  if (result.error) return null;
  return tasks;
};

export function solveClone(
  input: OccupancySolveInput,
  calendar: WorkCalendar,
  calendars: WorkCalendar[],
): { tasks: Task[]; result: CPMResult } {
  const tasks = cloneTasksForSolve(input.tasks);
  const result = solveProject({ tasks, sequences: input.sequences, calendar, calendars, ...input.options });
  return { tasks, result };
}

function noTasks(): (Task & {plannedUnits:number})[] {
  return [];
}

interface AssignmentSpan {
  assignment: ResourceAssignment;
  first: string;
  last: string;
}

function bookedTasks(doc: OccupancyDocInput, solved: Task[] | null, spans: AssignmentSpan[], day: string): (Task & {plannedUnits:number})[] {
  const selected = groupBy(spans.filter(s => s.first <= day && day <= s.last), s => s.assignment.taskId);
  const contourOf = contourLookup(contourSiblings(doc.assignments, costResourceIds(doc.resources)));
  const { forTask } = createTaskEngineCache(doc.calendars, doc.calendar);
  const progress = loadProgressOf(doc, solved ? null : doc);
  return (solved ?? doc.tasks).flatMap(task => {
    const assignments = selected.get(task.id);
    if (!assignments || !isLeafTask(task) || task.isMilestone) return [];
    const engine = forTask(task);
    const placement = taskLoadPlacement(task, engine, doc.loadOptions);
    let plannedUnits = 0;
    for (const {assignment:a} of assignments) {
      const { isos, units } = assignmentDaily(task, a, engine, contourOf(task, a), placement, progress);
      isos.forEach((iso,i)=>{if(iso===day) plannedUnits+=units[i];});
    }
    return plannedUnits>0 ? [{...task,plannedUnits}] : [];
  });
}

interface OccupancyDocBooking {
  docId: string;
  title: string;
  scheduleStale: boolean;
  counted: boolean;
  ephemeralComputed: boolean;
  firstDay: string | null;
  lastDay: string | null;
  peak: number;
  dailyLoad: Record<string, number>;
  tasksOn: (day: string) => (Task & {plannedUnits:number})[];
}

export interface OccupancyRow {
  libraryItemId: string;
  name: string;
  docs: OccupancyDocBooking[];
  totalPeak: number;
  capacityAtPeak: number;
  conflictDays: string[];
}

export function computeLibraryOccupancy(
  companyId: string,
  pool: CompanyPool,
  docs: OccupancyDocInput[],
  solve: OccupancyEphemeralSolve = ephemeralSolve,
): { rows: OccupancyRow[]; anyStale: boolean } {
  const poolItemIds = new Set(pool.resources.map(r => r.id));

  interface DocBucket {
    doc: OccupancyDocInput;
    counted: boolean;
    solvedTasks: Task[] | null;
    spans: AssignmentSpan[];
    daily: Map<string, number>;
  }
  const perItem = new Map<string, { byDoc: Map<string, DocBucket>; total: Map<string, number> }>();

  const bucketFor = (itemId: string) => {
    let bucket = perItem.get(itemId);
    if (!bucket) {
      bucket = { byDoc: new Map(), total: new Map() };
      perItem.set(itemId, bucket);
    }
    return bucket;
  };

  for (const doc of docs) {
    if (doc.companyId !== companyId) continue;

    const stampedResources = doc.resources.filter(r =>
      resourceHasLoad(r) &&
      r.libraryOrigin !== undefined &&
      r.libraryOrigin.companyId === companyId &&
      poolItemIds.has(r.libraryOrigin.libraryItemId));
    if (stampedResources.length === 0) continue;

    let solvedTasks: Task[] | null = null;
    if (doc.scheduleStale && doc.skipEphemeralSolve !== true) {
      try {
        solvedTasks = solve(doc);
      } catch {
        solvedTasks = null;
      }
    }

    if (doc.scheduleStale && doc.skipEphemeralSolve !== true && solvedTasks === null) {
      for (const resource of stampedResources) {
        if (!doc.assignments.some(a => a.resourceId === resource.id)) continue;
        const bucket = bucketFor(resource.libraryOrigin!.libraryItemId);
        if (!bucket.byDoc.has(doc.docId)) {
          bucket.byDoc.set(doc.docId, { doc, counted: false, solvedTasks: null, spans: [], daily: new Map() });
        }
      }
      continue;
    }

    const itemIds = new Map(stampedResources.map(r => [r.id, r.libraryOrigin!.libraryItemId]));
    const spansByItem = new Map<string, AssignmentSpan[]>();
    const loadResult = computeResourceLoad(doc.resources, doc.assignments, solvedTasks ?? doc.tasks, doc.calendar, doc.calendars,
      doc.loadOptions, (assignment, { isos }) => {
        const itemId = itemIds.get(assignment.resourceId);
        if (!itemId || !isos.length) return;
        const spans = spansByItem.get(itemId) ?? [];
        spans.push({ assignment, first: isos[0], last: isos[isos.length - 1] });
        spansByItem.set(itemId, spans);
      }, loadProgressOf(doc, solvedTasks ? null : doc));

    for (const resource of stampedResources) {
      const daily = loadResult.load[resource.id];
      if (!daily) continue;
      const itemId = resource.libraryOrigin!.libraryItemId;

      const bucket = bucketFor(itemId);
      let docBucket = bucket.byDoc.get(doc.docId);
      for (const [iso, units] of Object.entries(daily)) {
        if (units <= 0) continue;
        if (!docBucket) {
          docBucket = { doc, counted: true, solvedTasks, spans: spansByItem.get(itemId) ?? [], daily: new Map() };
          bucket.byDoc.set(doc.docId, docBucket);
        }
        docBucket.daily.set(iso, (docBucket.daily.get(iso) ?? 0) + units);
        bucket.total.set(iso, (bucket.total.get(iso) ?? 0) + units);
      }
    }
  }

  const rows: OccupancyRow[] = [];
  let anyStale = false;

  for (const poolItem of pool.resources) {
    if (!resourceHasLoad(poolItem)) continue;
    const bucket = perItem.get(poolItem.id);
    if (!bucket?.byDoc.size) continue;

    let totalPeak = 0;
    let peakDay: string | null = null;
    const conflictDays: string[] = [];
    for (const iso of [...bucket.total.keys()].sort()) {
      const sum = bucket.total.get(iso)!;
      if (sum > totalPeak) {
        totalPeak = sum;
        peakDay = iso;
      }
      if (exceedsCapacity(sum, maxUnitsOn(poolItem, iso))) conflictDays.push(iso);
    }

    const docBookings: OccupancyDocBooking[] = [];
    for (const { doc, counted, solvedTasks, spans, daily } of bucket.byDoc.values()) {
      let firstDay: string | null = null;
      let lastDay: string | null = null;
      let peak = 0;
      const dailyLoad: Record<string, number> = {};
      for (const [iso, units] of daily) {
        dailyLoad[iso] = units;
        if (firstDay === null || iso < firstDay) firstDay = iso;
        if (lastDay === null || iso > lastDay) lastDay = iso;
        if (units > peak) peak = units;
      }
      if (!counted || doc.scheduleStale) anyStale = true;
      docBookings.push({
        docId: doc.docId,
        title: doc.title,
        scheduleStale: doc.scheduleStale,
        counted,
        ephemeralComputed: solvedTasks !== null,
        firstDay,
        lastDay,
        peak,
        dailyLoad,
        tasksOn: counted
          ? day => dailyLoad[day] > 0 ? bookedTasks(doc, solvedTasks, spans, day) : []
          : noTasks,
      });
    }

    rows.push({
      libraryItemId: poolItem.id,
      name: poolItem.name,
      docs: docBookings,
      totalPeak,
      capacityAtPeak: peakDay !== null ? maxUnitsOn(poolItem, peakDay) : poolItem.maxUnits,
      conflictDays,
    });
  }

  return { rows, anyStale };
}
