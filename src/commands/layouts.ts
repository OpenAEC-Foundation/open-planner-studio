import type { Layout } from '@/types/view';
import type { Command, CommandContext, CommandResult } from './command';
import { builtinLayouts } from '@/engine/view/builtinLayouts';
import { isBuiltinLayoutId } from '@/engine/view/layoutPresets';
import { activeLayoutIds } from '@/state/layoutView';
import { LayoutsNotSavedError, loadLayouts, updateLayouts } from '@/utils/settingsStore';
import { generateId } from '@/utils/id';
import { errorText } from '@/utils/errors';
import { commandError } from './runtime';
import { done } from './helpers';
import { screen } from './screen';

const LAYOUT_ID = {
  type: 'object',
  properties: { layoutId: { type: 'string', minLength: 1 } },
  required: ['layoutId'],
  additionalProperties: false,
} as const;

async function allLayouts(): Promise<Layout[]> {
  return [...builtinLayouts((key) => screen().text(key, 'common')), ...await loadLayouts()];
}

async function findLayout(ctx: CommandContext, layoutId: string): Promise<Layout | CommandResult> {
  const layouts = await allLayouts();
  const layout = layouts.find((l) => l.id === layoutId);
  return layout ?? commandError(ctx, 'NOT_FOUND', `Unknown layout '${layoutId}'; there are: ${layouts.map((l) => l.id).join(', ')}.`);
}

async function persist(ctx: CommandContext, change: (current: Layout[]) => Layout[], data: unknown): Promise<CommandResult> {
  try {
    await updateLayouts(change);
    return done(ctx, data);
  } catch (e) {
    if (e instanceof LayoutsNotSavedError) ctx.app.store.getState().notify({ severity: 'error', messageKey: 'notifications.layoutsNotSaved' });
    return commandError(ctx, 'INTERNAL', `The layouts were not saved: ${errorText(e)}`);
  }
}

export const layoutCommands: Command[] = [
  {
    id: 'layout.list',
    keywords: ['views', 'presets', 'column set'],
    description: 'List the layouts of the app: saved combinations of columns, filter, grouping, sorting, time scale and overlays.',
    policy: 'read',
    needsApp: true,
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: async (_params, ctx) => {
      const active = new Set(activeLayoutIds(ctx.app.store.getState()));
      const layouts = await allLayouts();
      return done(ctx, { layouts: layouts.map((l) => ({ id: l.id, name: l.name, builtin: isBuiltinLayoutId(l.id), active: active.has(l.id) })) });
    },
  },
  {
    id: 'layout.apply',
    keywords: ['view', 'preset', 'switch view'],
    description: 'Apply a layout (layout.list). `toggle` switches a layout that is on back off, as its ribbon button does.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { layoutId: { type: 'string', minLength: 1 }, toggle: { type: 'boolean' } },
      required: ['layoutId'],
      additionalProperties: false,
    },
    active: (s, params) => activeLayoutIds(s).includes(params.layoutId as string),
    run: async (params, ctx) => {
      const { layoutId, toggle } = params as { layoutId: string; toggle?: boolean };
      const layout = await findLayout(ctx, layoutId);
      if ('ok' in layout) return layout;
      const s = ctx.app.store.getState();
      if (toggle) s.toggleLayout(layout);
      else s.applyLayout(layout);
      return done(ctx, { layoutId, active: activeLayoutIds(ctx.app.store.getState()).includes(layoutId) });
    },
  },
  {
    id: 'layout.duplicate',
    keywords: ['view', 'preset'],
    description: 'Save a copy of a layout under a new name.',
    policy: 'write',
    needsApp: true,
    params: LAYOUT_ID,
    run: async (params, ctx) => {
      const layout = await findLayout(ctx, (params as { layoutId: string }).layoutId);
      if ('ok' in layout) return layout;
      const { id: _id, ...rest } = layout;
      const copy: Layout = { ...structuredClone(rest), id: generateId('layout'), name: screen().text('view.layout.copyName', 'common', { name: layout.name }) };
      return persist(ctx, (current) => [...current, copy], { layoutId: copy.id, name: copy.name });
    },
  },
  {
    id: 'layout.delete',
    keywords: ['view', 'preset'],
    description: 'Delete a saved layout; the built-in ones stay.',
    policy: 'write',
    needsApp: true,
    params: LAYOUT_ID,
    enabled: (_s, params) => !isBuiltinLayoutId(params.layoutId as string),
    run: async (params, ctx) => {
      const layoutId = (params as { layoutId: string }).layoutId;
      if (isBuiltinLayoutId(layoutId)) return commandError(ctx, 'VALIDATION', `'${layoutId}' is built in and stays.`);
      return persist(ctx, (current) => current.filter((l) => l.id !== layoutId), { deleted: layoutId });
    },
  },
];
