import type { Command, CommandContext, CommandResult } from './command';
import { canRedo, canUndo, historyDepthsForActiveScope } from '@/state/sessionHistory';
import { hasEditableSelection } from '@/state/editableSelection';
import { commandError } from './runtime';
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

const deleteSelection: Command['run'] = (_params, ctx) => {
  const s = ctx.app.store.getState();
  if (!hasEditableSelection(s)) {
    return commandError(ctx, 'VALIDATION', 'No tasks are selected in the visible task list. Delete tasks by id with task.delete.');
  }
  const ids = [...s.selectedTaskIds];
  s.deleteTasksBulk(ids);
  return { ok: true, envelope: okEnvelope(ctx), data: { deleted: ids } };
};

export const editCommands: Command[] = [
  {
    id: 'edit.undo',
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
    description: 'Redo the last undone change in the ACTIVE document; check `redone`.',
    policy: 'edit',
    params: NO_PARAMS,
    enabled: canRedo,
    run: (_params, ctx) => historyStep(ctx, 'redo'),
  },
  {
    id: 'edit.delete',
    description:
      'Delete the tasks the user selected in the app, with their subtrees, as the Delete key does. To delete ' +
      'tasks by id, use task.delete.',
    policy: 'edit',
    needsApp: true,
    params: NO_PARAMS,
    enabled: hasEditableSelection,
    run: deleteSelection,
  },
];
