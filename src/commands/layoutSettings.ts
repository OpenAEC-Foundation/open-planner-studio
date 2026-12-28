import type { FilterNode, FilterOperator, GroupLevel, Layout, LayoutOverlays } from '@/types/view';
import type { BarColorSelection } from '@/types/barColor';
import type { TimeScale } from '@/types/display';
import { normalizeTaskGridColumnPreferences } from '@/engine/taskGrid/preferences';
import { FIELD_REF, fieldRef, LEVELS_PARAMS, TIME_SCALES, type FieldRefParam } from './view';

const FILTER_OPERATORS: readonly FilterOperator[] = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'between', 'isEmpty', 'in'];
const NESTED_GROUPS = 3;
const COLOR = '^#[0-9a-fA-F]{6}$';

const RULE_PROPERTIES = {
  field: FIELD_REF,
  operator: { type: 'string', enum: [...FILTER_OPERATORS] },
  value: { type: ['string', 'number', 'boolean', 'array'], items: { type: 'string' }, description: 'A list only for `in`.' },
  value2: { type: ['string', 'number'], description: 'The upper bound for `between`; leave out a bound for an open range.' },
};

function filterSchema(depth: number): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: depth > 1 ? ['group', 'rule'] : ['rule'] },
      op: { type: 'string', enum: ['AND', 'OR'] },
      children: depth > 1 ? { type: 'array', items: filterSchema(depth - 1) } : { type: 'array', maxItems: 0, examples: [[]] },
      ...RULE_PROPERTIES,
    },
    required: ['kind'],
    additionalProperties: false,
  };
}

export const FILTER_SCHEMA = {
  type: ['object', 'null'],
  description:
    'The root group: `op` AND or OR over `children`, each a rule (`kind: "rule"`, `field`, `operator`, `value`, ' +
    `\`value2\`) or a nested group (\`kind: "group"\`, up to ${NESTED_GROUPS} inside each other); \`maxWbsLevel\` hides deeper WBS levels. ` +
    'null or a root without children and maxWbsLevel shows every task.',
  properties: {
    op: { type: 'string', enum: ['AND', 'OR'] },
    children: { type: 'array', items: filterSchema(NESTED_GROUPS + 1) },
    maxWbsLevel: { type: 'integer', minimum: 1 },
  },
  required: ['op', 'children'],
  additionalProperties: false,
};

interface RawNode { kind?: 'group' | 'rule'; op?: 'AND' | 'OR'; children?: RawNode[]; field?: FieldRefParam; operator?: FilterOperator; value?: FilterValue; value2?: string | number; maxWbsLevel?: number }
type FilterValue = string | number | boolean | string[];

function nodeFrom(raw: RawNode, at: string): FilterNode | string {
  if (raw.kind === 'group') {
    if (!raw.op) return `${at}: a group needs \`op\``;
    const children: FilterNode[] = [];
    for (const [index, child] of (raw.children ?? []).entries()) {
      const node = nodeFrom(child, `${at}.children[${index}]`);
      if (typeof node === 'string') return node;
      children.push(node);
    }
    return { kind: 'group', op: raw.op, children };
  }
  if (!raw.field || !raw.operator) return `${at}: a rule needs \`field\` and \`operator\``;
  const field = fieldRef(raw.field);
  if (typeof field === 'string') return `${at}.field: ${field}`;
  if (Array.isArray(raw.value) !== (raw.operator === 'in') && raw.value !== undefined) return `${at}: \`value\` is a list for \`in\` only`;
  const range = raw.operator === 'between' || (field.src === 'builtin' && field.key === 'activeDuring');
  const value = range && raw.value === '' ? undefined : raw.value;
  const value2 = range && raw.value2 === '' ? undefined : raw.value2;
  if (range && value === undefined && value2 === undefined) return `${at}: a range needs \`value\`, \`value2\` or both`;
  return {
    kind: 'rule', field, operator: raw.operator,
    ...(value !== undefined ? { value } : {}),
    ...(value2 !== undefined ? { value2 } : {}),
  };
}

export function filterFrom(raw: RawNode | null): FilterNode | null | string {
  if (raw === null) return null;
  const root = nodeFrom({ ...raw, kind: 'group' }, 'filter');
  if (typeof root === 'string' || root.kind !== 'group') return root;
  const withLevel = raw.maxWbsLevel ? { ...root, maxWbsLevel: raw.maxWbsLevel } : root;
  return withLevel.children.length > 0 || withLevel.maxWbsLevel ? withLevel : null;
}

