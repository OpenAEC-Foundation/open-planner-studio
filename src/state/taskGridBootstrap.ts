import type { AppState } from './appStore';
import type { ColumnConfig } from '@/types/view';
import type { PersistedTaskGridPreferencesV1 } from '@/types/taskGrid';
import { readTaskGridPreferences, saveTaskGridPreferences } from '@/utils/settingsStore';
import {
  cloneTaskGridPreferences,
  createDefaultTaskGridPreferences,
  legacyDocumentColumnsToTaskGridPreferences,
  normalizePersistedTaskGridPreferences,
} from '@/engine/taskGrid/preferences';

interface TaskGridBootstrapStore {
  getState: () => AppState;
}

type TaskGridBootstrapOutcome = 'valid' | 'migrated' | 'invalid-fallback';

function sourceSnapshot(state: AppState): {
  defaults: PersistedTaskGridPreferencesV1;
  legacy: { projectId: string; columns: readonly ColumnConfig[] } | null;
} {
  const defaults = createDefaultTaskGridPreferences({
    projectId: state.project.id,
    activityCodeTypeIds: state.activityCodeTypes.map(type => type.id),
    customFieldDefIds: state.customFieldDefs.map(def => def.id),
  });
  const directLegacyColumns = (state.view as typeof state.view & {
    columns?: ColumnConfig[];
  }).columns;
  return {
    defaults,
    legacy: directLegacyColumns !== undefined
      ? { projectId: state.project.id, columns: directLegacyColumns }
      : state.peekPendingLegacyTaskGridColumns(),
  };
}

export async function bootstrapTaskGridPreferences(
  store: TaskGridBootstrapStore,
): Promise<TaskGridBootstrapOutcome> {
  const currentSource = sourceSnapshot(store.getState());
  const result = readTaskGridPreferences();
  if (result.status === 'valid') {
    const preferences = normalizePersistedTaskGridPreferences(result.value, currentSource.defaults);
    if (preferences) {
      store.getState().hydrateTaskGridPreferences(preferences);
      return 'valid';
    }
  }

  const fallback = cloneTaskGridPreferences(currentSource.defaults);
  if (result.status === 'missing') {
    if (currentSource.legacy) {
      fallback.surfaces['full-task-grid'].columns =
        legacyDocumentColumnsToTaskGridPreferences(
          currentSource.legacy.columns, currentSource.legacy.projectId,
        );
    }
    const saved = saveTaskGridPreferences(fallback, 'start');
    store.getState().hydrateTaskGridPreferences(fallback, { retryInitialSave: !saved });
    return 'migrated';
  }

  store.getState().hydrateTaskGridPreferences(fallback, { autoWrite: false });
  return 'invalid-fallback';
}
