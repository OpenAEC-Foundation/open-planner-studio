import { relationRoles } from '../ifcSlotTables';
import type { WriteIFCInput } from '../ifcWriter';
import type { Classification } from './classify';
import { planningIdentities, planningIdentityInput } from './planningIdentity';
import type { StepIndex } from './stepScanner';

export interface PlanningChange {
  readonly stepIds: Readonly<Record<string, number>>;
  readonly before: WriteIFCInput;
  readonly after: WriteIFCInput;
}

export interface OwnBetween { readonly after: number; readonly before: number }

export type Departure = {
  readonly leave: ReadonlySet<number>;
  readonly ownBetween?: OwnBetween;
  readonly ownSkip?: ReadonlyMap<number, ReadonlySet<number>>;
} | { readonly unknown: string };

type DepartureClasses = Pick<Classification, 'classes'> & { readonly selection: Pick<Classification['selection'], 'inD'> };
type ProcessPlan = {
  readonly away: ReadonlySet<number>;
  readonly ownBetween?: OwnBetween;
  readonly ownSkip?: ReadonlyMap<number, ReadonlySet<number>>;
} | { readonly unknown: string };

const NOTHING: Departure = { leave: new Set() };
const NESTS = 'IFCRELNESTS', PROCESS = 'IFCRELASSIGNSTOPROCESS', CONTROL = 'IFCRELASSIGNSTOCONTROL';
const STRUCTURAL: ReadonlySet<string> = new Set([NESTS, 'IFCRELAGGREGATES', CONTROL, PROCESS, 'IFCRELDECLARES']);

interface DomainObject { readonly kind: string; readonly id: string }

function planningView(input: WriteIFCInput) {
  const d = planningIdentityInput(input);
  const tasks = new Map(d.tasks.map(t => [t.id, t])), resources = new Map(d.resources.map(r => [r.id, r]));
  const assigned = new Map<string, string[]>();
  for (const a of d.assignments) {
    const list = assigned.get(a.taskId);
    if (list) list.push(a.resourceId); else assigned.set(a.taskId, [a.resourceId]);
  }
  const has = (o: DomainObject) => (o.kind === 'task' ? tasks.has(o.id) : o.kind === 'res' ? resources.has(o.id) : true);
  return {
    has,
    parent: (o: DomainObject) => (o.kind === 'task' ? tasks.get(o.id)?.parentId : resources.get(o.id)?.parentId) ?? null,
    children: (id: string) => tasks.get(id)?.childIds ?? [],
    assigned: (id: string) => assigned.get(id) ?? [],
    calendar: (o: DomainObject) => (o.kind === 'task' ? tasks.get(o.id)?.calendarId : resources.get(o.id)?.calendarId) ?? d.calendar.id,
  };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function counts(ids: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const id of ids) result.set(id, (result.get(id) ?? 0) + 1);
  return result;
}

function keptHead(order: readonly string[], stay: readonly string[]): ReadonlySet<string> {
  const at = new Map(stay.map((id, k) => [id, k]));
  const kept = new Set<string>();
  let last = -1;
  for (const id of order) {
    const k = at.get(id);
    if (k === undefined || k <= last) break;
    kept.add(id);
    last = k;
  }
  return kept;
}

function keptTail(order: readonly string[], stay: readonly string[]): ReadonlySet<string> {
  const at = new Map(stay.map((id, k) => [id, k]));
  const kept = new Set<string>();
  let last = Infinity;
  for (let i = order.length - 1; i >= 0; i--) {
    const k = at.get(order[i]);
    if (k === undefined || k >= last) break;
    kept.add(order[i]);
    last = k;
  }
  return kept;
}

