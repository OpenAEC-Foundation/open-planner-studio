import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { DateNotation, TimeNotation } from '@/types/view';
import { displayDate } from '@/utils/displayDate';
import { displayIsoTime, formatClock } from '@/utils/displayTime';
import { dayOf } from '@/utils/dateUtils';
import { taskDateLabel } from '@/utils/taskDateLabel';
import { shownFinish, shownStart } from '@/utils/taskDates';
import { barLabelColor, doneBarTones } from './themePalette';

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

export interface CalendarMoment {
  day: string;
  time: string;
  minutes: number;
}

export interface BarMoment {
  day: string;
  time: string;
  clock: CalendarMoment | null;
  dayEdge: CalendarMoment | null;
  movedFrom: CalendarMoment | null;
}

export const NO_BAR_MOMENT: BarMoment = { day: '', time: '', clock: null, dayEdge: null, movedFrom: null };

const YMD = /^(\d{4})-(\d{2})-(\d{2})/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MINUTE = /T(\d{2}):(\d{2})/;
const MINUTES_PER_DAY = 1440;

function minutesIntoDay(raw: string, day: string): number | null {
  const at = YMD.exec(raw);
  const on = YMD.exec(day);
  const hm = HOUR_MINUTE.exec(raw);
  if (!at || !on || !hm) return null;
  const days = (Date.UTC(+at[1], +at[2] - 1, +at[3]) - Date.UTC(+on[1], +on[2] - 1, +on[3])) / 86_400_000;
  const minutes = days * MINUTES_PER_DAY + Number(hm[1]) * 60 + Number(hm[2]);
  return minutes >= 0 && minutes <= MINUTES_PER_DAY ? minutes : null;
}

function nextDay(day: string): string {
  const at = YMD.exec(day);
  if (!at) return day;
  return new Date(Date.UTC(+at[1], +at[2] - 1, +at[3] + 1)).toISOString().slice(0, 10);
}

function momentOnDay(day: string, minutes: number, notation: DateNotation, clock: TimeNotation): CalendarMoment {
  if (minutes === MINUTES_PER_DAY && clock === '12h') {
    return { day: displayDate(nextDay(day), notation), time: formatClock(0, clock), minutes: 0 };
  }
  return { day: displayDate(day, notation), time: formatClock(minutes, clock, { endOfDay: true }), minutes };
}

function minutesOf(raw: string): number | null {
  const hm = HOUR_MINUTE.exec(raw);
  return hm ? Number(hm[1]) * 60 + Number(hm[2]) : null;
}

export function barMoment(
  label: string, raw: string, notation: DateNotation, clock: TimeNotation, side: 'start' | 'end',
): BarMoment {
  if (!label) return NO_BAR_MOMENT;
  const day = dayOf(label);
  const minutes = minutesIntoDay(raw, day);
  const rawMinutes = minutesOf(raw);
  return {
    day: displayDate(label, notation),
    time: displayIsoTime(label, clock),
    clock: minutes === null ? null : momentOnDay(day, minutes, notation, clock),
    dayEdge: DATE_ONLY.test(raw) ? momentOnDay(day, side === 'start' ? 0 : MINUTES_PER_DAY, notation, clock) : null,
    movedFrom: minutes === null && rawMinutes !== null
      ? { day: displayDate(dayOf(raw), notation), time: formatClock(rawMinutes, clock), minutes: rawMinutes }
      : null,
  };
}

function shownMoment(moment: BarMoment): string {
  return moment.time ? `${moment.day} ${moment.time}` : moment.day;
}

function calendarMoment(moment: BarMoment): CalendarMoment | null {
  return moment.movedFrom ?? moment.clock;
}

function calendarRange(start: CalendarMoment, finish: CalendarMoment, words: BarDateWords): string {
  const from = `${start.day} ${start.time}`;
  if (start.day !== finish.day) return words.range(from, `${finish.day} ${finish.time}`);
  return start.minutes === finish.minutes ? from : words.range(from, finish.time);
}

