import type { BarColorSelection } from '@/types/barColor';
import type { FilterNode, Layout } from '@/types/view';

type GroupNode = Extract<FilterNode, { kind: 'group' }>;

export function filterParams(filter: GroupNode | null): Record<string, unknown> | null {
  if (!filter) return null;
  const { kind: _kind, ...root } = filter;
  return root;
}

function barColorsParams(selection: BarColorSelection): Record<string, unknown> {
  return {
    mode: selection.mode,
    ...(selection.mode === 'category' ? { field: selection.field } : {}),
    ...(selection.colors ? { colors: selection.colors } : {}),
    ...(selection.levelColors ? { levelColors: Object.entries(selection.levelColors).map(([level, color]) => ({ level: Number(level), color })) } : {}),
  };
}

export function layoutSettingsParams(layout: Omit<Layout, 'id' | 'name'>): Record<string, unknown> {
  const { columns, filter, group, sort, timeScale, showRelations, overlays } = layout;
  return {
    ...(columns !== undefined ? { columns } : {}),
    ...(filter !== undefined ? { filter: filterParams(filter && filter.kind === 'group' ? filter : null) } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(sort !== undefined ? { sort } : {}),
    ...(timeScale !== undefined ? { timeScale } : {}),
    ...(showRelations !== undefined ? { showRelations } : {}),
    ...(overlays !== undefined ? { overlays: { ...overlays, barColors: barColorsParams(overlays.barColors) } } : {}),
  };
}
