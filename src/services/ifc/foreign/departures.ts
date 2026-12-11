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
  readonly ownGone: (relation: number) => boolean;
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
      for (const r of was.rows(task)) {
        const ids = byResource.get(r.resource);
        if (ids) ids.push(r.id); else byResource.set(r.resource, [r.id]);
      }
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

interface HeldMember { readonly chunk: number; readonly step: number; readonly after: string | undefined }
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
      const step = Number(index.id(m)), o = ctx.objects.get(step);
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
      else if (ctx.now.has(o)) members.push({ chunk: m, step, after });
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
  if (p === n) return n === 0 ? { a: 0, b: 0, first: undefined } : { a: n, b: n, first: at(owners[0]!.j) };
  let q = n;
  while (q > 0 && owners[q - 1] && (q === n || lexLess(owners[q - 1]!, owners[q]!))) q--;
  let best = { a: 0, b: n }, after = q;
  for (let a = 0; a <= p; a++) {
    if (a > 0) while (after < n && owners[after]!.j <= owners[a - 1]!.j) after++;
    const b = Math.max(a + 1, q, a > 0 ? after : 0);
    if (b - a < best.b - best.a || (b - a === best.b - best.a && best.a > 0 && a > best.a)) best = { a, b };
  }
  return { ...best, first: best.a > 0 ? at(owners[0]!.j) : undefined };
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
  readonly gone: ReadonlySet<number>;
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

interface Container { readonly pos: number; readonly order: number; readonly held?: number; readonly own?: { readonly guid: string; readonly slot: number; readonly rows: readonly (string | undefined)[] } }

