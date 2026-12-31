import { freeze, Immer, isDraft, type Draft } from 'immer';
import type { StateCreator } from 'zustand';
import type {} from 'zustand/middleware/immer';
import { freezeArray, isFrozenArray } from '@/utils/collections';
import type { AppState, AppStore } from './appStoreFactory';

const edits = new Immer({ autoFreeze: false });

export function editStore(state: AppState, change: (draft: Draft<AppState>) => void): AppState {
  const next = edits.produce(state, change);
  return freezeRecord(next);
}

export function freezeRecord<T extends object>(next: T): T {
  if (Object.isFrozen(next) || isDraft(next)) return next;
  freeze(next);
  for (const value of Object.values(next)) {
    if (Array.isArray(value)) {
      if (isFrozenArray(value) || isDraft(value)) continue;
      freezeArray(value);
      value.forEach(item => freeze(item, true));
    } else freeze(value, true);
  }
  return next;
}

type WithDrafts = [['zustand/immer', never]];

export function withStoreDrafts(create: StateCreator<AppState, WithDrafts>): StateCreator<AppState, [], WithDrafts> {
  return (set, get, api) => {
    const update: AppStore['setState'] = (action, replace?: boolean) => {
      const next = typeof action === 'function' ? editStore(get(), action) : action;
      if (replace) set(next as AppState, true);
      else set(next);
    };
    return create(update, get, Object.assign(api, { setState: update }));
  };
}
