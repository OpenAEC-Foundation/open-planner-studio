import type { AppState } from '@/state/appStore';
import type { Baseline } from '@/types/baseline';
import type { Command, CommandContext } from './command';
import { okDirect } from './helpers';
import { CommandError, commandError, runEdit, runRead, type MutationOutcome } from './runtime';

const LIST_HINT = 'get valid ids with baseline.list';

function knownBaselinesHint(s: AppState): string {
  if (s.baselines.length === 0) return 'there are no baselines yet — create one with baseline.save';
  const shown = s.baselines.slice(0, 5).map((b) => `${b.id} ('${b.name}')`);
  const rest = s.baselines.length - shown.length;
  return `known baselines: ${shown.join(', ')}${rest > 0 ? ` (+${rest} more)` : ''}`;
}

function unknownBaselineReason(s: AppState, baselineId: string): string {
  return `unknown baseline id '${baselineId}' — ${LIST_HINT} (${knownBaselinesHint(s)})`;
}


function findBaseline(s: AppState, id: string): Baseline | null {
  return s.baselines.find((b) => b.id === id) ?? null;
}

function nameOf(s: AppState, id: string | null): string | null {
  if (!id) return null;
  return findBaseline(s, id)?.name ?? null;
}

function listBaselinesCore(s: AppState) {
  const active = s.activeBaselineId;
  const baselines = s.baselines.map((b) => ({
    id: b.id,
    name: b.name,
    createdAt: b.createdAt,
    taskCount: b.tasks.length,
    projectEnd: b.projectEnd || null,
    projectDuration: b.projectDuration,
    isActive: b.id === active,
  }));
  let hint: string | undefined;
  if (baselines.length === 0) {
    hint = 'There are no baselines yet. Record one with baseline.save; only then can baseline.compare and schedule.analyzeDelay measure.';
  } else if (!active) {
    hint = 'There is no ACTIVE baseline; baseline.compare and schedule.analyzeDelay refuse until you activate one with baseline.activate.';
  }
  return {
    count: baselines.length,
    activeBaselineId: active,
    activeBaselineName: nameOf(s, active),
    baselines,
    ...(hint ? { hint } : {}),
  };
}

const listBaselines: Command = {
  id: 'baseline.list',
  keywords: ['snapshots', 'targets', 'versions'],
  description:
    'List baselines with their ids and which one is active.',
  policy: 'read',
  params: { type: 'object', properties: {}, additionalProperties: false },
  run: (_args, ctx) => runRead(ctx, (s) => listBaselinesCore(s)),
};

interface ActivateArgs { baselineId: string | null }

function activatePlan(s: AppState, p: ActivateArgs): { error: string } | { changed: boolean; data: unknown } {
  if (p.baselineId !== null && !findBaseline(s, p.baselineId)) {
    return { error: unknownBaselineReason(s, p.baselineId) };
  }
  const previousActiveBaselineId = s.activeBaselineId;
  const changed = previousActiveBaselineId !== p.baselineId;
  return {
    changed,
    data: {
      activeBaselineId: p.baselineId,
      activeBaselineName: nameOf(s, p.baselineId),
      previousActiveBaselineId,
      previousActiveBaselineName: nameOf(s, previousActiveBaselineId),
      changed,
      ...(changed
        ? {}
        : {
            reason: p.baselineId === null
              ? 'there was already no active baseline — nothing was changed'
              : 'this baseline was already active — nothing was changed',
          }),
      ...(p.baselineId === null && changed
        ? { note: 'There is now NO active baseline; baseline.compare and schedule.analyzeDelay refuse until you activate one again.' }
        : {}),
    },
  };
}

function activateCore(ctx: CommandContext, p: ActivateArgs): MutationOutcome {
  const s = ctx.app.store.getState();
  const plan = activatePlan(s, p);
  if ('error' in plan) throw new CommandError('VALIDATION', plan.error);
  if (plan.changed) ctx.app.store.getState().setActiveBaseline(p.baselineId);
  return { data: plan.data };
}

const activateBaseline: Command = {
  id: 'baseline.activate',
  keywords: ['choose', 'use', 'target'],
  description:
    'Make a baseline the active yardstick of baseline.compare and schedule.analyzeDelay; `null` = none.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      baselineId: { type: ['string', 'null'], minLength: 1 },
    },
    required: ['baselineId'],
    additionalProperties: false,
  },
  run(args, ctx) {
    const parsed = args as ActivateArgs;
    const plan = activatePlan(ctx.app.store.getState(), parsed);
    if ('error' in plan) return commandError(ctx, 'VALIDATION', plan.error);
    if (!plan.changed) return okDirect(ctx, plan.data, []);

    return runEdit(ctx, (): MutationOutcome => activateCore(ctx, parsed));
  },
};

