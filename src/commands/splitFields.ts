import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { durationMinutesOf, taskDurationUnit } from '@/engine/scheduler/duration';
import { isSummaryTask } from '@/engine/scheduler/relationRules';
import {
  canSplitTask, completedWorkMinutes, removeAllGaps, splitAt, toSplitPieces,
  type SplitPiece, type SplitEditRefusal, type SplitRefusal,
} from '@/engine/scheduler/splitEdit';
import { taskCalendarHoursPerDay } from '@/utils/taskDefaults';

export interface Interruption {
  afterWorkDays?: number;
  afterWorkHours?: number;
  pauseDays?: number;
  pauseHours?: number;
}

interface SplitCalendars {
  calendars: WorkCalendar[];
  calendar: WorkCalendar;
}

const REFUSAL_TEXT: Record<SplitRefusal, string> = {
  'before-completed-work': 'the new duration is shorter than the work already performed',
  milestone: 'a milestone has no duration and cannot be interrupted',
  summary: 'a summary task follows its children; interrupt the subtasks',
  hammock: 'a hammock/LOE task derives its duration and cannot be interrupted',
  elapsed: 'a task with elapsed time (ELAPSEDTIME) keeps running and cannot be interrupted',
  manual: 'a manually scheduled task is not calculated by the scheduler and cannot be interrupted',
  'too-short': 'the task has less than two minutes of work and cannot be interrupted',
  'not-editable': 'the interruptions of this task come from an import and do not fit the editing model (read-only); only clearing them with an empty list is possible',
};

const EDIT_REFUSAL_TEXT: Record<SplitEditRefusal, string> = {
  'position-out-of-range': 'the position is not within the work of the task (it must lie after the start and before the finish)',
  'position-on-gap': 'the position coincides exactly with another interruption (two interruptions at the same spot)',
  'before-completed-work': 'the position lies in work already performed; only interrupt the remaining part',
  'work-too-short': 'the piece of work before or after it becomes shorter than one minute',
  'index-out-of-range': 'internal index error',
};

function minutesPerUnitOf(hourUnit: boolean, hoursPerDay: number): number {
  return hourUnit ? 60 : Math.max(1, hoursPerDay * 60);
}

function hoursPerDayOf(task: Task, cals: SplitCalendars): number {
  return taskCalendarHoursPerDay(task, cals.calendars, cals.calendar);
}

interface ExistingGap {
  workBefore: number;
  gap: Extract<SplitPiece, { kind: 'gap' }>;
  shown: Interruption;
}

const READ_STEPS_PER_UNIT = 10_000;

function shownInterruption(workBefore: number, pause: number, hourUnit: boolean, minutesPerUnit: number): Interruption {
  const shown = (minutes: number) => Math.round(minutes / minutesPerUnit * READ_STEPS_PER_UNIT) / READ_STEPS_PER_UNIT;
  return hourUnit
    ? { afterWorkHours: shown(workBefore), pauseHours: shown(pause) }
    : { afterWorkDays: shown(workBefore), pauseDays: shown(pause) };
}

function existingGaps(pieces: readonly SplitPiece[], hourUnit: boolean, minutesPerUnit: number): ExistingGap[] {
  const out: ExistingGap[] = [];
  let workBefore = 0;
  for (const piece of pieces) {
    if (piece.kind === 'work') { workBefore += piece.minutes; continue; }
    out.push({ workBefore, gap: piece, shown: shownInterruption(workBefore, piece.minutes, hourUnit, minutesPerUnit) });
  }
  return out;
}

export function interruptionsOf(task: Task, cals: SplitCalendars): { interruptions: Interruption[] | null; editable: boolean } {
  if (!task.splitGaps || task.splitGaps.length === 0) return { interruptions: null, editable: true };
  const hoursPerDay = hoursPerDayOf(task, cals);
  const hourUnit = taskDurationUnit(task) === 'hours';
  const pieces = toSplitPieces(task.splitGaps, durationMinutesOf(task, { isHourMode: hourUnit, hoursPerDay }));
  if (!pieces) return { interruptions: null, editable: false };
  return { interruptions: interruptionsIn(pieces, task, cals), editable: true };
}

export function interruptionsIn(pieces: readonly SplitPiece[], task: Task, cals: SplitCalendars): Interruption[] {
  const hourUnit = taskDurationUnit(task) === 'hours';
  return existingGaps(pieces, hourUnit, minutesPerUnitOf(hourUnit, hoursPerDayOf(task, cals))).map(({ shown }) => shown);
}

function keptPieces(totalWork: number, kept: readonly ExistingGap[]): SplitPiece[] {
  const pieces: SplitPiece[] = [];
  let work = 0;
  for (const { workBefore, gap } of [...kept].sort((a, b) => a.workBefore - b.workBefore)) {
    pieces.push({ kind: 'work', minutes: workBefore - work }, gap);
    work = workBefore;
  }
  return [...pieces, { kind: 'work', minutes: totalWork - work }];
}