export function barDateText(start: BarMoment, finish: BarMoment, words: BarDateWords = NEUTRAL_BAR_DATE_WORDS): string {
  if (start.day && finish.day) {
    if (!start.time && !finish.time) return start.day !== finish.day ? words.range(start.day, finish.day) : start.day;
    const from = calendarMoment(start);
    const to = calendarMoment(finish);
    if ((start.movedFrom || finish.movedFrom) && from && to) return calendarRange(from, to, words);
    if (start.day !== finish.day) return words.range(shownMoment(start), shownMoment(finish));
    const sameDayFrom = from ?? start.dayEdge;
    const sameDayTo = to ?? finish.dayEdge;
    if (!sameDayFrom || !sameDayTo) return shownMoment(start.time ? start : finish);
    return calendarRange(sameDayFrom, sameDayTo, words);
  }
  if (start.day) return words.from(shownMoment(start));
  if (finish.day) return words.until(shownMoment(finish));
  return '';
}

export interface BarDateFormat {
  calendar: WorkCalendar;
  dateNotation: DateNotation;
  timeNotation: TimeNotation;
  words?: BarDateWords;
}

export function taskBarDateText(task: Task, format: BarDateFormat, milestone = false): string {
  const moment = (raw: string, side: 'start' | 'end'): BarMoment => raw
    ? barMoment(taskDateLabel(task, raw, side, format.calendar), raw, format.dateNotation, format.timeNotation, side)
    : NO_BAR_MOMENT;
  const start = moment(shownStart(task), 'start');
  const finish = moment(shownFinish(task), 'end');
  if (milestone) return shownMoment(finish.day ? finish : start);
  return barDateText(start, finish, format.words);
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

export interface PaintedBarPiece {
  from: number;
  to: number;
  base: string;
}

export interface LabelRegion {
  from: number;
  to: number;
  color: string;
}

export function labelRegions(painted: readonly PaintedBarPiece[], progressX: number, dark: boolean): LabelRegion[] {
  const regions: LabelRegion[] = [];
  for (const piece of painted) {
    const doneTo = Math.max(piece.from, Math.min(piece.to, progressX));
    if (doneTo > piece.from) regions.push({ from: piece.from, to: doneTo, color: doneBarTones(piece.base, dark).text });
    if (piece.to > doneTo) regions.push({ from: doneTo, to: piece.to, color: barLabelColor(piece.base) });
  }
  return regions;
}

export type BarLabelPiece = 'name' | 'separator' | 'dates';

export interface PlacedLabelPiece {
  piece: BarLabelPiece;
  x: number;
  regions: LabelRegion[];
}

export interface LabelArea {
  left: number;
  right: number;
}

export interface InsidePlacement {
  rtl?: boolean;
  indent?: number;
  viewport: LabelArea;
  clip: boolean;
  minWidth?: number;
}

export interface InsideBarLabel {
  left: number;
  right: number;
  pieces: PlacedLabelPiece[];
}

const REGION_SEAM = 0.5;

function regionsUnder(from: number, to: number, regions: readonly LabelRegion[]): LabelRegion[] | null {
  const hits = regions.filter(r => r.to > from && r.from < to).sort((a, b) => a.from - b.from);
  const under: LabelRegion[] = [];
  let reach = from;
  for (const region of hits) {
    if (region.from > reach + REGION_SEAM) return null;
    if (region.to <= reach) continue;
    under.push({ from: Math.max(region.from, from), to: Math.min(region.to, to), color: region.color });
    reach = region.to;
    if (reach >= to) break;
  }
  return reach >= to - REGION_SEAM ? under : null;
}

function visiblePaintedRuns(
  barLeft: number, barRight: number, regions: readonly LabelRegion[], viewport: InsidePlacement['viewport'],
): { from: number; to: number }[] {
  const from = Math.max(barLeft, viewport.left);
  const to = Math.min(barRight, viewport.right);
  const runs: { from: number; to: number }[] = [];
  for (const region of [...regions].sort((a, b) => a.from - b.from)) {
    const left = Math.max(region.from, from);
    const right = Math.min(region.to, to);
    if (right <= left) continue;
    const last = runs[runs.length - 1];
    if (last && left <= last.to + REGION_SEAM) last.to = Math.max(last.to, right);
    else runs.push({ from: left, to: right });
  }
  return runs;
}

function placeBetween(
  widths: BarLabelWidths, left: number, right: number, regions: readonly LabelRegion[],
  spacing: BarLabelSpacing, placement: InsidePlacement,
): InsideBarLabel | null {
  const indent = placement.indent ?? 0;
  if (right - left <= (placement.minWidth ?? 0) || !fitsInsideBar(widths, right - left, spacing, indent)) return null;
  const layout = layoutInsideBar(widths, left, right, spacing, placement.rtl === true, indent);
  const spans: [BarLabelPiece, number | null, number][] = [
    ['name', layout.nameX, widths.name],
    ['separator', layout.separatorX, widths.separator],
    ['dates', layout.datesX, widths.dates],
  ];
  const pieces: PlacedLabelPiece[] = [];
  for (const [piece, x, width] of spans) {
    if (x === null || width <= 0) continue;
    const under = regionsUnder(x, x + width, regions);
    if (!under || under.length === 0) return null;
    if (!placement.clip && under.some(region => region.color !== under[0].color)) return null;
    pieces.push({ piece, x, regions: under });
  }
  return pieces.length > 0 ? { left, right, pieces } : null;
}

export function placeInsideBar(
  widths: BarLabelWidths, barLeft: number, barRight: number, regions: readonly LabelRegion[],
  spacing: BarLabelSpacing, placement: InsidePlacement,
): InsideBarLabel | null {
  const runs = visiblePaintedRuns(barLeft, barRight, regions, placement.viewport);
  if (runs.length === 0) return null;
  return placeBetween(widths, runs[0].from, runs[runs.length - 1].to, regions, spacing, placement);
}

export function placeNameInsideBar(
  nameWidth: number, barLeft: number, barRight: number, regions: readonly LabelRegion[],
  spacing: BarLabelSpacing, placement: InsidePlacement,
): InsideBarLabel | null {
  const runs = visiblePaintedRuns(barLeft, barRight, regions, placement.viewport);
  const widths = { name: nameWidth, separator: 0, dates: 0 };
  for (const run of placement.rtl === true ? runs.reverse() : runs) {
    const placed = placeBetween(widths, run.from, run.to, regions, spacing, placement);
    if (placed) return placed;
  }
  return null;
}

export interface BarLabelSite {
  widths: BarLabelWidths;
  spacing: BarLabelSpacing;
  areas: readonly LabelArea[];
  afterX: number;
  afterMargin: number;
  rtl?: boolean;
  inside?: {
    barLeft: number;
    barRight: number;
    regions: readonly LabelRegion[];
    clip: boolean;
    indent?: number;
    minWidth?: number;
  };
}

export const TASK_NAME_MAX = 260;
export const MILESTONE_NAME_MAX = 200;

function areaAt(areas: readonly LabelArea[], x: number): LabelArea | undefined {
  return areas.find(a => x >= a.left && x < a.right);
}

export interface NameAfterBarSite {
  areas: readonly LabelArea[];
  afterX: number;
  afterMargin: number;
  cap: number;
}

export function nameRoomAfterBar(site: NameAfterBarSite): number {
  const area = areaAt(site.areas, site.afterX);
  return area ? Math.max(0, Math.min(site.cap, area.right - site.afterMargin - site.afterX)) : 0;
}

export type PlacedBarLabel = { inside: InsideBarLabel; after?: never } | { after: BarLabelLayout; inside?: never };

export function placeBarLabel(site: BarLabelSite): PlacedBarLabel | null {
  const rtl = site.rtl === true;
  if (site.inside) {
    const { barLeft, barRight, regions, ...placement } = site.inside;
    for (const viewport of rtl ? [...site.areas].reverse() : site.areas) {
      const label = placeInsideBar(site.widths, barLeft, barRight, regions, site.spacing, { ...placement, rtl, viewport });
      if (label) return { inside: label };
    }
  }
  if (site.widths.dates <= 0) return null;
  const area = areaAt(site.areas, site.afterX);
  if (!area || site.afterX + barLabelWidth(site.widths, site.spacing.gap) > area.right - site.afterMargin) return null;
  return { after: layoutAfterBar(site.widths, site.afterX, site.spacing.gap, rtl) };
}
