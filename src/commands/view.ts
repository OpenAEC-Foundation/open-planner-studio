import type { AppState } from '@/state/appStore';
import type { BackstageSection, RibbonTab, TimeScale, TraceMode, UIState } from '@/state/slices/types';
import { BUILTIN_FIELD_KEYS, type BuiltinFieldKey, type FieldRef } from '@/types/fieldRef';
import type { BarColorSelection, CriticalBarColors } from '@/types/barColor';
import type { Command, CommandContext, CommandErr, CommandParams, CommandResult } from './command';
import { computeScrollToDate, DEFAULT_ZOOM, resetZoom, ZOOM_STEP } from '@/utils/ganttViewport';
import { saveRibbonCompact, saveShowBarDates, saveShowHistogram, saveShowMiniMap } from '@/utils/settingsStore';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import { leaveBackstageGuarded } from '@/state/backstageLeaveGuard';
import { commandError, dialogPatchGuard } from './runtime';
import { done, NO_PARAMS, ON_PARAM } from './helpers';

const ZOOM_TARGETS = ['in', 'out', 'reset', 'fit'] as const;
type ZoomTarget = typeof ZOOM_TARGETS[number];

export const TIME_SCALES: readonly TimeScale[] = ['year', 'quarter', 'month', 'week', 'day', 'hour'];

const PANELS = ['properties', 'resources', 'resourcesDocked', 'histogram', 'warnings', 'scheduleShift', 'columns', 'miniMap', 'aiActivity', 'debugTerminal'] as const;
type Panel = typeof PANELS[number];

const OVERLAYS = ['baseline', 'progressLine', 'statusDateLine', 'resourceAccent', 'floatBand', 'relations', 'barDates'] as const;
type Overlay = typeof OVERLAYS[number];

const MODES = ['presentation', 'splitView', 'drawRelations', 'splitTasks'] as const;
type Mode = typeof MODES[number];

const TRACE_DIRECTIONS = ['predecessors', 'successors', 'both'] as const;
type TraceDirection = typeof TRACE_DIRECTIONS[number];

const RIBBON_TABS: readonly RibbonTab[] = ['file', 'start', 'planning', 'resources', 'beeld', 'instellingen', 'table', 'ifc', 'report', 'ai'];
const BACKSTAGE_SECTIONS: readonly BackstageSection[] = ['recent', 'examples', 'export', 'import', 'print', 'project-info', 'settings', 'extensions', 'library', 'help'];

export interface FieldRefParam { src: FieldRef['src']; key?: string; typeId?: string; defId?: string }

const FIELD_REFS: { readonly [S in FieldRef['src']]: (raw: FieldRefParam) => FieldRef | string } = {
  builtin: (raw) => raw.key ? { src: 'builtin', key: raw.key as BuiltinFieldKey } : 'a builtin field needs `key`',
  activityCode: (raw) => raw.typeId ? { src: 'activityCode', typeId: raw.typeId } : 'an activityCode field needs `typeId`',
  customField: (raw) => raw.defId ? { src: 'customField', defId: raw.defId } : 'a customField field needs `defId`',
  resource: () => ({ src: 'resource' }),
  resourceType: () => ({ src: 'resourceType' }),
};

export const FIELD_REF = {
  type: 'object',
  description: 'builtin needs `key`, activityCode needs `typeId`, customField needs `defId`; resource and resourceType need nothing more.',
  properties: {
    src: { type: 'string', enum: Object.keys(FIELD_REFS) },
    key: { type: 'string', enum: [...BUILTIN_FIELD_KEYS] },
    typeId: { type: 'string', minLength: 1 },
    defId: { type: 'string', minLength: 1 },
  },
  required: ['src'],
  additionalProperties: false,
} as const;

export const LEVELS_PARAMS = {
  type: 'object',
  properties: {
    levels: {
      type: 'array',
      description: 'In order of precedence; an empty list switches it off.',
      items: {
        type: 'object',
        properties: { field: FIELD_REF, dir: { type: 'string', enum: ['asc', 'desc'] } },
        required: ['field', 'dir'],
        additionalProperties: false,
      },
    },
  },
  required: ['levels'],
  additionalProperties: false,
} as const;

