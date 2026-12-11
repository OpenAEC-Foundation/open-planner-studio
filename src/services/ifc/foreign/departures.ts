import { ifcStr } from '../ifcPsets';
import { relationRoles } from '../ifcSlotTables';
import { ifcGuid128, type WriteIFCInput } from '../ifcWriter';
import { hasOwnOrigin, type Classification } from './classify';
import type { DetachedRelation } from './detachedTypes';
import { planningIdentities, planningIdentityInput } from './planningIdentity';
import type { StepIndex } from './stepScanner';

export interface PlanningChange {
  readonly stepIds: Readonly<Record<string, number>>;
  readonly before: WriteIFCInput;
  readonly after: WriteIFCInput;
  readonly byRank?: true;
  readonly returning?: ReadonlyMap<string, DetachedRelation>;
}

export type Departure = {
  readonly leave: ReadonlySet<number>;
  readonly leaveAt?: ReadonlyMap<number, ReadonlySet<number>>;
  readonly ownSkip?: ReadonlyMap<number, ReadonlySet<number>>;
} | { readonly unknown: string };

export interface OwnPart { readonly guid: string | undefined; readonly count: number; readonly slot: number | undefined }

export interface Departures {
  (relation: number): Departure;
  readonly ownSlot: (taskId: string) => number | undefined;
  readonly ownParts: (taskId: string) => readonly OwnPart[] | undefined;
  readonly ownGone: (relation: number) => boolean;
  readonly stays: (relation: number) => readonly (number | undefined)[] | undefined;
  readonly heldGuids: (taskId: string) => ReadonlySet<string> | undefined;
  readonly sourceRowIds: (relation: number) => readonly (string | null)[] | undefined;
  readonly stayOf: (taskId: string) => ReadonlySet<string> | undefined;
  readonly boundUnder: (output: StepIndex, stepIds: Readonly<Record<string, number>>, guid: string, relating: string) => ReadonlySet<string> | undefined;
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
  const objects = new Map<number, DomainObject>(), seedOf = new Map<number, string>();
  for (const [seed, stepId] of Object.entries(planning.stepIds)) {
    if (objects.has(stepId)) continue;
    const at = seed.indexOf(':'), kind = seed.slice(0, at), raw = seed.slice(at + 1);
    objects.set(stepId, { kind, id: kind === 'res' ? ids.resource.get(raw) ?? raw : kind === 'cal' ? ids.calendar.get(raw) ?? raw : raw });
    seedOf.set(stepId, seed);
  }
  let nowIds: ReturnType<typeof planningIdentities> | undefined;
  const nowResource = (seed: string) => {
    const raw = seed.slice(seed.indexOf(':') + 1);
    return (nowIds ??= planningIdentities(planning.after)).resource.get(raw) ?? raw;
  };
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
  return { objects, seedOf, stepIds: planning.stepIds, nowResource, returning: planning.returning, was, now, matched, beforeIdsOf,
    plans: new WeakMap<StepIndex, WeakMap<DepartureClasses, AssignmentPlan>>() };
}

type Context = ReturnType<typeof buildPlanningContext>;

const contexts = new WeakMap<WriteIFCInput, WeakMap<WriteIFCInput, { readonly planning: PlanningChange; readonly context: Context }[]>>();

function planningContext(planning: PlanningChange): Context {
  let byAfter = contexts.get(planning.before);
  if (!byAfter) contexts.set(planning.before, byAfter = new WeakMap());
  let list = byAfter.get(planning.after);
  if (!list) byAfter.set(planning.after, list = []);
  const found = list.find(e => e.planning.stepIds === planning.stepIds && e.planning.byRank === planning.byRank && e.planning.returning === planning.returning);
  if (found) return found.context;
  const context = buildPlanningContext(planning);
  list.push({ planning, context });
  return context;
}

