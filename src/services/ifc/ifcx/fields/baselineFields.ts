import { baselineStart, isBaselineCostCurve, type Baseline, type BaselineCostCurve, type BaselineTask } from '@/types/baseline';
import type { MilestoneKind } from '@/types/task';
import { isRecord } from '@/utils/guards';
import {
  arrayOf, BOOLEAN, CALENDAR_DATE, checkValue, enumOf, hasKey, ISO_MOMENT, LOCAL_MOMENT, membersOf, NON_EMPTY_TEXT, objectOf, REAL, REFERENCE, TEXT,
  type IfcxField, type IfcxMember, type IfcxValue, type SharedField,
} from '../fieldTable';
import { encoded, fieldOf, placed, renamed, type NodeLayout } from './placement';
import { DAYS_FORM, daysDuration, durationDays, ISO_DAYS } from '../isoValues';
import { existingDatePart } from '../dateProjection';

interface BaselineWriteSource {
  readonly baseline: Baseline;
  readonly path: string;
  readonly taskPathById: ReadonlyMap<string, string>;
  readonly workplanPath?: string;
  readonly sourceStart?: string;
}

export interface BaselineReadTarget {
  readonly baseline: Baseline;
  readonly path: string;
  rowTaskPaths: (string | undefined)[];
}

export interface BaselineSetWriteSource {
  readonly activeBaselinePath?: string;
  readonly comparedBaselinePaths: readonly (string | undefined)[];
  readonly removedTasks: Readonly<Record<string, string>>;
}

export interface BaselineSetReadTarget {
  activeBaselinePath?: string;
  comparedBaselinePaths: (string | undefined)[];
  removedTasks: Record<string, string>;
}

type BaselineField = IfcxField<BaselineWriteSource, BaselineReadTarget>;

interface RowValue {
  readonly task?: string;
  readonly removedTask?: string;
  readonly sourceTaskId?: string;
  readonly sourceTaskCode?: string;
  readonly start: string;
  readonly finish: string;
  readonly duration: number;
  readonly isMilestone?: boolean;
  readonly milestoneKind?: MilestoneKind;
  readonly costCurve?: BaselineCostCurve;
}

const COST_CURVE: IfcxValue = objectOf({
  from: { value: TEXT },
  points: { value: arrayOf(REAL) },
}, { name: 'een kostencurve: from als YYYY-MM-DDTHH:MM en een niet-lege lijst punten in paren, de eerste getallen oplopend', accepts: isBaselineCostCurve });

const ROW_MEMBERS: Record<string, IfcxMember> = {
  task: { value: REFERENCE, optional: true },
  removedTask: { value: TEXT, optional: true },
  sourceTaskId: { value: TEXT, optional: true },
  sourceTaskCode: { value: TEXT, optional: true },
  start: { value: TEXT },
  finish: { value: TEXT },
  duration: { value: REAL },
  isMilestone: { value: BOOLEAN, optional: true },
  milestoneKind: { value: enumOf(['START', 'FINISH']), optional: true },
};

const ROW: IfcxValue = objectOf({ ...ROW_MEMBERS, costCurve: { value: COST_CURVE, optional: true } });
const ROW_1_0: IfcxValue = objectOf(ROW_MEMBERS);

const COMPARED: IfcxValue = objectOf({ 1: { value: REFERENCE, optional: true }, 2: { value: REFERENCE, optional: true } });
const REMOVED_TASK: IfcxValue = objectOf({ id: { value: TEXT }, globalId: { value: TEXT } });

function rowOut(row: BaselineTask, taskPathById: ReadonlyMap<string, string>): RowValue {
  const path = taskPathById.get(row.taskId);
  return {
    ...(path !== undefined ? { task: path } : { removedTask: row.taskId }),
    ...(row.sourceTaskId !== undefined ? { sourceTaskId: row.sourceTaskId } : {}),
    ...(row.sourceTaskCode !== undefined ? { sourceTaskCode: row.sourceTaskCode } : {}),
    start: row.start, finish: row.finish, duration: row.duration,
    ...(row.isMilestone ? { isMilestone: true } : {}),
    ...(row.milestoneKind !== undefined ? { milestoneKind: row.milestoneKind } : {}),
    ...(row.costCurve !== undefined ? { costCurve: row.costCurve } : {}),
  };
}

function rowIn(value: RowValue): BaselineTask {
  return {
    taskId: value.removedTask ?? '',
    ...(value.sourceTaskId !== undefined ? { sourceTaskId: value.sourceTaskId } : {}),
    ...(value.sourceTaskCode !== undefined ? { sourceTaskCode: value.sourceTaskCode } : {}),
    start: value.start, finish: value.finish, duration: value.duration, isMilestone: value.isMilestone === true,
    ...(value.milestoneKind !== undefined ? { milestoneKind: value.milestoneKind } : {}),
    ...(value.costCurve !== undefined ? { costCurve: value.costCurve } : {}),
  };
}

