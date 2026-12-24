import type { Command, CommandContext, CommandResult } from './command';
import { canRedo, canUndo, historyDepthsForActiveScope } from '@/state/sessionHistory';
import { okEnvelope } from './helpers';

const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false } as const;

function historyStep(ctx: CommandContext, dir: 'undo' | 'redo'): CommandResult {
  const before = ctx.app.store.getState();
  const depthsBefore = historyDepthsForActiveScope(before);
  const depthBefore = dir === 'undo' ? depthsBefore.undoDepth : depthsBefore.redoDepth;
  if (dir === 'undo') ctx.app.store.getState().undo();
  else ctx.app.store.getState().redo();
  const after = ctx.app.store.getState();
  const depthsAfter = historyDepthsForActiveScope(after);
  const done = depthBefore > 0;
  return {
    ok: true,
    envelope: okEnvelope(ctx),
    data: {
      [dir === 'undo' ? 'undone' : 'redone']: done,
      undoDepth: depthsAfter.undoDepth,
      redoDepth: depthsAfter.redoDepth,
      projectEnd: after.cpmResult?.projectEnd ?? '',
      ...(done ? {} : { reason: `the applicable ${dir} history is empty; nothing was ${dir === 'undo' ? 'undone' : 'redone'}` }),
    },
  };
}

export const editCommands: Command[] = [
  {
    id: 'edit.undo',
    keywords: ['rollback', 'take back', 'ctrl z', 'mistake'],
    description:
      'Undo the last change in the ACTIVE document; check `undone`. The history is SHARED with the user (grid ' +
      'settings too): for what-if work use document.duplicate.',
    policy: 'edit',
    params: NO_PARAMS,
    enabled: canUndo,
    run: (_params, ctx) => historyStep(ctx, 'undo'),
  },
  {
    id: 'edit.redo',
    keywords: ['ctrl y', 'again', 'repeat', 'reapply'],
    description: 'Redo the last undone change in the ACTIVE document; check `redone`.',
    policy: 'edit',
    params: NO_PARAMS,
    enabled: canRedo,
    run: (_params, ctx) => historyStep(ctx, 'redo'),
  },
];
