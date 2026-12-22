import type { Command, CommandContext, CommandOk } from './command';
import { CommandError, commandError, runEdit, type MutationOutcome } from './runtime';
import { enrichOk, freshDates, okDirect, projectEndInfo } from './helpers';
import { parseIdList } from './tasks';
import type { AppState } from '@/state/appStore';
import { validate } from '@/state/mcpValidation';
import { isAncestorRelation, relationKey } from '@/state/relationRules';
import {
  ANCESTOR_RELATION_REJECTION,
  LAG_SCHEMA,
  lagPatchOf,
  lagReport,
  normalizeSeqType,
  parseLag,
  selfRelationReason,
  seqAbbrev,
  SEQ_TYPE_SCHEMA,
  unknownTypeReason,
  type ParsedLag,
} from './sequenceFields';
import type { Sequence, SequenceType } from '@/types/sequence';
import { markDocumentEdited } from '@/state/documentEdited';

const ITEM_KEYS = ['seqId', 'type', 'lag', 'predecessorId', 'successorId'];

const FIELD_HINTS: Record<string, string> = {
  id: 'use `seqId` — the sequence id that get_project_overview/get_task return after the `#`',
  lagDays: 'use `lag` (number 2/-1 or string "+2d")',
  lagPercent: 'use `lag: "+50%"` — a percentage lag goes through the same `lag` field',
  lagUnit:
    'the lag UNIT (WORKTIME/ELAPSEDTIME) is deliberately not settable via the bridge: the read tools do not ' +
    'show it, so you could not read the result back',
  lagMinutes:
    'a minute-precise lag (from an IFC/P6 import) is deliberately not settable via the bridge: the read ' +
    'tools do not show it. Give the lag in days (day measure) via `lag` (a fraction such as 0.5 is allowed) — that ' +
    'CLEARS the minute lag, so the given value is really the effective one',
  fields: 'the fields sit directly on the item here (no `fields` block): { seqId, type, lag, … }',
};

interface SeqFields {
  predecessorId: string;
  successorId: string;
  type: SequenceType;
  lagDays: number;
  lagPercent?: number;
  lagMinutes?: number;
}

interface DepCandidate {
  seqId: string;
  next: SeqFields;
  changes: Record<string, unknown>;
}

function fieldsOf(seq: Sequence): SeqFields {
  return {
    predecessorId: seq.predecessorId,
    successorId: seq.successorId,
    type: seq.type,
    lagDays: Number.isFinite(seq.lagDays) ? seq.lagDays : 0,
    ...(seq.lagPercent !== undefined ? { lagPercent: seq.lagPercent } : {}),
    ...(seq.lagMinutes !== undefined ? { lagMinutes: seq.lagMinutes } : {}),
  };
}