export function departuresOf(index: StepIndex, cls: DepartureClasses, planning: PlanningChange | undefined): (relation: number) => Departure {
  if (!planning) return () => NOTHING;
  const inD = cls.selection.inD;
  const ids = planningIdentities(planning.before);
  const objects = new Map<number, DomainObject>();
  for (const [seed, stepId] of Object.entries(planning.stepIds)) {
    if (objects.has(stepId)) continue;
    const at = seed.indexOf(':'), kind = seed.slice(0, at), raw = seed.slice(at + 1);
    objects.set(stepId, { kind, id: kind === 'res' ? ids.resource.get(raw) ?? raw : kind === 'cal' ? ids.calendar.get(raw) ?? raw : raw });
  }
  const was = planningView(planning.before), now = planningView(planning.after);
  const objectOf = (chunk: number) => objects.get(Number(index.id(chunk)));
  const leave = (chunks: readonly number[]): Departure => ({ leave: new Set(chunks.map(c => Number(index.id(c)))) });
  const processRoles = relationRoles(PROCESS)!;
  const processPlans = new Map<number, ProcessPlan>();
  const processMembers = (relation: number) => index.refsAt(relation, processRoles.related)
    .filter(m => inD[m] === 1)
    .flatMap((m) => { const o = objectOf(m); return o !== undefined && now.has(o) ? [{ chunk: m, object: o }] : []; });
  function processPlan(relating: number, task: string): ProcessPlan {
    const relations = new Set<number>(), own = new Set<number>();
    for (let k = index.inStart(relating); k < index.inEnd(relating); k++) {
      const r = index.inSource(k);
      if (index.inArg(k) === processRoles.relating && index.type(r) === PROCESS) (cls.classes[r] === 1 ? own : relations).add(r);
    }
    const kept = [...relations].sort((a, b) => a - b).map(r => ({ relation: r, group: processMembers(r) })).filter(k => k.group.length > 0);
    const groups = kept.map(k => k.group);
    if (groups.some(g => g.some(m => m.object.kind !== 'res'))) return { unknown: 'een D-lid is geen resource van de planning' };
    const before = was.assigned(task), after = now.assigned(task);
    if (same(before, after)) return unchangedPlace(kept, [...own].sort((a, b) => a - b), after);
    const beforeCount = counts(before), afterCount = counts(after);
    const stays: (typeof groups)[number][] = [];
    const away = new Set<number>();
    for (const group of groups) {
      const resources = group.map(m => m.object.id);
      if (new Set(resources).size !== resources.length) return { unknown: 'dezelfde resource staat meer dan eens in de relatie' };
      const stay = group.filter(m => beforeCount.get(m.object.id) === afterCount.get(m.object.id));
      if (stay.some(m => afterCount.get(m.object.id) !== 1)) return { unknown: 'een resource staat bij deze taak in meer dan één toewijzing' };
      for (const m of group) if (!stay.includes(m)) away.add(m.chunk);
      stays.push(stay);
    }
    const tails = stays.map(stay => keptTail(after, stay.map(m => m.object.id)));
    const head = keptHead(after, stays.flat().map(m => m.object.id));
    const last = head.size > tails.reduce((n, t) => n + t.size, 0);
    stays.forEach((stay, k) => { for (const m of stay) if (!(last ? head : tails[k]).has(m.object.id)) away.add(m.chunk); });
    const holding = kept.filter((_, k) => stays[k].some(m => (last ? head : tails[k]).has(m.object.id)));
    if (holding.length === 0) return { away };
    return { away, ownBetween: last ? { after: holding[holding.length - 1].relation, before: index.count } : { after: -1, before: holding[0].relation } };
  }
  function unchangedPlace(kept: readonly { relation: number; group: readonly { chunk: number; object: DomainObject }[] }[], own: readonly number[],
    after: readonly string[]): ProcessPlan {
    const keptAt = new Set(kept.map(k => k.relation));
    const read = (relations: readonly { relation: number; ids: readonly string[] }[]) => {
      const seen = new Map<string, number>(), ids: string[] = [], ranks: number[] = [], held: [string, number][] = [];
      for (const r of relations) for (const id of r.ids) {
        const rank = seen.get(id) ?? 0;
        seen.set(id, rank + 1);
        ids.push(id);
        if (keptAt.has(r.relation)) { ranks.push(rank); held.push([id, rank]); }
      }
      return { ids, ranks, held };
    };
    const asRead = kept.map(k => ({ relation: k.relation, ids: k.group.map(m => m.object.id) }));
    const source = read([...asRead, ...own.map(r => ({ relation: r, ids: processMembers(r).map(m => m.object.id) }))]
      .sort((a, b) => a.relation - b.relation));
    const skip = new Map<string, Set<number>>();
    for (const [id, rank] of source.held) {
      const set = skip.get(id);
      if (set) set.add(rank); else skip.set(id, new Set([rank]));
    }
    const seen = new Map<string, number>();
    const ownIds = after.filter((id) => {
      const rank = seen.get(id) ?? 0;
      seen.set(id, rank + 1);
      return !skip.get(id)?.has(rank);
    });
    const fits = (p: number) => {
      const out = read([...asRead.slice(0, p), { relation: -1, ids: ownIds }, ...asRead.slice(p)]);
      return same(out.ids, after) && out.ranks.every((rank, i) => rank === source.ranks[i]);
    };
    const at = own.length === 0 ? 0 : kept.filter(k => k.relation < own[0]).length;
    const p = [at, ...kept.map((_, j) => j), kept.length].find(fits);
    if (p === undefined) return { unknown: 'de volgorde van de toewijzingen na herlezen zou anders zijn' };
    const stepOf = new Map(kept.flatMap(k => k.group.map(m => [m.object.id, Number(index.id(m.chunk))] as const)));
    const ownSkip = new Map([...skip].map(([id, ranks]) => [stepOf.get(id)!, ranks] as const));
    const ownBetween = { after: p > 0 ? kept[p - 1].relation : -1, before: p < kept.length ? kept[p].relation : index.count };
    return { away: new Set(), ownSkip, ownBetween };
  }
  return relation => {
    const type = index.type(relation);
    const roles = relationRoles(type);
    if (!roles || !STRUCTURAL.has(type)) return NOTHING;
    const members = index.refsAt(relation, roles.related).filter(m => inD[m] === 1);
    const present = members.map(objectOf).filter((o): o is DomainObject => o !== undefined && now.has(o));
    if (present.length === 0) return NOTHING;
    const relating = index.refAt(relation, roles.relating);
    const byObject = new Map(members.map(m => [objectOf(m), m]));
    const chunksOf = (list: readonly DomainObject[]) => list.map(o => byObject.get(o)!);
    const parentChanged = (o: DomainObject) => (o.kind === 'task' || o.kind === 'res') && was.parent(o) !== now.parent(o);
    if (relating < 0 || inD[relating] !== 1) return type === NESTS ? leave(chunksOf(present.filter(parentChanged))) : NOTHING;
    const owner = objectOf(relating), relatingType = index.type(relating);
    if (type === NESTS && relatingType === 'IFCTASK' && owner?.kind === 'task') {
      if (present.some(o => o.kind !== 'task')) return { unknown: 'een D-lid is geen taak van de planning' };
      if (same(was.children(owner.id), now.children(owner.id))) return NOTHING;
      const moved = present.filter(o => now.parent(o) !== owner.id), stay = present.filter(o => now.parent(o) === owner.id);
      const kept = keptTail(now.children(owner.id), stay.map(o => o.id));
      return leave(chunksOf([...moved, ...stay.filter(o => !kept.has(o.id))]));
    }
    if (type === NESTS && relatingType === 'IFCWORKSCHEDULE') return leave(chunksOf(present.filter(o => o.kind === 'task' && parentChanged(o))));
    if ((type === 'IFCRELAGGREGATES' && relatingType === 'IFCWORKPLAN') || (type === CONTROL && relatingType === 'IFCWORKSCHEDULE')) return NOTHING;
    if (type === CONTROL && relatingType === 'IFCWORKCALENDAR' && owner?.kind === 'cal') {
      return leave(chunksOf(present.filter(o => (o.kind === 'task' || o.kind === 'res') && was.calendar(o) !== now.calendar(o))));
    }
    if (type === PROCESS && relatingType === 'IFCTASK' && owner?.kind === 'task') {
      if (present.some(o => o.kind !== 'res')) return { unknown: 'een D-lid is geen resource van de planning' };
      let plan = processPlans.get(relating);
      if (!plan) processPlans.set(relating, plan = processPlan(relating, owner.id));
      if ('unknown' in plan) return plan;
      const away = members.filter(m => plan.away.has(m));
      return { leave: new Set(away.map(c => Number(index.id(c)))),
        ...(plan.ownBetween ? { ownBetween: plan.ownBetween } : {}), ...(plan.ownSkip ? { ownSkip: plan.ownSkip } : {}) };
    }
    return { unknown: `deze vorm kan pas in fase 2 (relating ${relatingType})` };
  };
}