function groupParts(members: readonly Container[], ids: readonly string[]): { parts: OwnPart[]; first: number } {
  const origin = new Map<string, number>();
  members.forEach((c, m) => { for (const id of c.own!.rows) if (id !== undefined) origin.set(id, m); });
  const key = ids.map(id => origin.get(id) ?? -1);
  const tails: number[] = [], prev = new Int32Array(ids.length).fill(-1);
  for (let i = 0; i < ids.length; i++) {
    if (key[i] < 0) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (key[tails[mid]] <= key[i]) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const kept = new Uint8Array(ids.length);
  for (let i = tails.length > 0 ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) kept[i] = 1;
  const parts: OwnPart[] = [];
  let member = -1, leading = 0, first = members[0].pos;
  for (let i = 0; i < ids.length; i++) {
    if (kept[i] === 1 && key[i] !== member) {
      member = key[i];
      const own = members[member].own!;
      if (parts.length === 0) first = members[member].pos;
      parts.push({ guid: own.guid, count: parts.length === 0 ? leading + 1 : 1, slot: own.slot });
    } else if (parts.length > 0) parts[parts.length - 1] = { ...parts[parts.length - 1], count: parts[parts.length - 1].count + 1 };
    else leading++;
  }
  if (parts.length === 0) parts.push({ guid: members[0].own!.guid, count: leading, slot: members[0].own!.slot });
  return { parts, first };
}

const SPREAD_LIMIT = 1 << 22;

function spreadOverContainers(owners: readonly (Owner | undefined)[], ids: readonly string[], containers: readonly Container[]): { stay: ReadonlySet<number>; parts: OwnPart[]; first: number } | undefined {
  const n = owners.length;
  const groups: number[] = [], heldAt = new Map<number, number>();
  containers.forEach((c, x) => {
    if (c.held !== undefined) heldAt.set(c.held, x);
    else if (x === 0 || containers[x - 1].held !== undefined) groups.push(x);
  });
  const G = groups.length, width = G + 1;
  if (n === 0 || G === 0 || n * width > SPREAD_LIMIT) return undefined;
  const heldC = owners.map(o => (o === undefined ? -1 : heldAt.get(o.j) ?? -1));
  const val = new Int32Array(n * width).fill(-1), from = new Int32Array(n * width).fill(-1);
  for (let g = 0; g < G; g++) val[g] = 0;
  if (heldC[0] >= 0) val[G] = 1;
  for (let i = 1; i < n; i++) {
    const row = i * width, prev = row - width, h = heldC[i], prevHeld = heldC[i - 1], prevHeldVal = val[prev + G];
    let best = -1, code = -1, heldIn = prevHeldVal < 0;
    for (let g = 0; g < G; g++) {
      if (!heldIn && prevHeld < groups[g]) {
        heldIn = true;
        if (prevHeldVal > best) { best = prevHeldVal; code = G; }
      }
      const own = val[prev + g];
      if (own >= 0 && own >= best) { val[row + g] = own; from[row + g] = g; }
      else if (best >= 0) { val[row + g] = best; from[row + g] = code; }
      if (own > best) { best = own; code = g; }
    }
    if (h < 0) continue;
    best = -1; code = -1;
    for (let g = 0; g < G && groups[g] < h; g++) if (val[prev + g] > best) { best = val[prev + g]; code = g; }
    if (prevHeld < h && prevHeldVal > best) { best = prevHeldVal; code = G; }
    const stays = prevHeld === h && prevHeldVal >= 0 && lexLess(owners[i - 1]!, owners[i]!) ? prevHeldVal : -1;
    if (stays >= 0 && stays >= best) { val[row + G] = stays + 1; from[row + G] = G; }
    else if (best >= 0) { val[row + G] = best + 1; from[row + G] = code; }
  }
  let state = -1, score = -1;
  for (let x = 0; x < width; x++) if (val[(n - 1) * width + x] > score) { score = val[(n - 1) * width + x]; state = x; }
  if (state < 0) return undefined;
  const at = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    at[i] = state === G ? heldC[i] : groups[state];
    state = from[i * width + state];
  }
  const stay = new Set<number>(), parts: OwnPart[] = [];
  let first = containers[at[0]].pos;
  for (let i = 0; i < n;) {
    let end = i + 1;
    while (end < n && at[end] === at[i]) end++;
    if (containers[at[i]].own === undefined) for (let x = i; x < end; x++) stay.add(x);
    else {
      let last = at[i] + 1;
      while (last < containers.length && containers[last].own !== undefined) last++;
      const group = groupParts(containers.slice(at[i], last), ids.slice(i, end));
      if (i === 0) first = group.first;
      parts.push(...group.parts);
    }
    i = end;
  }
  return { stay, parts, first };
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
  const gone = new Set<number>();
  for (const source of sources.values()) {
    if (source.own.length > 1) for (const o of source.own) if (o.rows.every(id => id === undefined)) gone.add(o.relation);
  }
  if (sources.size === 0) return { sources, plans, slots: undefined, parts, gone };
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
      for (const held of source.kept) for (const m of held.members) if (m.after !== undefined) resourceStep.set(m.after, m.step);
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
    let whole: { owners: (Owner | undefined)[]; split: ReturnType<typeof bestSplit> } | undefined;
    if (unchanged(task)) {
      const all = ownersFrom(-Infinity);
      whole = { owners: all, split: bestSplit(all, at) };
      const { a: wa, b: wb } = whole.split;
      const fits = wa + rows.length - wb >= all.filter(o => o !== undefined).length;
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
    const reuse = reached === -Infinity ? whole : undefined;
    const list = reuse?.owners ?? ownersFrom(reached);
    const { a, b, first } = reuse?.split ?? bestSplit(list, at);
    if (source.own.length > 1 && !source.carried) {
      const containers: Container[] = [];
      source.kept.forEach((held, j) => { if (held.relation > reached) containers.push({ pos: held.relation, order: held.relation, held: j }); });
      for (const o of source.own) {
        const pos = inBlock(o.relation) ? block : o.relation;
        if (pos > reached || (pos === block && reached === block)) containers.push({ pos, order: o.relation, own: { guid: o.guid, slot: pos === block ? block : o.relation - 0.5, rows: o.rows } });
      }
      const spread = spreadOverContainers(list, rows.map(r => r.id), containers.sort((x, y) => x.pos - y.pos || x.order - y.order));
      if (spread && spread.stay.size > a + rows.length - b) {
        const stay = new Set(rows.flatMap((r, i) => (spread.stay.has(i) ? [r.id] : [])));
        plans.set(task, { stay, ownSkip: skipOf(stay) });
        parts.set(task, spread.parts);
        placements.push({ task, own: false, first: spread.first, after: -Infinity, before: Infinity });
        reached = spread.first;
        continue;
      }
    }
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
  return { sources, plans, slots, parts, gone };
}

export function departuresOf(index: StepIndex, cls: DepartureClasses, planning: PlanningChange | undefined): Departures {
  if (!planning) return Object.assign(() => NOTHING, { ownSlot: () => undefined, ownParts: () => undefined, ownGone: () => false });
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
  return Object.assign(departure, { ownSlot: (taskId: string) => planned().slots?.get(taskId), ownParts: (taskId: string) => planned().parts.get(taskId),
    ownGone: (relation: number) => planned().gone.has(relation) });
}

export function sourceDepartures(index: StepIndex, cls: DepartureClasses, stepIds: PlanningChange['stepIds'], read: WriteIFCInput): Departures {
  const departure = departuresOf(index, cls, { stepIds, before: read, after: read });
  return Object.assign((relation: number) => {
    if (index.type(relation) !== PROCESS) return NOTHING;
    const d = departure(relation);
    return 'unknown' in d ? NOTHING : d;
  }, { ownSlot: departure.ownSlot, ownParts: departure.ownParts, ownGone: departure.ownGone });
}

export function boundRowsChanged(index: StepIndex, cls: Pick<Classification, 'classes'>, stepIds: PlanningChange['stepIds'],
  before: WriteIFCInput, after: WriteIFCInput): boolean {
  const idsByTask = (input: WriteIFCInput) => {
    const out = new Map<string, string[]>();
    for (const a of input.assignments) {
      const ids = out.get(a.taskId);
      if (ids) ids.push(a.id); else out.set(a.taskId, [a.id]);
    }
    return out;
  };
  const was = idsByTask(before), now = idsByTask(after);
  const planned = (task: string) => {
    const step = stepIds[`task:${task}`];
    const chunk = step === undefined ? -1 : index.chunkOf(step);
    if (chunk < 0) return false;
    const relations = processRelationsOf(index, chunk);
    return relations.length > 1 || relations.some(r => cls.classes[r] !== 1);
  };
  for (const task of new Set([...was.keys(), ...now.keys()])) {
    if (!same(was.get(task) ?? [], now.get(task) ?? []) && planned(task)) return true;
  }
  return false;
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
        const id = byResource.get(res.id)?.[rank], bound = id === undefined ? undefined : match.get(id);
        const list = held.get(res.id);
        if (list) list.push(bound); else held.set(res.id, [bound]);
      }
      if (held?.size) expected.set(Number(source.id(r)), held);
    }
    if (expected.size === 0) continue;
    const nowIds = new Map<string, string[]>();
    for (const row of ctx.now.rows(o.id)) {
      const ids = nowIds.get(row.resource);
      if (ids) ids.push(row.id); else nowIds.set(row.resource, [row.id]);
    }
    const nowSeen = new Map<string, number>();
    for (const r of processRelationsOf(output, after)) {
      const relation = Number(output.id(r));
      const held = expected.get(relation), found = new Map<string, (string | undefined)[]>();
      for (const m of output.refsAt(r, roles.related)) {
        const res = m >= 0 ? ctx.objects.get(Number(output.id(m))) : undefined;
        if (res?.kind !== 'res') continue;
        const rank = nowSeen.get(res.id) ?? 0;
        nowSeen.set(res.id, rank + 1);
        if (!held) continue;
        const id = nowIds.get(res.id)?.[rank], list = found.get(res.id);
        if (list) list.push(id); else found.set(res.id, [id]);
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

export function heldRelationProblems(source: StepIndex, cls: DepartureClasses, output: StepIndex, planning: PlanningChange): string[] {
  const inD = cls.selection.inD;
  const held = new Set<number>();
  for (let part = 0; part < inD.length; part++) {
    if (inD[part] !== 1) continue;
    for (let ref = source.inStart(part); ref < source.inEnd(part); ref++) {
      const relation = source.inSource(ref), type = source.type(relation);
      if (cls.classes[relation] === 1 || !STRUCTURAL.has(type) || source.inArg(ref) !== relationRoles(type)!.related) continue;
      held.add(relation);
    }
  }
  if (!held.size) return [];
  const departure = departuresOf(source, cls, planning);
  const problems: string[] = [];
  for (const relation of [...held].sort((a, b) => a - b)) {
    const relating = source.refAt(relation, relationRoles(source.type(relation))!.relating);
    const d = departure(relation);
    if ('unknown' in d) {
      if (relating >= 0 && inD[relating] === 1) problems.push(`#${source.id(relation)}: ${d.unknown}`);
    } else if (d.leave.size || (relating >= 0 && inD[relating] === 1 && d.leaveAt?.size)) {
      problems.push(`#${source.id(relation)} moet na deze wijziging leden loslaten`);
    }
  }
  return problems.length ? problems : assignmentBindingProblems(source, cls, output, planning);
}
