import { relationRoles } from '../ifcSlotTables';
import type { WriteIFCInput } from '../ifcWriter';
import { hasOwnOrigin, type Classification } from './classify';
import { planningIdentities, planningIdentityInput } from './planningIdentity';
import type { StepIndex } from './stepScanner';

export interface PlanningChange {
  readonly stepIds: Readonly<Record<string, number>>;
  readonly before: WriteIFCInput;
  readonly after: WriteIFCInput;
  readonly byRank?: true;
}

export type Departure = {
  readonly leave: ReadonlySet<number>;
  readonly leaveAt?: ReadonlyMap<number, ReadonlySet<number>>;
  readonly ownSkip?: ReadonlyMap<number, ReadonlySet<number>>;
} | { readonly unknown: string };

export interface OwnPart { readonly guid: string; readonly count: number; readonly slot: number | undefined }

export interface Departures {
  (relation: number): Departure;
  readonly ownSlot: (taskId: string) => number | undefined;
  readonly ownParts: (taskId: string) => readonly OwnPart[] | undefined;
}

type DepartureClasses = Pick<Classification, 'classes'> & { readonly selection: Pick<Classification['selection'], 'inD'> };

const NOTHING: Departure = { leave: new Set() };
const NESTS = 'IFCRELNESTS', PROCESS = 'IFCRELASSIGNSTOPROCESS', CONTROL = 'IFCRELASSIGNSTOCONTROL';
const STRUCTURAL: ReadonlySet<string> = new Set([NESTS, 'IFCRELAGGREGATES', CONTROL, PROCESS, 'IFCRELDECLARES']);

interface DomainObject { readonly kind: string; readonly id: string }
interface Row { readonly id: string; readonly resource: string }

function planningView(input: WriteIFCInput) {
  const d = planningIdentityInput(input);
  const tasks = new Map(d.tasks.map(t => [t.id, t])), resources = new Map(d.resources.map(r => [r.id, r]));
  const rows = new Map<string, Row[]>();
  for (const a of d.assignments) {
    if (!tasks.has(a.taskId) || !resources.has(a.resourceId)) continue;
    const list = rows.get(a.taskId), row = { id: a.id, resource: a.resourceId };
    if (list) list.push(row); else rows.set(a.taskId, [row]);
  }
  const has = (o: DomainObject) => (o.kind === 'task' ? tasks.has(o.id) : o.kind === 'res' ? resources.has(o.id) : true);
  return {
    has,
    parent: (o: DomainObject) => (o.kind === 'task' ? tasks.get(o.id)?.parentId : resources.get(o.id)?.parentId) ?? null,
    children: (id: string) => tasks.get(id)?.childIds ?? [],
    rows: (id: string): readonly Row[] => rows.get(id) ?? [],
    order: [...rows.keys()],
    calendar: (o: DomainObject) => (o.kind === 'task' ? tasks.get(o.id)?.calendarId : resources.get(o.id)?.calendarId) ?? d.calendar.id,
  };
}

type View = ReturnType<typeof planningView>;

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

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

function rowMatcher(was: View, now: View, byRank: boolean): (task: string) => ReadonlyMap<string, string> {
  const cache = new Map<string, Map<string, string>>();
  return (task) => {
    let match = cache.get(task);
    if (match) return match;
    match = new Map();
    const before = was.rows(task), after = now.rows(task);
    if (!byRank) {
      const kept = new Map(after.map(r => [r.id, r.resource]));
      for (const r of before) if (kept.get(r.id) === r.resource) match.set(r.id, r.id);
    } else if (same(before.map(r => r.resource), after.map(r => r.resource))) {
      before.forEach((r, i) => match!.set(r.id, after[i].id));
    } else {
      const only = (rows: readonly Row[]) => {
        const count = new Map<string, Row[]>();
        for (const r of rows) count.set(r.resource, [...(count.get(r.resource) ?? []), r]);
        return count;
      };
      const was1 = only(before), now1 = only(after);
      for (const [resource, list] of was1) {
        const other = now1.get(resource);
        if (list.length === 1 && other?.length === 1) match.set(list[0].id, other[0].id);
      }
    }
    cache.set(task, match);
    return match;
  };
}