export const BASELINE_SHARED_FIELDS: readonly SharedField<BaselineWriteSource>[] = [
  { key: 'name', value: TEXT, write: s => s.baseline.name },
  { key: 'start', value: CALENDAR_DATE, optional: true, write: s => existingDatePart(baselineStart(s.baseline)) ?? s.sourceStart },
  { key: 'finish', value: CALENDAR_DATE, optional: true, write: s => existingDatePart(s.baseline.projectEnd) },
];

export const BASELINE_FIELDS: readonly BaselineField[] = [
  {
    key: 'id', value: NON_EMPTY_TEXT, optional: true,
    write: s => (s.baseline.id !== s.path ? s.baseline.id : undefined),
    read: (v, t) => { t.baseline.id = (v as string | undefined) ?? t.path; },
  },
  {
    key: 'sourceProjectId', value: TEXT, optional: true,
    write: s => s.baseline.sourceProjectId,
    read: (v, t) => { if (v !== undefined) t.baseline.sourceProjectId = v as string; },
  },
  {
    key: 'name', value: TEXT,
    write: s => s.baseline.name,
    read: (v, t) => { t.baseline.name = v as string; },
  },
  {
    key: 'createdAt', value: TEXT,
    write: s => s.baseline.createdAt,
    read: (v, t) => { t.baseline.createdAt = v as string; },
  },
  {
    key: 'tasks', value: arrayOf(ROW),
    write: s => s.baseline.tasks.map(row => rowOut(row, s.taskPathById)),
    read: (v, t) => {
      t.baseline.tasks = (v as RowValue[]).map(rowIn);
      t.rowTaskPaths = (v as RowValue[]).map(row => row.task);
    },
  },
  {
    key: 'projectEnd', value: TEXT,
    write: s => s.baseline.projectEnd,
    read: (v, t) => { t.baseline.projectEnd = v as string; },
  },
  {
    key: 'projectDuration', value: REAL,
    write: s => s.baseline.projectDuration,
    read: (v, t) => { t.baseline.projectDuration = v as number; },
  },
];

export const BASELINE_SET_FIELDS: readonly IfcxField<BaselineSetWriteSource, BaselineSetReadTarget>[] = [
  {
    key: 'activeBaseline', value: REFERENCE, optional: true,
    write: s => s.activeBaselinePath,
    read: (v, t) => { t.activeBaselinePath = v as string | undefined; },
  },
  {
    key: 'comparedBaselines', value: COMPARED, optional: true,
    write: s => {
      const [first, second] = s.comparedBaselinePaths;
      return first === undefined && second === undefined ? undefined
        : { ...(first !== undefined ? { 1: first } : {}), ...(second !== undefined ? { 2: second } : {}) };
    },
    read: (v, t) => {
      const compared = v as Partial<Record<'1' | '2', string>> | undefined;
      t.comparedBaselinePaths = [compared?.[1], compared?.[2]];
    },
  },
  {
    key: 'removedTasks', value: arrayOf(REMOVED_TASK), optional: true,
    write: s => {
      const removed = Object.entries(s.removedTasks);
      return removed.length > 0 ? removed.map(([id, globalId]) => ({ id, globalId })) : undefined;
    },
    read: (v, t) => {
      t.removedTasks = Object.fromEntries(((v as { id: string; globalId: string }[] | undefined) ?? []).map(item => [item.id, item.globalId]));
    },
  },
];

const SHARED_ROW: IfcxValue = objectOf({
  task: { value: REFERENCE, optional: true },
  removedTask: { value: TEXT, optional: true },
  start: { value: LOCAL_MOMENT, optional: true },
  finish: { value: LOCAL_MOMENT, optional: true },
  duration: { value: ISO_DAYS },
  isMilestone: { value: BOOLEAN, optional: true },
  milestoneKind: { value: enumOf(['START', 'FINISH']), optional: true },
  costCurve: { value: COST_CURVE, optional: true },
});

const ROW_SOURCE: IfcxValue = objectOf({
  task: { value: REFERENCE, optional: true },
  removedTask: { value: TEXT, optional: true },
  sourceTaskId: { value: TEXT, optional: true },
  sourceTaskCode: { value: TEXT, optional: true },
});

type SharedRowValue = Omit<RowValue, 'sourceTaskId' | 'sourceTaskCode' | 'start' | 'finish' | 'duration'>
  & { readonly start?: string; readonly finish?: string; readonly duration: string };
type RowSourceValue = Pick<RowValue, 'task' | 'removedTask' | 'sourceTaskId' | 'sourceTaskCode'>;

const datedOrEmpty = (value: string) => value === '' || checkValue(LOCAL_MOMENT, value) === undefined;
const sharesRows = (baseline: Baseline) => baseline.tasks.every(row => datedOrEmpty(row.start) && datedOrEmpty(row.finish));
const rowKey = (row: Pick<RowValue, 'task' | 'removedTask'>) => (row.task !== undefined ? `task:${row.task}` : `removed:${row.removedTask ?? ''}`);

function sharedRowOut(row: RowValue): SharedRowValue {
  const { sourceTaskId: _id, sourceTaskCode: _code, start, finish, duration, ...rest } = row;
  return { ...rest, duration: daysDuration(duration)!, ...(start !== '' ? { start } : {}), ...(finish !== '' ? { finish } : {}) };
}