interface HeldMember { readonly chunk: number; readonly step: number; readonly after: string | undefined; readonly restored?: true }
interface SourceRow { readonly before: string | undefined; readonly after: string | undefined }
interface HeldRelation {
  readonly relation: number;
  readonly members: readonly HeldMember[];
  readonly carried?: string;
  readonly sourceRows?: readonly (SourceRow | undefined)[];
}
interface OwnRelation { readonly relation: number; readonly guid: string; readonly rows: (string | undefined)[] }
interface TaskSource {
  readonly task: string; readonly kept: readonly HeldRelation[]; readonly emptied: readonly HeldRelation[]; readonly own: readonly OwnRelation[]; readonly unknown?: string;
}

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
  const inD = cls.selection.inD;
  if (relations.length === 0 || (relations.length === 1 && cls.classes[relations[0]] === 1 && hasOwnOrigin(index, relations[0]))) return undefined;
  const byResource = ctx.beforeIdsOf(task), match = ctx.matched(task);
  const seen = new Map<string, number>(), kept: HeldRelation[] = [], emptied: HeldRelation[] = [], own: OwnRelation[] = [];
  let unknown: string | undefined;
  for (const r of relations) {
    const foreign = cls.classes[r] !== 1, held = foreign || !hasOwnOrigin(index, r);
    let members: HeldMember[] = [];
    const ownRows: (string | undefined)[] = [];
    const guid = guidToken(index, r) ?? '';
    if (!held) own.push({ relation: r, guid: GUID_TOKEN.test(guid) ? guid : ifcStr(ifcGuid128(`${guid}/${task}/eigen`)), rows: ownRows });
    const sourceRows: (SourceRow | undefined)[] | undefined = held && !foreign ? [] : undefined;
    const seeds: (string | undefined)[] = [], befores: (string | undefined)[] = [];
    for (const m of index.refsAt(r, roles.related)) {
      const step = m < 0 || inD[m] !== 1 ? -1 : Number(index.id(m)), o = step < 0 ? undefined : ctx.objects.get(step);
      if (!o || o.kind !== 'res') {
        if (o && foreign && ctx.now.has(o)) unknown = 'een D-lid is geen resource van de planning';
        sourceRows?.push(undefined);
        continue;
      }
      const rank = seen.get(o.id) ?? 0;
      seen.set(o.id, rank + 1);
      const before = byResource.get(o.id)?.[rank];
      const after = before === undefined || !ctx.now.has(o) ? undefined : match.get(before);
      sourceRows?.push({ before, after });
      if (!held) ownRows.push(after);
      else if (ctx.now.has(o)) {
        members.push({ chunk: m, step, after });
        if (sourceRows) { seeds.push(ctx.seedOf.get(step)); befores.push(before); }
      }
    }
    if (sourceRows) {
      members = withRestored(ctx, task, guid, members, seeds, befores, m => m.after,
        (row, seed) => ({ chunk: -1, step: ctx.stepIds[seed] ?? -1, after: row, restored: true }));
    }
    if (members.length > 0) kept.push({ relation: r, members, ...(sourceRows ? { carried: guid, sourceRows } : {}) });
    else if (sourceRows) emptied.push({ relation: r, members, carried: guid, sourceRows });
  }
  if (kept.length === 0 && emptied.length === 0 && own.length < 2) return undefined;
  return { task, kept, emptied, own, ...(unknown ? { unknown } : {}) };
}

const GUID_TOKEN = /^'[0-9A-Za-z_$]{22}'$/;
const PLAIN_GUID = /^[\x20-\x26\x28-\x7e]+$/;

function guidToken(index: StepIndex, r: number): string | undefined {
  const guid = index.globalId(r);
  return PLAIN_GUID.test(guid) ? `'${guid}'` : index.argTokens(r)?.[0]?.trim();
}

