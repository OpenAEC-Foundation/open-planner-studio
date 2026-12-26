import { OTHER_CATEGORY, customTaskTypeValue, type CustomTaskType } from '@/types/taskType';
import { taskDepths } from '@/utils/wbs';
import { dayOf } from '@/utils/dateUtils';
import type { Task } from '@/types/task';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import type { Resource, ResourceAssignment, ResourceType } from '@/types/resource';
import { groupBy, ownValue } from '@/utils/collections';
import type { FieldRef, FilterNode, FilterOperator } from '@/types/view';
import { shownStart, shownFinish, shownSpanOverlapsDays } from '@/utils/taskDates';

export interface ViewContext {
  taskTypeCollator?: Intl.Collator;
  taskTypeLabels?: Partial<Record<Task['taskType'], string>>;
  customTaskTypes?: readonly CustomTaskType[];
  activityCodeTypes: ActivityCodeType[];
  customFieldDefs: CustomFieldDef[];
  resources: Resource[];
  assignments: ResourceAssignment[];
  noneLabel: string;
  resourceTypeLabels?: Partial<Record<ResourceType, string>>;
}

export type FieldValue = string | number | boolean | string[] | undefined;

interface ViewIndexes {
  assignmentsByTask: Map<string, ResourceAssignment[]>;
  resourceById: Map<string, Resource>;
}
const indexCache = new WeakMap<ViewContext, ViewIndexes>();

function indexesFor(ctx: ViewContext): ViewIndexes {
  const hit = indexCache.get(ctx);
  if (hit) return hit;
  const assignmentsByTask = groupBy(ctx.assignments, a => a.taskId);
  const resourceById = new Map<string, Resource>();
  for (const r of ctx.resources) if (!resourceById.has(r.id)) resourceById.set(r.id, r);
  const built = { assignmentsByTask, resourceById };
  indexCache.set(ctx, built);
  return built;
}

export function resourceNames(task: Task, ctx: ViewContext): string[] {
  const { assignmentsByTask, resourceById } = indexesFor(ctx);
  const mine = assignmentsByTask.get(task.id);
  if (!mine) return [];
  const out: string[] = [];
  for (const a of mine) {
    const name = resourceById.get(a.resourceId)?.name;
    if (name) out.push(name);
  }
  return out;
}

export const RESOURCE_TYPE_BAND_ORDER: readonly ResourceType[] = ['LABOR', 'CREW', 'SUBCONTRACTOR', 'EQUIPMENT', 'MATERIAL', 'COST'];

export function resourceTypeRank(type: ResourceType): number {
  const i = RESOURCE_TYPE_BAND_ORDER.indexOf(type);
  return i < 0 ? RESOURCE_TYPE_BAND_ORDER.length : i;
}

export function assignedResources(task: Task, ctx: ViewContext): Resource[] {
  const { assignmentsByTask, resourceById } = indexesFor(ctx);
  const out: Resource[] = [];
  for (const a of assignmentsByTask.get(task.id) ?? []) {
    const resource = resourceById.get(a.resourceId);
    if (resource) out.push(resource);
  }
  return out;
}

export function resourceTypes(task: Task, ctx: ViewContext): ResourceType[] {
  const { assignmentsByTask, resourceById } = indexesFor(ctx);
  const mine = assignmentsByTask.get(task.id);
  if (!mine) return [];
  const types = new Set<ResourceType>();
  for (const a of mine) {
    const type = resourceById.get(a.resourceId)?.type;
    if (type) types.add(type);
  }
  return [...types].sort((a, b) => resourceTypeRank(a) - resourceTypeRank(b));
}

export function resolveField(field: FieldRef, task: Task, ctx: ViewContext): FieldValue {
  switch (field.src) {
    case 'builtin':
      switch (field.key) {
        case 'name': return task.name;
        case 'wbsCode': return task.wbsCode;
        case 'duration': return task.time.scheduleDuration;
        case 'start': return shownStart(task);
        case 'finish': return shownFinish(task);
        case 'totalFloat': return task.time.totalFloat;
        case 'isCritical': return task.time.isCritical;
        case 'completion': return task.time.completion;
        case 'taskType': return task.taskType;
        case 'isMilestone': return task.isMilestone;
        case 'freeFloat': return task.time.freeFloat;
        case 'interferingFloat': return task.time.interferingFloat;
        case 'isNearCritical': return task.time.isNearCritical;
        case 'floatPath': return task.time.floatPath;
        case 'status': return task.status;
      }
      return undefined;
    case 'activityCode':
      return ownValue(task.activityCodes, field.typeId);
    case 'customField':
      return ownValue(task.customFields, field.defId);
    case 'resource':
      return resourceNames(task, ctx);
    case 'resourceType':
      return resourceTypes(task, ctx).map(type => ctx.resourceTypeLabels?.[type] ?? type);
  }
}

function strOf(v: FieldValue): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

