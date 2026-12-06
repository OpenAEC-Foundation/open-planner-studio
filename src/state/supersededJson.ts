import { castDraft, current, isDraft } from 'immer';
import { IFC_SAVE_SOURCE_FIELDS, buildWriteIFCInput } from '@/services/documentData';
import { carriedJsonArgs, carriedJsonDependencies, survivingUnreadableJsonWith, type CarriedJsonSource } from '@/services/ifc/ifcWriter';
import type { UnreadableOpsJson } from '@/services/importTypes';
import type { AppState } from './appStore';
import { currentAppState } from './immerDraft';

const checked = new WeakMap<readonly UnreadableOpsJson[], readonly unknown[]>();

const settled = <T>(value: T): T => (isDraft(value) ? current(value) : value);

function once<T>(read: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) { value = read(); done = true; }
    return value;
  };
}

function carriedSource(state: AppState): CarriedJsonSource {
  const project = once(() => settled(state.project));
  const calendar = once(() => settled(state.calendar));
  const tasks = once(() => settled(state.tasks));
  const resources = once(() => settled(state.resources));
  const activityCodeTypes = once(() => settled(state.activityCodeTypes));
  const customFieldDefs = once(() => settled(state.customFieldDefs));
  const calendars = once(() => settled(state.calendars));
  return {
    get project() { return project(); },
    get calendar() { return calendar(); },
    get tasks() { return tasks(); },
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
  const entries = settled(state.ifcUnreadableJson);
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
  if (whole) for (const field of IFC_SAVE_SOURCE_FIELDS) dependencies.push(settled(state[field]));
  if (sameDependencies(checked.get(entries), dependencies)) return;
  const generated = carriedJsonArgs(source, () => buildWriteIFCInput(currentAppState(state), 'merge'));
  const marked = survivingUnreadableJsonWith(entries, true, generated);
  if (marked === entries) checked.set(entries, dependencies);
  else state.ifcUnreadableJson = castDraft(marked ?? null);
}
