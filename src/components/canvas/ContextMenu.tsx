import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useAppData } from '@/hooks/useCommand';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { CommandCall } from '@/commands/command';
import { isCommandEnabled, runCommand, runInOrder } from '@/state/runCommand';
import { isTreeMode } from '@/engine/view/visibleRows';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { Icon } from '@/components/icons';

interface ContextMenuGroupInfo {
  key: string;
  collapsed: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  task: Task | null;
  barHit: boolean;
  group: ContextMenuGroupInfo | null;
  calendars: WorkCalendar[];
  onClose: () => void;
  addRelationDisabledReason?: string;
  splitGapIndex?: number | null;
  clickDate?: string | null;
  showViewItems?: boolean;
  onNewTask?: (taskId: string) => void;
}

const PRIORITY_LOW = 100;
const PRIORITY_NORMAL = 500;
const PRIORITY_HIGH = 900;

export const CONTEXT_MENU_CONTAINER_CLASS =
  'fixed z-[var(--z-contextmenu)] max-h-screen overflow-y-auto overscroll-contain bg-surface border border-border rounded-[8px] shadow-[var(--shadow-pop)] py-1 min-w-[180px]';
export const CONTEXT_MENU_ITEM_CLASS =
  'w-full text-left px-3 py-1.5 text-small leading-4 hover:bg-surface-hover transition-colors flex items-center gap-1.5';

export function placeMenuInViewport(menu: HTMLElement, x: number, y: number) {
  const { width, height } = menu.getBoundingClientRect();
  return {
    left: Math.max(0, Math.min(x, window.innerWidth - width)),
    top: Math.max(0, Math.min(y, window.innerHeight - height)),
  };
}