function buildPlanningContext(planning: PlanningChange) {
  const ids = planningIdentities(planning.before);
  const objects = new Map<number, DomainObject>();
  for (const [seed, stepId] of Object.entries(planning.stepIds)) {
    if (objects.has(stepId)) continue;
    const at = seed.indexOf(':'), kind = seed.slice(0, at), raw = seed.slice(at + 1);
    objects.set(stepId, { kind, id: kind === 'res' ? ids.resource.get(raw) ?? raw : kind === 'cal' ? ids.calendar.get(raw) ?? raw : raw });
  }
  const was = planningView(planning.before), now = planningView(planning.after);
  const matched = rowMatcher(was, now, planning.byRank === true);
  const beforeIds = new Map<string, Map<string, string[]>>();
  const beforeIdsOf = (task: string) => {
    let byResource = beforeIds.get(task);
    if (!byResource) {
      beforeIds.set(task, byResource = new Map());
      for (const r of was.rows(task)) byResource.set(r.resource, [...(byResource.get(r.resource) ?? []), r.id]);
    }
    return byResource;
  };
  return { objects, was, now, matched, beforeIdsOf, plans: new WeakMap<StepIndex, WeakMap<DepartureClasses, AssignmentPlan>>() };
}

type Context = ReturnType<typeof buildPlanningContext>;

const contexts = new WeakMap<WriteIFCInput, WeakMap<WriteIFCInput, { readonly planning: PlanningChange; readonly context: Context }[]>>();

function planningContext(planning: PlanningChange): Context {
  let byAfter = contexts.get(planning.before);
  if (!byAfter) contexts.set(planning.before, byAfter = new WeakMap());
  let list = byAfter.get(planning.after);
  if (!list) byAfter.set(planning.after, list = []);
  const found = list.find(e => e.planning.stepIds === planning.stepIds && e.planning.byRank === planning.byRank);
  if (found) return found.context;
  const context = buildPlanningContext(planning);
  list.push({ planning, context });
  return context;
}

interface HeldMember { readonly chunk: number; readonly after: string | undefined }
interface HeldRelation { readonly relation: number; readonly members: readonly HeldMember[] }
interface OwnRelation { readonly relation: number; readonly guid: string; readonly rows: (string | undefined)[] }
interface TaskSource { readonly task: string; readonly kept: readonly HeldRelation[]; readonly own: readonly OwnRelation[]; readonly carried: boolean; readonly unknown?: string }

function processRelationsOf(index: StepIndex, task: number): number[] {
  const roles = relationRoles(PROCESS)!;
  const out: number[] = [];
  for (let k = index.inStart(task); k < index.inEnd(task); k++) {
    const r = index.inSource(k);
    if (index.inArg(k) === roles.relating && index.type(r) === PROCESS) out.push(r);
  }
  return out.sort((a, b) => a - b);
}

function taskSource(index: StepIndex, cls: DepartureClasses, ctx: Context, chunk: number, task: string): TaskSource | undefined {
  const roles = relationRoles(PROCESS)!;
  const relations = processRelationsOf(index, chunk);
  let owned = 0;
  for (const r of relations) if (cls.classes[r] === 1) owned++;
  if (owned === relations.length && owned < 2) return undefined;
  const inD = cls.selection.inD, byResource = ctx.beforeIdsOf(task), match = ctx.matched(task);
  const seen = new Map<string, number>(), kept: HeldRelation[] = [], own: OwnRelation[] = [];
  let unknown: string | undefined, carried = false;
  for (const r of relations) {
    const held = cls.classes[r] !== 1, members: HeldMember[] = [];
    const ownRows: (string | undefined)[] = [];
    if (!held) {
      own.push({ relation: r, guid: index.argTokens(r)?.[0]?.trim() ?? '', rows: ownRows });
      if (!hasOwnOrigin(index, r)) carried = true;
    }
    for (const m of index.refsAt(r, roles.related)) {
      if (m < 0 || inD[m] !== 1) continue;
      const o = ctx.objects.get(Number(index.id(m)));
      if (!o) continue;
      if (o.kind !== 'res') {
        if (held && ctx.now.has(o)) unknown = 'een D-lid is geen resource van de planning';
        continue;
      }
      const rank = seen.get(o.id) ?? 0;
      seen.set(o.id, rank + 1);
      const before = byResource.get(o.id)?.[rank];
      const after = before === undefined || !ctx.now.has(o) ? undefined : match.get(before);
      if (!held) ownRows.push(after);
      else if (ctx.now.has(o)) members.push({ chunk: m, after });
    }
    if (members.length > 0) kept.push({ relation: r, members });
  }
  if (kept.length === 0 && own.length < 2) return undefined;
  return { task, kept, own, carried, ...(unknown ? { unknown } : {}) };
}