function classifyDepUpdates(
  st: AppState,
  updates: unknown[],
): {
  candidates: DepCandidate[];
  rejections: { id: string; reason: string }[];
  projected: Map<string, SeqFields>;
} {
  const rejections: { id: string; reason: string }[] = [];
  const candidates: DepCandidate[] = [];
  const byId = new Map(st.sequences.map((s) => [s.id, s]));
  const projected = new Map(st.sequences.map((s) => [s.id, fieldsOf(s)]));
  const byTaskId = new Map(st.tasks.map((t) => [t.id, t]));
  const lookupTask = (tid: string) => byTaskId.get(tid);
  const seenSeqIds = new Set<string>();

  for (const raw of updates) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejections.push({ id: '(not an object)', reason: 'every item must be an object with a `seqId`' });
      continue;
    }
    const it = raw as Record<string, unknown>;
    const seqId = it.seqId;
    if (typeof seqId !== 'string' || seqId === '') {
      rejections.push({
        id: '(without seqId)',
        reason: 'every item requires a string `seqId` (the sequence id from get_project_overview / get_task)',
      });
      continue;
    }

    const unknownKeys = Object.keys(it).filter((k) => !ITEM_KEYS.includes(k));
    if (unknownKeys.length > 0) {
      const k = unknownKeys[0];
      const hint = FIELD_HINTS[k];
      rejections.push({
        id: seqId,
        reason:
          `unknown field \`${k}\`` +
          `${unknownKeys.length > 1 ? ` (and ${unknownKeys.slice(1).map((x) => `\`${x}\``).join(', ')})` : ''}` +
          `${hint ? `; ${hint}` : ''}. Allowed: ${ITEM_KEYS.join(', ')}`,
      });
      continue;
    }

    if (seenSeqIds.has(seqId)) {
      rejections.push({
        id: seqId,
        reason: `seqId '${seqId}' occurs more than once in this call; merge the changes into one item`,
      });
      continue;
    }
    seenSeqIds.add(seqId);

    const seq = byId.get(seqId);
    if (!seq) {
      rejections.push({ id: seqId, reason: `relationship '${seqId}' does not exist` });
      continue;
    }
    const cur = fieldsOf(seq);

    const touched = ITEM_KEYS.filter((k) => k !== 'seqId' && it[k] !== undefined);
    if (touched.length === 0) {
      rejections.push({
        id: seqId,
        reason: 'no change given; give at least one of `type`, `lag`, `predecessorId`, `successorId`',
      });
      continue;
    }

    let nextType = cur.type;
    if (it.type !== undefined) {
      const t = normalizeSeqType(it.type);
      if (!t) { rejections.push({ id: seqId, reason: unknownTypeReason(it.type) }); continue; }
      nextType = t;
    }

    let bad: string | null = null;
    let nextPred = cur.predecessorId;
    let nextSucc = cur.successorId;
    for (const [key, set] of [
      ['predecessorId', (v: string) => { nextPred = v; }],
      ['successorId', (v: string) => { nextSucc = v; }],
    ] as [string, (v: string) => void][]) {
      const v = it[key];
      if (v === undefined) continue;
      if (typeof v !== 'string') { bad = `\`${key}\` must be a task id (string), got ${typeof v}`; break; }
      if (!byTaskId.has(v)) { bad = `task '${v}' (\`${key}\`) does not exist`; break; }
      set(v);
    }
    if (bad) { rejections.push({ id: seqId, reason: bad }); continue; }
    if (nextPred === nextSucc) {
      rejections.push({ id: seqId, reason: selfRelationReason(nextPred) });
      continue;
    }
    const predIsNew = nextPred !== cur.predecessorId;
    const succIsNew = nextSucc !== cur.successorId;
    if (
      (predIsNew || succIsNew)
      && isAncestorRelation(lookupTask, { predecessorId: nextPred, successorId: nextSucc })
    ) {
      rejections.push({ id: seqId, reason: ANCESTOR_RELATION_REJECTION });
      continue;
    }

    let nextLag: Pick<SeqFields, 'lagDays' | 'lagPercent' | 'lagMinutes'> = {
      lagDays: cur.lagDays,
      ...(cur.lagPercent !== undefined ? { lagPercent: cur.lagPercent } : {}),
      ...(cur.lagMinutes !== undefined ? { lagMinutes: cur.lagMinutes } : {}),
    };
    if (it.lag !== undefined) {
      const parsed = parseLag(it.lag);
      if (!parsed.ok) { rejections.push({ id: seqId, reason: parsed.reason }); continue; }
      const p = lagPatchOf(parsed.value);
      nextLag = {
        lagDays: p.lagDays,
        ...(p.lagPercent !== undefined ? { lagPercent: p.lagPercent } : {}),
      };
    }

    const next: SeqFields = { predecessorId: nextPred, successorId: nextSucc, type: nextType, ...nextLag };

    const changes: Record<string, unknown> = {};
    if (next.predecessorId !== cur.predecessorId) {
      changes.predecessorId = { from: cur.predecessorId, to: next.predecessorId };
    }
    if (next.successorId !== cur.successorId) {
      changes.successorId = { from: cur.successorId, to: next.successorId };
    }
    if (next.type !== cur.type) changes.type = { from: seqAbbrev(cur.type), to: seqAbbrev(next.type) };
    const clearedMinutes =
      cur.lagMinutes !== undefined && cur.lagMinutes !== 0 && next.lagMinutes === undefined;
    if (next.lagDays !== cur.lagDays || next.lagPercent !== cur.lagPercent || clearedMinutes) {
      changes.lag = {
        from: lagReport(cur),
        to: lagReport(next),
        ...(clearedMinutes ? { clearedLagMinutes: cur.lagMinutes } : {}),
      };
    }
    if (Object.keys(changes).length === 0) {
      rejections.push({
        id: seqId,
        reason: `relationship '${seqId}' is already ${seqAbbrev(cur.type)}${lagReport(cur) === '0' ? '' : lagReport(cur)} (${cur.predecessorId} → ${cur.successorId}); there is nothing to change`,
      });
      continue;
    }

    const key = relationKey(next);
    let clash: string | null = null;
    for (const [otherId, f] of projected) {
      if (otherId !== seqId && relationKey(f) === key) { clash = otherId; break; }
    }
    if (clash) {
      rejections.push({
        id: seqId,
        reason:
          `that would create a duplicate of relationship '${clash}' (same predecessor, successor and type ` +
          `${seqAbbrev(next.type)}); adjust or remove that one first`,
      });
      continue;
    }

    projected.set(seqId, next);
    candidates.push({ seqId, next, changes });
  }

  return { candidates, rejections, projected };
}

