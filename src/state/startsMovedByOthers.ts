import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import type { GridIntent } from '@/types/taskGrid';
import type { Task } from '@/types/task';
import { hasOwn } from '@/utils/guards';
import { editableStart } from '@/utils/taskDates';
import type { NotifyInput } from './slices/types';

export function startsMovedByOthers(
  tasks: readonly Task[], moved: Readonly<Record<string, string>>,
): { readonly intents: GridIntent[]; readonly notice: NotifyInput } | null {
  const intents: GridIntent[] = [];
  const names: string[] = [];
  for (const task of tasks) {
    if (!hasOwn(moved, task.id)) continue;
    const current = editableStart(task);
    const clock = current.indexOf('T');
    const value = moved[task.id] + (clock < 0 ? 'T00:00' : current.slice(clock));
    if (value === current) continue;
    intents.push({ kind: 'cell-edit', taskId: task.id, columnId: taskColumnId('task.time.start'), route: 'task-schedule', value });
    names.push(task.name || task.id);
  }
  if (intents.length === 0) return null;
  const notice: NotifyInput = names.length === 1
    ? { severity: 'info', messageKey: 'notifications.startMovedByOther', params: { name: names[0] }, sticky: true }
    : { severity: 'info', messageKey: 'notifications.startsMovedByOthers', params: { count: names.length }, sticky: true };
  return { intents, notice };
}