interface Owner { readonly j: number; readonly k: number }
const lexLess = (x: Owner, y: Owner) => x.j < y.j || (x.j === y.j && x.k < y.k);

function bestSplit(owners: readonly (Owner | undefined)[], at: (j: number) => number): { a: number; b: number; first: number | undefined } {
  const n = owners.length;
  let p = 0;
  while (p < n && owners[p] && (p === 0 || lexLess(owners[p - 1]!, owners[p]!))) p++;
  let q = n;
  while (q > 0 && owners[q - 1] && (q === n || lexLess(owners[q - 1]!, owners[q]!))) q--;
  let best = { a: 0, b: n, first: undefined as number | undefined, score: 0 };
  for (let a = 0; a <= p; a++) {
    for (let b = Math.max(a, q); b <= n; b++) {
      if (a === b ? a > 0 && a < n && !lexLess(owners[a - 1]!, owners[a]!) : a > 0 && b < n && owners[a - 1]!.j >= owners[b]!.j) continue;
      const score = n - (b - a);
      const first = a > 0 || (a === b && n > 0) ? at(owners[0]!.j) : undefined;
      const lower = (x: number | undefined, y: number | undefined) => (x ?? -Infinity) < (y ?? -Infinity);
      if (score > best.score || (score === best.score && (lower(first, best.first) || (first === best.first && a > best.a)))) best = { a, b, first, score };
    }
  }
  return best;
}

interface TaskPlan {
  readonly stay: ReadonlySet<string>;
  readonly ownSkip: ReadonlyMap<number, ReadonlySet<number>>;
  readonly unknown?: string;
}

interface Placement { readonly task: string; readonly own: boolean; readonly first: number | undefined; readonly after: number; readonly before: number }

interface AssignmentPlan {
  readonly sources: ReadonlyMap<string, TaskSource>;
  readonly plans: ReadonlyMap<string, TaskPlan>;
  readonly slots: ReadonlyMap<string, number> | undefined;
  readonly parts: ReadonlyMap<string, readonly OwnPart[]>;
}

function assignmentPlan(index: StepIndex, cls: DepartureClasses, ctx: Context): AssignmentPlan {
  let byClasses = ctx.plans.get(index);
  if (!byClasses) ctx.plans.set(index, byClasses = new WeakMap());
  let plan = byClasses.get(cls);
  if (!plan) byClasses.set(cls, plan = computeAssignmentPlan(index, cls, ctx));
  return plan;
}

function ownSplit(own: readonly OwnRelation[], rows: readonly Row[]): OwnPart[] | undefined {
  const partOf = new Map<string, number>();
  own.forEach((o, k) => { for (const id of o.rows) if (id !== undefined) partOf.set(id, k); });
  const used = new Set<number>(), out: { k: number; count: number }[] = [];
  let leading = 0;
  for (const r of rows) {
    const k = partOf.get(r.id);
    if (k !== undefined && !used.has(k)) {
      used.add(k);
      out.push({ k, count: 1 });
    } else if (out.length > 0) out[out.length - 1].count++;
    else leading++;
  }
  if (out.length === 0) return undefined;
  out[0].count += leading;
  return out.map(({ k, count }) => ({ guid: own[k].guid, count, slot: undefined }));
}

