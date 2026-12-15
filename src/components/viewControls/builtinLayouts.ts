import type { ImportLabelT } from '@/i18n/importLabels';
import { HIDE_COMPLETED_LAYOUT_ID, RESOURCE_DIAGRAM_LAYOUT_ID } from '@/engine/view/layoutPresets';
import type { Layout } from '@/types/view';

const BUILTIN_LAYOUT_DEFS = [
  {
    id: RESOURCE_DIAGRAM_LAYOUT_ID,
    nameKey: 'view.layout.builtinResourceDiagram',
    icon: 'users',
    group: [{ field: { src: 'resource' }, dir: 'asc' }],
    sort: [{ field: { src: 'builtin', key: 'start' }, dir: 'asc' }],
    showRelations: false,
  },
  {
    id: HIDE_COMPLETED_LAYOUT_ID,
    nameKey: 'view.layout.builtinHideCompleted',
    icon: 'filter',
    filter: {
      kind: 'group',
      op: 'AND',
      children: [{ kind: 'rule', field: { src: 'builtin', key: 'status' }, operator: 'neq', value: 'COMPLETED' }],
    },
  },
] as const satisfies readonly (Omit<Layout, 'name'> & { nameKey: string })[];

export function builtinLayouts(t: ImportLabelT): Layout[] {
  return BUILTIN_LAYOUT_DEFS.map(({ nameKey, ...layout }) => ({ ...layout, name: t(nameKey) }));
}