export function ContextMenu({
  x, y, task, barHit, group, calendars, onClose, addRelationDisabledReason,
  splitGapIndex = null, clickDate = null, showViewItems = true, onNewTask,
}: ContextMenuProps) {
  const { t } = useTranslation(['common', 'menu']);
  const menuRef = useRef<HTMLDivElement>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const traceActive = useAppData((s) => s.ui.traceMode !== 'off');
  const treeMode = useAppData((s) => isTreeMode(s.view));
  const selection = useAppData((s) => s.selectedTaskIds);
  const canPaste = useAppData((s) => isCommandEnabled('edit.paste', s));
  const removalBlocked = useAppData((s) => !isCommandEnabled('task.delete', s));

  useClickOutside(menuRef, onClose, true, { escape: true, contextmenu: true, defer: true });

  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    if (menuRef.current) setPos(placeMenuInViewport(menuRef.current, x, y));
  }, [x, y]);
  const flipSub = pos.left > window.innerWidth - 380;

  const isSummary = isSummaryTask(task ?? undefined);
  const closeAll = () => { setOpenSub(null); onClose(); };
  const act = (...calls: CommandCall[]) => () => { void runInOrder(calls); closeAll(); };
  const onlyThis: CommandCall = { id: 'edit.select', params: { ids: task ? [task.id] : [] } };
  const drawRelations: CommandCall = { id: 'view.mode', params: { mode: 'drawRelations', on: true } };
  const newTaskAt = (kind: 'task' | 'finishMilestone') => () => {
    closeAll();
    void runCommand('task.insert', clickDate ? { position: 'date', date: clickDate, kind } : { position: 'end', kind })
      .then((result) => { if (result.ok) onNewTask?.((result.data as { created: string }).created); });
  };

  return (
    <div
      ref={menuRef}
      className={CONTEXT_MENU_CONTAINER_CLASS}
      data-ops-context-menu
      style={{ left: pos.left, top: pos.top }}
      onMouseLeave={() => setOpenSub(null)}
      onScroll={() => setOpenSub(null)}
    >
      {group ? (
        <>
          <MenuItem
            label={group.collapsed ? t('context.expandGroup') : t('context.collapseGroup')}
            onClick={act({ id: group.collapsed ? 'view.expand' : 'view.collapse', params: { groupKey: group.key } })}
            onEnter={() => setOpenSub(null)}
          />
          <Separator />
          <MenuItem label={t('context.expandAll')} onClick={act({ id: 'view.expand' })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.collapseAll')} onClick={act({ id: 'view.collapse' })} onEnter={() => setOpenSub(null)} />
        </>
      ) : task ? (
        <>
          {barHit && (
            <>
              <MenuItem label={t('context.startRelationHere')} onClick={act(onlyThis, drawRelations)} onEnter={() => setOpenSub(null)} />
              {(task.splitGaps?.length ?? 0) > 0 && (
                <>
                  {splitGapIndex !== null && (
                    <MenuItem label={t('context.removeSplitGap')} onClick={act(onlyThis, { id: 'task.removeInterruption', params: { index: splitGapIndex } })} onEnter={() => setOpenSub(null)} />
                  )}
                  <MenuItem label={t('context.removeAllSplitGaps')} onClick={act(onlyThis, { id: 'task.removeInterruption' })} onEnter={() => setOpenSub(null)} />
                </>
              )}
              <Separator />
            </>
          )}

          <MenuItem label={t('context.edit')} onClick={act({ id: 'view.dialog', params: { dialog: 'task', open: true, taskId: task.id } })} onEnter={() => setOpenSub(null)} />
          <Separator />

          <MenuItem label={t('context.insertAbove')} onClick={act({ id: 'task.insert', params: { position: 'above' } })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.insertBelow')} onClick={act({ id: 'task.insert', params: { position: 'below' } })} onEnter={() => setOpenSub(null)} />
          <Separator />

          <MenuItem label={t('context.addSubtask')} onClick={act(onlyThis, { id: 'task.insert', params: { position: 'child' } })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.addMilestone')} onClick={act(onlyThis, { id: 'task.insert', params: { position: 'child', kind: 'finishMilestone' } })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.addRelation')} disabled={addRelationDisabledReason !== undefined} title={addRelationDisabledReason} onClick={act(onlyThis, drawRelations)} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.assignPredecessors')} onClick={act(onlyThis, { id: 'dependency.pick', params: { direction: 'predecessor' } })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.assignSuccessors')} onClick={act(onlyThis, { id: 'dependency.pick', params: { direction: 'successor' } })} onEnter={() => setOpenSub(null)} />
          <Separator />

          {treeMode && (
            <>
              <MenuItem label={t('context.indent')} onClick={act({ id: 'task.indent' })} onEnter={() => setOpenSub(null)} />
              <MenuItem label={t('context.outdent')} onClick={act({ id: 'task.outdent' })} onEnter={() => setOpenSub(null)} />
            </>
          )}
          <MenuItem label={t('context.toggleMilestone')} onClick={act({ id: 'task.setMilestone', params: { milestone: !task.isMilestone } })} onEnter={() => setOpenSub(null)} />
          <SubMenuTrigger
            label={t('context.schedulingModeMenu')}
            open={openSub === 'schedulingMode'}
            flip={flipSub}
            onEnter={() => setOpenSub('schedulingMode')}
          >
            <MenuItem
              label={t('context.manuallySchedule')}
              checked={isManuallyScheduled(task)}
              onClick={act({ id: 'task.setScheduling', params: { mode: 'manual' } })}
            />
            <MenuItem
              label={t('context.autoSchedule')}
              checked={!isManuallyScheduled(task)}
              onClick={act({ id: 'task.setScheduling', params: { mode: 'auto' } })}
            />
          </SubMenuTrigger>
          <SubMenuTrigger
            label={t('context.durationUnitMenu')}
            open={openSub === 'durationUnit'}
            flip={flipSub}
            onEnter={() => setOpenSub('durationUnit')}
          >
            <MenuItem
              label={t('context.durationUnitDays')}
              checked={task.time.durationUnit === 'days'}
              onClick={act({ id: 'task.setDurationUnit', params: { unit: 'days' } })}
            />
            <MenuItem
              label={t('context.durationUnitHours')}
              checked={task.time.durationUnit === 'hours'}
              onClick={act({ id: 'task.setDurationUnit', params: { unit: 'hours' } })}
            />
          </SubMenuTrigger>
          <Separator />

          <SubMenuTrigger
            label={t('context.calendarMenu')}
            open={openSub === 'calendar'}
            flip={flipSub}
            onEnter={() => setOpenSub('calendar')}
          >
            <MenuItem
              label={t('context.calendarProjectDefault')}
              checked={!task.calendarId}
              onClick={act({ id: 'task.setCalendar', params: { calendarId: null } })}
            />
            {calendars.map((cal) => (
              <MenuItem
                key={cal.id}
                label={cal.name}
                checked={task.calendarId === cal.id}
                onClick={act({ id: 'task.setCalendar', params: { calendarId: cal.id } })}
              />
            ))}
          </SubMenuTrigger>

          <SubMenuTrigger
            label={t('context.progressMenu')}
            open={openSub === 'progress'}
            flip={flipSub}
            onEnter={() => setOpenSub('progress')}
          >
            {[0, 25, 50, 75, 100].map((percent) => (
              <MenuItem
                key={percent}
                label={`${percent}%`}
                checked={Math.abs(task.time.completion * 100 - percent) < 1e-7}
                onClick={act({ id: 'task.setProgress', params: { completion: percent } })}
              />
            ))}
          </SubMenuTrigger>

          <SubMenuTrigger
            label={t('context.priorityMenu')}
            open={openSub === 'priority'}
            flip={flipSub}
            onEnter={() => setOpenSub('priority')}
          >
            <MenuItem label={t('context.priorityLow')} checked={task.priority === PRIORITY_LOW} onClick={act({ id: 'task.setPriority', params: { priority: PRIORITY_LOW } })} />
            <MenuItem label={t('context.priorityNormal')} checked={task.priority === PRIORITY_NORMAL} onClick={act({ id: 'task.setPriority', params: { priority: PRIORITY_NORMAL } })} />
            <MenuItem label={t('context.priorityHigh')} checked={task.priority === PRIORITY_HIGH} onClick={act({ id: 'task.setPriority', params: { priority: PRIORITY_HIGH } })} />
          </SubMenuTrigger>
          <Separator />

          <MenuItem
            label={traceActive ? t('context.traceOff') : t('context.tracePath')}
            onClick={traceActive
              ? act({ id: 'view.trace', params: { direction: 'both', on: false } })
              : act(onlyThis, { id: 'view.trace', params: { direction: 'both', on: true } })}
            onEnter={() => setOpenSub(null)}
          />
          {isSummary && (
            <>
              <Separator />
              <MenuItem label={t('menu:ribbon.collapseTasks')} onClick={act({ id: 'view.collapse', params: { ids: selection } })} onEnter={() => setOpenSub(null)} />
              <MenuItem label={t('menu:ribbon.expandTasks')} onClick={act({ id: 'view.expand', params: { ids: selection } })} onEnter={() => setOpenSub(null)} />
              <MenuItem label={t('context.saveTemplate')} onClick={act(onlyThis, { id: 'template.save' })} onEnter={() => setOpenSub(null)} />
            </>
          )}
          <Separator />
          <MenuItem label={t('context.dissolve')} disabled={removalBlocked} onClick={act({ id: 'task.dissolve' })} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.delete')} danger disabled={removalBlocked} onClick={act({ id: 'task.delete' })} onEnter={() => setOpenSub(null)} />
        </>
      ) : (
        <>
          <MenuItem label={t('context.newTask')} onClick={newTaskAt('task')} onEnter={() => setOpenSub(null)} />
          <MenuItem label={t('context.addMilestone')} onClick={newTaskAt('finishMilestone')} onEnter={() => setOpenSub(null)} />
          <Separator />
          <MenuItem
            label={t('context.paste')}
            disabled={!canPaste}
            onClick={act({ id: 'edit.paste' })}
            onEnter={() => setOpenSub(null)}
          />
          {showViewItems && (
            <>
              <Separator />
              <MenuItem label={t('context.zoomReset')} onClick={act({ id: 'view.zoom', params: { to: 'reset', toStart: true } })} onEnter={() => setOpenSub(null)} />
              <MenuItem label={t('context.fitToProject')} onClick={act({ id: 'view.zoom', params: { to: 'fit' } })} onEnter={() => setOpenSub(null)} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function MenuItem({
  label, onClick, danger, checked, disabled, onEnter, title,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  danger?: boolean;
  checked?: boolean;
  disabled?: boolean;
  onEnter?: () => void;
}) {
  return (
    <button
      className={`${CONTEXT_MENU_ITEM_CLASS} ${
        disabled ? 'text-text-primary opacity-40 cursor-not-allowed' : danger ? 'text-red-400 hover:text-red-300' : 'text-text-primary'
      }`}
      onClick={disabled ? undefined : onClick}
      onMouseEnter={onEnter}
      disabled={disabled}
      title={title}
      data-ops-context-disabled={disabled || undefined}
    >
      {checked !== undefined && (
        <span className="inline-flex w-4 shrink-0">{checked ? <Icon id="menu.item-checked" size={16} /> : null}</span>
      )}
      {label}
    </button>
  );
}

function SubMenuTrigger({
  label, open, flip, onEnter, children,
}: {
  label: string;
  open: boolean;
  flip: boolean;
  onEnter: () => void;
  children: React.ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !rowRef.current || !panelRef.current) return;
    const row = rowRef.current.getBoundingClientRect();
    const x = flip ? row.left - panelRef.current.offsetWidth : row.right;
    setPos(placeMenuInViewport(panelRef.current, x, row.top));
  }, [open, flip]);

  return (
    <div ref={rowRef} onMouseEnter={onEnter}>
      <div className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-small leading-4 text-text-primary hover:bg-surface-hover transition-colors cursor-default select-none">
        <span>{label}</span>
        <Icon id="menu.submenu" size={16} className={flip ? '-scale-x-100' : undefined} />
      </div>
      {open && (
        <div
          ref={panelRef}
          className={CONTEXT_MENU_CONTAINER_CLASS}
          style={pos}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function Separator() {
  return <div className="border-t border-border my-1" />;
}