export function fieldRef(raw: FieldRefParam): FieldRef | string {
  return FIELD_REFS[raw.src](raw);
}

function levels(ctx: CommandContext, params: unknown): { field: FieldRef; dir: 'asc' | 'desc' }[] | CommandResult {
  const raw = (params as { levels: { field: FieldRefParam; dir: 'asc' | 'desc' }[] }).levels;
  const out: { field: FieldRef; dir: 'asc' | 'desc' }[] = [];
  for (const [index, level] of raw.entries()) {
    const field = fieldRef(level.field);
    if (typeof field === 'string') return commandError(ctx, 'VALIDATION', `levels[${index}]: ${field}`);
    out.push({ field, dir: level.dir });
  }
  return out;
}

function railVisible(ui: UIState): boolean {
  return !ui.rightPanelCollapsed && !(ui.showResourcePanel && !ui.resourcePanelDocked);
}

function tableVisible(ui: UIState): boolean {
  return ui.activeRibbonTab === 'table' && !(ui.showResourcePanel && !ui.resourcePanelDocked);
}

function panelVisible(ui: UIState, panel: Panel): boolean {
  switch (panel) {
    case 'properties': return railVisible(ui) && ui.showPropertiesPanel;
    case 'warnings': return railVisible(ui) && ui.showWarningsPanel;
    case 'scheduleShift': return railVisible(ui) && ui.showScheduleShiftPanel;
    case 'histogram': return ui.showHistogram;
    case 'resources': return ui.showResourcePanel && !ui.resourcePanelDocked;
    case 'resourcesDocked': return ui.showResourcePanel && ui.resourcePanelDocked && !ui.rightPanelCollapsed;
    case 'columns': return tableVisible(ui) && ui.showColumnsDialog;
    case 'miniMap': return ui.showMiniMap;
    case 'aiActivity': return ui.aiActivityOpen;
    case 'debugTerminal': return ui.debugTerminalOpen;
  }
}

function panelPatch(ui: UIState, panel: Panel, open: boolean): Partial<UIState> {
  switch (panel) {
    case 'properties': return { showPropertiesPanel: open };
    case 'warnings':
      return open && (ui.activeRibbonTab === 'ifc' || ui.activeRibbonTab === 'report')
        ? { showWarningsPanel: true, activeRibbonTab: 'start' }
        : { showWarningsPanel: open };
    case 'scheduleShift': return { showScheduleShiftPanel: open };
    case 'histogram': return { showHistogram: open };
    case 'resources': return open ? { showResourcePanel: true, resourcePanelDocked: false } : { showResourcePanel: false };
    case 'resourcesDocked': return open ? { showResourcePanel: true, resourcePanelDocked: true } : { showResourcePanel: false, resourcePanelDocked: false };
    case 'columns': return open ? { activeRibbonTab: 'table', showColumnsDialog: true } : { showColumnsDialog: false };
    case 'miniMap': return { showMiniMap: open };
    case 'aiActivity': return { aiActivityOpen: open };
    case 'debugTerminal': return { debugTerminalOpen: open };
  }
}

function rememberPanel(panel: Panel, open: boolean): void {
  if (panel === 'histogram') void saveShowHistogram(open);
  if (panel === 'miniMap') void saveShowMiniMap(open);
}

function overlayOn(s: AppState, overlay: Overlay): boolean {
  switch (overlay) {
    case 'baseline': return s.ui.showBaselineOverlay;
    case 'progressLine': return s.ui.showProgressLine;
    case 'statusDateLine': return s.ui.showStatusDateLine;
    case 'resourceAccent': return s.ui.showResourceAccent;
    case 'floatBand': return s.ui.showFloatBand;
    case 'relations': return s.view.showRelations ?? true;
    case 'barDates': return s.ui.showBarDates;
  }
}

function showOverlay(s: AppState, overlay: Overlay, on: boolean): void {
  switch (overlay) {
    case 'relations': s.setShowRelations(on); return;
    case 'barDates':
      s.setUI({ showBarDates: on });
      void saveShowBarDates(on);
      return;
    default: s.setOverlays({ [overlay]: on });
  }
}

