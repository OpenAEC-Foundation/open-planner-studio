import type { FieldRef } from '@/types/fieldRef';

export interface CriticalBarColors {
  critical?: string;
  nearCritical?: string;
  normal?: string;
}

export type BarColorSelection =
  (
  | { mode: 'critical' }
  | { mode: 'auto' }
  | { mode: 'wbsLevel' }
  | { mode: 'category'; field: FieldRef }
  ) & { colors?: CriticalBarColors; levelColors?: Record<number, string> };

export function changeBarColorMode(selection: BarColorSelection, next: BarColorSelection): BarColorSelection {
  return { ...next, colors: selection.colors, levelColors: selection.levelColors };
}

export const DEFAULT_CRITICAL_BAR_COLORS: Required<CriticalBarColors> = { critical: '#dc2626', nearCritical: '#f59e0b', normal: '#2563eb' };

export const TASK_TYPE_BAR_COLOR_FIELD: FieldRef = { src: 'builtin', key: 'taskType' };

export const DEFAULT_BAR_COLOR_SELECTION: BarColorSelection = { mode: 'critical' };
