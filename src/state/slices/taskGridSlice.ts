import type { AppSlice } from './types';
import type {
  PersistedTaskGridPreferencesV1,
  TaskColumnId,
  TaskGridColumnPreference,
  TaskGridSurfaceId,
  TaskGridSurfacePreferences,
} from '@/types/taskGrid';
import {
  cloneTaskGridPreferences,
  createDefaultTaskGridPreferences,
  normalizeTaskGridColumnPreferences,
  normalizeTaskGridScrollX,
  recordRecentTaskColumnId,
  resolveLayoutColumnsForProject,
} from '@/engine/taskGrid/preferences';
import { readTaskGridPreferences, saveTaskGridPreferences, type SettingWriteOrigin } from '@/utils/settingsStore';
import { sameValue } from '@/utils/sameValue';
import { refreshOnSiteHostArrival, siteHostSettingWriteHeld } from '@/services/fileAccess/siteHostSettings';
import type { ColumnConfig } from '@/types/view';
import { recordGridPreferenceHistoryDelta } from '../sessionHistory';
import { clearLegacyViewColumns } from '../layoutView';

interface PendingLegacyTaskGridColumns {
  projectId: string;
  columns: readonly ColumnConfig[];
}

export interface TaskGridSlice {
  taskGridSurfaces: Record<TaskGridSurfaceId, TaskGridSurfacePreferences>;
  recentTaskColumns: TaskColumnId[];
  taskGridAutoWriteAllowed: boolean;
  persistTaskGridPreferences: () => void;
  hydrateTaskGridPreferences: (
    preferences: PersistedTaskGridPreferencesV1,
    options?: { autoWrite?: boolean; retryInitialSave?: boolean },
  ) => void;
  applyAutoFitTaskGridColumns: (surface: TaskGridSurfaceId, columns: readonly TaskGridColumnPreference[]) => void;
  setTaskGridColumns: (surface: TaskGridSurfaceId, columns: readonly TaskGridColumnPreference[]) => void;
  commitTaskGridColumns: (
    surface: TaskGridSurfaceId,
    label: string,
    columns: readonly TaskGridColumnPreference[],
    addedColumnId?: TaskColumnId,
  ) => void;
  setTaskGridScrollX: (surface: TaskGridSurfaceId, scrollX: number) => void;
  applyTaskGridLayoutColumns: (columns: readonly TaskGridColumnPreference[]) => void;
  stageLegacyTaskGridColumns: (projectId: string, columns: readonly ColumnConfig[] | undefined) => void;
  peekPendingLegacyTaskGridColumns: () => PendingLegacyTaskGridColumns | null;
}

function persistedTaskGridPreferences(
  state: Pick<TaskGridSlice, 'taskGridSurfaces' | 'recentTaskColumns'>,
): PersistedTaskGridPreferencesV1 {
  return {
    version: 1,
    surfaces: {
      'gantt-task-grid': {
        columns: state.taskGridSurfaces['gantt-task-grid'].columns.map(column => ({ ...column })),
        scrollX: state.taskGridSurfaces['gantt-task-grid'].scrollX,
      },
      'full-task-grid': {
        columns: state.taskGridSurfaces['full-task-grid'].columns.map(column => ({ ...column })),
        scrollX: state.taskGridSurfaces['full-task-grid'].scrollX,
      },
    },
    recent: [...state.recentTaskColumns],
  };
}

const initial = createDefaultTaskGridPreferences({
  projectId: '', activityCodeTypeIds: [], customFieldDefIds: [],
});

const TASK_GRID_SCROLL_PERSIST_DELAY_MS = 120;

function refreshIfGridChanged({ taskGridSurfaces: surfaces, recentTaskColumns: recent }: TaskGridSlice) {
  refreshOnSiteHostArrival('ops-taskGridPreferences', () => {
    const shared = readTaskGridPreferences();
    return shared.status === 'valid' && !sameValue(shared.value, { version: 1, surfaces, recent });
  });
}

