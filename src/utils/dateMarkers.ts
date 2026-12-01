import type { DateMarkerMode } from '@/types/display';
import type { SchedulingProfile } from '@/types/project';
import type { ConstraintType, Task, TaskConstraint } from '@/types/task';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { finishIsActual, startIsActual } from '@/utils/taskDates';

export type DateMarkerSide = 'start' | 'finish';

type DatedConstraint = TaskConstraint & { date: string };

export type DateMarker =
  | { kind: 'actual'; side: DateMarkerSide; taskId: string }
  | { kind: 'constraint'; side: DateMarkerSide; taskId: string; constraint: DatedConstraint };

export const DATE_MARKER_GLYPHS = { actual: 'A', constraint: '*' } as const satisfies Record<DateMarker['kind'], string>;

export const CONSTRAINT_FIXES_SIDE = {
  ASAP: null,
  ALAP: null,
  SNET: 'start',
  SNLT: 'start',
  MSO: 'start',
  FNET: 'finish',
  FNLT: 'finish',
  MFO: 'finish',
} as const satisfies Record<ConstraintType, DateMarkerSide | null>;

export function dateMarkersShown(mode: DateMarkerMode, profile: SchedulingProfile | undefined): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return profile?.baseId === 'p6';
}

function datesFollowConstraints(task: Task): boolean {
  return task.childIds.length === 0 && task.isHammock !== true && !isManuallyScheduled(task);
}

function fixingConstraint(task: Task, side: DateMarkerSide): DatedConstraint | undefined {
  if (!datesFollowConstraints(task)) return undefined;
  for (const constraint of [task.constraint, task.constraint2]) {
    if (!constraint?.date) continue;
    const fixes = CONSTRAINT_FIXES_SIDE[constraint.type];
    if (fixes === null || fixes === undefined) continue;
    if (fixes === side || task.isMilestone) return { ...constraint, date: constraint.date };
  }
  return undefined;
}

export function dateMarkerFor(task: Task, side: DateMarkerSide): DateMarker | null {
  const actual = side === 'start' ? startIsActual(task) : finishIsActual(task);
  if (actual) return { kind: 'actual', side, taskId: task.id };
  const constraint = fixingConstraint(task, side);
  return constraint ? { kind: 'constraint', side, taskId: task.id, constraint } : null;
}
