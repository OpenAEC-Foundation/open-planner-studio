import { current, freeze, isDraft } from 'immer';
import type { Task, TaskSplitGap } from '@/types/task';
import { sameValue } from '@/utils/sameValue';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import type { WorkCalendar } from '@/types/calendar';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import {
  adoptLevelingGaps, canSplitTask, fromSplitPieces, splitScheduleFinish,
  type SplitPiece, type SplitRefusal,
} from '@/engine/scheduler/splitEdit';
import { periodsOnEditedSplits } from '@/engine/contour/contourEngine';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { isSummaryTask } from '@/engine/scheduler/relationRules';
import { contourKeepsWork, invalidateForTimeBaseChange, taskCalendarHoursPerDay, taskWorkMinutesOf } from '@/utils/taskDefaults';
import type { ResourceAssignment } from '@/types/resource';
import {
  applyDurationProgress, captureTriangle, durationEditProgress, finishDurationProgress, preserveBookedPeriods, settleDurationEdit,
  type CapturedTriangle, type RecomputedRemainingWork, type WorkRuleDeps,
} from '@/engine/work/workRuleApply';

interface SplitState extends WorkRuleDeps {
  calendars: WorkCalendar[];
  calendar: WorkCalendar;
  assignments: ResourceAssignment[];
  project: WorkRuleDeps['project'] & { statusDate?: string };
}

interface SplitOutcome {
  timephasedLost: boolean;
  recomputedWork: RecomputedRemainingWork[];
}

export function applyTaskSplits(
  s: SplitState,
  task: Task,
  pieces: SplitPiece[] | null,
  shortestPieceMinutes?: number,
): SplitOutcome | SplitRefusal {
  const hoursPerDay = taskCalendarHoursPerDay(task, s.calendars, s.calendar);
  if (pieces !== null) {
    const refusal = canSplitTask(task, hoursPerDay, isSummaryTask(task), shortestPieceMinutes);
    if (refusal) return refusal;
  }
  const oldWorkMinutes = taskWorkMinutesOf(task, hoursPerDay);
  const slotMinutes = Math.max(1, hoursPerDay * 60);
  const before = task.time;
  let completed = false;
  let triangle: CapturedTriangle | null = null;

  const { gaps, totalWorkMinutes } = pieces === null
    ? { gaps: [] as TaskSplitGap[], totalWorkMinutes: oldWorkMinutes }
    : fromSplitPieces(adoptLevelingGaps(pieces), task.splitGaps);
  const resizing = Math.abs(totalWorkMinutes - oldWorkMinutes) > 1e-6;
  if (resizing) {
    const time = { ...before, scheduleDuration: totalWorkMinutes / slotMinutes };
    if (taskDurationUnit(task) === 'hours') time.durationMinutes = totalWorkMinutes;
    const progress = durationEditProgress(task, before, time, hoursPerDay);
    if (progress?.refused) return 'before-completed-work';
    triangle = captureTriangle(task, s.assignments, s);
    if (progress) {
      applyDurationProgress(time, progress);
      completed = progress.completion >= 1;
    }
    task.time = time;
    preserveBookedPeriods(task, triangle);
  }

  const nextGaps = gaps.length > 0 ? gaps : undefined;
  if (resizing || !sameValue(task.splitGaps, nextGaps)) {
    const previous = task.splitGaps;
    task.splitGaps = nextGaps;
    const contours = task.timephasedContours;
    if (contours?.length) {
      const keepWork = contourKeepsWork(task, s.project.defaultWorkRule);
      const source = isDraft(contours) ? current(contours) : contours;
      task.timephasedContours = source.map(contour => ({
        ...contour,
        periods: freeze(periodsOnEditedSplits(
          contour.periods, previous, nextGaps, oldWorkMinutes, totalWorkMinutes, keepWork,
        ), true),
      }));
    }
  }

  const { recomputedWork } = settleDurationEdit(task, triangle);
  const lostTimephasedGuidance = invalidateForTimeBaseChange(task);

  const calendar = resolveCalendar(task.calendarId, s.calendars, s.calendar);
  if (completed) {
    finishDurationProgress(task, before, s.project.statusDate, calendar, effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
  }
  const engine = new CalendarEngine(calendarForEngine(calendar));
  task.time.scheduleFinish = splitScheduleFinish(task, engine);
  task.time.earlyFinish = splitScheduleFinish(task, engine, task.time.earlyStart || task.time.scheduleStart);

  return { timephasedLost: lostTimephasedGuidance, recomputedWork };
}
