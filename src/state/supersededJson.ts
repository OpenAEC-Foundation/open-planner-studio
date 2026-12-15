import { castDraft, current, isDraft, original } from 'immer';
import { IFC_SAVE_SOURCE_FIELDS, buildWriteIFCInput } from '@/services/documentData';
import { carriedJsonArgs, carriedJsonDependencies, survivingUnreadableJsonWith, type CarriedJsonSource } from '@/services/ifc/ifcWriter';
import type { UnreadableOpsJson } from '@/services/importTypes';
import type { Task } from '@/types/task';
import type { AppState } from './appStore';
import { currentAppState, draftTarget, draftValue as peek } from './immerDraft';

interface Reads {
  readonly fields: readonly unknown[];
  readonly tasks: unknown;
  readonly allTasks: boolean;
  readonly slots: readonly SlotCheck[];
}

interface SlotCheck {
  readonly at: number;
  readonly task: unknown;
  readonly keys: readonly unknown[];
}

interface SlotRead {
  readonly task: unknown;
  readonly keys: Map<keyof Task, unknown>;
}

const NOT_READ = Symbol('niet gelezen');

const checked = new WeakMap<readonly UnreadableOpsJson[], readonly unknown[]>();
const unchangedSince = new WeakMap<readonly UnreadableOpsJson[], Reads>();

const settled = <T>(value: T): T => (isDraft(value) ? current(value) : value);

class StateSource implements CarriedJsonSource {
  readonly libraryPool = undefined;
  readonly fields = new Map<keyof AppState, unknown>();
  readonly slots = new Map<number, SlotRead>();
  private readonly values = new Map<keyof AppState, unknown>();
  private raw: unknown = NOT_READ;
  allTasks = false;

  constructor(private readonly state: AppState) {}

  field<K extends keyof AppState>(key: K): AppState[K] {
    if (this.values.has(key)) return this.values.get(key) as AppState[K];
    const raw = peek(this.state, key);
    this.fields.set(key, raw);
    const value = settled(raw) as AppState[K];
    this.values.set(key, value);
    return value;
  }

  get rawTasks(): unknown {
    if (this.raw === NOT_READ) this.raw = peek(this.state, 'tasks');
    return this.raw;
  }

  get project() { return this.field('project'); }
  get calendar() { return this.field('calendar'); }
  get resources() { return this.field('resources'); }
  get activityCodeTypes() { return this.field('activityCodeTypes'); }
  get customFieldDefs() { return this.field('customFieldDefs'); }
  get resourceCalendars() { return this.field('calendars'); }

  get tasks(): AppState['tasks'] {
    this.allTasks = true;
    return this.rawTasks as AppState['tasks'];
  }

  readonly taskField = <K extends keyof Task>(index: number, key: K): Task[K] | undefined => {
    let read = this.slots.get(index);
    if (!read) this.slots.set(index, read = { task: peek(this.rawTasks, index), keys: new Map() });
    const raw = read.task === undefined ? undefined : peek(read.task, key);
    read.keys.set(key, raw);
    return settled(raw) as Task[K] | undefined;
  };

  readonly taskIndexOf = (id: string, hint: number | undefined): number | undefined => {
    if (hint !== undefined && this.taskField(hint, 'id') === id) return hint;
    const raw = this.rawTasks as AppState['tasks'];
    const at = (isDraft(raw) ? original(raw)! : raw).findIndex(task => task.id === id);
    if (at >= 0 && this.taskField(at, 'id') === id) return at;
    this.allTasks = true;
    for (let index = 0, count = peek(raw, 'length') as number; index < count; index++) {
      if (peek(peek(raw, index), 'id') === id) return index;
    }
    return undefined;
  };

  reads(): Reads | undefined {
    const draftTasks = isDraft(this.raw);
    if (this.allTasks && draftTasks) return undefined;
    const fields: unknown[] = [];
    for (const [key, raw] of this.fields) {
      if (isDraft(raw)) return undefined;
      fields.push(key, raw);
    }
    const slots: SlotCheck[] = [];
    for (const [at, read] of this.slots) {
      const keys: unknown[] = [];
      for (const [key, raw] of read.keys) {
        if (isDraft(raw)) return undefined;
        keys.push(key, raw);
      }
      slots.push({ at, task: isDraft(read.task) ? NOT_READ : read.task, keys });
    }
    return { fields, tasks: draftTasks ? NOT_READ : this.raw, allTasks: this.allTasks, slots };
  }
}

function unchanged(root: Record<PropertyKey, unknown>, reads: Reads): boolean {
  const fields = reads.fields;
  for (let i = 0; i < fields.length; i += 2) if (root[fields[i] as PropertyKey] !== fields[i + 1]) return false;
  const slots = reads.slots;
  if (!reads.allTasks && slots.length === 0) return true;
  const tasks = root.tasks;
  if (tasks === reads.tasks) return true;
  if (reads.allTasks) return false;
  const list = draftTarget(tasks) as readonly unknown[];
  for (let s = 0; s < slots.length; s++) {
    const slot = slots[s];
    const task = list[slot.at];
    if (task === slot.task) continue;
    if (task === undefined || slot.task === undefined) return false;
    const own = draftTarget(task) as Record<PropertyKey, unknown>;
    const keys = slot.keys;
    for (let i = 0; i < keys.length; i += 2) if (own[keys[i] as PropertyKey] !== keys[i + 1]) return false;
  }
  return true;
}

function sameDependencies(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function markSupersededJson(state: AppState): void {
  settleSupersededJson(state, true);
}

export function primeSupersededJson(state: AppState): void {
  settleSupersededJson(state, false);
}

function settleSupersededJson(state: AppState, write: boolean): void {
  const root = draftTarget(state) as Record<PropertyKey, unknown>;
  const raw = root.ifcUnreadableJson as AppState['ifcUnreadableJson'];
  const reads = raw ? unchangedSince.get(raw) : undefined;
  if (reads && unchanged(root, reads)) return;
  const entries = settled(raw);
  if (!entries?.some(entry => entry.values.some(value => !value.superseded))) return;
  const source = new StateSource(state);
  const dependencies: unknown[] = [];
  let whole = false;
  for (const entry of entries) {
    for (const value of entry.values) {
      if (value.superseded) continue;
      const owned = carriedJsonDependencies(value, source);
      if (owned) dependencies.push(...owned);
      else whole = true;
    }
  }
  if (whole) for (const key of IFC_SAVE_SOURCE_FIELDS) dependencies.push(source.field(key));
  if (!sameDependencies(checked.get(entries), dependencies)) {
    const generated = carriedJsonArgs(source, () => buildWriteIFCInput(currentAppState(state), 'merge'));
    const marked = survivingUnreadableJsonWith(entries, true, generated);
    if (marked !== entries) {
      if (write) state.ifcUnreadableJson = castDraft(marked ?? null);
      return;
    }
    checked.set(entries, dependencies);
  }
  const seen = source.reads();
  if (seen) unchangedSince.set(entries, seen);
  else unchangedSince.delete(entries);
}
