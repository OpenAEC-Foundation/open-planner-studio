import type { AppState } from '@/state/appStore';
import type { TaskColumnId, TaskGridColumnPreference, TaskGridSurfaceId } from '@/types/taskGrid';
import type { TaskGridAdapterColumn } from '@/engine/taskGrid/taskGridAdapter';
import {
  addTaskGridColumn, cloneColumns, defaultTaskGridSurfaceColumns, moveTaskGridColumn, removeTaskGridColumn,
  resizeTaskGridColumn, sameTaskGridColumns, setTaskGridColumnPinned, TASK_GRID_AUTOFIT_MAX_WIDTH, TASK_GRID_COLUMN_MIN_WIDTH,
} from '@/engine/taskGrid/preferences';
import { reportColumnDomainOf } from '@/services/print/ganttReportOptions';
import type { Command, CommandContext, CommandId, CommandResult } from './command';
import { reportToolDeps } from './report';
import { screen } from './screen';
import { commandError, recordingFor } from './runtime';
import { done } from './helpers';

const SURFACES: readonly TaskGridSurfaceId[] = ['gantt-task-grid', 'full-task-grid'];

const SURFACE_PARAM = {
  type: 'string', enum: [...SURFACES],
  description: 'Which task list: gantt-task-grid is the list next to the Gantt chart, full-task-grid the table view. Omitted: gantt-task-grid.',
} as const;

const COLUMN_PARAM = { type: 'string', pattern: '\\S', description: 'A column id from column.list, e.g. "task.time.start" or "task.time.totalFloat".' } as const;

type HistoryKey = 'addColumn' | 'removeColumn' | 'pinColumn' | 'unpinColumn' | 'moveColumn' | 'resizeColumn' | 'autoFitColumn';

async function availableColumns(state: AppState): Promise<readonly TaskGridAdapterColumn[]> {
  return reportColumnDomainOf(state, await reportToolDeps.translations(undefined)).domain.availableColumns;
}

function surfaceOf(params: unknown): TaskGridSurfaceId {
  return (params as { surface?: TaskGridSurfaceId }).surface ?? 'gantt-task-grid';
}

function commit(ctx: CommandContext, surface: TaskGridSurfaceId, label: string, after: readonly TaskGridColumnPreference[]): CommandResult {
  const s = ctx.app.store.getState();
  const before = s.taskGridSurfaces[surface].columns;
  const changed = !sameTaskGridColumns(before, after);
  if (changed) s.commitTaskGridColumns(surface, label, after);
  const columns = ctx.app.store.getState().taskGridSurfaces[surface].columns;
  return done(ctx, { surface, changed, columns: columns.map(column => ({ id: column.id, width: column.width, pinned: column.pinned })) });
}

type ColumnChange = (
  columns: readonly TaskGridColumnPreference[], column: TaskGridAdapterColumn, params: Record<string, unknown>,
) => { key: HistoryKey; after: TaskGridColumnPreference[] } | string;

function columnCommand(id: CommandId, keywords: string[], description: string, properties: Record<string, unknown>, required: string[], change: ColumnChange): Command {
  return {
    id,
    keywords,
    description,
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { column: COLUMN_PARAM, ...properties, surface: SURFACE_PARAM },
      required: ['column', ...required],
      additionalProperties: false,
    },
    run: async (params, ctx) => {
      const raw = params as Record<string, unknown> & { column: TaskColumnId };
      const surface = surfaceOf(params);
      const state = ctx.app.store.getState();
      const options = await availableColumns(state);
      const column = options.find(option => option.id === raw.column);
      if (!column) return commandError(ctx, 'VALIDATION', `Unknown column '${raw.column}'. column.list names the columns.`);
      const result = change(ctx.app.store.getState().taskGridSurfaces[surface].columns, column, raw);
      if (typeof result === 'string') return commandError(ctx, 'VALIDATION', result);
      return recordingFor(ctx, () => {
        const outcome = commit(ctx, surface, screen().text(`taskGrid.history.${result.key}`, 'task', { column: column.label }), result.after);
        if (result.key === 'addColumn') ctx.app.store.getState().recordRecentTaskColumn(column.id);
        return outcome;
      });
    },
  };
}

const shown = (columns: readonly TaskGridColumnPreference[], id: TaskColumnId) => columns.some(column => column.id === id);

