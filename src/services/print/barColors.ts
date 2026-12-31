import { isFrozenArray } from '@/utils/collections';
import { RESOURCE_PALETTE, ensureCustomBarVisible, paletteColorForId, resourceDisplayColor } from '@/engine/renderer/resourcePalette';
import {
  effectiveBarColorSelection,
  resolveBarCategoryValues,
  type BarCategoryValue,
  type BarColorContext,
} from '@/engine/view/barColorCategories';
import type { BarColorSelection } from '@/types/barColor';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';

export interface BarPalette {
  critical: string;
  normal: string;
  nearCritical: string;
  milestone: string;
  uncategorized?: string;
}

export type BarFill =
  | { kind: 'solid'; fill: string; outline?: string }
  | { kind: 'segments'; segments: { color: string; weight: number }[]; outline?: string };

export const SEGMENT_MIN_PX = 12;
const DEFAULT_UNCATEGORIZED = '#94A3B8';

function criticalFill(task: Task, palette: BarPalette): string {
  if (task.isMilestone) return palette.milestone;
  if (task.time.isCritical) return palette.critical;
  if (task.time.isNearCritical) return palette.nearCritical;
  return palette.normal;
}

type AssignmentRow = { color: string; unitsPerDay: number; resourceId: string; name: string };

const assignmentRowCache = new WeakMap<ReadonlyArray<ResourceAssignment>, { resources: ReadonlyArray<Resource>; byTask: Map<string, AssignmentRow[]> }>();
export function assignmentsForTask(
  taskId: string,
  resources: ReadonlyArray<Resource>,
  assignments: ReadonlyArray<ResourceAssignment>,
): AssignmentRow[] {
  let cached = assignmentRowCache.get(assignments);
  if (!cached || cached.resources !== resources) {
    if (!isFrozenArray(assignments) || !isFrozenArray(resources)) return assignmentsFor(taskId, resources, assignments);
    const byId = new Map(resources.map(resource => [resource.id, resource]));
    const byTask = new Map<string, AssignmentRow[]>();
    for (const assignment of assignments) {
      const resource = byId.get(assignment.resourceId);
      if (!resource) continue;
      let rows = byTask.get(assignment.taskId);
      if (!rows) { rows = []; byTask.set(assignment.taskId, rows); }
      rows.push({
        color: resourceDisplayColor(resource),
        unitsPerDay: assignment.unitsPerDay,
        resourceId: resource.id,
        name: resource.name,
      });
    }
    cached = { resources, byTask };
    assignmentRowCache.set(assignments, cached);
  }
  return cached.byTask.get(taskId) ?? [];
}

export function assignmentsFor(
  taskId: string,
  resources: ReadonlyArray<Resource>,
  assignments: ReadonlyArray<ResourceAssignment>,
): { color: string; unitsPerDay: number; resourceId: string; name: string }[] {
  const byId = new Map(resources.map(resource => [resource.id, resource]));
  const rows: { color: string; unitsPerDay: number; resourceId: string; name: string }[] = [];
  for (const assignment of assignments) {
    if (assignment.taskId !== taskId) continue;
    const resource = byId.get(assignment.resourceId);
    if (!resource) continue;
    rows.push({
      color: resourceDisplayColor(resource),
      unitsPerDay: assignment.unitsPerDay,
      resourceId: resource.id,
      name: resource.name,
    });
  }
  return rows;
}

export function barCategoryDisplayColor(value: BarCategoryValue, palette: BarPalette): string {
  if (value.isNone) return palette.uncategorized ?? DEFAULT_UNCATEGORIZED;
  return value.color ?? paletteColorForId(value.key);
}

export function wbsLevelColor(level: number, selection: BarColorSelection): string {
  return selection.levelColors?.[level] ?? RESOURCE_PALETTE[(level - 1) % RESOURCE_PALETTE.length];
}

function displayLevelColor(level: number, selection: BarColorSelection, context: BarColorContext): string {
  return ensureCustomBarVisible(wbsLevelColor(level, selection), context.darkTheme === true);
}

export function wbsBarColor(task: Task, selection: BarColorSelection, context: BarColorContext): string {
  return displayLevelColor(context.wbsLevels?.get(task.id) ?? 1, selection, context);
}

export function visibleWbsLevelColors(
  tasks: readonly Task[], selection: BarColorSelection, context: BarColorContext, label: (level: number) => string = String,
) {
  const levels = new Set(tasks.map(task => context.wbsLevels?.get(task.id) ?? 1));
  return [...levels].sort((a, b) => a - b).map(level => ({
    label: label(level), color: displayLevelColor(level, selection, context),
  }));
}

function computeSelectionColors(
  task: Task,
  selection: BarColorSelection,
  context: BarColorContext,
  palette: BarPalette,
  barPx?: number,
): BarFill {
  if (selection.mode === 'critical') {
    const custom = task.isMilestone ? undefined : task.time.isCritical ? selection.colors?.critical : task.time.isNearCritical ? selection.colors?.nearCritical : selection.colors?.normal;
    return { kind: 'solid', fill: custom ? ensureCustomBarVisible(custom, false) : criticalFill(task, palette) };
  }

  const outline = task.time.isCritical ? palette.critical : undefined;
  if (selection.mode === 'wbsLevel') {
    return { kind: 'solid', fill: wbsBarColor(task, selection, context), outline };
  }
  if (selection.mode === 'auto') {
    return { kind: 'solid', fill: paletteColorForId(task.id), outline };
  }

  const effective = effectiveBarColorSelection(selection, context).effective;
  if (effective.mode !== 'category') {
    return { kind: 'solid', fill: criticalFill(task, palette) };
  }
  const values = resolveBarCategoryValues(task, effective.field, context);
  const firstColor = barCategoryDisplayColor(values[0], palette);

  if (task.isMilestone || values.length === 1 || (barPx !== undefined && barPx < SEGMENT_MIN_PX)) {
    return { kind: 'solid', fill: firstColor, outline };
  }

  const total = values.reduce((sum, value) => sum + Math.max(0, value.weight), 0) || 1;
  return {
    kind: 'segments',
    segments: values.map(value => ({
      color: barCategoryDisplayColor(value, palette),
      weight: Math.max(0, value.weight) / total,
    })),
    outline,
  };
}

export function computeBarColors(
  task: Task,
  selection: BarColorSelection,
  context: BarColorContext,
  palette: BarPalette,
  barPx?: number,
): BarFill {
  return computeSelectionColors(task, selection, context, palette, barPx);
}

export type { BarCategoryValue, BarColorContext };