function parseUpdateDeps(args: unknown): unknown[] | string {
  const a = (args ?? {}) as { updates?: unknown };
  if (!Array.isArray(a.updates) || a.updates.length === 0) {
    return 'update_dependencies requires a non-empty `updates` array';
  }
  return a.updates;
}

function updateDependenciesCore(ctx: CommandContext, updates: unknown[]): MutationOutcome {
  const st = ctx.app.store.getState();
  const { candidates, rejections, projected } = classifyDepUpdates(st, updates);

  const cyc = validate.noCycle(
    { tasks: st.tasks, assignments: st.assignments, sequences: [] },
    [...projected.values()].map((f) => ({ predecessorId: f.predecessorId, successorId: f.successorId })),
  );
  if (cyc) throw new CommandError('CYCLE', `circular dependency detected: ${cyc.join(' → ')}`);

  if (candidates.length > 0) {
    ctx.app.store.setState((s) => {
      for (const c of candidates) {
        const seq = s.sequences.find((x) => x.id === c.seqId);
        if (!seq) continue;
        seq.predecessorId = c.next.predecessorId;
        seq.successorId = c.next.successorId;
        seq.type = c.next.type;
        seq.lagDays = c.next.lagDays;
        if (c.next.lagPercent === undefined) delete seq.lagPercent;
        else seq.lagPercent = c.next.lagPercent;
        if (c.next.lagMinutes === undefined) delete seq.lagMinutes;
        else seq.lagMinutes = c.next.lagMinutes;
      }
      markDocumentEdited(s);
    });
  }

  return {
    data: { updated: candidates.map((c) => ({ id: c.seqId, changes: c.changes })) },
    itemRejections: rejections,
  };
}

function affectedTaskIds(state: AppState, seqIds: string[], before: Map<string, SeqFields>): string[] {
  const live = state.sequences;
  const ids = new Set<string>();
  for (const id of seqIds) {
    const now = live.find((s) => s.id === id);
    if (now) ids.add(now.successorId);
    const prev = before.get(id);
    if (prev) ids.add(prev.successorId);
  }
  return [...ids];
}