interface RenameArgs { baselineId: string; name: string }

function renamePlan(s: AppState, p: RenameArgs): { error: string } | { changed: boolean; data: unknown } {
  const b = findBaseline(s, p.baselineId);
  if (!b) {
    return { error: unknownBaselineReason(s, p.baselineId) };
  }
  const changed = b.name !== p.name;
  const duplicate = s.baselines.some((x) => x.id !== p.baselineId && x.name === p.name);
  return {
    changed,
    data: {
      baselineId: p.baselineId,
      name: p.name,
      previousName: b.name,
      changed,
      ...(changed ? {} : { reason: 'the baseline already had that name — nothing was changed' }),
      ...(duplicate ? { warning: `Another baseline is also called '${p.name}'; they can now only be told apart by id.` } : {}),
    },
  };
}

function renameCore(ctx: CommandContext, p: RenameArgs): MutationOutcome {
  const plan = renamePlan(ctx.app.store.getState(), p);
  if ('error' in plan) throw new CommandError('VALIDATION', plan.error);
  if (plan.changed) ctx.app.store.getState().renameBaseline(p.baselineId, p.name);
  return { data: plan.data };
}

const renameBaseline: Command = {
  id: 'baseline.rename',
  keywords: ['label', 'snapshot'],
  description:
    'Rename a baseline; the new name must not be empty.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      baselineId: { type: 'string', minLength: 1 },
      name: { type: 'string', pattern: '\\S' },
    },
    required: ['baselineId', 'name'],
    additionalProperties: false,
  },
  run(args, ctx) {
    const parsed = args as RenameArgs;
    const plan = renamePlan(ctx.app.store.getState(), parsed);
    if ('error' in plan) return commandError(ctx, 'VALIDATION', plan.error);
    if (!plan.changed) return okDirect(ctx, plan.data, []);

    return runEdit(ctx, (): MutationOutcome => renameCore(ctx, parsed));
  },
};

interface DeleteArgs { baselineId: string }

function deleteCore(ctx: CommandContext, p: DeleteArgs): MutationOutcome {
  const before = ctx.app.store.getState();
  const target = findBaseline(before, p.baselineId);
  if (!target) {
    throw new CommandError('VALIDATION', unknownBaselineReason(before, p.baselineId));
  }
  const wasActive = before.activeBaselineId === p.baselineId;
  const previousActiveBaselineId = before.activeBaselineId;

  ctx.app.store.getState().deleteBaseline(p.baselineId);

  const after = ctx.app.store.getState();
  if (findBaseline(after, p.baselineId)) {
    throw new CommandError('INTERNAL', `baseline '${p.baselineId}' is still there after deleting it`);
  }
  const activeBaselineId = after.activeBaselineId;
  const activeBaselineName = nameOf(after, activeBaselineId);

  let note: string | undefined;
  if (wasActive && activeBaselineId) {
    note =
      `The deleted baseline was the ACTIVE one; '${activeBaselineName}' (${activeBaselineId}) is now active. ` +
      'baseline.compare and schedule.analyzeDelay now measure against THAT yardstick — choose ' +
      'another one with baseline.activate if needed.';
  } else if (wasActive) {
    note =
      'The deleted baseline was the ACTIVE one and none is left: baseline.compare and ' +
      'schedule.analyzeDelay now refuse until you record a new one with baseline.save.';
  }

  return {
    data: {
      deletedBaselineId: target.id,
      deletedName: target.name,
      deletedCreatedAt: target.createdAt,
      deletedTaskCount: target.tasks.length,
      wasActive,
      previousActiveBaselineId,
      activeBaselineId,
      activeBaselineName,
      remainingCount: after.baselines.length,
      ...(note ? { note } : {}),
    },
  };
}

const deleteBaseline: Command = {
  id: 'baseline.delete',
  keywords: ['snapshot', 'target'],
  description:
    'Delete a baseline; it cannot be rebuilt. Deleting the ACTIVE one activates the last remaining one.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      baselineId: { type: 'string', minLength: 1 },
    },
    required: ['baselineId'],
    additionalProperties: false,
  },
  run: (args, ctx) => runEdit(ctx, (): MutationOutcome => deleteCore(ctx, args as DeleteArgs)),
};

export const baselineCommands: Command[] = [
  listBaselines,
  activateBaseline,
  renameBaseline,
  deleteBaseline,
];