export function sourceDepartures(index: StepIndex, cls: DepartureClasses, stepIds: PlanningChange['stepIds'], read: WriteIFCInput): (relation: number) => Departure {
  const departure = departuresOf(index, cls, { stepIds, before: read, after: read });
  return (relation) => {
    if (index.type(relation) !== PROCESS) return NOTHING;
    const d = departure(relation);
    return 'unknown' in d ? NOTHING : d;
  };
}

function heldRanks(index: StepIndex, task: number, resources: ReadonlySet<number>, held: (relation: number) => boolean):
  Map<number, Map<number, number[]>> {
  const roles = relationRoles(PROCESS)!;
  const seen = new Map<number, number>(), out = new Map<number, Map<number, number[]>>();
  for (let k = index.inStart(task); k < index.inEnd(task); k++) {
    const relation = index.inSource(k);
    if (index.inArg(k) !== roles.relating || index.type(relation) !== PROCESS) continue;
    const id = Number(index.id(relation));
    const ranks = held(relation) ? new Map<number, number[]>() : undefined;
    if (ranks) out.set(id, ranks);
    for (const member of index.refsAt(relation, roles.related)) {
      const resource = Number(index.id(member));
      if (!resources.has(resource)) continue;
      const rank = seen.get(resource) ?? 0;
      seen.set(resource, rank + 1);
      if (!ranks) continue;
      const list = ranks.get(resource);
      if (list) list.push(rank); else ranks.set(resource, [rank]);
    }
  }
  return out;
}