export function asNum(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) return Number(v);
  return undefined;
}

function looseEq(v: FieldValue, value: unknown): boolean {
  if (typeof v === 'boolean' || typeof value === 'boolean') {
    return String(v) === String(value);
  }
  const na = asNum(v), nb = asNum(value);
  if (na !== undefined && nb !== undefined) return na === nb;
  return strOf(v) === strOf(value as FieldValue);
}

function rangeBound<T>(bound: T): T | undefined {
  return bound === '' ? undefined : bound;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function cmp(v: FieldValue, value: unknown): number {
  const na = asNum(v), nb = asNum(value);
  if (na !== undefined && nb !== undefined) return na - nb;
  const sa = strOf(v), sb = strOf(value as FieldValue);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function applyOperator(
  operator: FilterOperator,
  v: FieldValue,
  value?: string | number | boolean | string[],
  value2?: string | number,
): boolean {
  switch (operator) {
    case 'isEmpty':
      return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    case 'eq':
      return looseEq(v, value);
    case 'neq':
      return !looseEq(v, value);
    case 'lt':
      return v !== undefined && cmp(v, value) < 0;
    case 'lte':
      return v !== undefined && cmp(v, value) <= 0;
    case 'gt':
      return v !== undefined && cmp(v, value) > 0;
    case 'gte':
      return v !== undefined && cmp(v, value) >= 0;
    case 'contains':
      return strOf(v).toLowerCase().includes(String(value ?? '').toLowerCase());
    case 'startsWith':
      return strOf(v).toLowerCase().startsWith(String(value ?? '').toLowerCase());
    case 'between': {
      const from = rangeBound(value), to = rangeBound(value2);
      if (from === undefined && to === undefined) return false;
      return v !== undefined && (from === undefined || cmp(v, from) >= 0) && (to === undefined || cmp(v, to) <= 0);
    }
    case 'in': {
      const set = Array.isArray(value) ? value.map(String) : value === undefined ? [] : [String(value)];
      if (Array.isArray(v)) return v.some(x => set.includes(String(x)));
      return v !== undefined && set.includes(String(v));
    }
  }
}

function evaluateActiveDuring(task: Task, value?: string | number | boolean | string[], value2?: string | number): boolean {
  const from = typeof value === 'string' ? rangeBound(value) : undefined;
  const to = typeof value2 === 'string' ? rangeBound(value2) : undefined;
  if (from === undefined && to === undefined) return false;
  if (!shownStart(task) || !shownFinish(task)) return false;
  return shownSpanOverlapsDays(task, from ?? '0000-01-01', to ?? '9999-12-31');
}

export function filterLevel(filter: FilterNode | null): number | undefined {
  const level = filter?.kind === 'group' ? filter.maxWbsLevel : undefined;
  return level && Number.isSafeInteger(level) && level > 0 ? level : undefined;
}

export function throughWbsLevel(tasks: readonly Task[], filter: FilterNode | null) {
  const limit = filterLevel(filter);
  if (!limit) return () => true;
  const levels = taskDepths(tasks);
  return (id: string) => (levels.get(id) ?? 1) <= limit;
}

export function matchesLeaf(tasks: readonly Task[], filter: FilterNode, ctx: ViewContext) {
  const inRange = throughWbsLevel(tasks, filter);
  return (leaf: Task) => inRange(leaf.id) && evaluate(filter, leaf, ctx);
}

export function evaluate(node: FilterNode, task: Task, ctx: ViewContext): boolean {
  if (node.kind === 'group') {
    if (node.children.length === 0) return true;
    return node.op === 'AND'
      ? node.children.every(c => evaluate(c, task, ctx))
      : node.children.some(c => evaluate(c, task, ctx));
  }
  if (node.field.src === 'builtin' && node.field.key === 'activeDuring') {
    return evaluateActiveDuring(task, node.value, node.value2);
  }
  if (node.field.src === 'builtin' && node.field.key === 'taskType' && task.taskType === 'USERDEFINED') {
    const id = task.customTaskTypeId;
    const category = id && (!ctx.customTaskTypes || ctx.customTaskTypes.some(type => type.id === id))
      ? customTaskTypeValue(id) : OTHER_CATEGORY;
    if (node.operator === 'in') return applyOperator('in', [category, task.taskType], node.value);
    if (node.value !== 'USERDEFINED') return applyOperator(node.operator, category, node.value);
  }
  const v = resolveField(node.field, task, ctx);
  if (node.field.src === 'builtin' && (node.field.key === 'start' || node.field.key === 'finish')
    && typeof v === 'string' && [node.value, node.value2].some(bound => rangeBound(bound) !== undefined)
    && [node.value, node.value2].every(bound => rangeBound(bound) === undefined || (typeof bound === 'string' && DATE_ONLY.test(bound)))) {
    return applyOperator(node.operator, dayOf(v), node.value, node.value2);
  }
  return applyOperator(node.operator, v, node.value, node.value2);
}
