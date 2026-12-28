import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { applyAutoFitWidths, cloneColumns, resizeTaskGridColumn, sameTaskGridColumns } from '@/engine/taskGrid/preferences';
import type { CommandCall } from '@/commands/command';
import type {
  TaskColumnId,
  TaskGridColumnPreference,
  TaskGridSurfaceId,
  TaskGridSurfacePreferences,
} from '@/types/taskGrid';
import { startAutoFitScheduler } from '@/engine/taskGrid/autoFitScheduler';
import { isAutoCalcHeld, onAutoCalcReleased } from '@/state/editHold';
import { ColumnChooser, type ColumnChooserLabels, type TaskGridColumnOption } from './ColumnChooser';
import { DataGridCore, type DataGridCoreProps } from './DataGridCore';
import { TASK_GRID_CHOOSER_STRIP } from '@/engine/taskGrid/scrollExtent';
import type { DataGridColumnModel, DataGridColumnSort, DataGridLabels } from './taskGridContext';

const AUTO_FIT_DELAY_MS = 250;

export interface TaskGridLabels extends DataGridLabels {
  chooser: ColumnChooserLabels;
  noColumns: string;
}

type CoreProps = Omit<
  DataGridCoreProps,
  | 'columns'
  | 'labels'
  | 'onResizeStart'
  | 'onResizePreview'
  | 'onResizeCommit'
  | 'onResizeCancel'
  | 'onRemoveColumn'
  | 'onTogglePinned'
  | 'onAutoFitColumn'
  | 'onReorderColumn'
>;

interface TaskGridProps extends CoreProps {
  surfaceId: TaskGridSurfaceId;
  surfacePreferences: Readonly<TaskGridSurfacePreferences>;
  recentColumnIds: readonly TaskColumnId[];
  availableColumns: readonly TaskGridColumnOption[];
  defaultColumns: readonly TaskGridColumnPreference[];
  labels: TaskGridLabels;
  onColumnCommand: (call: CommandCall) => void;
  beforeColumnAction?: () => boolean;
  onComputeAutoFitWidth?: (columnId: TaskColumnId) => Promise<number | null>;
  autoFitColumns?: boolean;
  autoFitPaused?: boolean;
  onApplyAutoFit?: (columns: readonly TaskGridColumnPreference[]) => void;
  chooserOpen?: boolean;
  onChooserOpenChange?: (open: boolean) => void;
  chooserExternalToggleSelector?: string;
  columnSort?: (columnId: TaskColumnId) => DataGridColumnSort | null | undefined;
}

