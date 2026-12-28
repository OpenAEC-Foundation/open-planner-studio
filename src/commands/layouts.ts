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
import { filterFrom, FILTER_SCHEMA, LAYOUT_SETTINGS_SCHEMA, layoutSettingsFrom, type RawLayoutSettings } from './layoutSettings';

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
    keywords: ['view', 'preset', 'switch view', 'apply once'],
    description:
      'Apply a layout (layout.list) by `layoutId`; `toggle` switches a layout that is on back off, as its ribbon ' +
      'button does. Or apply `settings` once without saving them, as Apply in the layout window does.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        layoutId: { type: 'string', minLength: 1 },
        toggle: { type: 'boolean' },
        settings: { type: 'object', properties: LAYOUT_SETTINGS_SCHEMA, additionalProperties: false, description: 'Only the parts given change.' },
      },
      additionalProperties: false,
    },
    active: (s, params) => typeof params.layoutId === 'string' && activeLayoutIds(s).includes(params.layoutId),
    run: async (params, ctx) => {
      const { layoutId, toggle, settings } = params as { layoutId?: string; toggle?: boolean; settings?: RawLayoutSettings };
      if ((layoutId === undefined) === (settings === undefined)) return commandError(ctx, 'VALIDATION', 'Give `layoutId` or `settings`.');
      if (settings) {
        if (toggle !== undefined) return commandError(ctx, 'VALIDATION', '`toggle` goes with `layoutId`.');
        const parsed = layoutSettingsFrom(settings);
        if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
        if (Object.keys(parsed).length === 0) return commandError(ctx, 'VALIDATION', '`settings` is empty.');
        ctx.app.store.getState().applyViewSettings({ ...parsed, id: 'adhoc', name: '' }, screen().text('view.layout.applyOnly', 'common'));
        return done(ctx, { applied: Object.keys(parsed) });
      }
      const layout = await findLayout(ctx, layoutId!);
      if ('ok' in layout) return layout;
      const s = ctx.app.store.getState();
      if (toggle) s.toggleLayout(layout);
      else s.applyLayout(layout);
      return done(ctx, { layoutId, active: activeLayoutIds(ctx.app.store.getState()).includes(layoutId!) });
    },
  },
  {
    id: 'layout.save',
    keywords: ['view', 'preset', 'save view', 'saved filter', 'new layout'],
    description:
      'Save a layout of the app: a new one, or with `layoutId` replace a saved one (the built-in ones stay). Only ' +
      'the parts given are part of it; a layout with only `filter` is a saved filter. Applying it is layout.apply.',
    policy: 'write',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        layoutId: { type: 'string', minLength: 1 },
        name: { type: 'string', pattern: '\\S' },
        icon: { type: 'string', minLength: 1 },
        ...LAYOUT_SETTINGS_SCHEMA,
      },
      required: ['name'],
      additionalProperties: false,
    },
    run: async (params, ctx) => {
      const { layoutId, name, icon, ...raw } = params as RawLayoutSettings & { layoutId?: string; name: string; icon?: string };
      if (layoutId !== undefined && isBuiltinLayoutId(layoutId)) return commandError(ctx, 'VALIDATION', `'${layoutId}' is built in; save a new layout instead.`);
      const parsed = layoutSettingsFrom(raw);
      if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
      if (Object.keys(parsed).length === 0) return commandError(ctx, 'VALIDATION', 'Give at least one part: columns, filter, group, sort, timeScale, showRelations or overlays.');
      if (layoutId !== undefined && !(await loadLayouts()).some((l) => l.id === layoutId)) return commandError(ctx, 'NOT_FOUND', `Unknown saved layout '${layoutId}'; see layout.list.`);
      const layout: Layout = { id: layoutId ?? generateId(parsed.filter !== undefined && Object.keys(parsed).length === 1 ? 'filter' : 'layout'), name: name.trim(), ...parsed, ...(icon ? { icon } : {}) };
      return persist(ctx, (current) => (layoutId ? current.map((l) => (l.id === layoutId ? layout : l)) : [...current, layout]), { layoutId: layout.id, name: layout.name });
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
  {
    id: 'view.filter',
    keywords: ['filter', 'show only', 'hide tasks', 'condition', 'where'],
    description: 'Filter the task list, as the filter window does; view.clearFilter or a root without children shows every task again.',
    policy: 'look',
    needsApp: true,
    params: { type: 'object', properties: { filter: FILTER_SCHEMA }, required: ['filter'], additionalProperties: false },
    run: (params, ctx) => {
      const filter = filterFrom((params as { filter: Parameters<typeof filterFrom>[0] }).filter);
      if (typeof filter === 'string') return commandError(ctx, 'VALIDATION', filter);
      ctx.app.store.getState().setFilter(filter);
      return done(ctx, { filtered: filter !== null });
    },
  },
];
