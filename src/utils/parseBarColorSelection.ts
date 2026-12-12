import type { BarColorSelection, CriticalBarColors } from '@/types/barColor';
import type { BuiltinFieldKey, FieldRef } from '@/types/view';

function parseFieldRef(raw: unknown): FieldRef | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const field = raw as Record<string, unknown>;
  switch (field.src) {
    case 'builtin':
      return typeof field.key === 'string' && field.key.length > 0
        ? { src: 'builtin', key: field.key as BuiltinFieldKey }
        : undefined;
    case 'activityCode':
      return typeof field.typeId === 'string' && field.typeId.length > 0
        ? { src: 'activityCode', typeId: field.typeId }
        : undefined;
    case 'customField':
      return typeof field.defId === 'string' && field.defId.length > 0
        ? { src: 'customField', defId: field.defId }
        : undefined;
    case 'resource':
    case 'resourceType':
      return { src: field.src };
    default:
      return undefined;
  }
}

export function parseBarColorSelection(raw: unknown): BarColorSelection | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const selection = raw as Record<string, unknown>;
  let colors: CriticalBarColors | undefined;
  if (selection.colors !== undefined) {
    const rawColors = selection.colors;
    if (!rawColors || typeof rawColors !== 'object' || Array.isArray(rawColors)) return undefined;
    const c = rawColors as Record<string, unknown>;
    if (!['critical', 'nearCritical', 'normal'].every(key => c[key] === undefined || (typeof c[key] === 'string' && /^#[0-9a-f]{6}$/i.test(c[key] as string)))) return undefined;
    colors = Object.fromEntries(Object.entries(c).filter(([key, value]) => ['critical', 'nearCritical', 'normal'].includes(key) && value !== undefined));
  }
  const extra: Pick<BarColorSelection, 'colors' | 'levelColors'> = colors ? { colors } : {};
  if (selection.levelColors !== undefined) {
    const levels = selection.levelColors;
    if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return undefined;
    if (!Object.entries(levels).every(([key, value]) => /^[1-9]\d*$/.test(key) && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))) return undefined;
    extra.levelColors = levels as Record<number, string>;
  }
  if (selection.mode === 'critical' || selection.mode === 'auto' || selection.mode === 'wbsLevel') return { mode: selection.mode, ...extra };
  if (selection.mode !== 'category') return undefined;
  const field = parseFieldRef(selection.field);
  return field ? { mode: 'category', field, ...extra } : undefined;
}
