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
  readonly otherWorkplan: string;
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
  const opened = new Set(plannings.map(planning => planning.workplan));
  const planningOfSchedule = new Map([...nodes].flatMap(([path, node]) => {
    const workplan = text(attribute(node, ATTRIBUTE.schedule)?.workplan);
    return workplan !== undefined && opened.has(workplan) ? [[path, workplan] as const] : [];
  }));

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
      const schedule = text(activity?.schedule);
      planning = schedule === undefined ? null : planningOfSchedule.get(schedule) ?? null;
    }
    rootPlanning.set(path, planning);
    return planning;
  };
  const tasks = [...nodes].filter(([, node]) => attribute(node, ATTRIBUTE.activity)).map(([path]) => path);
  for (const path of tasks) planningOfTask(path);
  const workplanOfBaseline = (node: Record<string, unknown>) => text(attribute(node, ATTRIBUTE.baseline)?.workplan);
  const withoutPlanning = [...nodes].flatMap(([path, node]) => {
    const activity = attribute(node, ATTRIBUTE.activity);
    if (activity && rootPlanning.get(path) === null && text(activity.parent) === undefined) return [text(activity.name) ?? path];
    const baseline = attribute(node, ATTRIBUTE.baseline);
    const workplan = workplanOfBaseline(node);
    return baseline && (workplan === undefined || !opened.has(workplan)) ? [text(baseline.name) ?? path] : [];
  });

  return plannings.map(planning => {
    const ours = (path: string) => rootPlanning.get(path) === planning.workplan;
    const crossRelations: IfcxCrossRelation[] = [];
    const kept = new Set<string>();
    for (const [path, node] of nodes) {
      if (attribute(node, ATTRIBUTE.workplan)) { if (path === planning.workplan) kept.add(path); continue; }
      const schedule = attribute(node, ATTRIBUTE.schedule);
      if (schedule) { if (planningOfSchedule.get(path) === planning.workplan) kept.add(path); continue; }
      if (attribute(node, ATTRIBUTE.activity)) { if (ours(path)) kept.add(path); continue; }
      const sequence = attribute(node, ATTRIBUTE.sequence);
      if (sequence) {
        const predecessor = text(sequence.relatingProcess), successor = text(sequence.relatedProcess);
        if (predecessor === undefined || successor === undefined) { kept.add(path); continue; }
        if (ours(predecessor) && ours(successor)) { kept.add(path); continue; }
        if (ours(predecessor) === ours(successor)) continue;
        const otherIs = ours(successor) ? 'predecessor' : 'successor';
        const otherTask = otherIs === 'predecessor' ? predecessor : successor;
        const otherWorkplan = rootPlanning.get(otherTask);
        if (otherWorkplan) {
          crossRelations.push({ sequence: path, ownTask: otherIs === 'predecessor' ? successor : predecessor, otherTask, otherIs,
            relation: sequence, otherWorkplan });
        }
        continue;
      }
      const assignment = attribute(node, ATTRIBUTE.assignment);
      if (assignment) { const task = text(assignment.relatingProcess); if (task === undefined || ours(task)) kept.add(path); continue; }
      if (attribute(node, ATTRIBUTE.baseline)) {
        if (workplanOfBaseline(node) === planning.workplan) kept.add(path);
        continue;
      }
      kept.add(path);
    }
    return { planning, data: data.filter(entry => isRecord(entry) && typeof entry.path === 'string' && kept.has(entry.path)),
      crossRelations, withoutPlanning };
  });
}

export interface MembershipToWrite {
  readonly base: readonly Entry[];
  readonly ours: readonly Entry[];
}

export function membershipToKeep(before: readonly unknown[], after: readonly unknown[]): MembershipToWrite | null {
  const was = merged(before), now = merged(after);
  const only = (nodes: Map<string, Record<string, unknown>>, name: string) => {
    const paths = [...nodes].filter(([, node]) => attribute(node, name)).map(([path]) => path);
    return paths.length === 1 ? paths[0] : undefined;
  };
  const grown = (name: string) => [...now].filter(([, node]) => attribute(node, name)).length > 1;
  const onlySchedule = grown(ATTRIBUTE.schedule) ? only(was, ATTRIBUTE.schedule) : undefined;
  const onlyWorkplan = grown(ATTRIBUTE.workplan) ? only(was, ATTRIBUTE.workplan) : undefined;
  const base: Entry[] = [], ours: Entry[] = [];
  const claim = (path: string, name: string, field: string, value: string) => {
    const current = attribute(now.get(path), name)!;
    base.push({ path, attributes: { [name]: current } });
    ours.push({ path, attributes: { [name]: { ...current, [field]: value } } });
  };
  for (const [path, node] of now) {
    if (!was.has(path)) continue;
    const activity = attribute(node, ATTRIBUTE.activity);
    if (onlySchedule !== undefined && activity && text(activity.parent) === undefined && text(activity.schedule) === undefined) {
      claim(path, ATTRIBUTE.activity, 'schedule', onlySchedule);
    }
    const baseline = attribute(node, ATTRIBUTE.baseline);
    if (onlyWorkplan !== undefined && baseline && text(baseline.workplan) === undefined) claim(path, ATTRIBUTE.baseline, 'workplan', onlyWorkplan);
  }
  return ours.length ? { base, ours } : null;
}