export const columnCommands: Command[] = [
  {
    id: 'column.list',
    keywords: ['fields', 'table layout', 'visible columns', 'header'],
    description: 'The columns a task list shows, in order, with their width and whether they are pinned, and the columns that can be added.',
    policy: 'look',
    needsApp: true,
    params: { type: 'object', properties: { surface: SURFACE_PARAM }, additionalProperties: false },
    run: async (params, ctx) => {
      const surface = surfaceOf(params);
      const state = ctx.app.store.getState();
      const options = await availableColumns(state);
      const byId = new Map(options.map(option => [option.id, option] as const));
      const columns = state.taskGridSurfaces[surface].columns;
      return done(ctx, {
        surface,
        shown: columns.filter(column => byId.has(column.id))
          .map(column => ({ id: column.id, label: byId.get(column.id)!.label, width: column.width, pinned: column.pinned })),
        available: options.filter(option => !shown(columns, option.id)).map(option => ({ id: option.id, label: option.label })),
      });
    },
  },
  columnCommand('column.add', ['show field', 'add field', 'insert column'],
    'Show a column in a task list, at the end.', {}, [],
    (columns, column) => (shown(columns, column.id)
      ? `The column '${column.id}' is shown already.`
      : { key: 'addColumn', after: addTaskGridColumn(columns, { id: column.id, width: column.defaultWidth, pinned: false }) })),
  columnCommand('column.remove', ['hide field', 'hide column', 'delete column'],
    'Hide a column of a task list.', {}, [],
    (columns, column) => (shown(columns, column.id)
      ? { key: 'removeColumn', after: removeTaskGridColumn(columns, column.id) }
      : `The column '${column.id}' is not shown.`)),
  columnCommand('column.pin', ['freeze', 'fix column', 'unpin', 'lock column'],
    'Pin a column of a task list to the left edge, so it stays in view when you scroll sideways, or unpin it.',
    { pinned: { type: 'boolean', description: 'true pins, false unpins.' } }, ['pinned'],
    (columns, column, params) => (shown(columns, column.id)
      ? { key: params.pinned ? 'pinColumn' : 'unpinColumn', after: setTaskGridColumnPinned(columns, column.id, params.pinned as boolean) }
      : `The column '${column.id}' is not shown.`)),
  columnCommand('column.move', ['reorder columns', 'drag column', 'column order'],
    'Move a shown column of a task list next to another shown column. Both must be pinned or both unpinned: pin or unpin first.',
    {
      target: { ...COLUMN_PARAM, description: 'The shown column it goes next to.' },
      placement: { type: 'string', enum: ['before', 'after'], description: 'Before or after the target column.' },
    }, ['target', 'placement'],
    (columns, column, params) => {
      const target = params.target as TaskColumnId;
      if (!shown(columns, column.id)) return `The column '${column.id}' is not shown.`;
      if (!shown(columns, target)) return `The column '${target}' is not shown.`;
      const pinned = (id: TaskColumnId) => columns.find(candidate => candidate.id === id)?.pinned === true;
      if (pinned(column.id) !== pinned(target)) {
        return `'${column.id}' is ${pinned(column.id) ? '' : 'not '}pinned and '${target}' is ${pinned(target) ? '' : 'not '}pinned. `
          + 'A column moves only among the pinned or among the unpinned columns: run column.pin first.';
      }
      return { key: 'moveColumn', after: moveTaskGridColumn(columns, column.id, target, params.placement as 'before' | 'after') };
    }),
  columnCommand('column.width', ['resize column', 'column size', 'wider', 'narrower'],
    `Set the width of a shown column of a task list, in pixels, between ${TASK_GRID_COLUMN_MIN_WIDTH} and ${TASK_GRID_AUTOFIT_MAX_WIDTH}: `
      + 'a width outside that is brought within it. The answer gives the widths that apply.',
    {
      width: { type: 'number', minimum: 1, description: 'The width in pixels.' },
      fitted: {
        type: 'boolean',
        description: 'true when the width was measured to fit the contents, as the auto-fit of the column menu does. '
          + 'With the setting for automatic column fitting on, the column then keeps fitting itself; otherwise it only keeps this width.',
      },
    }, ['width'],
    (columns, column, params) => (shown(columns, column.id)
      ? {
          key: params.fitted ? 'autoFitColumn' : 'resizeColumn',
          after: resizeTaskGridColumn(columns, column.id, params.width as number, params.fitted !== true),
        }
      : `The column '${column.id}' is not shown.`)),
  {
    id: 'column.reset',
    keywords: ['default columns', 'restore columns', 'standard layout'],
    description: 'Show the standard columns of a task list again, as at the first start.',
    policy: 'look',
    needsApp: true,
    params: { type: 'object', properties: { surface: SURFACE_PARAM }, additionalProperties: false },
    run: (params, ctx) => {
      const surface = surfaceOf(params);
      const s = ctx.app.store.getState();
      const defaults = defaultTaskGridSurfaceColumns(surface, {
        projectId: s.project.id,
        activityCodeTypeIds: s.activityCodeTypes.map(type => type.id),
        customFieldDefIds: s.customFieldDefs.map(def => def.id),
      });
      return commit(ctx, surface, screen().text('taskGrid.history.resetColumns', 'task'), cloneColumns(defaults));
    },
  },
];
