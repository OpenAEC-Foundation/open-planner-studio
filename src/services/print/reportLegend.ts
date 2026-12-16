import { paintProgressBarPiece } from '@/engine/renderer/barPaint';
import { ensureCustomBarVisible } from '@/engine/renderer/resourcePalette';
import { PRINT_PALETTE as COLORS } from '@/engine/renderer/themePalette';
import { ellipsize } from '@/engine/renderer/textFit';
import { effectiveBarColorSelection, visibleBarColorCategories, type BarColorContext } from '@/engine/view/barColorCategories';
import type { BaselineSlot } from '@/engine/renderer/baselineStrip';
import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import type { Draw2D } from '@/services/pdf/draw2d';
import type { Task } from '@/types/task';
import type { LegendGroup } from '@/utils/reportZones';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { barCategoryDisplayColor, visibleWbsLevelColors, type BarPalette } from './barColors';
import type { PrintOptions } from './printPreview';
import type { BandMetrics } from './reportBands';

export const printBaselineColor = (slot: BaselineSlot): string => (
  slot === 0 ? COLORS.baseline : slot === 1 ? COLORS.baselineCompare1 : COLORS.baselineCompare2
);

export type LegendSymbol = 'bar' | 'outline' | 'more' | 'milestone' | 'summary' | 'completion' | 'float' | 'baseline' | 'relations' | 'day' | 'status';
export interface LegendEntry {
  group: LegendGroup;
  label: string;
  symbol: LegendSymbol;
  color: string;
}

export function reportLegend(
  options: PrintOptions, tasks: Task[], palette: BarPalette, context: BarColorContext,
  visible: { weekend: boolean; holiday: boolean; status: boolean; relations: boolean },
): LegendEntry[] {
  const lg = options.labels?.legend;
  const items: LegendEntry[] = [];
  const add = (group: LegendGroup, label: string, symbol: LegendSymbol, color: string) => {
    items.push({ group, label, symbol, color });
  };
  const selection = effectiveBarColorSelection(options.barColorSelection ?? { mode: 'critical' }, context).effective;
  if (selection.mode === 'critical') {
    const color = (key: 'normal' | 'critical' | 'nearCritical') => {
      const custom = selection.colors?.[key];
      return custom ? ensureCustomBarVisible(custom, false) : palette[key];
    };
    if (options.showCritical) add('critical', lg?.criticalPath ?? 'Kritiek pad', 'bar', color('critical'));
    add('bars', lg?.normal ?? 'Normaal', 'bar', color('normal'));
    if (tasks.some(t => !t.time.isCritical && t.time.isNearCritical)) {
      add('critical', lg?.nearCritical ?? 'Bijna-kritiek', 'bar', color('nearCritical'));
    }
  } else {
    if (selection.mode === 'category' || selection.mode === 'wbsLevel') {
      const categories = selection.mode === 'category'
        ? visibleBarColorCategories(tasks, selection.field, context)
          .map(value => ({ label: value.label, color: barCategoryDisplayColor(value, palette) }))
        : visibleWbsLevelColors(tasks, selection, context, options.barColorsLegendLabels?.wbsLevel);
      const cap = selection.mode === 'category' ? 8 : categories.length;
      for (const category of categories.slice(0, cap)) add('bars', category.label, 'bar', category.color);
      const more = options.barColorsLegendLabels?.categoriesMore;
      if (categories.length > cap && more) add('bars', more(categories.length - cap), 'more', COLORS.textSecondary);
    }
    add('critical', options.barColorsLegendLabels?.criticalOutline ?? 'Kritiek pad', 'outline', palette.critical);
  }
  if (selection.mode !== 'wbsLevel' && tasks.some(t => isZeroDurationMilestone(t))) add('milestone', lg?.milestone ?? 'Mijlpaal', 'milestone', palette.milestone);
  if (selection.mode !== 'wbsLevel' && tasks.some(t => isSummaryTask(t))) add('summary', lg?.summary ?? 'Samenvatting', 'summary', COLORS.summary);
  if (visible.weekend) add('weekend', lg?.weekend ?? 'Weekend', 'day', COLORS.gridWeekend);
  if (visible.holiday) add('holiday', lg?.holiday ?? 'Feestdag', 'day', COLORS.gridHoliday);
  if (visible.status) add('status', lg?.status ?? (options.statusLine === 'progress' ? 'Voortgangslijn' : 'Statuslijn'), 'status', COLORS.today);
  if (options.showCompletion && tasks.some(t => t.time.completion > 0)) add('completion', lg?.completion ?? 'Voltooid', 'completion', palette.normal);
  if (options.showFloat) add('float', lg?.float ?? 'Speling', 'float', COLORS.float + '40');
  if (options.showBaselineOverlay) {
    const layers = [
      ...(options.baselineOverlay ? [{ slot: 0 as const, overlay: options.baselineOverlay }] : []),
      ...(options.baselineComparisons ?? []),
    ].filter(layer => tasks.some(task => layer.overlay.has(task.id)));
    for (const { slot } of layers) {
      const name = layers.length === 1 && slot === 0 ? undefined : options.baselineNames?.[slot];
      add('baseline', name ?? lg?.baseline ?? 'Baseline', 'baseline', printBaselineColor(slot));
    }
  }
  if (visible.relations && options.drivingSequenceIds) add('relations', lg?.relationStyle ?? 'Bepalend / niet-bepalend', 'relations', COLORS.dependency);
  return items;
}