export function assignmentBindingProblems(source: StepIndex, sourceClasses: Pick<Classification, 'classes'>, output: StepIndex,
  stepIds: PlanningChange['stepIds']): string[] {
  const tasks = new Set<number>(), resources = new Set<number>();
  for (const [seed, id] of Object.entries(stepIds)) {
    if (seed.startsWith('task:')) tasks.add(id);
    else if (seed.startsWith('res:')) resources.add(id);
  }
  const problems: string[] = [];
  for (const task of tasks) {
    const before = source.chunkOf(task);
    if (before < 0) continue;
    const kept = heldRanks(source, before, resources, relation => sourceClasses.classes[relation] !== 1);
    if (kept.size === 0) continue;
    const after = output.chunkOf(task);
    if (after < 0) continue;
    for (const [relation, ranks] of heldRanks(output, after, resources, relation => kept.has(Number(output.id(relation))))) {
      const was = kept.get(relation)!;
      for (const [resource, list] of ranks) {
        const old = was.get(resource) ?? [];
        if (old.length === list.length && old.every((rank, i) => rank === list[i])) continue;
        problems.push(`#${relation} van taak #${task} bindt resource #${resource} na opslaan aan voorkomen ${list.join(',')} in plaats van ${old.join(',') || 'geen'}`);
      }
    }
  }
  return problems;
}