export type SplitPlan =
  | { ok: true; pieces: SplitPiece[] | null; unchanged?: boolean }
  | { ok: false; reason: string };

export const SHORTEST_PIECE_MINUTES = 1;

function wholeMinutes(amount: number, minutesPerUnit: number): number | null {
  const minutes = Math.round(amount * minutesPerUnit);
  const readingError = minutesPerUnit / READ_STEPS_PER_UNIT;
  return Math.abs(amount * minutesPerUnit - minutes) <= readingError ? minutes : null;
}

export function planTaskSplits(task: Task, interruptions: unknown, cals: SplitCalendars): SplitPlan {
  if (!Array.isArray(interruptions)) return { ok: false, reason: '`interruptions` must be an array (empty = clear all interruptions)' };
  const hoursPerDay = hoursPerDayOf(task, cals);
  const refusal = canSplitTask(task, hoursPerDay, isSummaryTask(task), SHORTEST_PIECE_MINUTES);
  if (interruptions.length === 0) {
    if (refusal !== null && refusal !== 'not-editable') return { ok: false, reason: `task '${task.id}': ${REFUSAL_TEXT[refusal]}` };
    return { ok: true, pieces: null };
  }
  const hourUnit = taskDurationUnit(task) === 'hours';
  const minutesPerUnit = minutesPerUnitOf(hourUnit, hoursPerDay);
  const current = toSplitPieces(task.splitGaps, durationMinutesOf(task, { isHourMode: hourUnit, hoursPerDay }));
  const existing = current ? existingGaps(current, hourUnit, minutesPerUnit) : [];
  const reusable = [...existing];
  const afterKey = hourUnit ? 'afterWorkHours' : 'afterWorkDays';
  const pauseKey = hourUnit ? 'pauseHours' : 'pauseDays';
  const wrongKeys = hourUnit ? ['afterWorkDays', 'pauseDays'] : ['afterWorkHours', 'pauseHours'];
  const unitWord = hourUnit ? 'hours (hour task)' : 'working days (day task)';

  const kept: ExistingGap[] = [];
  const added: { index: number; after: number; minutes: number; pause: number }[] = [];
  for (let index = 0; index < interruptions.length; index++) {
    const item = interruptions[index] as Record<string, unknown> | null;
    const at = `interruptions[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, reason: `${at}: must be an object` };
    const unknownKey = Object.keys(item).find(k => !['afterWorkDays', 'afterWorkHours', 'pauseDays', 'pauseHours'].includes(k));
    if (unknownKey) return { ok: false, reason: `${at}: unknown key '${unknownKey}'` };
    const mixed = wrongKeys.find(k => k in item);
    if (mixed) {
      return { ok: false, reason: `${at}: '${mixed}' does not fit this task — the unit follows the task, use ${afterKey}/${pauseKey} (${unitWord}); day and hour keys cannot be mixed` };
    }
    const after = item[afterKey];
    const pause = item[pauseKey];
    if (typeof after !== 'number' || typeof pause !== 'number') return { ok: false, reason: `${at}: ${afterKey} and ${pauseKey} are both required (numbers)` };
    const same = reusable.findIndex(({ shown }) => shown[afterKey] === after && shown[pauseKey] === pause);
    if (same >= 0) { kept.push(...reusable.splice(same, 1)); continue; }
    if (!(pause > 0)) return { ok: false, reason: `${at}: ${pauseKey} must be greater than 0 (an interruption of 0 does not exist)` };
    const afterMinutes = wholeMinutes(after, minutesPerUnit);
    const pauseMinutes = wholeMinutes(pause, minutesPerUnit);
    if (afterMinutes === null || !pauseMinutes) {
      return { ok: false, reason: `${at}: ${afterKey} and ${pauseKey} must fall on a whole minute (1 = ${minutesPerUnit} minutes of work) — nothing is silently rounded` };
    }
    added.push({ index, after, minutes: afterMinutes, pause: pauseMinutes });
  }

  if (current && added.length === 0 && kept.length === existing.length) return { ok: true, pieces: current, unchanged: true };
  if (refusal) return { ok: false, reason: `task '${task.id}': ${REFUSAL_TEXT[refusal]}` };
  if (!current) return { ok: false, reason: `task '${task.id}': ${REFUSAL_TEXT['not-editable']}` };

  const minOffset = completedWorkMinutes(task, hoursPerDay);
  const [allWork] = removeAllGaps(current);
  let pieces = keptPieces(allWork.minutes, kept);
  for (const p of added.sort((a, b) => a.after - b.after || a.index - b.index)) {
    const res = splitAt(pieces, p.minutes, p.pause, SHORTEST_PIECE_MINUTES, minOffset);
    if (!res.ok) return { ok: false, reason: `interruptions[${p.index}] (${afterKey}: ${p.after}): ${EDIT_REFUSAL_TEXT[res.reason]}` };
    pieces = res.pieces;
  }
  return { ok: true, pieces };
}