export const createTaskGridSlice: AppSlice<TaskGridSlice> = (set, get) => {
  let preferencesReady = false;
  let pendingLegacyColumns: PendingLegacyTaskGridColumns | null = null;
  let retryInitialSave = false;
  const beforeFit = new Map<TaskGridSurfaceId, readonly TaskGridColumnPreference[]>();
  const pendingScroll = new Map<TaskGridSurfaceId, number>();
  let scrollPersistenceTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelScheduledScrollPersistence = () => {
    pendingScroll.clear();
    if (scrollPersistenceTimer === null) return;
    clearTimeout(scrollPersistenceTimer);
    scrollPersistenceTimer = null;
  };

  const persistAll = (origin: SettingWriteOrigin) => {
    cancelScheduledScrollPersistence();
    if (!saveTaskGridPreferences(persistedTaskGridPreferences(get()), origin)) return;
    beforeFit.clear();
    retryInitialSave = false;
    if (!get().taskGridAutoWriteAllowed) set((state) => { state.taskGridAutoWriteAllowed = true; });
  };

  const persistTaskGridPreferences = () => {
    beforeFit.clear();
    persistAll('user');
  };

  const persistViewport = (fit?: TaskGridSurfaceId, previous?: readonly TaskGridColumnPreference[]) => {
    const { taskGridSurfaces, taskGridAutoWriteAllowed } = get();
    const scrolled = [...pendingScroll.keys()].filter(id => pendingScroll.get(id) !== taskGridSurfaces[id].scrollX);
    cancelScheduledScrollPersistence();
    if (!taskGridAutoWriteAllowed || (!scrolled.length && !fit) || siteHostSettingWriteHeld('ops-taskGridPreferences')) return;
    const latest = readTaskGridPreferences();
    if (latest.status === 'invalid' || (latest.status === 'missing' && !retryInitialSave)) return;
    refreshIfGridChanged(get());
    if (latest.status === 'missing') return persistAll('start');
    retryInitialSave = false;
    const { surfaces } = latest.value;
    let changed = false;
    for (const id of scrolled) {
      const target = surfaces[id];
      const x = taskGridSurfaces[id].scrollX;
      if (!Number.isFinite(target?.scrollX) || target.scrollX === x) continue;
      target.scrollX = x;
      changed = true;
    }
    if (fit && previous && beforeFit.has(fit)) {
      const current = surfaces[fit]?.columns;
      const measured = taskGridSurfaces[fit].columns;
      if (sameValue(current, measured)) {
        beforeFit.delete(fit);
      } else if (sameValue(current, previous) || sameValue(current, beforeFit.get(fit))) {
        surfaces[fit].columns = measured;
        if (saveTaskGridPreferences(latest.value, 'start')) beforeFit.delete(fit);
        else beforeFit.set(fit, current);
        return;
      }
    }
    if (changed) saveTaskGridPreferences(latest.value, 'start');
  };

  const scheduleScrollPersistence = (surface: TaskGridSurfaceId, previous: number) => {
    if (!pendingScroll.has(surface)) pendingScroll.set(surface, previous);
    if (scrollPersistenceTimer !== null) clearTimeout(scrollPersistenceTimer);
    scrollPersistenceTimer = setTimeout(persistViewport, TASK_GRID_SCROLL_PERSIST_DELAY_MS);
  };

  const markPreferencesReady = () => {
    preferencesReady = true;
    pendingLegacyColumns = null;
  };

  return {
    taskGridSurfaces: initial.surfaces,
    recentTaskColumns: initial.recent,
    taskGridAutoWriteAllowed: false,
    persistTaskGridPreferences,

    hydrateTaskGridPreferences: (preferences, options) => {
      const normalized = cloneTaskGridPreferences(preferences);
      cancelScheduledScrollPersistence();
      beforeFit.clear();
      retryInitialSave = options?.retryInitialSave === true;
      markPreferencesReady();
      set((state) => {
        state.taskGridAutoWriteAllowed = options?.autoWrite !== false;
        state.taskGridSurfaces = normalized.surfaces;
        state.recentTaskColumns = normalized.recent;
        clearLegacyViewColumns(state.view);
      });
    },

    setTaskGridColumns: (surface, columns) => {
      const normalized = normalizeTaskGridColumnPreferences(columns);
      if (normalized === null) return;
      markPreferencesReady();
      set((state) => {
        state.taskGridSurfaces[surface].columns = normalized;
      });
      persistTaskGridPreferences();
    },

    applyAutoFitTaskGridColumns: (surface, columns) => {
      if (!get().taskGridAutoWriteAllowed) return;
      if (siteHostSettingWriteHeld('ops-taskGridPreferences')) return;
      const normalized = normalizeTaskGridColumnPreferences(columns);
      if (normalized === null) return;
      const previous = get().taskGridSurfaces[surface].columns;
      if (!beforeFit.has(surface)) beforeFit.set(surface, previous);
      set((state) => {
        state.taskGridSurfaces[surface].columns = normalized;
      });
      if (get().taskGridSurfaces[surface].columns === normalized) persistViewport(surface, previous);
    },

    commitTaskGridColumns: (surface, label, columns, addedColumnId) => {
      const normalized = normalizeTaskGridColumnPreferences(columns);
      if (normalized === null) return;
      let recorded = false;
      set((state) => {
        const before = state.taskGridSurfaces[surface];
        const after: TaskGridSurfacePreferences = {
          columns: normalized.map(column => ({ ...column })),
          scrollX: before.scrollX,
        };
        recorded = recordGridPreferenceHistoryDelta(state, label, surface, before, after) !== null;
        if (!recorded) return;
        state.taskGridSurfaces[surface] = after;
        if (addedColumnId !== undefined) {
          state.recentTaskColumns = recordRecentTaskColumnId(state.recentTaskColumns, addedColumnId);
        }
      });
      if (!recorded) return;
      markPreferencesReady();
      persistTaskGridPreferences();
    },

    setTaskGridScrollX: (surface, scrollX) => {
      const normalized = normalizeTaskGridScrollX(scrollX);
      const state = get();
      const previous = state.taskGridSurfaces[surface].scrollX;
      if (normalized === null || normalized === previous || siteHostSettingWriteHeld('ops-taskGridPreferences')) return;
      if (state.taskGridAutoWriteAllowed) scheduleScrollPersistence(surface, previous);
      set((draft) => {
        draft.taskGridSurfaces[surface].scrollX = normalized;
      });
    },

    applyTaskGridLayoutColumns: (columns) => {
      const state = get();
      const surface: TaskGridSurfaceId = state.ui.activeRibbonTab === 'table'
        ? 'full-task-grid'
        : 'gantt-task-grid';
      const resolved = resolveLayoutColumnsForProject(columns, {
        projectId: state.project.id,
        activityCodeTypeIds: state.activityCodeTypes.map(type => type.id),
        customFieldDefIds: state.customFieldDefs.map(def => def.id),
      });
      state.setTaskGridColumns(surface, resolved);
    },

    stageLegacyTaskGridColumns: (projectId, columns) => {
      if (preferencesReady) return;
      pendingLegacyColumns = columns === undefined ? null : { projectId, columns };
    },

    peekPendingLegacyTaskGridColumns: () => pendingLegacyColumns && ({
      projectId: pendingLegacyColumns.projectId,
      columns: pendingLegacyColumns.columns.map(column => ({
        ...column,
        field: { ...column.field },
      })),
    }),
  };
};