const updateDependencies: Command = {
  id: 'dependency.update',
  description:
    'Change relationships by `seqId` (after `#` in the read tools); keeps the id, so use it instead of remove ' +
    '+ add. Only given fields change. A summary task as new endpoint is ALLOWED. A link to an own ancestor ' +
    'is refused; a cycle fails the whole call.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      updates: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['seqId'],
          properties: {
            seqId: { type: 'string' },
            type: SEQ_TYPE_SCHEMA,
            lag: LAG_SCHEMA,
            predecessorId: { type: 'string' },
            successorId: { type: 'string' },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['updates'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseUpdateDeps(args);
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const before = new Map(ctx.app.store.getState().sequences.map((s) => [s.id, fieldsOf(s)]));
    {
      const state = ctx.app.store.getState();
      const pre = classifyDepUpdates(state, parsed);
      if (pre.candidates.length === 0) {
        return okDirect(ctx, { updated: [], tasks: [], projectEnd: projectEndInfo(state).projectEnd }, pre.rejections);
      }
    }
    const res = await runEdit(ctx, (): MutationOutcome => updateDependenciesCore(ctx, parsed));
    return enrichOk(res, () => {
      const data = (res as CommandOk).data as { updated: { id: string; changes: Record<string, unknown> }[] };
      const state = ctx.app.store.getState();
      return {
        updated: data.updated,
        tasks: freshDates(state, affectedTaskIds(state, data.updated.map((u) => u.id), before)),
        projectEnd: projectEndInfo(state).projectEnd,
      };
    });
  },
};

function classifyDeps(
  st: AppState,
  deps: { predecessorId: string; successorId: string; type: string; lag?: unknown }[],
): {
  candidates: { predecessorId: string; successorId: string; type: SequenceType; lag: ParsedLag }[];
  rejections: { id: string; reason: string }[];
} {
  const rejections: { id: string; reason: string }[] = [];
  const candidates: { predecessorId: string; successorId: string; type: SequenceType; lag: ParsedLag }[] = [];
  const seen = new Set(st.sequences.map(relationKey));
  const byId = new Map(st.tasks.map((t) => [t.id, t]));
  const lookup = (id: string) => byId.get(id);
  for (const d of deps) {
    const label = `${d.predecessorId}->${d.successorId}`;
    const type = normalizeSeqType(d.type);
    if (!type) {
      rejections.push({ id: label, reason: unknownTypeReason(d.type) });
      continue;
    }
    const lag = parseLag(d.lag);
    if (!lag.ok) { rejections.push({ id: label, reason: lag.reason }); continue; }
    if (!byId.has(d.predecessorId)) { rejections.push({ id: label, reason: `predecessor '${d.predecessorId}' does not exist` }); continue; }
    if (!byId.has(d.successorId)) { rejections.push({ id: label, reason: `successor '${d.successorId}' does not exist` }); continue; }
    if (d.predecessorId === d.successorId) {
      rejections.push({ id: label, reason: selfRelationReason(d.predecessorId) });
      continue;
    }
    if (isAncestorRelation(lookup, d)) {
      rejections.push({ id: label, reason: ANCESTOR_RELATION_REJECTION });
      continue;
    }
    const key = relationKey({ predecessorId: d.predecessorId, successorId: d.successorId, type });
    if (seen.has(key)) { rejections.push({ id: label, reason: 'relationship already existed' }); continue; }
    seen.add(key);
    candidates.push({ predecessorId: d.predecessorId, successorId: d.successorId, type, lag: lag.value });
  }
  return { candidates, rejections };
}

function parseAddDeps(args: unknown): { predecessorId: string; successorId: string; type: string; lag?: unknown }[] | string {
  const a = (args ?? {}) as { dependencies?: unknown };
  if (!Array.isArray(a.dependencies) || a.dependencies.length === 0) {
    return 'add_dependencies requires a non-empty `dependencies` array';
  }
  return a.dependencies as { predecessorId: string; successorId: string; type: string; lag?: unknown }[];
}

function addDependenciesCore(
  ctx: CommandContext,
  deps: { predecessorId: string; successorId: string; type: string; lag?: unknown }[],
): MutationOutcome {
  const st = ctx.app.store.getState();
  const { candidates, rejections } = classifyDeps(st, deps);
  const cyc = validate.noCycle(st, candidates.map((c) => ({ predecessorId: c.predecessorId, successorId: c.successorId })));
  if (cyc) throw new CommandError('CYCLE', `circular dependency detected: ${cyc.join(' → ')}`);
  const added: string[] = [];
  for (const c of candidates) {
    const lp = lagPatchOf(c.lag);
    const newId = ctx.transactions.draft.addSequence({
      predecessorId: c.predecessorId,
      successorId: c.successorId,
      type: c.type,
      lagDays: lp.lagDays,
      ...(lp.lagPercent !== undefined ? { lagPercent: lp.lagPercent } : {}),
    });
    if (newId) added.push(newId);
    else {
      rejections.push({
        id: `${c.predecessorId}->${c.successorId}`,
        reason: 'relationship refused by the relationship rules (duplicate, or an end point that has no effect)',
      });
    }
  }
  return { data: { added }, itemRejections: rejections };
}

const addDependencies: Command = {
  id: 'dependency.add',
  description:
    'Add relationships. A summary task as endpoint is ALLOWED (it applies to its leaf tasks). A link to an ' +
    'own ancestor is refused; a cycle fails the whole call.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      dependencies: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['predecessorId', 'successorId', 'type'],
          properties: {
            predecessorId: { type: 'string' },
            successorId: { type: 'string' },
            type: SEQ_TYPE_SCHEMA,
            lag: LAG_SCHEMA,
          },
          additionalProperties: false,
        },
      },
    },
    required: ['dependencies'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseAddDeps(args);
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const deps = parsed;
    {
      const state = ctx.app.store.getState();
      const pre = classifyDeps(state, deps);
      if (pre.candidates.length === 0) {
        return okDirect(ctx, { added: [], projectEnd: projectEndInfo(state).projectEnd }, pre.rejections);
      }
    }
    const res = await runEdit(ctx, (): MutationOutcome => addDependenciesCore(ctx, deps));
    return enrichOk(res, () => ({
      added: ((res as CommandOk).data as { added: string[] }).added,
      projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd,
    }));
  },
};

