import { castDraft, current, isDraft } from 'immer';
import { IFC_SAVE_SOURCE_FIELDS, buildWriteIFCInput } from '@/services/documentData';
import { carriedJsonArgs, carriedJsonDependencies, survivingUnreadableJsonWith, type CarriedJsonSource } from '@/services/ifc/ifcWriter';
import type { UnreadableOpsJson } from '@/services/importTypes';
import type { Task } from '@/types/task';
import type { AppState } from './appStore';
import { currentAppState } from './immerDraft';

interface Reads {
  readonly fields: ReadonlyMap<keyof AppState, unknown>;
  readonly tasks: unknown;
  readonly allTasks: boolean;
  readonly slots: ReadonlyMap<number, unknown>;
}

const NOT_READ = Symbol('niet gelezen');

const checked = new WeakMap<readonly UnreadableOpsJson[], readonly unknown[]>();
const unchangedSince = new WeakMap<readonly UnreadableOpsJson[], Reads>();

const settled = <T>(value: T): T => (isDraft(value) ? current(value) : value);

const peek = (parent: unknown, key: PropertyKey): unknown =>
  (isDraft(parent) ? Object.getOwnPropertyDescriptor(parent, key)?.value : (parent as Record<PropertyKey, unknown>)[key]);

class StateSource implements CarriedJsonSource {
  readonly libraryPool = undefined;
  readonly fields = new Map<keyof AppState, unknown>();
  readonly slots = new Map<number, unknown>();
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

  readonly taskAt = (index: number): Task | undefined => {
    const raw = peek(this.rawTasks, index);
    this.slots.set(index, raw);
    return settled(raw) as Task | undefined;
  };

  reads(): Reads | undefined {
    const draftTasks = isDraft(this.raw);
    if (this.allTasks && draftTasks) return undefined;
    for (const raw of this.fields.values()) if (isDraft(raw)) return undefined;
    for (const raw of this.slots.values()) if (isDraft(raw)) return undefined;
    return { fields: this.fields, tasks: draftTasks ? NOT_READ : this.raw, allTasks: this.allTasks, slots: this.slots };
  }
}

function unchanged(state: AppState, reads: Reads): boolean {
  for (const [key, raw] of reads.fields) if (peek(state, key) !== raw) return false;
  if (!reads.allTasks && reads.slots.size === 0) return true;
  const tasks = peek(state, 'tasks');
  if (tasks === reads.tasks) return true;
  if (reads.allTasks) return false;
  for (const [at, raw] of reads.slots) if (peek(tasks, at) !== raw) return false;
  return true;
}

function sameDependencies(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function markSupersededJson(state: AppState): void {
  const entries = settled(peek(state, 'ifcUnreadableJson') as AppState['ifcUnreadableJson']);
  if (!entries?.some(entry => entry.values.some(value => !value.superseded))) return;
  const reads = unchangedSince.get(entries);
  if (reads && unchanged(state, reads)) return;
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
      state.ifcUnreadableJson = castDraft(marked ?? null);
      return;
    }
    checked.set(entries, dependencies);
  }
  const seen = source.reads();
  if (seen) unchangedSince.set(entries, seen);
  else unchangedSince.delete(entries);
}