function modeOn(s: AppState, mode: Mode): boolean {
  switch (mode) {
    case 'presentation': return s.ui.presentationMode;
    case 'splitView': return !!s.view.splitView;
    case 'drawRelations': return s.ui.showDependencyMode;
    case 'splitTasks': return s.ui.showSplitMode;
  }
}

function modePatch(mode: Exclude<Mode, 'splitView'>, on: boolean): Partial<UIState> {
  switch (mode) {
    case 'presentation': return { presentationMode: on };
    case 'drawRelations': return { showDependencyMode: on };
    case 'splitTasks': return { showSplitMode: on };
  }
}

function setMode(ctx: CommandContext, mode: Mode, on: boolean): CommandErr | null {
  const s = ctx.app.store.getState();
  if (mode === 'splitView') {
    s.setSplitView(on ? { ratio: 0.5, secondaryZoom: s.view.zoom, secondaryScrollX: s.view.scrollX } : undefined);
    return null;
  }
  const patch = modePatch(mode, on);
  const refused = dialogPatchGuard(ctx, patch);
  if (refused) return refused;
  if (mode === 'presentation') s.setPresentationMode(on);
  else s.setUI(patch);
  return null;
}

function traceHas(mode: TraceMode, direction: TraceDirection): boolean {
  return mode === direction || mode === 'both';
}

function traceAfter(mode: TraceMode, direction: TraceDirection, on: boolean): TraceMode {
  if (direction === 'both') return on ? 'both' : 'off';
  const predecessors = direction === 'predecessors' ? on : traceHas(mode, 'predecessors');
  const successors = direction === 'successors' ? on : traceHas(mode, 'successors');
  if (predecessors && successors) return 'both';
  if (predecessors) return 'predecessors';
  return successors ? 'successors' : 'off';
}

function histogramResourceAfter(s: AppState, step: 'previous' | 'next'): string | undefined {
  const ids: (string | undefined)[] = [undefined, ...s.resources.map((r) => r.id)];
  const current = ids.findIndex((id) => id === s.view.histogramResourceId);
  const offset = step === 'next' ? 1 : -1;
  return ids[(current + offset + ids.length) % ids.length];
}

function grouped(s: AppState): boolean {
  return (s.view.group?.length ?? 0) > 0;
}

function outline(collapse: boolean): Command['run'] {
  return (params, ctx) => {
    const s = ctx.app.store.getState();
    const { ids, groupKey } = params as { ids?: string[]; groupKey?: string };
    if (groupKey !== undefined) {
      s.setCollapsedGroupKey(groupKey, collapse);
      return done(ctx, { groupKey, collapsed: collapse });
    }
    if (ids === undefined && grouped(s)) {
      if (collapse) s.collapseAllGroups();
      else s.expandAllGroups();
      return done(ctx, { groups: 'all', collapsed: collapse });
    }
    const target = ids ?? [...s.selectedTaskIds];
    if (collapse) s.collapseTasks(target);
    else s.expandTasks(target);
    return done(ctx, { ids: target.length > 0 ? target : 'all', collapsed: collapse });
  };
}

const OUTLINE_PARAMS = {
  type: 'object',
  properties: {
    ids: { type: 'array', items: { type: 'string', minLength: 1 }, description: 'Summary tasks; empty = all. Omitted: the selected tasks, or every group when the list is grouped.' },
    groupKey: { type: 'string', minLength: 1, description: 'One group band of a grouped list.' },
  },
  additionalProperties: false,
} as const;

function param<T>(params: CommandParams, key: string): T {
  return params[key] as T;
}