function computeAssignmentPlan(index: StepIndex, cls: DepartureClasses, ctx: Context): AssignmentPlan {
  const sources = new Map<string, TaskSource>();
  for (const [step, o] of ctx.objects) {
    if (o.kind !== 'task') continue;
    const chunk = index.chunkOf(step);
    if (chunk < 0 || cls.selection.inD[chunk] !== 1) continue;
    const found = taskSource(index, cls, ctx, chunk, o.id);
    if (found) sources.set(found.task, found);
  }
  const plans = new Map<string, TaskPlan>(), slots = new Map<string, number>(), parts = new Map<string, OwnPart[]>();
  if (sources.size === 0) return { sources, plans, slots: undefined, parts };
  let insertAt = -1;
  for (let i = 0; i < index.count && insertAt < 0; i++) if (cls.classes[i] === 1) insertAt = i;
  if (insertAt < 0) insertAt = index.count - 1;
  const block = insertAt - 0.5;
  let blockEnd: number | undefined;
  const inBlock = (r: number) => {
    if (blockEnd === undefined) {
      blockEnd = index.count;
      for (let i = insertAt + 1; i < index.count; i++) if (index.isEntity(i) && cls.classes[i] !== 1) { blockEnd = i; break; }
    }
    return r < blockEnd;
  };
  const placements: Placement[] = [];
  const unchanged = (task: string) => ctx.matched(task).size === ctx.was.rows(task).length
    && same(ctx.was.rows(task).map(r => ctx.matched(task).get(r.id)!), ctx.now.rows(task).map(r => r.id));
  let reached = -Infinity;
  for (const task of ctx.now.order) {
    const rows = ctx.now.rows(task), source = sources.get(task);
    if (!source || source.unknown) {
      placements.push({ task, own: true, first: undefined, after: -Infinity, before: Infinity });
      continue;
    }
    const at = (j: number) => source.kept[j].relation;
    const ownersFrom = (from: number) => {
      const owners = new Map<string, Owner>();
      source.kept.forEach((held, j) => {
        if (held.relation <= from) return;
        held.members.forEach((m, k) => { if (m.after !== undefined) owners.set(m.after, { j, k }); });
      });
      return rows.map(r => owners.get(r.id));
    };
    const skipOf = (stay: ReadonlySet<string>) => {
      const resourceStep = new Map<string, number>();
      for (const held of source.kept) for (const m of held.members) if (m.after !== undefined) resourceStep.set(m.after, Number(index.id(m.chunk)));
      const ownSkip = new Map<number, Set<number>>(), seen = new Map<string, number>();
      for (const r of rows) {
        const rank = seen.get(r.resource) ?? 0;
        seen.set(r.resource, rank + 1);
        if (!stay.has(r.id)) continue;
        const step = resourceStep.get(r.id)!;
        const set = ownSkip.get(step);
        if (set) set.add(rank); else ownSkip.set(step, new Set([rank]));
      }
      return ownSkip;
    };
    if (unchanged(task)) {
      const all = ownersFrom(-Infinity), whole = bestSplit(all, at);
      const fits = whole.a + rows.length - whole.b >= all.filter(o => o !== undefined).length;
      if (!fits || source.own.length > 1) {
        const first = Math.min(...source.own.filter(o => o.rows.length > 0).map(o => (inBlock(o.relation) ? block : o.relation)), ...source.kept.map(k => k.relation));
        if ((!source.carried || !fits) && (first > reached || (first === block && reached === block))) {
          const stay = new Set(all.flatMap((o, i) => (o ? [rows[i].id] : [])));
          plans.set(task, { stay, ownSkip: skipOf(stay) });
          parts.set(task, source.own.filter(o => o.rows.length > 0).map(o => ({ guid: o.guid, count: o.rows.length, slot: inBlock(o.relation) ? block : o.relation - 0.5 })));
          placements.push({ task, own: false, first, after: -Infinity, before: Infinity });
          reached = first;
          continue;
        }
      }
      if (!fits) {
        plans.set(task, { stay: new Set(), ownSkip: new Map(), unknown: 'één eigen relatie kan de volgorde van de toewijzingen uit de bron niet nadoen' });
        placements.push({ task, own: true, first: undefined, after: -Infinity, before: Infinity });
        continue;
      }
    }
    const list = ownersFrom(reached);
    const { a, b, first } = bestSplit(list, at);
    const stay = new Set([...rows.slice(0, a), ...rows.slice(b)].map(r => r.id));
    plans.set(task, { stay, ownSkip: skipOf(stay) });
    if (source.own.length > 1 && !source.carried) {
      const split = ownSplit(source.own, rows.slice(a, b));
      if (split) parts.set(task, split);
    }
    placements.push({ task, own: a < b, first,
      after: a > 0 && a < b ? at(list[a - 1]!.j) : -Infinity, before: a < b && b < rows.length ? at(list[b]!.j) : Infinity });
    if (first !== undefined) reached = first;
  }
  for (const source of sources.values()) if (!plans.has(source.task)) plans.set(source.task, source.unknown ? { stay: new Set(), ownSkip: new Map(), unknown: source.unknown } : { stay: new Set(), ownSkip: new Map() });
  const limit: number[] = new Array(placements.length + 1).fill(Infinity);
  for (let g = placements.length - 1; g >= 0; g--) {
    const p = placements[g];
    limit[g] = Math.min(limit[g + 1], p.first !== undefined ? p.first : p.own ? p.before : Infinity);
  }
  let previous = -Infinity;
  placements.forEach((p, g) => {
    if (p.first !== undefined) {
      if (p.own) slots.set(p.task, block > p.after && block < p.before ? block : p.after + 0.5);
      previous = p.first;
      return;
    }
    if (!p.own) return;
    const upper = Math.min(p.before, limit[g + 1]);
    const slot = block > previous && block < upper ? block : previous === -Infinity ? upper - 0.5 : Math.floor(previous) + 0.5;
    slots.set(p.task, slot);
    previous = slot;
  });
  return { sources, plans, slots, parts };
}

