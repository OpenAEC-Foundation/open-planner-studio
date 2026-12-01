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

export function taskSaveIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  const edits = describeIfcEdits(before, after);
  const rename = renameFromEdits(edits);
  if (rename) return { kind: 'rename', edit: rename };
  if (edits.length === 0) return undefined;
  const ids = new Set<string>();
  for (const { path } of edits) {
    const [collection, target, field] = path;
    if (collection !== 'tasks' || typeof target !== 'object' || (field !== 'time' && field !== 'status')) return undefined;
    ids.add(target.id);
  }
  const touched: TaskTimeEdit[] = [];
  after.tasks.forEach(({ id, time, status }, position) => {
    if (ids.has(id)) touched.push({ position, id, time, status });
  });
  return touched.length === ids.size ? { kind: 'task-time', edits: touched } : undefined;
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
