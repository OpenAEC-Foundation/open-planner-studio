import { isRecord } from '@/utils/guards';
import { ATTRIBUTE } from './profile';

export interface IfcxPlanningChoice {
  readonly workplan: string;
  readonly schedule?: string;
  readonly name: string;
}

export interface IfcxCrossRelation {
  readonly sequence: string;
  readonly ownTask: string;
  readonly otherTask: string;
  readonly otherIs: 'predecessor' | 'successor';
  readonly relation: Readonly<Record<string, unknown>>;
  readonly other: {
    readonly name?: string;
    readonly workplan?: string;
    readonly start?: string;
    readonly finish?: string;
  };
}

export interface IfcxPlanningPart {
  readonly planning: IfcxPlanningChoice;
  readonly data: readonly unknown[];
  readonly crossRelations: readonly IfcxCrossRelation[];
  readonly withoutPlanning: readonly string[];
}


type Entry = { readonly path: string; readonly attributes: Readonly<Record<string, unknown>> };

const entriesOf = (data: readonly unknown[]): Entry[] => data.flatMap(entry =>
  isRecord(entry) && typeof entry.path === 'string' && isRecord(entry.attributes) ? [entry as Entry] : []);

function merged(data: readonly unknown[]): Map<string, Record<string, unknown>> {
  const nodes = new Map<string, Record<string, unknown>>();
  for (const { path, attributes } of entriesOf(data)) {
    const node = nodes.get(path) ?? {};
    for (const [name, value] of Object.entries(attributes)) {
      node[name] = isRecord(value) && isRecord(node[name]) ? { ...node[name] as Record<string, unknown>, ...value } : value;
    }
    nodes.set(path, node);
  }
  return nodes;
}

const attribute = (node: Record<string, unknown> | undefined, name: string): Record<string, unknown> | undefined => {
  const value = node?.[name];
  return isRecord(value) ? value : undefined;
};
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

export function ifcxPlannings(data: readonly unknown[]): IfcxPlanningChoice[] {
  const nodes = merged(data);
  const schedules = [...nodes].flatMap(([path, node]) => {
    const schedule = attribute(node, ATTRIBUTE.schedule);
    return schedule ? [{ path, workplan: text(schedule.workplan) }] : [];
  });
  return [...nodes].flatMap(([path, node]) => {
    const workplan = attribute(node, ATTRIBUTE.workplan);
    if (!workplan) return [];
    const schedule = schedules.find(candidate => candidate.workplan === path)?.path;
    return [{ workplan: path, ...(schedule !== undefined ? { schedule } : {}), name: text(workplan.name) ?? path }];
  });
}

export function ifcxPlanningParts(data: readonly unknown[]): IfcxPlanningPart[] | null {
  const plannings = ifcxPlannings(data).filter(planning => planning.schedule !== undefined);
  if (plannings.length < 2) return null;
  const nodes = merged(data);
  const schedules = [...nodes].filter(([, node]) => attribute(node, ATTRIBUTE.schedule)).map(([path]) => path);
  const onlySchedule = schedules.length === 1 ? schedules[0] : undefined;
  const planningOfSchedule = new Map(plannings.flatMap(planning => planning.schedule === undefined ? [] : [[planning.schedule, planning.workplan] as const]));

  const rootPlanning = new Map<string, string | null>();
  const planningOfTask = (path: string, seen = new Set<string>()): string | null => {
    const known = rootPlanning.get(path);
    if (known !== undefined) return known;
    const activity = attribute(nodes.get(path), ATTRIBUTE.activity);
    const parent = text(activity?.parent);
    let planning: string | null;
    if (parent !== undefined && nodes.has(parent) && !seen.has(parent)) {
      seen.add(path);
      planning = planningOfTask(parent, seen);
    } else {
      const schedule = text(activity?.schedule) ?? onlySchedule;
      planning = schedule === undefined ? null : planningOfSchedule.get(schedule) ?? null;
    }
    rootPlanning.set(path, planning);
    return planning;
  };
  const tasks = [...nodes].filter(([, node]) => attribute(node, ATTRIBUTE.activity)).map(([path]) => path);
  for (const path of tasks) planningOfTask(path);
  const withoutPlanning = tasks.filter(path => rootPlanning.get(path) === null
    && text(attribute(nodes.get(path), ATTRIBUTE.activity)?.parent) === undefined)
    .map(path => text(attribute(nodes.get(path), ATTRIBUTE.activity)?.name) ?? path);
  const workplanOfBaseline = (node: Record<string, unknown>) => {
    const baseline = attribute(node, ATTRIBUTE.baseline);
    return text(baseline?.workplan) ?? null;
  };
  const momentOf = (path: string) => {
    const activity = attribute(nodes.get(path), ATTRIBUTE.activity);
    return {
      ...(text(activity?.name) !== undefined ? { name: text(activity?.name) } : {}),
      ...(rootPlanning.get(path) ? { workplan: rootPlanning.get(path)! } : {}),
      ...(text(activity?.scheduleStart) ?? text(activity?.start) ? { start: text(activity?.scheduleStart) ?? text(activity?.start) } : {}),
      ...(text(activity?.scheduleFinish) ?? text(activity?.endExclusive) ? { finish: text(activity?.scheduleFinish) ?? text(activity?.endExclusive) } : {}),
    };
  };

  return plannings.map(planning => {
    const ours = (path: string) => rootPlanning.get(path) === planning.workplan;
    const crossRelations: IfcxCrossRelation[] = [];
    const kept = new Set<string>();
    for (const [path, node] of nodes) {
      if (attribute(node, ATTRIBUTE.workplan)) { if (path === planning.workplan) kept.add(path); continue; }
      const schedule = attribute(node, ATTRIBUTE.schedule);
      if (schedule) { if (path === planning.schedule) kept.add(path); continue; }
      if (attribute(node, ATTRIBUTE.activity)) { if (ours(path)) kept.add(path); continue; }
      const sequence = attribute(node, ATTRIBUTE.sequence);
      if (sequence) {
        const predecessor = text(sequence.relatingProcess), successor = text(sequence.relatedProcess);
        if (predecessor === undefined || successor === undefined) { kept.add(path); continue; }
        if (ours(predecessor) && ours(successor)) { kept.add(path); continue; }
        if (ours(predecessor) === ours(successor)) continue;
        const otherIs = ours(successor) ? 'predecessor' : 'successor';
        const otherTask = otherIs === 'predecessor' ? predecessor : successor;
        crossRelations.push({ sequence: path, ownTask: otherIs === 'predecessor' ? successor : predecessor, otherTask, otherIs,
          relation: sequence, other: momentOf(otherTask) });
        continue;
      }
      const assignment = attribute(node, ATTRIBUTE.assignment);
      if (assignment) { const task = text(assignment.relatingProcess); if (task === undefined || ours(task)) kept.add(path); continue; }
      if (attribute(node, ATTRIBUTE.baseline)) {
        const workplan = workplanOfBaseline(node);
        if (workplan === planning.workplan) kept.add(path);
        continue;
      }
      kept.add(path);
    }
    return { planning, data: data.filter(entry => isRecord(entry) && typeof entry.path === 'string' && kept.has(entry.path)),
      crossRelations, withoutPlanning };
  });
}