export function departuresOf(index: StepIndex, cls: DepartureClasses, planning: PlanningChange | undefined): Departures {
  if (!planning) return Object.assign(() => NOTHING, { ownSlot: () => undefined, ownParts: () => undefined });
  const inD = cls.selection.inD;
  const ctx = planningContext(planning);
  const { objects, was, now } = ctx;
  let plan: ReturnType<typeof assignmentPlan> | undefined;
  const planned = () => (plan ??= assignmentPlan(index, cls, ctx));
  const objectOf = (chunk: number) => objects.get(Number(index.id(chunk)));
  const leave = (chunks: readonly number[]): Departure => ({ leave: new Set(chunks.map(c => Number(index.id(c)))) });
  const departure = (relation: number): Departure => {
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
      const moved = present.filter(o => now.parent(o) !== owner.id), stay = present.filter(o => !moved.includes(o));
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
      const taskPlan = planned().plans.get(owner.id);
      if (!taskPlan) return NOTHING;
      if (taskPlan.unknown) return { unknown: taskPlan.unknown };
      const held = planned().sources.get(owner.id)?.kept.find(k => k.relation === relation);
      if (!held) return { leave: new Set(), ownSkip: taskPlan.ownSkip };
      const fate = new Map<number, boolean[]>();
      for (const m of held.members) {
        const stays = m.after !== undefined && taskPlan.stay.has(m.after);
        const list = fate.get(m.chunk);
        if (list) list.push(stays); else fate.set(m.chunk, [stays]);
      }
      const away = new Set<number>(), awayAt = new Map<number, Set<number>>();
      for (const [chunk, list] of fate) {
        if (list.every(stays => !stays)) away.add(Number(index.id(chunk)));
        else if (list.some(stays => !stays)) awayAt.set(Number(index.id(chunk)), new Set(list.flatMap((stays, k) => (stays ? [] : [k]))));
      }
      return { leave: away, ...(awayAt.size > 0 ? { leaveAt: awayAt } : {}), ownSkip: taskPlan.ownSkip };
    }
    return { unknown: `deze vorm kan pas in fase 2 (relating ${relatingType})` };
  };
  return Object.assign(departure, { ownSlot: (taskId: string) => planned().slots?.get(taskId), ownParts: (taskId: string) => planned().parts.get(taskId) });
}