export function TaskGrid({
  surfaceId,
  surfacePreferences,
  recentColumnIds,
  availableColumns,
  defaultColumns,
  labels,
  onColumnCommand,
  beforeColumnAction,
  onComputeAutoFitWidth,
  autoFitColumns = false,
  autoFitPaused = false,
  onApplyAutoFit,
  chooserOpen,
  onChooserOpenChange,
  chooserExternalToggleSelector,
  columnSort,
  ...coreProps
}: TaskGridProps) {
  const [previewWidths, setPreviewWidths] = useState<ReadonlyMap<TaskColumnId, number>>(
    () => new Map(),
  );
  const preferencesRef = useRef(surfacePreferences);
  preferencesRef.current = surfacePreferences;
  const optionsById = useMemo(
    () => new Map(availableColumns.map(option => [option.id, option] as const)),
    [availableColumns],
  );
  const visibleIds = useMemo(
    () => new Set(surfacePreferences.columns
      .filter(column => optionsById.has(column.id))
      .map(column => column.id)),
    [surfacePreferences.columns, optionsById],
  );
  const columns = useMemo<DataGridColumnModel[]>(() => surfacePreferences.columns.flatMap(preference => {
    const option = optionsById.get(preference.id);
    if (!option) return [];
    return [{
      id: preference.id,
      label: option.label,
      width: previewWidths.get(preference.id) ?? preference.width,
      pinned: preference.pinned,
      align: option.align,
      sort: columnSort?.(preference.id),
      headerTooltip: option.headerTooltip,
    }];
  }), [surfacePreferences.columns, optionsById, previewWidths, columnSort]);

  const allowAction = () => beforeColumnAction?.() !== false;

  const columnCommand = (id: CommandCall['id'], params: Record<string, unknown> = {}): boolean => {
    if (!allowAction()) return false;
    onColumnCommand({ id, params: { ...params, surface: surfaceId } });
    return true;
  };
  const resizing = previewWidths.size > 0;

  useEffect(() => {
    if (!autoFitColumns || autoFitPaused || resizing || !onComputeAutoFitWidth || !onApplyAutoFit) return;
    return startAutoFitScheduler({
      delayMs: AUTO_FIT_DELAY_MS,
      isHeld: isAutoCalcHeld,
      onReleased: onAutoCalcReleased,
      run: async ({ isCancelled }) => {
        const before = cloneColumns(preferencesRef.current.columns);
        const widths = new Map<TaskColumnId, number>();
        for (const preference of before) {
          if (preference.manualWidth === true || !optionsById.has(preference.id)) continue;
          const width = await onComputeAutoFitWidth(preference.id);
          if (isCancelled()) return 'done';
          if (width !== null) widths.set(preference.id, width);
        }
        if (isAutoCalcHeld()) return 'blocked';
        const current = preferencesRef.current.columns;
        if (!sameTaskGridColumns(current, before)) return 'done';
        const after = applyAutoFitWidths(current, widths);
        if (!sameTaskGridColumns(current, after)) onApplyAutoFit(after);
        return 'done';
      },
    });
  }, [autoFitColumns, autoFitPaused, resizing, onApplyAutoFit, onComputeAutoFitWidth, optionsById, surfacePreferences.columns]);

  const autoFitColumn = async (columnId: TaskColumnId) => {
    if (!optionsById.has(columnId) || !onComputeAutoFitWidth || !allowAction()) return;
    const before = cloneColumns(preferencesRef.current.columns);
    const width = await onComputeAutoFitWidth(columnId);
    if (width === null || !sameTaskGridColumns(preferencesRef.current.columns, before)) return;
    if (sameTaskGridColumns(before, resizeTaskGridColumn(before, columnId, width, false))) return;
    onColumnCommand({ id: 'column.width', params: { column: columnId, width, fitted: true, surface: surfaceId } });
  };

  return (
    <div
      className="task-grid-shell"
      data-task-grid-surface={surfaceId}
      style={{
        '--task-grid-header-height': `${coreProps.headerHeight}px`,
        '--task-grid-chooser-strip': `${TASK_GRID_CHOOSER_STRIP}px`,
      } as CSSProperties}
    >
      <DataGridCore
        {...coreProps}
        columns={columns}
        labels={labels}
        onRemoveColumn={columnId => { columnCommand('column.remove', { column: columnId }); }}
        onTogglePinned={(columnId, pinned) => { columnCommand('column.pin', { column: columnId, pinned }); }}
        onAutoFitColumn={columnId => { void autoFitColumn(columnId); }}
        onReorderColumn={(draggedId, targetId, placement) => {
          if (draggedId !== targetId) columnCommand('column.move', { column: draggedId, target: targetId, placement });
        }}
        onResizeStart={() => {
          if (!allowAction()) return false;
          setPreviewWidths(new Map());
          return true;
        }}
        onResizePreview={(columnId, width) => {
          setPreviewWidths(current => {
            const next = new Map(current);
            next.set(columnId, width);
            return next;
          });
        }}
        onResizeCommit={(columnId, _before, after) => {
          setPreviewWidths(new Map());
          const current = preferencesRef.current.columns;
          if (!sameTaskGridColumns(current, resizeTaskGridColumn(current, columnId, after, true))) {
            onColumnCommand({ id: 'column.width', params: { column: columnId, width: after, surface: surfaceId } });
          }
        }}
        onResizeCancel={() => setPreviewWidths(new Map())}
      />
      {columns.length === 0 && (
        <div className="task-grid-no-columns" role="status">{labels.noColumns}</div>
      )}
      <ColumnChooser
        options={availableColumns}
        recentIds={recentColumnIds}
        visibleIds={visibleIds}
        labels={labels.chooser}
        open={chooserOpen}
        onOpenChange={onChooserOpenChange}
        externalToggleSelector={chooserExternalToggleSelector}
        beforeOpen={allowAction}
        resetDisabled={sameTaskGridColumns(surfacePreferences.columns, defaultColumns)}
        onReset={() => columnCommand('column.reset')}
        onChoose={option => !visibleIds.has(option.id) && columnCommand('column.add', { column: option.id })}
      />
    </div>
  );
}