function withRestored<T>(ctx: Context, task: string, guid: string, members: readonly T[], seeds: readonly (string | undefined)[],
  befores: readonly (string | undefined)[], rowOf: (m: T) => string | undefined, restored: (row: string, seed: string, resource: string) => T): T[] {
  const back = ctx.returning?.get(guid);
  if (!back?.rows) return [...members];
  const rows = new Map(ctx.now.rows(task).map(r => [r.id, r.resource]));
  for (const m of members) { const row = rowOf(m); if (row !== undefined) rows.delete(row); }
  const at = new Map<string, number>();
  befores.forEach((before, k) => { if (before !== undefined && !at.has(before)) at.set(before, k); });
  const used = new Uint8Array(members.length), out: T[] = [];
  back.members.forEach((seed, i) => {
    const row = back.rows![i];
    const k = row === null ? members.findIndex((_, j) => !used[j] && befores[j] === undefined && seeds[j] === seed) : at.get(row) ?? -1;
    if (k >= 0 && !used[k]) { used[k] = 1; out.push(members[k]); return; }
    const resource = ctx.nowResource(seed);
    if (row === null || rows.get(row) !== resource) return;
    rows.delete(row);
    out.push(restored(row, seed, resource));
  });
  members.forEach((m, k) => { if (!used[k]) out.push(m); });
  return out;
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

interface Container { readonly pos: number; readonly order: number; readonly held?: number; readonly own?: number }

interface Run { readonly from: number; readonly to: number; readonly members: readonly number[]; readonly slot?: number }

function runParts(runs: readonly Run[], ids: readonly string[], own: readonly OwnRelation[], posOf: (k: number) => number,
  slotOf: (pos: number) => number): { byRun: OwnPart[][]; firstPos: number | undefined } {
  const origin = new Map<string, number>();
  own.forEach((o, k) => { for (const id of o.rows) if (id !== undefined) origin.set(id, k); });
  const claimed = new Int32Array(own.length).fill(-1), start = new Int32Array(own.length);
  const claim = (k: number, r: number, i: number) => { claimed[k] = r; start[k] = i; };
  runs.forEach((run, r) => {
    const mine = new Set(run.members);
    for (let i = run.from; i < run.to; i++) {
      const k = origin.get(ids[i]);
      if (k !== undefined && mine.has(k) && claimed[k] < 0) claim(k, r, i);
    }
  });
  runs.forEach((run, r) => {
    for (let i = run.from; i < run.to; i++) {
      const k = origin.get(ids[i]);
      if (k !== undefined && claimed[k] < 0) claim(k, r, i);
    }
  });
  const byRun = runs.map((): OwnPart[] => []), lists = runs.map((): number[] => []);
  for (let k = 0; k < own.length; k++) if (claimed[k] >= 0) lists[claimed[k]].push(k);
  let firstPos: number | undefined;
  runs.forEach((run, r) => {
    const mine = new Set(run.members);
    const list = lists[r].sort((x, y) => start[x] - start[y]);
    if (run.slot !== undefined) {
      if (list.length === 0) byRun[r].push({ guid: undefined, count: run.to - run.from, slot: run.slot });
      list.forEach((k, j) => byRun[r].push({ guid: own[k].guid, count: (j + 1 < list.length ? start[list[j + 1]] : run.to) - (j === 0 ? run.from : start[k]), slot: run.slot }));
      return;
    }
    if (list.length === 0) {
      const pos = posOf(run.members[0]);
      if (r === 0) firstPos = pos;
      byRun[r].push({ guid: undefined, count: run.to - run.from, slot: slotOf(pos) });
      return;
    }
    const pos = list.map(k => (mine.has(k) ? posOf(k) : Infinity));
    for (let j = pos.length - 2; j >= 0; j--) pos[j] = Math.min(pos[j], pos[j + 1]);
    for (let j = 0; j < pos.length; j++) if (pos[j] === Infinity) pos[j] = j > 0 ? pos[j - 1] : posOf(run.members[0]);
    if (r === 0) firstPos = pos[0];
    list.forEach((k, j) => {
      const from = j === 0 ? run.from : start[k], to = j + 1 < list.length ? start[list[j + 1]] : run.to;
      byRun[r].push({ guid: own[k].guid, count: to - from, slot: slotOf(pos[j]) });
    });
  });
  return { byRun, firstPos };
}

const SPREAD_LIMIT = 1 << 22;

function spreadOverContainers(owners: readonly (Owner | undefined)[], ids: readonly string[], containers: readonly Container[], own: readonly OwnRelation[],
  carriedOf: (held: number) => string | undefined, slotOf: (pos: number) => number): { stay: ReadonlySet<number>; parts: OwnPart[]; first: number } | undefined {
  const n = owners.length;
  const groups: number[] = [], heldAt = new Map<number, number>();
  containers.forEach((c, x) => {
    if (c.held !== undefined) heldAt.set(c.held, x);
    else if (x === 0 || containers[x - 1].held !== undefined) groups.push(x);
  });
  groups.push(containers.length);
  const G = groups.length, width = G + 1;
  if (n === 0 || n * width > SPREAD_LIMIT) return undefined;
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
  if (at[0] === containers.length) return undefined;
  const stay = new Set<number>(), runs: Run[] = [], posOf = new Map<number, number>();
  const segments: ({ readonly run: number } | OwnPart)[] = [];
  for (let i = 0; i < n;) {
    let end = i + 1;
    while (end < n && at[end] === at[i]) end++;
    const c = containers[at[i]];
    if (c === undefined) {
      const last = containers[at[i - 1]].pos;
      segments.push({ run: runs.length });
      runs.push({ from: i, to: end, members: [], slot: slotOf(last) === last ? last : last + 0.5 });
    } else if (c.own === undefined) {
      for (let x = i; x < end; x++) stay.add(x);
      const carried = carriedOf(c.held!);
      if (carried !== undefined) segments.push({ guid: carried, count: end - i, slot: slotOf(c.pos) });
    } else {
      segments.push({ run: runs.length });
      const members: number[] = [];
      for (let x = at[i]; x < containers.length && containers[x].own !== undefined; x++) {
        members.push(containers[x].own!);
        posOf.set(containers[x].own!, containers[x].pos);
      }
      runs.push({ from: i, to: end, members });
    }
    i = end;
  }
  const { byRun, firstPos } = runParts(runs, ids, own, k => posOf.get(k)!, slotOf);
  const parts = segments.flatMap(s => ('run' in s ? byRun[s.run] : [s]));
  return { stay, parts, first: runs.length > 0 && runs[0].from === 0 ? firstPos! : containers[at[0]].pos };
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
  const beyond = (pos: number, limit: number) => pos > limit || (pos === block && limit === block);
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
    const posOf = (held: HeldRelation) => (held.carried !== undefined && inBlock(held.relation) ? block : held.relation);
    const ownPos = (o: OwnRelation) => (inBlock(o.relation) ? block : o.relation);
    const at = (j: number) => posOf(source.kept[j]);
    const carried = source.kept.filter(k => k.carried !== undefined);
    const parted = source.own.length > 1 || carried.length > 0 || source.emptied.length > 0;
    const slotOf = (pos: number) => (pos === block ? block : pos - 0.5);
    const ownersFrom = (from: number) => {
      const owners = new Map<string, Owner>();
      source.kept.forEach((held, j) => {
        if (!beyond(posOf(held), from)) return;
        held.members.forEach((m, k) => { if (m.after !== undefined) owners.set(m.after, { j, k }); });
      });
      return rows.map(r => owners.get(r.id));
    };
    const skipOf = (stay: ReadonlySet<string>) => {
      const resourceStep = new Map<string, number>();
      for (const held of source.kept) if (held.carried === undefined) for (const m of held.members) if (m.after !== undefined) resourceStep.set(m.after, m.step);
      const ownSkip = new Map<number, Set<number>>(), seen = new Map<string, number>();
      for (const r of rows) {
        const rank = seen.get(r.resource) ?? 0;
        seen.set(r.resource, rank + 1);
        const step = stay.has(r.id) ? resourceStep.get(r.id) : undefined;
        if (step === undefined) continue;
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
      if (!fits || source.own.length + carried.length > 1) {
        const first = Math.min(...source.own.filter(o => o.rows.length > 0).map(ownPos), ...source.kept.map(posOf));
        if (beyond(first, reached)) {
          const stay = new Set(all.flatMap((o, i) => (o ? [rows[i].id] : [])));
          plans.set(task, { stay, ownSkip: skipOf(stay) });
          const inPlace = [...source.own.filter(o => o.rows.length > 0).map(o => ({ order: o.relation, guid: o.guid, count: o.rows.length, pos: ownPos(o) })),
            ...carried.map(k => ({ order: k.relation, guid: k.carried, count: k.members.length, pos: posOf(k) }))];
          parts.set(task, inPlace.sort((x, y) => x.order - y.order).map(p => ({ guid: p.guid, count: p.count, slot: slotOf(p.pos) })));
          placements.push({ task, own: false, first, after: -Infinity, before: Infinity });
          reached = first;
          continue;
        }
      }
    }
    const reuse = reached === -Infinity ? whole : undefined;
    const list = reuse?.owners ?? ownersFrom(reached);
    const { a, b, first } = reuse?.split ?? bestSplit(list, at);
    if (parted) {
      const containers: Container[] = [];
      source.kept.forEach((held, j) => { if (beyond(posOf(held), reached)) containers.push({ pos: posOf(held), order: held.relation, held: j }); });
      source.own.forEach((o, k) => {
        if (o.rows.some(id => id !== undefined) && beyond(ownPos(o), reached)) containers.push({ pos: ownPos(o), order: o.relation, own: k });
      });
      const spread = spreadOverContainers(list, rows.map(r => r.id), containers.sort((x, y) => x.pos - y.pos || x.order - y.order), source.own,
        j => source.kept[j].carried, slotOf);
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
    const split = source.own.length > 1 ? ownSplit(source.own, rows.slice(a, b)) : undefined;
    if (carried.length > 0 || source.emptied.length > 0) {
      const keptParts = (from: number, to: number) => {
        const out: OwnPart[] = [];
        for (let i = from; i < to;) {
          let end = i + 1;
          while (end < to && list[end]!.j === list[i]!.j) end++;
          const held = source.kept[list[i]!.j];
          if (held.carried !== undefined) out.push({ guid: held.carried, count: end - i, slot: slotOf(posOf(held)) });
          i = end;
        }
        return out;
      };
      const middle = a < b ? split ?? [{ guid: source.own.length === 1 ? source.own[0].guid : undefined, count: b - a, slot: undefined }] : [];
      parts.set(task, [...keptParts(0, a), ...middle, ...keptParts(b, rows.length)]);
    } else if (split) parts.set(task, split);
    placements.push({ task, own: a < b, first,
      after: a > 0 && a < b ? at(list[a - 1]!.j) : -Infinity, before: a < b && b < rows.length ? at(list[b]!.j) : Infinity });
    if (first !== undefined) reached = first;
  }
  for (const source of sources.values()) {
    if (plans.has(source.task)) continue;
    plans.set(source.task, source.unknown ? { stay: new Set(), ownSkip: new Map(), unknown: source.unknown } : { stay: new Set(), ownSkip: new Map() });
    if (!source.unknown && (source.emptied.length > 0 || source.kept.some(k => k.carried !== undefined))) parts.set(source.task, []);
  }
  const limit: number[] = new Array(placements.length + 1).fill(Infinity);
  for (let g = placements.length - 1; g >= 0; g--) {
    const p = placements[g];
    limit[g] = Math.min(limit[g + 1], p.first !== undefined ? p.first : p.own ? p.before : Infinity);
  }
  let previous = -Infinity;
  placements.forEach((p, g) => {
    if (p.first !== undefined) {
      if (p.own) slots.set(p.task, block >= p.after && block <= p.before ? block : p.after + 0.5);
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
  if (!planning) {
    return Object.assign(() => NOTHING, { ownSlot: () => undefined, ownParts: () => undefined, ownGone: () => false, stays: () => undefined, heldGuids: () => undefined,
      sourceRowIds: () => undefined, stayOf: () => undefined, boundUnder: () => undefined });
  }
  const inD = cls.selection.inD;
  const ctx = planningContext(planning);
  const { objects, was, now } = ctx;
  let plan: ReturnType<typeof assignmentPlan> | undefined;
  const planned = () => (plan ??= assignmentPlan(index, cls, ctx));
  let keptAt: Map<number, { readonly task: string; readonly held: HeldRelation }> | undefined;
  const heldAt = (relation: number) => {
    if (!keptAt) {
      keptAt = new Map();
      for (const source of planned().sources.values()) for (const held of [...source.kept, ...source.emptied]) keptAt.set(held.relation, { task: source.task, held });
    }
    return keptAt.get(relation);
  };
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
      const held = heldAt(relation)?.held;
      if (!held) return { leave: new Set(), ownSkip: taskPlan.ownSkip };
      const fate = new Map<number, boolean[]>();
      for (const m of held.members) {
        if (m.restored) continue;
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
  const carriedPlan = (relation: number) => {
    const found = heldAt(relation);
    if (found?.held.carried === undefined) return undefined;
    const taskPlan = planned().plans.get(found.task);
    return taskPlan && !taskPlan.unknown ? { held: found.held, stay: taskPlan.stay } : undefined;
  };
  const stays = (relation: number): readonly (number | undefined)[] | undefined => {
    const found = carriedPlan(relation);
    if (!found) return undefined;
    const chunkOf = (m: HeldMember) => {
      const chunk = !m.restored ? m.chunk : m.step < 0 ? -1 : index.chunkOf(m.step);
      return chunk < 0 ? undefined : chunk;
    };
    return found.held.members.flatMap(m => (m.after !== undefined && found.stay.has(m.after) ? [chunkOf(m)] : []));
  };
  const sourceRowIds = (relation: number): readonly (string | null)[] | undefined => carriedPlan(relation)?.held.sourceRows?.map(row => row?.before ?? null);
  let held: Map<string, Set<string>> | undefined;
  const heldGuids = (taskId: string): ReadonlySet<string> | undefined => {
    if (!held) {
      held = new Map();
      const { sources } = planned();
      for (const [step, o] of objects) {
        if (o.kind !== 'task') continue;
        const chunk = index.chunkOf(step);
        if (chunk < 0 || inD[chunk] !== 1) continue;
        const guids = new Set<string>();
        for (const r of processRelationsOf(index, chunk)) {
          if (cls.classes[r] === 1 && (hasOwnOrigin(index, r) || !sources.has(o.id))) continue;
          const guid = guidToken(index, r);
          if (guid) guids.add(guid);
        }
        if (guids.size > 0) held.set(o.id, guids);
      }
    }
    return held.get(taskId);
  };
  return Object.assign(departure, { ownSlot: (taskId: string) => planned().slots?.get(taskId), ownParts: (taskId: string) => planned().parts.get(taskId),
    ownGone: (relation: number) => planned().gone.has(relation), stays, heldGuids, sourceRowIds, stayOf: (taskId: string) => planned().plans.get(taskId)?.stay,
    boundUnder: (output: StepIndex, stepIds: Readonly<Record<string, number>>, guid: string, relating: string) => boundUnder(ctx, output, stepIds, guid, relating) });
}

const seedsByStep = new WeakMap<Readonly<Record<string, number>>, Map<number, string>>();

function boundUnder(ctx: Context, output: StepIndex, stepIds: Readonly<Record<string, number>>, guid: string, relating: string): ReadonlySet<string> | undefined {
  const step = relating.startsWith('task:') ? stepIds[relating] : undefined;
  const chunk = step === undefined ? -1 : output.chunkOf(step);
  if (chunk < 0) return undefined;
  let seedOf = seedsByStep.get(stepIds);
  if (!seedOf) {
    seedsByStep.set(stepIds, seedOf = new Map());
    for (const [seed, id] of Object.entries(stepIds)) if (!seedOf.has(id)) seedOf.set(id, seed);
  }
  const rows = new Map<string, string[]>();
  for (const r of ctx.now.rows(relating.slice(5))) {
    const ids = rows.get(r.resource);
    if (ids) ids.push(r.id); else rows.set(r.resource, [r.id]);
  }
  const roles = relationRoles(PROCESS)!, seen = new Map<string, number>();
  let bound: Set<string> | undefined;
  for (const r of processRelationsOf(output, chunk)) {
    const mine = guidToken(output, r) === guid;
    if (mine) bound ??= new Set();
    for (const m of output.refsAt(r, roles.related)) {
      const seed = m < 0 ? undefined : seedOf.get(Number(output.id(m)));
      if (!seed?.startsWith('res:')) continue;
      const resource = ctx.nowResource(seed), rank = seen.get(resource) ?? 0;
      seen.set(resource, rank + 1);
      const row = rows.get(resource)?.[rank];
      if (mine && row !== undefined) bound!.add(row);
    }
  }
  return bound;
}

export function sourceDepartures(index: StepIndex, cls: DepartureClasses, stepIds: PlanningChange['stepIds'], read: WriteIFCInput): Departures {
  const departure = departuresOf(index, cls, { stepIds, before: read, after: read });
  return Object.assign((relation: number) => {
    if (index.type(relation) !== PROCESS) return NOTHING;
    const d = departure(relation);
    return 'unknown' in d ? NOTHING : d;
  }, { ownSlot: departure.ownSlot, ownParts: departure.ownParts, ownGone: departure.ownGone, stays: departure.stays, heldGuids: departure.heldGuids,
    sourceRowIds: departure.sourceRowIds, stayOf: departure.stayOf, boundUnder: departure.boundUnder });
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
    return relations.length > 1 || relations.some(r => cls.classes[r] !== 1 || !hasOwnOrigin(index, r));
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
    const keys = relations.map(r => (sourceClasses.classes[r] !== 1 ? `#${source.id(r)}` : !hasOwnOrigin(source, r) ? guidToken(source, r) : undefined));
    if (keys.every(key => key === undefined)) continue;
    const byResource = ctx.beforeIdsOf(o.id), match = ctx.matched(o.id);
    const expected = new Map<string, Map<string, (string | undefined)[]>>();
    const seen = new Map<string, number>();
    relations.forEach((r, i) => {
      const key = keys[i], carried = key !== undefined && sourceClasses.classes[r] === 1;
      const held = new Map<string, (string | undefined)[]>();
      const add = (resource: string, row: string | undefined) => {
        const list = held.get(resource);
        if (list) list.push(row); else held.set(resource, [row]);
      };
      const entries: { resource: string; row: string | undefined }[] = [], seeds: (string | undefined)[] = [], befores: (string | undefined)[] = [];
      for (const m of source.refsAt(r, roles.related)) {
        const step = m >= 0 ? Number(source.id(m)) : -1, res = step < 0 ? undefined : ctx.objects.get(step);
        if (res?.kind !== 'res') continue;
        const rank = seen.get(res.id) ?? 0;
        seen.set(res.id, rank + 1);
        if (key === undefined) continue;
        const id = byResource.get(res.id)?.[rank], row = id === undefined ? undefined : match.get(id);
        if (!carried) { add(res.id, row); continue; }
        entries.push({ resource: res.id, row });
        seeds.push(ctx.seedOf.get(step));
        befores.push(id);
      }
      if (key === undefined) return;
      if (carried) for (const { resource, row } of withRestored(ctx, o.id, key, entries, seeds, befores, e => e.row, (row, _seed, resource) => ({ resource, row }))) add(resource, row);
      if (held.size) expected.set(key, held);
    });
    if (expected.size === 0) continue;
    const nowIds = new Map<string, string[]>();
    for (const row of ctx.now.rows(o.id)) {
      const ids = nowIds.get(row.resource);
      if (ids) ids.push(row.id); else nowIds.set(row.resource, [row.id]);
    }
    const nowSeen = new Map<string, number>();
    for (const r of processRelationsOf(output, after)) {
      const relation = Number(output.id(r));
      const held = expected.get(`#${relation}`) ?? expected.get(guidToken(output, r) ?? ''), found = new Map<string, (string | undefined)[]>();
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