function swatch(d: Draw2D, m: BandMetrics, item: LegendEntry, x: number, y: number) {
  const s = m.s;
  const w = s(16);
  d.fillStyle = d.strokeStyle = item.color;
  d.lineWidth = s(1);
  switch (item.symbol) {
    case 'bar':
    case 'outline':
      d.roundRect(x, y - s(4), w, s(8), s(2));
      if (item.symbol === 'bar') d.fill();
      else d.stroke();
      break;
    case 'milestone':
      d.beginPath();
      d.moveTo(x + w / 2, y - s(5));
      d.lineTo(x + w / 2 + s(5), y);
      d.lineTo(x + w / 2, y + s(5));
      d.lineTo(x + w / 2 - s(5), y);
      d.closePath();
      d.fill();
      break;
    case 'summary':
      d.beginPath();
      d.moveTo(x, y + s(4));
      d.lineTo(x, y - s(3));
      d.lineTo(x + w, y - s(3));
      d.lineTo(x + w, y + s(4));
      d.lineTo(x + w - s(4), y);
      d.lineTo(x + s(4), y);
      d.closePath();
      d.fill();
      break;
    case 'completion':
      paintProgressBarPiece(d, x, x + w, y - s(4), s(8), s(2), item.color, x + w / 2, false);
      break;
    case 'float':
      d.fillRect(x, y - s(4), w, s(8));
      break;
    case 'day':
      d.fillRect(x, y - s(5), w, s(10));
      d.strokeStyle = COLORS.border;
      d.strokeRect(x, y - s(5), w, s(10));
      break;
    case 'status':
      d.lineWidth = s(1.5);
      d.setLineDash([s(3), s(2)]);
      d.beginPath();
      d.moveTo(x + w / 2, y - s(6));
      d.lineTo(x + w / 2, y + s(6));
      d.stroke();
      d.setLineDash([]);
      break;
    case 'baseline':
      d.roundRect(x, y - s(2), w, s(4), s(2));
      d.fill();
      break;
    case 'relations':
      for (const dashed of [false, true]) {
        d.setLineDash(dashed ? [s(4), s(3)] : []);
        d.beginPath();
        d.moveTo(x, y + s(dashed ? 3 : -3));
        d.lineTo(x + w, y + s(dashed ? 3 : -3));
        d.stroke();
      }
      d.setLineDash([]);
      break;
    case 'more': break;
  }
}

const MAX_LABEL_WIDTH = 140;

export function legendRows(entries: LegendEntry[], options: PrintOptions, width: number, m: BandMetrics) {
  const rows: LegendEntry[][] = [];
  if (!options.showLegend) return rows;
  let used = 0;
  for (const entry of entries) {
    if (options.legendGroups && !options.legendGroups.includes(entry.group)) continue;
    const space = m.s(36 + Math.min(MAX_LABEL_WIDTH, entry.label.length * 5));
    if (!rows.length || used + space > width - m.s(20)) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(entry);
    used += space;
  }
  return rows;
}

export const LEGEND_ROW_HEIGHT = 18;

export function drawLegend(d: Draw2D, m: BandMetrics, rows: LegendEntry[][], top: number, width: number) {
  if (!rows.length) return;
  d.fillStyle = COLORS.bg;
  d.fillRect(0, top, width, m.s(LEGEND_ROW_HEIGHT * rows.length));
  d.font = m.font(8);
  d.textAlign = 'left';
  d.textBaseline = 'middle';
  for (const [i, row] of rows.entries()) {
    const y = top + m.s(LEGEND_ROW_HEIGHT * (i + 0.5));
    const sizes = row.map(item => item.symbol === 'more' ? 0 : m.s(20));
    const available = width - m.s(20) - sizes.reduce((a, b) => a + b, 0);
    const widths = row.map(item => Math.min(d.measureText(item.label).width, m.s(MAX_LABEL_WIDTH)));
    const total = widths.reduce((a, b) => a + b, 0);
    const gap = Math.max(m.s(6), Math.min(m.s(16), (available - total) / Math.max(1, row.length - 1)));
    const space = available - gap * (row.length - 1);
    const ratio = total ? Math.max(0, Math.min(1, space / total)) : 1;
    let x = m.s(10) + Math.max(0, space - total) / 2;
    for (const [j, item] of row.entries()) {
      swatch(d, m, item, x, y);
      const room = widths[j] * ratio;
      d.fillStyle = COLORS.textSecondary;
      const label = ellipsize(d, item.label, room);
      if (label) d.fillText(label, x + sizes[j], y);
      x += sizes[j] + room + gap;
    }
  }
  d.textBaseline = 'alphabetic';
}
