export interface BarDateWords {
  range(start: string, finish: string): string;
  from(start: string): string;
  until(finish: string): string;
}

export const NEUTRAL_BAR_DATE_WORDS: BarDateWords = {
  range: (start, finish) => `${start} – ${finish}`,
  from: start => `${start} –`,
  until: finish => `– ${finish}`,
};

export const BAR_LABEL_SEPARATOR = '|';

export function barDateText(start: string, finish: string, words: BarDateWords = NEUTRAL_BAR_DATE_WORDS): string {
  if (start && finish) return start === finish ? start : words.range(start, finish);
  if (start) return words.from(start);
  if (finish) return words.until(finish);
  return '';
}

export interface BarLabelWidths {
  name: number;
  separator: number;
  dates: number;
}

export interface BarLabelSpacing {
  gap: number;
  inset: number;
}

export function barLabelWidth(widths: BarLabelWidths, gap: number): number {
  if (widths.name > 0 && widths.dates > 0) return widths.name + gap + widths.separator + gap + widths.dates;
  return widths.name + widths.dates;
}

export function fitsInsideBar(widths: BarLabelWidths, barWidth: number, spacing: BarLabelSpacing, indent = 0): boolean {
  return barLabelWidth(widths, spacing.gap) + 2 * spacing.inset + indent <= barWidth;
}

export interface BarLabelLayout {
  left: number;
  right: number;
  nameX: number | null;
  separatorX: number | null;
  datesX: number | null;
}

export function layoutInsideBar(
  widths: BarLabelWidths, barLeft: number, barRight: number, spacing: BarLabelSpacing, rtl = false, indent = 0,
): BarLabelLayout {
  const hasName = widths.name > 0;
  const hasDates = widths.dates > 0;
  const leftEdge = barLeft + spacing.inset + indent;
  const rightEdge = barRight - spacing.inset;
  const startEdge = rtl ? rightEdge : leftEdge;
  const endEdge = rtl ? leftEdge : rightEdge;
  const nameX = hasName ? (rtl ? startEdge - widths.name : startEdge) : null;
  const datesX = hasDates ? (rtl ? endEdge : endEdge - widths.dates) : null;
  const separatorX = hasName && hasDates && datesX !== null
    ? (rtl ? datesX + widths.dates + spacing.gap : datesX - spacing.gap - widths.separator)
    : null;
  return { left: barLeft + spacing.inset, right: barRight - spacing.inset, nameX, separatorX, datesX };
}

export function layoutAfterBar(widths: BarLabelWidths, x: number, gap: number, rtl = false): BarLabelLayout {
  const hasName = widths.name > 0;
  const hasDates = widths.dates > 0;
  const both = hasName && hasDates;
  const first = rtl ? widths.dates : widths.name;
  const separatorX = both ? x + first + gap : null;
  const secondX = both ? x + first + gap + widths.separator + gap : x;
  const nameX = hasName ? (rtl && both ? secondX : x) : null;
  const datesX = hasDates ? (!rtl && both ? secondX : x) : null;
  return { left: x, right: x + barLabelWidth(widths, gap), nameX, separatorX, datesX };
}