export const viewCommands: Command[] = [
  {
    id: 'view.zoom',
    keywords: ['fit', 'magnify', 'timeline', 'closer', 'wider'],
    description: 'Zoom the Gantt chart: one step in or out, back to the default, or so the whole project fits.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        to: { type: 'string', enum: [...ZOOM_TARGETS] },
        toStart: { type: 'boolean', description: 'With reset: also scroll back to the start of the chart and the top of the list.' },
      },
      required: ['to'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { to, toStart } = params as { to: ZoomTarget; toStart?: boolean };
      if (to === 'fit') s.requestFitToProject('explicit');
      else if (to === 'reset' && toStart) resetZoom(s);
      else if (to === 'reset') s.setZoom(DEFAULT_ZOOM);
      else s.setZoom(s.view.zoom + (to === 'in' ? ZOOM_STEP : -ZOOM_STEP));
      return done(ctx, { zoom: ctx.app.store.getState().view.zoom });
    },
  },
  {
    id: 'view.timeScale',
    keywords: ['days', 'weeks', 'months', 'years', 'timeline', 'timescale'],
    description: 'Set the time scale of the Gantt chart.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { scale: { type: 'string', enum: [...TIME_SCALES] } },
      required: ['scale'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      ctx.app.store.getState().setTimeScale((params as { scale: TimeScale }).scale);
      return done(ctx, { zoom: ctx.app.store.getState().view.zoom });
    },
  },
  {
    id: 'view.panel',
    keywords: ['sidebar', 'pane', 'toggle', 'properties', 'warnings', 'minimap'],
    description:
      'Show or hide a panel: the properties, warnings or schedule-shift panel at the side, the resource workspace ' +
      '(resources = its own window, resourcesDocked = at the side), the resource histogram, the column chooser of ' +
      'the table, the mini map, the list of AI activity or the debug terminal.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { panel: { type: 'string', enum: [...PANELS] }, open: ON_PARAM },
      required: ['panel'],
      additionalProperties: false,
    },
    active: (s, params) => panelVisible(s.ui, param<Panel>(params, 'panel')),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { panel, open } = params as { panel: Panel; open?: boolean };
      const next = open ?? !panelVisible(s.ui, panel);
      const patch = panelPatch(s.ui, panel, next);
      const refused = dialogPatchGuard(ctx, patch);
      if (refused) return refused;
      s.setUI(patch);
      rememberPanel(panel, next);
      return done(ctx, { panel, open: next });
    },
  },
  {
    id: 'view.overlay',
    keywords: ['slack', 'arrows', 'labels', 'today line', 'toggle', 'lines'],
    description:
      'Show or hide something drawn over the Gantt bars: the baseline bars, the progress line, the status date ' +
      'line, the resource colour accent, the float band, the relationship lines or the dates beside the bars.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { overlay: { type: 'string', enum: [...OVERLAYS] }, on: ON_PARAM },
      required: ['overlay'],
      additionalProperties: false,
    },
    active: (s, params) => overlayOn(s, param<Overlay>(params, 'overlay')),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { overlay, on } = params as { overlay: Overlay; on?: boolean };
      const next = on ?? !overlayOn(s, overlay);
      showOverlay(s, overlay, next);
      return done(ctx, { overlay, on: next });
    },
  },
  {
    id: 'view.mode',
    keywords: ['fullscreen', 'split screen', 'draw links', 'toggle'],
    description:
      'Switch a mode of the window on or off: presentation (full screen), a split Gantt chart, drawing ' +
      'relationships by dragging between bars, or splitting bars by clicking them.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { mode: { type: 'string', enum: [...MODES] }, on: ON_PARAM },
      required: ['mode'],
      additionalProperties: false,
    },
    enabled: (s, params) => param<Mode>(params, 'mode') !== 'splitTasks' || isGanttWorkspaceVisible(s.ui),
    active: (s, params) => modeOn(s, param<Mode>(params, 'mode')),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { mode, on } = params as { mode: Mode; on?: boolean };
      const next = on ?? !modeOn(s, mode);
      return setMode(ctx, mode, next) ?? done(ctx, { mode, on: next });
    },
  },
  {
    id: 'view.trace',
    keywords: ['upstream', 'downstream', 'driving path', 'follow', 'logic'],
    description: 'Highlight the chain of predecessors, successors or both of the selected task.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { direction: { type: 'string', enum: [...TRACE_DIRECTIONS] }, on: ON_PARAM },
      required: ['direction'],
      additionalProperties: false,
    },
    active: (s, params) => traceHas(s.ui.traceMode, param<TraceDirection>(params, 'direction')),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { direction, on } = params as { direction: TraceDirection; on?: boolean };
      const traceMode = traceAfter(s.ui.traceMode, direction, on ?? !traceHas(s.ui.traceMode, direction));
      s.setUI({ traceMode });
      return done(ctx, { traceMode });
    },
  },
  {
    id: 'view.sort',
    keywords: ['ascending', 'descending', 'column'],
    description: 'Sort the task list by one or more fields.',
    policy: 'look',
    needsApp: true,
    params: LEVELS_PARAMS,
    run: (params, ctx) => {
      const parsed = levels(ctx, params);
      if (!Array.isArray(parsed)) return parsed;
      ctx.app.store.getState().setSort(parsed);
      return done(ctx, { sort: parsed });
    },
  },
  {
    id: 'view.group',
    keywords: ['group by', 'categorize', 'bands', 'column'],
    description: 'Group the task list by one or more fields.',
    policy: 'look',
    needsApp: true,
    params: LEVELS_PARAMS,
    run: (params, ctx) => {
      const parsed = levels(ctx, params);
      if (!Array.isArray(parsed)) return parsed;
      ctx.app.store.getState().setGroup(parsed);
      return done(ctx, { group: parsed });
    },
  },
  {
    id: 'view.clearFilter',
    keywords: ['show all', 'unfilter', 'reset', 'hidden'],
    description: 'Show every task again: remove the filter of the task list.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    enabled: (s) => s.view.filter != null,
    run: (_params, ctx) => {
      ctx.app.store.getState().setFilter(null);
      return done(ctx);
    },
  },
  {
    id: 'view.collapse',
    keywords: ['fold', 'hide subtasks', 'outline', 'minimize'],
    description: 'Collapse summary tasks or group bands of the task list.',
    policy: 'look',
    needsApp: true,
    params: OUTLINE_PARAMS,
    run: outline(true),
  },
  {
    id: 'view.expand',
    keywords: ['unfold', 'show subtasks', 'outline'],
    description: 'Expand summary tasks or group bands of the task list.',
    policy: 'look',
    needsApp: true,
    params: OUTLINE_PARAMS,
    run: outline(false),
  },
  {
    id: 'view.histogramResource',
    keywords: ['workload', 'chart', 'person', 'load'],
    description: 'Choose whose load the resource histogram shows: a resource, all resources (null), or the previous or next one.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        resourceId: { type: ['string', 'null'], minLength: 1 },
        step: { type: 'string', enum: ['previous', 'next'] },
      },
      additionalProperties: false,
    },
    enabled: (s) => s.ui.showHistogram && s.resources.length > 0,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { resourceId, step } = params as { resourceId?: string | null; step?: 'previous' | 'next' };
      if ((resourceId === undefined) === (step === undefined)) return commandError(ctx, 'VALIDATION', 'Give either `resourceId` or `step`.');
      if (resourceId && !s.resources.some((r) => r.id === resourceId)) return commandError(ctx, 'NOT_FOUND', `Unknown resource '${resourceId}'.`);
      const next = step ? histogramResourceAfter(s, step) : resourceId ?? undefined;
      s.setHistogramResource(next);
      return done(ctx, { resourceId: next ?? null });
    },
  },
  {
    id: 'view.goToToday',
    keywords: ['now', 'current date', 'jump'],
    description: 'Scroll the Gantt chart to the status date, or to today when there is none.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      s.setScroll(computeScrollToDate(undefined, s), s.view.scrollY);
      return done(ctx);
    },
  },
  {
    id: 'view.tab',
    keywords: ['menu', 'toolbar', 'backstage'],
    description: 'Open a tab of the ribbon; `file` opens the file menu, at `section` when given.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        tab: { type: 'string', enum: [...RIBBON_TABS] },
        section: { type: 'string', enum: [...BACKSTAGE_SECTIONS] },
      },
      required: ['tab'],
      additionalProperties: false,
    },
    active: (s, params) => s.ui.activeRibbonTab === param<RibbonTab>(params, 'tab'),
    run: (params, ctx) => {
      const { tab, section } = params as { tab: RibbonTab; section?: BackstageSection };
      leaveBackstageGuarded(() => ctx.app.store.getState().setUI(section ? { activeRibbonTab: tab, backstageSection: section } : { activeRibbonTab: tab }));
      return done(ctx, { tab: ctx.app.store.getState().ui.activeRibbonTab });
    },
  },
  {
    id: 'view.compactRibbon',
    keywords: ['toolbar', 'small', 'minimal', 'dense'],
    description: 'Show the ribbon compact (one row of small buttons) or full.',
    policy: 'look',
    needsApp: true,
    params: { type: 'object', properties: { on: ON_PARAM }, additionalProperties: false },
    active: (s) => s.ui.ribbonCompact,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const on = (params as { on?: boolean }).on ?? !s.ui.ribbonCompact;
      s.setUI({ ribbonCompact: on });
      void saveRibbonCompact(on);
      return done(ctx, { on });
    },
  },
  {
    id: 'view.compareBaseline',
    keywords: ['second baseline', 'ghost bars', 'side by side', 'overlay'],
    description: 'Show or hide a baseline as an extra layer of bars beside the active one (two at most).',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { baselineId: { type: 'string', minLength: 1 }, on: ON_PARAM },
      required: ['baselineId'],
      additionalProperties: false,
    },
    active: (s, params) => s.comparedBaselineIds.includes(param<string>(params, 'baselineId')),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { baselineId, on } = params as { baselineId: string; on?: boolean };
      if (!s.baselines.some((b) => b.id === baselineId)) return commandError(ctx, 'NOT_FOUND', `Unknown baseline '${baselineId}'; see baseline.list.`);
      const shown = s.comparedBaselineIds.includes(baselineId);
      if ((on ?? !shown) !== shown) s.toggleComparedBaseline(baselineId);
      return done(ctx, { compared: ctx.app.store.getState().comparedBaselineIds.filter(Boolean) });
    },
  },
  {
    id: 'view.barColors',
    keywords: ['color', 'colour', 'palette', 'style', 'highlight'],
    description:
      'Colour the Gantt bars: by critical path, automatically, by WBS level or by the values of a field. ' +
      '`colors` sets the critical-path colours, `levelColors` the colour per WBS level; an empty one brings back the ' +
      'default colours.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['critical', 'auto', 'wbsLevel', 'category'] },
        field: { ...FIELD_REF, description: 'For category: the field whose values pick the colour.' },
        colors: {
          type: 'object',
          properties: {
            critical: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            nearCritical: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            normal: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          },
          additionalProperties: false,
        },
        levelColors: {
          type: 'array',
          items: {
            type: 'object',
            properties: { level: { type: 'integer', minimum: 1 }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
            required: ['level', 'color'],
            additionalProperties: false,
          },
        },
      },
      required: ['mode'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const raw = params as {
        mode: BarColorSelection['mode']; field?: FieldRefParam; colors?: CriticalBarColors;
        levelColors?: { level: number; color: string }[];
      };
      const current = ctx.app.store.getState().ui.barColorSelection;
      const extras = {
        colors: raw.colors === undefined ? current.colors : Object.keys(raw.colors).length > 0 ? raw.colors : undefined,
        levelColors: raw.levelColors === undefined ? current.levelColors
          : raw.levelColors.length > 0 ? Object.fromEntries(raw.levelColors.map((l) => [l.level, l.color])) : undefined,
      };
      let selection: BarColorSelection;
      if (raw.mode === 'category') {
        if (!raw.field) return commandError(ctx, 'VALIDATION', 'mode category needs `field`.');
        const field = fieldRef(raw.field);
        if (typeof field === 'string') return commandError(ctx, 'VALIDATION', `field: ${field}`);
        selection = { mode: 'category', field, ...extras };
      } else {
        selection = { mode: raw.mode, ...extras };
      }
      ctx.app.store.getState().setOverlays({ barColors: selection });
      return done(ctx, { barColors: selection });
    },
  },
];