export function sourceDepartures(index: StepIndex, cls: DepartureClasses, stepIds: PlanningChange['stepIds'], read: WriteIFCInput): Departures {
  const departure = departuresOf(index, cls, { stepIds, before: read, after: read });
  return Object.assign((relation: number) => {
    if (index.type(relation) !== PROCESS) return NOTHING;
    const d = departure(relation);
    return 'unknown' in d ? NOTHING : d;
  }, { ownSlot: departure.ownSlot, ownParts: departure.ownParts });
}

export function assignmentBindingProblems(source: StepIndex, sourceClasses: Pick<Classification, 'classes'>, output: StepIndex,
  planning: PlanningChange): string[] {
  const roles = relationRoles(PROCESS)!;
  const ctx = planningContext(planning);
  const problems: string[] = [];
  for (const [step, o] of ctx.objects) {
    if (o.kind !== 'task') continue;
    const before = source.chunkOf(step), after = output.chunkOf(step);
    if (before < 0 || after < 0) continue;
    const relations = processRelationsOf(source, before);
    if (relations.every(r => sourceClasses.classes[r] === 1)) continue;
    const byResource = ctx.beforeIdsOf(o.id), match = ctx.matched(o.id);
    const expected = new Map<number, Map<string, (string | undefined)[]>>();
    const seen = new Map<string, number>();
    for (const r of relations) {
      const held = sourceClasses.classes[r] !== 1 ? new Map<string, (string | undefined)[]>() : undefined;
      for (const m of source.refsAt(r, roles.related)) {
        const res = m >= 0 ? ctx.objects.get(Number(source.id(m))) : undefined;
        if (res?.kind !== 'res') continue;
        const rank = seen.get(res.id) ?? 0;
        seen.set(res.id, rank + 1);
        if (!held) continue;
        const id = byResource.get(res.id)?.[rank];
        held.set(res.id, [...(held.get(res.id) ?? []), id === undefined ? undefined : match.get(id)]);
      }
      if (held?.size) expected.set(Number(source.id(r)), held);
    }
    if (expected.size === 0) continue;
    const rows = ctx.now.rows(o.id);
    const nowSeen = new Map<string, number>();
    for (const r of processRelationsOf(output, after)) {
      const relation = Number(output.id(r));
      const held = expected.get(relation), found = new Map<string, (string | undefined)[]>();
      for (const m of output.refsAt(r, roles.related)) {
        const res = m >= 0 ? ctx.objects.get(Number(output.id(m))) : undefined;
        if (res?.kind !== 'res') continue;
        const rank = nowSeen.get(res.id) ?? 0;
        nowSeen.set(res.id, rank + 1);
        if (held) found.set(res.id, [...(found.get(res.id) ?? []), rows.filter(x => x.resource === res.id)[rank]?.id]);
      }
      if (!held) continue;
      for (const [resource, list] of found) {
        const allowed = held.get(resource) ?? [];
        let k = 0;
        const fits = list.every(id => {
          while (k < allowed.length && (allowed[k] === undefined || allowed[k] !== id)) k++;
          return k++ < allowed.length;
        });
        if (fits) continue;
        const label = (ids: readonly (string | undefined)[]) => ids.map(id => id ?? 'geen').join(',') || 'geen';
        problems.push(`#${relation} van taak #${step} bindt resource ${resource} na opslaan aan toewijzing ${label(list)} in plaats van ${label(allowed)}`);
      }
    }
  }
  return problems;
}
