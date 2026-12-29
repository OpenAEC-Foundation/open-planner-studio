import { current, isDraft, original, type Draft } from 'immer';
import type { Task } from '@/types/task';
import type { AppState } from './appStore';
import type { ResourceAssignment } from '@/types/resource';

const IMMER_STATE = Symbol.for('immer-state');

interface ImmerDraftState {
  readonly copy_?: object | null;
  readonly base_?: object;
}

const describedValue = (draft: object, key: PropertyKey): unknown => Reflect.getOwnPropertyDescriptor(draft, key)?.value;

const DESCRIBED_DRAFT: ProxyHandler<object> = { get: describedValue };

export function draftTarget(value: unknown): unknown {
  const state = (value as { readonly [IMMER_STATE]?: ImmerDraftState } | null | undefined)?.[IMMER_STATE];
  if (!state) return value;
  const base = state.base_;
  return base ? state.copy_ ?? base : new Proxy(value as object, DESCRIBED_DRAFT);
}

export function draftValue(parent: unknown, key: PropertyKey): unknown {
  const state = (parent as { readonly [IMMER_STATE]?: ImmerDraftState } | null | undefined)?.[IMMER_STATE];
  if (!state) return (parent as Record<PropertyKey, unknown>)[key];
  const base = state.base_;
  return base ? ((state.copy_ ?? base) as Record<PropertyKey, unknown>)[key] : describedValue(parent as object, key);
}

function isAppStateDraft(state: AppState): state is AppState & Draft<AppState> {
  return isDraft(state);
}

export function originalAppState(state: AppState): AppState | null {
  if (!isAppStateDraft(state)) return null;
  return original<AppState>(state) ?? null;
}

export function currentAppState(state: AppState): AppState {
  if (!isAppStateDraft(state)) return state;
  return current<AppState>(state);
}

export function taskIndexById(s: Pick<AppState, 'tasks'>, id: string): number {
  const base = isDraft(s.tasks) ? original(s.tasks) : undefined;
  if (base) {
    const i = base.findIndex((t) => t.id === id);
    if (i >= 0 && i < s.tasks.length && s.tasks[i].id === id) return i;
  }
  return s.tasks.findIndex((t) => t.id === id);
}

export function taskAssignmentDrafts(s: Pick<AppState, 'assignments'>, taskId: string): ResourceAssignment[] {
  const base = isDraft(s.assignments) ? original(s.assignments) : undefined;
  if (base && base.length === s.assignments.length) {
    const out: ResourceAssignment[] = [];
    let intact = true;
    for (let i = 0; i < base.length && intact; i++) {
      if (base[i].taskId !== taskId) continue;
      const draft = s.assignments[i];
      if (draft.id === base[i].id && draft.taskId === taskId) out.push(draft);
      else intact = false;
    }
    if (intact) return out;
  }
  return s.assignments.filter((a) => a.taskId === taskId);
}

export function assignmentDraftsForTaskEdit(
  s: Pick<AppState, 'assignments'>, taskId: string, patch: Partial<Task>, hasTimePatch = false,
): ResourceAssignment[] {
  return hasTimePatch || patch.time || 'calendarId' in patch || 'workRule' in patch ? taskAssignmentDrafts(s, taskId) : [];
}

export function indexAssignmentDrafts(
  source: readonly ResourceAssignment[], drafts: ResourceAssignment[], tasks?: { has: (id: string) => boolean },
): Map<string, ResourceAssignment[]> {
  const groups = new Map<string, ResourceAssignment[]>();
  for (let index = 0; index < source.length; index++) {
    if (tasks && !tasks.has(source[index].taskId)) continue;
    const assignment = drafts[index];
    const current = groups.get(assignment.taskId);
    if (current) current.push(assignment);
    else groups.set(assignment.taskId, [assignment]);
  }
  return groups;
}

export function baseList(list: readonly string[]): readonly string[] {
  return isDraft(list) ? original<string[]>(list as string[] & Draft<string[]>) ?? list : list;
}
