import type { DateMarkerMode } from '@/types/display';
import type { SchedulingProfile } from '@/types/project';
import type { Task, TaskConstraint } from '@/types/task';
import { constraintDateSide, type InstantSide } from '@/engine/calendar/workdayRules';
import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { finishIsActual, startIsActual } from '@/utils/taskDates';
import { isSummaryTask } from '@/utils/taskHierarchy';
import type { TaskDateLabelOptions } from '@/utils/taskDateLabel';

export type DateMarkerSide = 'start' | 'finish';

type DatedConstraint = TaskConstraint & { date: string };

export type DateMarker =
  | { kind: 'actual'; side: DateMarkerSide; taskId: string }
  | { kind: 'constraint'; side: DateMarkerSide; taskId: string; constraint: DatedConstraint };

export const DATE_MARKER_GLYPHS = { actual: 'A', constraint: '*' } as const satisfies Record<DateMarker['kind'], string>;

export function dateMarkersShown(mode: DateMarkerMode, profile: SchedulingProfile | undefined): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return profile?.baseId === 'p6';
}

function datesFollowConstraints(task: Task): boolean {
  return !isSummaryTask(task) && task.isHammock !== true && !isManuallyScheduled(task);
}

function markerSideOf(constraint: TaskConstraint): DateMarkerSide | null {
  const side = constraintDateSide(constraint.type);
  return side === 'end' ? 'finish' : side;
}

function fixingConstraint(task: Task, side: DateMarkerSide): DatedConstraint | undefined {
  if (!datesFollowConstraints(task)) return undefined;
  const dated = [task.constraint, task.constraint2]
    .filter((constraint): constraint is DatedConstraint => !!constraint?.date && markerSideOf(constraint) !== null);
  const own = dated.find(constraint => markerSideOf(constraint) === side);
  if (own) return own;
  return isZeroDurationMilestone(task) ? dated[0] : undefined;
}

export function dateMarkerFor(task: Task, side: DateMarkerSide): DateMarker | null {
  const actual = side === 'start' ? startIsActual(task) : finishIsActual(task);
  if (actual) return { kind: 'actual', side, taskId: task.id };
  const constraint = fixingConstraint(task, side);
  return constraint ? { kind: 'constraint', side, taskId: task.id, constraint: { ...constraint } } : null;
}

export function constraintMarkerDate(
  marker: Extract<DateMarker, { kind: 'constraint' }>,
): { value: string; side: InstantSide; options: TaskDateLabelOptions } {
  return {
    value: marker.constraint.date,
    side: constraintDateSide(marker.constraint.type) ?? 'start',
    options: { milestoneOwn: false },
  };
}