function rowSourcesOut(rows: readonly RowValue[]): RowSourceValue[] | undefined {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(rowKey(row), (counts.get(rowKey(row)) ?? 0) + 1);
  const sources = rows.filter(row => row.sourceTaskId !== undefined || row.sourceTaskCode !== undefined || counts.get(rowKey(row))! > 1)
    .map(row => ({
      ...(row.task !== undefined ? { task: row.task } : { removedTask: row.removedTask ?? '' }),
      ...(row.sourceTaskId !== undefined ? { sourceTaskId: row.sourceTaskId } : {}),
      ...(row.sourceTaskCode !== undefined ? { sourceTaskCode: row.sourceTaskCode } : {}),
    }));
  return sources.length > 0 ? sources : undefined;
}

function applyRowSources(target: BaselineReadTarget, sources: readonly RowSourceValue[]): void {
  const waiting = new Map<string, number[]>();
  target.baseline.tasks.forEach((row, index) => {
    const key = rowKey({ task: target.rowTaskPaths[index], removedTask: row.taskId });
    waiting.set(key, [...waiting.get(key) ?? [], index]);
  });
  for (const source of sources) {
    const index = waiting.get(rowKey(source))?.shift();
    if (index === undefined) continue;
    const row = target.baseline.tasks[index];
    if (source.sourceTaskId !== undefined) row.sourceTaskId = source.sourceTaskId;
    if (source.sourceTaskCode !== undefined) row.sourceTaskCode = source.sourceTaskCode;
  }
}

const own = (key: string) => fieldOf(BASELINE_FIELDS, key);
const sharedProjection = (key: string) => ({ ...fieldOf(BASELINE_SHARED_FIELDS.map(field => ({ ...field, read: () => {} })), key) });
const [PROJECT_FINISH, PRECISE_PROJECT_END] = placed(own('projectEnd'), { key: 'projectFinish', value: LOCAL_MOMENT, absent: '' });
const [CREATED_AT, PRECISE_CREATED_AT] = placed(own('createdAt'), { key: 'createdAt', value: ISO_MOMENT, absent: '' });
const PROJECT_DURATION = encoded(own('projectDuration'), { key: 'projectDuration', ...DAYS_FORM, absent: 0 });

export const BASELINE_LAYOUT: NodeLayout<BaselineWriteSource, BaselineReadTarget> = {
  shared: [
    renamed(own('name'), 'name'),
    { key: 'workplan', value: REFERENCE, optional: true, write: s => s.workplanPath, read: () => {} },
    sharedProjection('start'),
    sharedProjection('finish'),
    CREATED_AT,
    PROJECT_FINISH,
    PROJECT_DURATION,
    {
      key: 'tasks', value: arrayOf(SHARED_ROW), optional: true,
      write: s => (s.baseline.tasks.length > 0 && sharesRows(s.baseline) ? s.baseline.tasks.map(row => sharedRowOut(rowOut(row, s.taskPathById))) : undefined),
      read: (v, t) => {
        if (v === undefined) return;
        t.baseline.tasks = (v as SharedRowValue[]).map(row => rowIn({ ...row, start: row.start ?? '', finish: row.finish ?? '', duration: durationDays(row.duration) }));
        t.rowTaskPaths = (v as SharedRowValue[]).map(row => row.task);
      },
    },
  ],
  own: [
    own('id'),
    own('sourceProjectId'),
    PRECISE_CREATED_AT,
    PRECISE_PROJECT_END,
    {
      key: 'rowSources', value: arrayOf(ROW_SOURCE), optional: true,
      write: s => (sharesRows(s.baseline) ? rowSourcesOut(s.baseline.tasks.map(row => rowOut(row, s.taskPathById))) : undefined),
      read: (v, t) => { if (v !== undefined) applyRowSources(t, v as RowSourceValue[]); },
    },
    {
      ...own('tasks'), optional: true,
      write: s => (sharesRows(s.baseline) ? undefined : own('tasks').write(s)),
      read: (v, t) => { if (v !== undefined) own('tasks').read(v, t); },
    },
  ],
};

export const BASELINE_VALUE_1_0 = objectOf({ ...membersOf(BASELINE_FIELDS), tasks: { value: arrayOf(ROW_1_0) } });

export function baselineCarriesCosts(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.tasks) && value.tasks.some(row => isRecord(row) && hasKey(row, 'costCurve'));
}

export const BASELINE_KEYS_CARRIED: readonly (keyof Baseline)[] = [
  'id', 'sourceProjectId', 'name', 'createdAt', 'tasks', 'projectEnd', 'projectDuration',
];

export const BASELINE_TASK_KEYS_CARRIED: readonly (keyof BaselineTask)[] = [
  'taskId', 'sourceTaskId', 'sourceTaskCode', 'start', 'finish', 'duration', 'isMilestone', 'milestoneKind', 'costCurve',
];

export function emptyBaseline(): Baseline {
  return { id: '', name: '', createdAt: '', tasks: [], projectEnd: '', projectDuration: 0 };
}
