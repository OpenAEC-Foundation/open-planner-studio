import type { WriteIFCInput } from '../ifcWriter';
import type { Task } from '@/types/task';

type PathPart = string | number | { readonly id: string };
type Path = readonly PathPart[];

export type IfcEdit =
  | { readonly path: Path; readonly kind: 'set'; readonly value: unknown }
  | { readonly path: Path; readonly kind: 'remove' }
  | { readonly path: Path; readonly kind: 'order'; readonly keys: readonly string[] };

export interface TaskRename {
  readonly id: string;
  readonly name: string;
}

export function taskRenameIntent(before: WriteIFCInput, after: WriteIFCInput): TaskRename | undefined {
  return renameFromEdits(describeIfcEdits(before, after));
}

function renameFromEdits(edits: readonly IfcEdit[]): TaskRename | undefined {
  const [edit] = edits;
  if (edits.length !== 1 || edit.kind !== 'set' || edit.path.length !== 3 || typeof edit.value !== 'string' || !edit.value.trim()) return undefined;
  const [collection, target, field] = edit.path;
  return collection === 'tasks' && typeof target === 'object' && field === 'name' ? { id: target.id, name: edit.value } : undefined;
}

export interface TaskTimeEdit {
  readonly position: number;
  readonly id: Task['id'];
  readonly time: Task['time'];
  readonly status: Task['status'];
}

export type TaskSaveIntent = { readonly kind: 'rename'; readonly edit: TaskRename }
  | { readonly kind: 'task-time'; readonly edits: readonly TaskTimeEdit[] };

const planEditFields = new Set(['tasks', 'writeMode']);
const taskTimeFields = new Set(['time', 'status']);

export function taskSaveIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (!sameFields(before, after, planEditFields) || before.tasks.length !== after.tasks.length) return undefined;
  const touched: TaskTimeEdit[] = [];
  for (let position = 0; position < after.tasks.length; position++) {
    const old = before.tasks[position], next = after.tasks[position];
    if (old === next) continue;
    if (!sameFields(old, next, taskTimeFields)) {
      const rename = touched.length === 0 ? taskRenameIntent(before, after) : undefined;
      return rename && { kind: 'rename', edit: rename };
    }
    if (!sameWriteValue(old.time, next.time) || old.status !== next.status) {
      touched.push({ position, id: next.id, time: next.time, status: next.status });
    }
  }
  return touched.length > 0 ? { kind: 'task-time', edits: touched } : undefined;
}

type Fields = Readonly<Record<string, unknown>>;
const has = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);

function isRecord(value: unknown): value is Fields {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function byId(values: readonly unknown[]): Map<string, Fields> | undefined {
  const indexed = new Map<string, Fields>();
  for (const value of values) {
    if (!isRecord(value) || typeof value.id !== 'string' || indexed.has(value.id)) return undefined;
    indexed.set(value.id, value);
  }
  return indexed;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);
}

function sameFields(before: object, after: object, omit?: ReadonlySet<string>): boolean {
  const keys = (value: object) => omit ? Object.keys(value).filter(key => !omit.has(key)) : Object.keys(value);
  const left = keys(before), right = keys(after);
  const a = before as Fields, b = after as Fields;
  return left.length === right.length && left.every((key, index) => key === right[index] && sameWriteValue(a[key], b[key]));
}

function sameWriteValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => has(b, i) && sameWriteValue(value, b[i]))
      && b.every((_, i) => has(a, i));
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) return sameBytes(a, b);
  return isRecord(a) && isRecord(b) && sameFields(a, b);
}

export function describeIfcEdits(before: WriteIFCInput, after: WriteIFCInput): readonly IfcEdit[] {
  const edits: IfcEdit[] = [];
  function compare(a: unknown, b: unknown, path: Path): void {
    if (Object.is(a, b)) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      const old = byId(a), next = byId(b);
      if (old && next) {
        const keys = [...next.keys()];
        if (a.length !== b.length || [...old.keys()].some((id, index) => id !== keys[index])) {
          edits.push({ path, kind: 'order', keys });
        }
        for (const id of old.keys()) if (!next.has(id)) edits.push({ path: [...path, { id }], kind: 'remove' });
        for (const [id, value] of next) compare(old.get(id), value, [...path, { id }]);
      } else {
        for (let index = 0; index < Math.max(a.length, b.length); index++) {
          if (!has(b, index)) {
            if (has(a, index)) edits.push({ path: [...path, index], kind: 'remove' });
          } else if (!has(a, index)) edits.push({ path: [...path, index], kind: 'set', value: b[index] });
          else compare(a[index], b[index], [...path, index]);
        }
        if (a.length !== b.length) edits.push({ path: [...path, 'length'], kind: 'set', value: b.length });
      }
      return;
    }
    if (isRecord(a) && isRecord(b)) {
      const saved = (key: string) => path.length > 0 || key !== 'writeMode';
      const beforeKeys = Object.keys(a).filter(saved), afterKeys = Object.keys(b).filter(saved);
      const defaultOrder = [...beforeKeys.filter(key => has(b, key)), ...afterKeys.filter(key => !has(a, key))];
      if (afterKeys.some((key, index) => key !== defaultOrder[index])) edits.push({ path, kind: 'order', keys: afterKeys });
      for (const key of beforeKeys) {
        if (!has(b, key)) edits.push({ path: [...path, key], kind: 'remove' });
      }
      for (const key of afterKeys) {
        if (has(a, key)) compare(a[key], b[key], [...path, key]);
        else edits.push({ path: [...path, key], kind: 'set', value: b[key] });
      }
      return;
    }
    if (a instanceof Uint8Array && b instanceof Uint8Array && sameBytes(a, b)) return;
    edits.push({ path, kind: 'set', value: b });
  }
  compare(before, after, []);
  return edits;
}
