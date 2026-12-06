import { castDraft, current, isDraft } from 'immer';
import { IFC_SAVE_SOURCE_FIELDS, buildWriteIFCInput } from '@/services/documentData';
import { carriedJsonArgs, carriedJsonDependencies, survivingUnreadableJsonWith, type CarriedJsonSource } from '@/services/ifc/ifcWriter';
import type { UnreadableOpsJson } from '@/services/importTypes';
import type { AppState } from './appStore';
import { currentAppState } from './immerDraft';

const checked = new WeakMap<readonly UnreadableOpsJson[], readonly unknown[]>();

const settled = <T>(value: T): T => (isDraft(value) ? current(value) : value);

const peek = <T>(parent: T, key: PropertyKey): unknown =>
  (isDraft(parent) ? Object.getOwnPropertyDescriptor(parent, key)?.value : (parent as Record<PropertyKey, unknown>)[key]);

const field = <K extends keyof AppState>(state: AppState, key: K): AppState[K] => settled(peek(state, key) as AppState[K]);

function once<T>(read: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) { value = read(); done = true; }
    return value;
  };
}

function carriedSource(state: AppState): CarriedJsonSource {
  const project = once(() => field(state, 'project'));
  const calendar = once(() => field(state, 'calendar'));
  const resources = once(() => field(state, 'resources'));
  const activityCodeTypes = once(() => field(state, 'activityCodeTypes'));
  const customFieldDefs = once(() => field(state, 'customFieldDefs'));
  const calendars = once(() => field(state, 'calendars'));
  const tasks = once(() => peek(state, 'tasks') as AppState['tasks']);
  return {
    get project() { return project(); },
    get calendar() { return calendar(); },
    get tasks() { return tasks(); },
    taskAt: index => settled(peek(tasks(), index) as AppState['tasks'][number] | undefined),
    get resources() { return resources(); },
    get activityCodeTypes() { return activityCodeTypes(); },
    get customFieldDefs() { return customFieldDefs(); },
    get resourceCalendars() { return calendars(); },
    libraryPool: undefined,
  };
}

function sameDependencies(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function markSupersededJson(state: AppState): void {
  const entries = field(state, 'ifcUnreadableJson');
  if (!entries?.some(entry => entry.values.some(value => !value.superseded))) return;
  const source = carriedSource(state);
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
  if (whole) for (const key of IFC_SAVE_SOURCE_FIELDS) dependencies.push(field(state, key));
  if (sameDependencies(checked.get(entries), dependencies)) return;
  const generated = carriedJsonArgs(source, () => buildWriteIFCInput(currentAppState(state), 'merge'));
  const marked = survivingUnreadableJsonWith(entries, true, generated);
  if (marked === entries) checked.set(entries, dependencies);
  else state.ifcUnreadableJson = castDraft(marked ?? null);
}