const BAR_COLORS_SCHEMA = {
  type: 'object',
  properties: {
    mode: { type: 'string', enum: ['critical', 'auto', 'wbsLevel', 'category'] },
    field: { ...FIELD_REF, description: 'For category: the field whose values pick the colour.' },
    colors: {
      type: 'object',
      properties: { critical: { type: 'string', pattern: COLOR }, nearCritical: { type: 'string', pattern: COLOR }, normal: { type: 'string', pattern: COLOR } },
      additionalProperties: false,
    },
    levelColors: {
      type: 'array',
      items: {
        type: 'object',
        properties: { level: { type: 'integer', minimum: 1 }, color: { type: 'string', pattern: COLOR } },
        required: ['level', 'color'],
        additionalProperties: false,
      },
    },
  },
  required: ['mode'],
  additionalProperties: false,
};

const LEVEL_LIST = LEVELS_PARAMS.properties.levels;

export const LAYOUT_SETTINGS_SCHEMA = {
  columns: {
    type: 'array',
    description: 'The columns of the task list, in order; `id` as column.list shows them.',
    items: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1 }, width: { type: 'number' }, pinned: { type: 'boolean' }, manualWidth: { type: 'boolean' } },
      required: ['id', 'width', 'pinned'],
      additionalProperties: false,
    },
  },
  filter: FILTER_SCHEMA,
  group: { ...LEVEL_LIST, description: 'Grouping levels, as view.group takes them.' },
  sort: { ...LEVEL_LIST, description: 'Sorting levels, as view.sort takes them.' },
  timeScale: { type: 'string', enum: [...TIME_SCALES] },
  showRelations: { type: 'boolean' },
  overlays: {
    type: 'object',
    properties: {
      baseline: { type: 'boolean' }, progressLine: { type: 'boolean' }, statusDateLine: { type: 'boolean' },
      resourceAccent: { type: 'boolean' }, floatBand: { type: 'boolean' }, barColors: BAR_COLORS_SCHEMA,
    },
    required: ['baseline', 'progressLine', 'statusDateLine', 'resourceAccent', 'floatBand', 'barColors'],
    additionalProperties: false,
  },
} as const;

type RawLevel = { field: FieldRefParam; dir: 'asc' | 'desc' };
interface RawBarColors { mode: BarColorSelection['mode']; field?: FieldRefParam; colors?: BarColorSelection['colors']; levelColors?: { level: number; color: string }[] }
interface RawOverlays extends Omit<LayoutOverlays, 'barColors'> { barColors: RawBarColors }
export interface RawLayoutSettings {
  columns?: unknown[]; filter?: RawNode | null; group?: RawLevel[]; sort?: RawLevel[];
  timeScale?: TimeScale; showRelations?: boolean; overlays?: RawOverlays;
}

function levelsFrom(raw: RawLevel[], key: string): GroupLevel[] | string {
  const out: GroupLevel[] = [];
  for (const [index, level] of raw.entries()) {
    const field = fieldRef(level.field);
    if (typeof field === 'string') return `${key}[${index}]: ${field}`;
    out.push({ field, dir: level.dir });
  }
  return out;
}

function barColorsFrom(raw: RawBarColors): BarColorSelection | string {
  const extras = {
    ...(raw.colors && Object.keys(raw.colors).length > 0 ? { colors: raw.colors } : {}),
    ...(raw.levelColors && raw.levelColors.length > 0 ? { levelColors: Object.fromEntries(raw.levelColors.map((l) => [l.level, l.color])) } : {}),
  };
  if (raw.mode !== 'category') return { mode: raw.mode, ...extras };
  if (!raw.field) return 'overlays.barColors: mode category needs `field`';
  const field = fieldRef(raw.field);
  return typeof field === 'string' ? `overlays.barColors.field: ${field}` : { mode: 'category', field, ...extras };
}

export function layoutSettingsFrom(raw: RawLayoutSettings): Omit<Layout, 'id' | 'name'> | string {
  const out: Omit<Layout, 'id' | 'name'> = {};
  if (raw.columns !== undefined) {
    const columns = normalizeTaskGridColumnPreferences(raw.columns);
    if (!columns) return '`columns`: each column needs a valid `id`, a `width` and `pinned`';
    out.columns = columns;
  }
  if (raw.filter !== undefined) {
    const filter = filterFrom(raw.filter);
    if (typeof filter === 'string') return filter;
    out.filter = filter;
  }
  for (const key of ['group', 'sort'] as const) {
    const levels = raw[key];
    if (levels === undefined) continue;
    const parsed = levelsFrom(levels, key);
    if (typeof parsed === 'string') return parsed;
    out[key] = parsed;
  }
  if (raw.timeScale !== undefined) out.timeScale = raw.timeScale;
  if (raw.showRelations !== undefined) out.showRelations = raw.showRelations;
  if (raw.overlays !== undefined) {
    const barColors = barColorsFrom(raw.overlays.barColors);
    if (typeof barColors === 'string') return barColors;
    out.overlays = { ...raw.overlays, barColors };
  }
  return out;
}