function removeDependenciesCore(ctx: CommandContext, ids: string[]): MutationOutcome {
  const st = ctx.app.store.getState();
  const rejections: { id: string; reason: string }[] = [];
  const toRemove = new Set<string>();
  const removed: string[] = [];
  for (const id of ids) {
    if (st.sequences.some((s) => s.id === id)) { toRemove.add(id); removed.push(id); }
    else rejections.push({ id, reason: `relationship '${id}' does not exist` });
  }
  if (toRemove.size > 0) {
    ctx.app.store.setState((s) => {
      s.sequences = s.sequences.filter((x) => !toRemove.has(x.id));
      markDocumentEdited(s);
    });
  }
  return { data: { removed }, itemRejections: rejections };
}

const removeDependencies: Command = {
  id: 'dependency.delete',
  description:
    'Delete relationships by seqId. To change one, use dependency.update instead.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: { ids: { type: 'array', minItems: 1, items: { type: 'string' } } },
    required: ['ids'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseIdList(args, 'remove_dependencies');
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const ids = parsed;
    {
      const st = ctx.app.store.getState();
      const existing = new Set(st.sequences.map((s) => s.id));
      if (!ids.some((id) => existing.has(id))) {
        const rej = ids.map((id) => ({ id, reason: `relationship '${id}' does not exist` }));
        return okDirect(ctx, { removed: [], projectEnd: projectEndInfo(st).projectEnd }, rej);
      }
    }
    const res = await runEdit(ctx, (): MutationOutcome => removeDependenciesCore(ctx, ids));
    return enrichOk(res, () => ({
      removed: ((res as CommandOk).data as { removed: string[] }).removed,
      projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd,
    }));
  },
};

export const dependencyCommands: Command[] = [addDependencies, updateDependencies, removeDependencies];
