import type { Task } from '@/types/task';
import { PER_TASK_PSETS, ifcStr } from '../ifcPsets';
import { TASK_SLOT } from '../ifcTaskSlots';
import type { WriteIFCInput } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import type { TaskStructureEdit } from './mergeEditIntent';
import { clockRewrites, type RenameIndex } from './mergeTaskNameVerification';
import type { StepIndex } from './stepScanner';

export function reorderNativeTaskRows(source: IfcSource, index: StepIndex, cached: RenameIndex,
  layout: NonNullable<RenameIndex['taskStructure']>, before: WriteIFCInput, after: WriteIFCInput, edit: TaskStructureEdit,
  writtenAt: Date) {
  if (edit.added.length || edit.removed.length || before.customFieldDefs?.length || before.activityCodeTypes?.length
    || before.customTaskTypes?.length || before.tasks.some(task => task.customTaskTypeId)) return undefined;
  const previous = new Map(before.tasks.map((task, position) => [task.id, { task, position }]));
  if (edit.changed.some(task => previous.get(task.id)?.task.parentId !== task.parentId)) return undefined;
  let from = 0, to = after.tasks.length;
  while (from < to && before.tasks[from].id === after.tasks[from].id) from++;
  while (to > from && before.tasks[to - 1].id === after.tasks[to - 1].id) to--;
  const moved = new Map<number, number>();
  const row = (key: string) => {
    const id = layout.emitted.get(key);
    return id === undefined ? -1 : typeof id === 'number' ? index.chunkOf(String(id)) : -2;
  };
  const reorder = (keys: (task: Task) => readonly string[]): boolean => {
    const old: number[] = [], next: number[] = [];
    for (let at = from; at < to; at++) {
      for (const [task, into] of [[before.tasks[at], old], [after.tasks[at], next]] as const) {
        for (const key of keys(task)) {
          const part = row(key);
          if (part === -1) continue;
          if (part < layout.first || part >= layout.foreignAt) return false;
          into.push(part);
        }
      }
    }
    const start = old[0];
    const nextSet = new Set(next);
    if (old.length !== nextSet.size || next.length !== nextSet.size
      || old.some((part, i) => part !== start + i || !nextSet.has(part))) return false;
    for (let i = 0; i < next.length; i++) {
      const target = old[i], original = next[i];
      if (target === original) continue;
      if (moved.has(target)) return false;
      moved.set(target, original);
    }
    return true;
  };

  const affected = new Set(after.tasks.slice(from, to).map(task => task.id));
  const assignments = new Map<string, string[]>();
  for (const a of before.assignments) {
    if (!affected.has(a.taskId)) continue;
    const key = `_asgn_${a.taskId}_${a.id}`;
    const list = assignments.get(a.taskId);
    if (list) list.push(key);
    else assignments.set(a.taskId, [key]);
  }
  if (!reorder(({ id }) => [`tasktime_${id}`, `task_${id}`])
    || !reorder(({ id }) => [`nest_${id}`])
    || !reorder(({ id }) => [...(assignments.get(id) ?? []), `_pset_asgn_${id}`, `_rel_asgn_${id}`])
    || !reorder(({ id }) => [`_ps_tp_${id}`, `_pset_tp_${id}`, `_rel_tp_${id}`])
    || !reorder(({ id }) => [`_ps_tpdw_${id}`, `_pset_tpdw_${id}`, `_rel_tpdw_${id}`])) return undefined;
  for (const { name } of PER_TASK_PSETS) {
    if (!reorder(({ id }) => {
      const records = cached.taskProperties?.get(id)?.get(name);
      return records ? [...records.map((_, i) => `_prop_${name}_${id}_${i}`), `_pset_${name}_${id}`, `_rel_${name}_${id}`] : [];
    })) return undefined;
  }

  const slots = new Map<number, Map<number, string>>();
  const change = (part: number, position: number, token: string) => {
    if (part < layout.first || part >= layout.foreignAt) return false;
    const record = slots.get(part);
    if (record) record.set(position, token);
    else slots.set(part, new Map([[position, token]]));
    return true;
  };
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock || clock.some(slot => !change(slot.chunk, slot.position, slot.token))) return undefined;

  const taskRefs = (ids: readonly string[], space = '') => `(${space}${ids.map(id => `#${source.stepIds[`task:${id}`]}`).join(',')})`;
  if (from < to) {
    if (!change(row('_ctrl'), 4, taskRefs(edit.order))) return undefined;
    const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
    const oldRoots = before.tasks.filter(task => !task.parentId).map(task => task.id);
    const newRoots = after.tasks.filter(task => !task.parentId).map(task => task.id);
    if (!sameOrder(oldRoots, newRoots) && !change(row('_nest_sched'), 5, taskRefs(newRoots))) return undefined;
    for (const calendar of before.resourceCalendars ?? []) {
      const control = row(`taskctrl_${calendar.id}`);
      if (control === -1) continue;
      const old = before.tasks.filter(task => task.calendarId === calendar.id).map(task => task.id);
      const next = after.tasks.filter(task => task.calendarId === calendar.id).map(task => task.id);
      if (!sameOrder(old, next) && !change(control, 4, taskRefs(next))) return undefined;
    }
  }
  for (const task of edit.changed) {
    const old = previous.get(task.id)?.task;
    if (!old || old.childIds.length !== task.childIds.length) return undefined;
    if (old.wbsCode !== task.wbsCode && !change(row(`task_${task.id}`), TASK_SLOT.identification, ifcStr(task.wbsCode))) return undefined;
    if (old.childIds.some((id, i) => task.childIds[i] !== id)
      && !change(row(`nest_${task.id}`), 5, taskRefs(task.childIds, ' '))) return undefined;
  }

  const rewritten = new Map<number, string>();
  for (const [part, positions] of slots) {
    const args = index.argTokens(part)?.slice();
    if (!args) return undefined;
    for (const [i, token] of positions) {
      if (i >= args.length) return undefined;
      args[i] = token;
    }
    rewritten.set(part, `#${index.id(part)}=${index.type(part)}(${args.join(',')});`);
  }
  const spans = cached.taskSpans;
  const taskSpans = spans && after.tasks.map(task => spans[previous.get(task.id)!.position]);
  return { moved, rewritten, taskSpans };
}
