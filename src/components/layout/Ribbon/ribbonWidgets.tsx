import { WbsLevelColorsEditor } from '@/components/viewControls/WbsLevels';
import { changeBarColorMode } from '@/types/barColor';
import { CriticalBarColorsEditor } from '@/components/viewControls/CriticalBarColors';
import { Fragment, useCallback, useMemo, useState, useRef, useEffect } from 'react';
import { Popover } from '@/components/common/Popover';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { listWbsTemplates, deleteWbsTemplate, type WbsTemplate } from '@/utils/wbsTemplates';
import { scaleFromZoom } from '@/engine/renderer/timelineTiers';
import {
  saveShowMiniMap, ignoreUnreadable, loadLayouts, updateLayouts,
} from '@/utils/settingsStore';
import { layoutsNotSaved } from '@/components/viewControls/layoutsNotSaved';
import { applySetting } from '@/components/settings/applySetting';
import { ExportFormat, type AppState } from '@/state/appStore';
import { EXPORT_FORMATS } from '@/services/formatRegistry';
import { ExportProfileHint } from '@/components/common/ExportProfileHint';
import { addTaskNearSelection } from '@/state/taskInsertActions';
import { supportsRecentFiles } from '@/services/fileAccess';
import { siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { siteRecordsAvailable } from '@/services/fileAccess/siteHostRecords';
import { isTauri } from '@/utils/platform';
import { remainingUnreadSources } from '@/engine/externalLinks';
import { DateTextInput } from '@/components/common/DateTextInput';
import { TimeInput, TIME_STEP_MINUTES } from '@/components/common/TimeInput';
import { useDisplayDate, useTimeNotation } from '@/hooks/displayDate';
import { formatClock, parseClock } from '@/utils/displayTime';
import { statusDateMinutes, withStatusTime } from '@/utils/statusDateTime';
import { isHourModeCalendar } from '@/types/calendar';
import { ExtensionIcon } from '@/components/common/ExtensionIcon';
import { isLeafTask } from '@/utils/taskHierarchy';
import { RibbonTab, type Layout, type TimeScale } from '@/state/slices/types';
import { isCostResource, type ResourceCurve } from '@/types/resource';
import { RESOURCE_CURVES, CURVE_KEY } from '@/components/task-sections/shared';
import { UnitsInput } from '@/components/common/UnitsInput';
import { sortFieldList, fieldOptions } from '@/components/viewControls/fieldCatalog';
import { groupFieldList } from '@/engine/view/fieldLists';
import { useFieldCatalogCtx } from '@/components/viewControls/useFieldCatalogCtx';
import {
  barColorFieldOptions,
  effectiveBarColorControl,
} from '@/components/viewControls/barColorFieldOptions';
import { buildImportLabels } from '@/i18n/importLabels';
import { scheduleErrorText } from '@/i18n/scheduleErrors';
import { scheduleFailedNotice } from '@/state/scheduleErrorNotice';
import { builtinLayouts } from '@/components/viewControls/builtinLayouts';
import { layoutIcon } from '@/components/viewControls/layoutIcons';
import { LevelListEditor } from '@/components/viewControls/LevelListEditor';
import { activeLayoutIds } from '@/state/layoutView';
import { isBuiltinLayoutId, isFilterOnlyLayout } from '@/engine/view/layoutPresets';
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog';
import { generateId } from '@/utils/id';
import {
  RibbonButton, RibbonSmallButton, RibbonGroup, RibbonButtonStack, RibbonDropdown,
  RibbonInlineSelect, RibbonCompactTrigger, RibbonMenuItem, RibbonCollapsible, RibbonCollapsedTrigger, RibbonPopoverContent,
  encodeFieldRef, decodeFieldRef,
} from './ribbonPrimitives';
import { useRibbonDensity } from './ribbonDensity';
import { ZOOM_STEP, DEFAULT_ZOOM } from '@/utils/ganttViewport';
import { linkTasksInChain, requestRelationAssign, ribbonLinkSelectionOfStoreSnapshot } from '@/state/relationActions';
import { isGanttWorkspaceVisible, isTaskListInView } from '@/state/ganttVisibility';
import { loadExternalLinkDialog } from '@/components/dialogs/loadExternalLinkDialog';
import { useLoadedComponent } from '@/hooks/useLoadedComponent';
import { searchDependentProjectsManually } from '@/state/dependentProjectsSearch';
import { useStoredSettingRefresh } from '@/hooks/useStoredSettingRefresh';
import { useDisclosure } from '@/hooks/useDisclosure';
import type { TaskDurationUnit } from '@/types/task';

export function BaselinesProgressGroupContent() {
  const { t: tMenu } = useTranslation('menu');
  const [open, { close, toggle }] = useDisclosure();
  const [keyboardOpen, { set: setKeyboardOpen }] = useDisclosure();
  const compact = useRibbonDensity() !== 'full';
  const setUI = useAppStore(s => s.setUI);
  const statusDate = useAppStore(s => s.project.statusDate);
  const progressMode = useAppStore(s => s.project.progressMode);
  const setStatusDate = useAppStore(s => s.setStatusDate);
  const setProgressMode = useAppStore(s => s.setProgressMode);
  const showTime = useAppStore(s => isHourModeCalendar(s.calendar));
  const displayDate = useDisplayDate();

  const onManageBaselines = () => setUI({ showBaselineDialog: true });

  const statusDateControl = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '2px 4px' }}>
      <span className="ribbon-info">{tMenu('ribbon.statusDate')}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <Icon id="planning.status-date" size={16} />
        <DateTextInput
          value={statusDate ?? ''}
          onCommit={v => setStatusDate(v || undefined)}
          ariaLabel={tMenu('ribbon.statusDate')}
          className="!text-body"
          style={{
            padding: '3px 6px', background: 'var(--theme-input-bg)',
            border: '1px solid var(--theme-control-border)', borderRadius: 'var(--radius-sm)',
            color: 'var(--theme-text)',
          }}
        />
        {showTime && <StatusDateTimeField statusDate={statusDate} onCommit={setStatusDate} />}
        <button
          className="ribbon-btn small"
          title={statusDate ? tMenu('ribbon.statusDateClear') : undefined}
          aria-label={tMenu('ribbon.statusDateClear')}
          aria-hidden={statusDate ? undefined : true}
          disabled={!statusDate}
          tabIndex={statusDate ? undefined : -1}
          onClick={event => {
            const field = event.detail === 0 ? event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input') : null;
            setStatusDate(undefined);
            if (field) setTimeout(() => field.focus(), 0);
          }}
          style={{ padding: 0, minWidth: 0, visibility: statusDate ? undefined : 'hidden' }}
        >
          <Icon id="planning.clear-status-date" size={16} />
        </button>
      </div>
    </div>
  );

  const progressModeOptions: { value: 'RETAINED_LOGIC' | 'PROGRESS_OVERRIDE'; label: string }[] = [
    { value: 'RETAINED_LOGIC', label: tMenu('ribbon.progressModeRetained') },
    { value: 'PROGRESS_OVERRIDE', label: tMenu('ribbon.progressModeOverride') },
  ];
  const progressModeControl = (inPopover: boolean) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '2px 4px' }}>
      <span className="ribbon-info">{tMenu('ribbon.progressMode')}</span>
      {inPopover ? (
        <RibbonInlineSelect
          value={progressMode ?? 'RETAINED_LOGIC'}
          options={progressModeOptions}
          onChange={setProgressMode}
          ariaLabel={tMenu('ribbon.progressMode')}
        />
      ) : (
        <RibbonDropdown
          value={progressMode ?? 'RETAINED_LOGIC'}
          options={progressModeOptions}
          onChange={setProgressMode}
        />
      )}
    </div>
  );

  const popover = (
    <Popover
      open={open}
      onClose={() => close()}
      align="right"
      panelRole="dialog"
      panelAriaLabel={tMenu('ribbon.baselines')}
      panelStyle={{
        marginTop: 2, zIndex: 9999,
        padding: 8, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 200,
      }}
      trigger={compact ? (
        <RibbonCompactTrigger
          icon={<Icon id="planning.progress-menu" size={16} />}
          title={tMenu('ribbon.baselines')}
          ariaLabel={tMenu('ribbon.baselines')}
          onClick={() => toggle()}
        />
      ) : (
        <RibbonCollapsedTrigger
          icon={<Icon id="planning.progress-menu" size={24} />}
          label={tMenu('ribbon.baselines')}
          title={statusDate
            ? `${tMenu('ribbon.baselines')}\n${tMenu('ribbon.statusDateValue', { date: showTime ? displayDate.dateTime(statusDate) : displayDate.date(statusDate) })}`
            : tMenu('ribbon.baselines')}
          open={open}
          onClick={viaKeyboard => { setKeyboardOpen(viaKeyboard); toggle(); }}
        />
      )}
    >
      <RibbonPopoverContent trap={!compact && keyboardOpen}>
        <button
          className="ribbon-btn small"
          style={{ width: '100%' }}
          onClick={() => { onManageBaselines(); close(); }}
        >
          <span className="ribbon-btn-icon"><Icon id="planning.baselines" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.manageBaselines')}</span>
        </button>
        <div style={{ height: 1, background: 'var(--theme-border-light)', margin: '4px 0' }} />
        {statusDateControl}
        {progressModeControl(true)}
      </RibbonPopoverContent>
    </Popover>
  );

  if (compact) return popover;

  return (
    <RibbonCollapsible
      popoverOpen={open}
      onHidden={() => close()}
      full={
        <>
          <RibbonButton icon={<Icon id="planning.baselines" size={24} />} label={tMenu('ribbon.manageBaselines')} onClick={onManageBaselines} />
          {statusDateControl}
          {progressModeControl(false)}
        </>
      }
      collapsed={popover}
    />
  );
}

function StatusDateTimeField({ statusDate, onCommit }: {
  statusDate: string | undefined;
  onCommit: (next: string | undefined) => void;
}) {
  const { t: tMenu } = useTranslation('menu');
  const notation = useTimeNotation();
  const [draft, setDraft] = useState<string | null>(null);
  const minutes = statusDateMinutes(statusDate);

  const write = (next: number | undefined) => {
    const value = withStatusTime(statusDate, next);
    if (value !== undefined && value !== statusDate) onCommit(value);
  };
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    setDraft(null);
    if (text === '') { write(undefined); return; }
    const parsed = parseClock(text);
    if (parsed !== undefined) write(parsed);
  };
  const step = (delta: number) => {
    const current = (draft === null ? minutes : parseClock(draft) ?? minutes) ?? 0;
    const next = current + delta;
    if (next < 0 || next > 1440 - TIME_STEP_MINUTES) return;
    setDraft(null);
    write(next);
  };

  return (
    <div style={{ width: 92 }} data-ops-status-date-time-field>
      <TimeInput
        value={draft ?? (minutes === undefined ? '' : formatClock(minutes, notation))}
        onTextChange={setDraft}
        onCommit={commit}
        onStep={step}
        ariaLabel={tMenu('ribbon.statusDateTime')}
        increaseLabel={tMenu('ribbon.statusDateTimeLater')}
        decreaseLabel={tMenu('ribbon.statusDateTimeEarlier')}
        className="!text-body px-1.5 py-[3px] bg-[var(--theme-input-bg)] border border-[var(--theme-control-border)] rounded-[var(--radius-sm)] text-[var(--theme-text)] focus:outline-none focus:border-accent"
        dataAttribute="status-date-time"
        dataAttributes={{ 'data-ops-status-date-time': true }}
      />
    </div>
  );
}

export function MilestoneDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tTask } = useTranslation('task');
  const [open, { close, toggle }] = useDisclosure();

  const add = (kind: 'START' | 'FINISH', inspection: boolean) => {
    addTaskNearSelection({
      name: tTask(inspection ? 'defaultInspection' : 'defaultMilestone'),
      isMilestone: true,
      milestoneKind: kind,
      taskType: inspection ? 'ATTENDANCE' : 'USERDEFINED',
      ...(inspection ? { mandatory: true } : {}),
    });
    close();
  };

  const items: { key: string; label: string; onClick: () => void }[] = [
    { key: 'start', label: tMenu('ribbon.startMilestone'), onClick: () => add('START', false) },
    { key: 'finish', label: tMenu('ribbon.finishMilestone'), onClick: () => add('FINISH', false) },
    { key: 'inspection', label: tMenu('ribbon.inspectionMilestone'), onClick: () => add('FINISH', true) },
  ];

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 200, padding: '4px 0' }}
      trigger={
        <button className="ribbon-btn" onClick={() => toggle()}>
          <span className="ribbon-btn-icon"><Icon id="task.milestone-menu" size={24} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.milestone')}<Icon id="ui.dropdown" size={16} className="ribbon-label-caret" /></span>
        </button>
      }
    >
      {items.map(item => (
        <RibbonMenuItem key={item.key} onClick={item.onClick}>{item.label}</RibbonMenuItem>
      ))}
    </Popover>
  );
}

interface RelationActionAvailability {
  linkSelected: boolean;
  assign: boolean;
  addExternal: boolean;
  refreshExternal: boolean;
}

export function relationActionAvailability(
  selectedTaskCount: number,
  externalRelationCount: number,
  taskListInView: boolean,
  selectionVisible: boolean,
  chainOrderFixed: boolean,
): RelationActionAvailability {
  return {
    linkSelected: taskListInView && selectionVisible && chainOrderFixed && selectedTaskCount >= 2,
    assign: taskListInView && selectedTaskCount === 1,
    addExternal: selectedTaskCount === 1,
    refreshExternal: externalRelationCount > 0,
  };
}

export function RelationDropdown() {
  const documentId = useAppStore(s => s.activeDocumentId);
  return <DocumentRelationDropdown key={documentId} documentId={documentId} />;
}

type RelationRefreshResult = Awaited<ReturnType<AppState['refreshAllExternalAnchors' | 'refreshExternalAnchorsFromChosenFiles']>>;

interface RelationRefreshReport {
  result: RelationRefreshResult;
  unreadProjectIds: string[];
  otherUnread: number;
}

function DocumentRelationDropdown({ documentId }: { documentId: string }) {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const [open, { close, toggle }] = useDisclosure();
  const [externalTaskId, setExternalTaskId] = useState<string | null>(null);
  const ExternalLinkDialog = useLoadedComponent(externalTaskId !== null, loadExternalLinkDialog, () => setExternalTaskId(null));
  const dependencyMode = useAppStore(s => s.ui.showDependencyMode);
  const refreshAllExternalAnchors = useAppStore(s => s.refreshAllExternalAnchors);
  const refreshFromChosenFiles = useAppStore(s => s.refreshExternalAnchorsFromChosenFiles);
  const [refreshReport, setRefreshReport] = useState<RelationRefreshReport>({ result: null, unreadProjectIds: [], otherUnread: 0 });
  const refreshOrder = useRef({ sequence: 0, reported: 0, reportedBatch: 0, lastProjectRead: new Map<string, number>() });
  useEffect(() => useAppStore.getState().subscribeExternalProjectRefresh((sourceDocumentId, projectId) => {
    if (sourceDocumentId !== documentId || useAppStore.getState().activeDocumentId !== documentId) return;
    const refresh = refreshOrder.current;
    refresh.lastProjectRead.set(projectId, ++refresh.sequence);
    setRefreshReport(current => current.unreadProjectIds.includes(projectId)
      ? { ...current, unreadProjectIds: remainingUnreadSources(current.unreadProjectIds, [projectId]) }
      : current);
  }), [documentId]);
  const reportRefresh = (order: number, result: RelationRefreshResult) => {
    if (!result || useAppStore.getState().activeDocumentId !== documentId) return;
    const refresh = refreshOrder.current;
    const replacesReport = order >= refresh.reported;
    const batch = 'unread' in result && order >= refresh.reportedBatch ? result : null;
    if (!replacesReport && !batch && result.readProjectIds.length === 0) return;
    if (replacesReport) refresh.reported = order;
    if (batch) refresh.reportedBatch = order;
    const completed = ++refresh.sequence;
    for (const id of result.readProjectIds) refresh.lastProjectRead.set(id, completed);
    const batchUnread = batch?.unreadProjectIds.filter(id => (refresh.lastProjectRead.get(id) ?? 0) < order);
    setRefreshReport(current => ({
      result: replacesReport ? result : current.result,
      unreadProjectIds: batchUnread ?? remainingUnreadSources(current.unreadProjectIds, result.readProjectIds),
      otherUnread: batch ? batch.unread - batch.unreadProjectIds.length : current.otherUnread,
    }));
  };
  const refreshAll = () => {
    void (async () => {
      const order = ++refreshOrder.current.sequence;
      reportRefresh(order, await refreshAllExternalAnchors(buildImportLabels(tCommon)));
    })();
  };
  const refreshChosen = () => {
    void (async () => {
      const order = ++refreshOrder.current.sequence;
      reportRefresh(order, await refreshFromChosenFiles(buildImportLabels(tCommon)));
    })();
  };

  return (
    <>
      <Popover
        open={open}
        onClose={() => close()}
        fitViewport
        panelStyle={{ zIndex: 1000, minWidth: 260, padding: '4px 0', boxSizing: 'border-box', overflowY: 'auto' }}
        trigger={
          <button
            className={`ribbon-btn${dependencyMode ? ' active' : ''}`}
            onClick={() => toggle()}
            title={tMenu('ribbon.relation')}
            aria-label={tMenu('ribbon.relation')}
            aria-haspopup="menu"
            aria-expanded={open}
          >
            <span className="ribbon-btn-icon"><Icon id="planning.relations-menu" size={24} /></span>
            <span className="ribbon-btn-label">{tMenu('ribbon.relation')}<Icon id="ui.dropdown" size={16} className="ribbon-label-caret" /></span>
          </button>
        }
      >
        <RelationMenu
          dependencyMode={dependencyMode}
          refreshReport={refreshReport}
          close={close}
          onAddExternal={setExternalTaskId}
          onRefreshAll={refreshAll}
          onRefreshChosen={refreshChosen}
        />
      </Popover>
      {externalTaskId && ExternalLinkDialog && (
        <ExternalLinkDialog taskId={externalTaskId} onClose={() => setExternalTaskId(null)} />
      )}
    </>
  );
}

function RelationMenu({ dependencyMode, refreshReport, close, onAddExternal, onRefreshAll, onRefreshChosen }: {
  dependencyMode: boolean;
  refreshReport: RelationRefreshReport;
  close: () => void;
  onAddExternal: (taskId: string) => void;
  onRefreshAll: () => void;
  onRefreshChosen: () => void;
}) {
  const { t: tMenu } = useTranslation('menu');
  const { t: tTask } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const selectedTaskIds = useAppStore(s => s.selectedTaskIds);
  const ganttVisible = useAppStore(s => isGanttWorkspaceVisible(s.ui));
  const taskListInView = useAppStore(s => isTaskListInView(s.ui));
  const linkSelection = useAppStore(ribbonLinkSelectionOfStoreSnapshot);
  const externalRelationCount = useAppStore(s => s.tasks.reduce(
    (count, task) => count + (task.externalLinks?.length ?? 0),
    0,
  ));
  const setUI = useAppStore(s => s.setUI);
  const { result: lastResult, unreadProjectIds, otherUnread } = refreshReport;
  const unreadCount = unreadProjectIds.length + otherUnread;
  const unmatched = lastResult && 'unmatched' in lastResult ? lastResult.unmatched : 0;
  const refreshStatus = lastResult && ('unread' in lastResult && lastResult.sources === 0 && lastResult.unread === 0
    ? tTask('externalLinks.noSourcesToast')
    : [
        tTask('externalLinks.refreshedToast', { refreshed: lastResult.refreshed, missing: lastResult.missing }),
        ...(unmatched > 0 ? [tTask('externalLinks.chosenUnmatched', { count: unmatched })] : []),
      ].join(' '));
  const canChooseSources = unreadProjectIds.length > 0 && !isTauri() && !siteStorageAvailable();
  const availability = relationActionAvailability(
    selectedTaskIds.length, externalRelationCount, taskListInView, linkSelection.inView, linkSelection.chainOrderFixed,
  );

  const items: Array<{
    key: 'draw' | 'linkSelected' | 'assignPredecessors' | 'assignSuccessors' | 'addExternal' | 'refreshExternal' | 'findDependents';
    label: string;
    disabled: boolean;
    title: string;
    active?: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'draw',
      label: tMenu('ribbon.relationDraw'),
      disabled: !ganttVisible,
      active: dependencyMode,
      title: !ganttVisible ? tMenu('ribbon.ganttOnlyHint')
        : tMenu(dependencyMode ? 'ribbon.relationDrawOffHint' : 'ribbon.relationDrawOnHint'),
      onClick: () => {
        setUI({ showDependencyMode: !dependencyMode });
        close();
      },
    },
    {
      key: 'linkSelected',
      label: tMenu('ribbon.relationLinkSelected'),
      disabled: !availability.linkSelected,
      title: availability.linkSelected ? tMenu('ribbon.relationLinkSelectedHint')
        : !taskListInView ? tMenu('ribbon.taskListOnlyHint')
        : selectedTaskIds.length < 2 ? tMenu('ribbon.relationSelectAtLeastTwo')
        : !linkSelection.inView ? tMenu('ribbon.relationSelectionHidden')
        : tMenu('ribbon.relationChainOrderUnclear'),
      onClick: () => {
        linkTasksInChain(selectedTaskIds);
        close();
      },
    },
    ...(['predecessor', 'successor'] as const).map(direction => ({
      key: direction === 'predecessor' ? 'assignPredecessors' as const : 'assignSuccessors' as const,
      label: tCommon(direction === 'predecessor' ? 'context.assignPredecessors' : 'context.assignSuccessors'),
      disabled: !availability.assign,
      title: !taskListInView ? tMenu('ribbon.taskListOnlyHint')
        : !availability.assign ? tMenu('ribbon.relationSelectOne')
        : tMenu(direction === 'predecessor' ? 'ribbon.relationAssignPredecessorsHint' : 'ribbon.relationAssignSuccessorsHint'),
      onClick: () => {
        requestRelationAssign(selectedTaskIds[0], direction);
        close();
      },
    })),
    {
      key: 'addExternal',
      label: tMenu('ribbon.relationAddExternal'),
      disabled: !availability.addExternal,
      title: availability.addExternal
        ? tMenu('ribbon.relationAddExternalHint')
        : tMenu('ribbon.relationSelectOne'),
      onClick: () => {
        onAddExternal(selectedTaskIds[0]);
        close();
      },
    },
    {
      key: 'refreshExternal',
      label: tMenu('ribbon.relationRefreshExternal'),
      disabled: !availability.refreshExternal,
      title: availability.refreshExternal
        ? tTask('externalLinks.refreshAllHint')
        : tMenu('ribbon.relationNoExternal'),
      onClick: onRefreshAll,
    },
    {
      key: 'findDependents',
      label: tMenu('ribbon.relationFindDependents'),
      disabled: false,
      title: tMenu('ribbon.relationFindDependentsHint'),
      onClick: () => {
        close();
        void searchDependentProjectsManually(buildImportLabels(tCommon));
      },
    },
  ];

  return (
    <div role="menu" aria-label={tMenu('ribbon.relation')}>
      {items.map(item => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          aria-disabled={item.disabled || undefined}
          title={item.title}
          className="ribbon-relation-menu-item"
          onClick={item.disabled ? undefined : item.onClick}
        >
          <span className="ribbon-relation-menu-mark" aria-hidden="true">{item.active ? (<Icon id="menu.item-checked" size={16} />) : null}</span>
          <span>{item.label}</span>
        </button>
      ))}
      {refreshStatus && (
        <div className="ribbon-relation-menu-status" role="status">
          <div>{tTask('externalLinks.lastRibbonRefresh')}</div>
          <div>{refreshStatus}</div>
          {unreadCount > 0 && <div>{tTask('externalLinks.unreadSources', { count: unreadCount })}</div>}
        </div>
      )}
      {refreshStatus && canChooseSources && (
        <button
          type="button"
          role="menuitem"
          className="ribbon-relation-menu-item"
          data-ops-external-sources-choose
          onClick={onRefreshChosen}
        >
          <span className="ribbon-relation-menu-mark" aria-hidden="true" />
          <span>{tTask('externalLinks.chooseSourceFiles')}</span>
        </button>
      )}
    </div>
  );
}

export function DurationUnitDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const [open, { close, toggle }] = useDisclosure();
  const editable = useAppStore(s => s.selectedTaskIds.length > 0);

  const convert = (unit: TaskDurationUnit) => {
    const state = useAppStore.getState();
    state.setTasksDurationUnit(state.selectedTaskIds, unit);
    close();
  };

  return (
    <Popover
      open={open && editable}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 200, padding: '4px 0' }}
      trigger={
        <button
          className={editable ? 'ribbon-btn small' : 'ribbon-btn small disabled'}
          data-ops-ribbon-item="durationUnit"
          aria-disabled={editable ? undefined : true}
          title={tMenu(editable ? 'ribbon.durationUnitTitle' : 'ribbon.durationUnitNoSelection')}
          onClick={editable ? () => toggle() : undefined}
        >
          <span className="ribbon-btn-icon"><Icon id="input.date-picker" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.durationUnit')}<Icon id="ui.dropdown" size={16} className="ribbon-label-caret" /></span>
        </button>
      }
    >
      <RibbonMenuItem title={tMenu('ribbon.durationUnitDaysTitle')} onClick={() => convert('days')}>{tMenu('ribbon.durationUnitDays')}</RibbonMenuItem>
      <RibbonMenuItem title={tMenu('ribbon.durationUnitHoursTitle')} onClick={() => convert('hours')}>{tMenu('ribbon.durationUnitHours')}</RibbonMenuItem>
    </Popover>
  );
}

export function TemplatesDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const [open, { close, toggle }] = useDisclosure();
  const [templates, setTemplates] = useState<WbsTemplate[]>([]);
  const insertWbsTemplate = useAppStore(s => s.insertWbsTemplate);
  const selectedTaskIds = useAppStore(s => s.selectedTaskIds);

  useEffect(() => {
    if (open) setTemplates(listWbsTemplates());
  }, [open]);

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 240, maxWidth: 360, padding: '4px 0' }}
      trigger={
        <button className="ribbon-btn small" onClick={() => toggle()}>
          <span className="ribbon-btn-icon"><Icon id="wbs.templates" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.templates')}</span>
        </button>
      }
    >
      {templates.length === 0 ? (
        <div className="!text-body" style={{ padding: '8px 12px', color: 'var(--theme-text-dim)' }}>
          {tMenu('ribbon.noTemplates')}
        </div>
      ) : (
        templates.map(tpl => (
          <div key={tpl.id} style={{ display: 'flex', alignItems: 'center' }}>
            <RibbonMenuItem
              fill
              overflow="ellipsis"
              title={tMenu('ribbon.insertTemplateHint')}
              onClick={() => {
                insertWbsTemplate(tpl, selectedTaskIds[0] ?? null);
                close();
              }}
            >
              {tpl.name}
              <span className="!text-caption" style={{ display: 'block', color: 'var(--theme-text-dim)', marginTop: 1 }}>
                {tMenu('ribbon.templateMeta', { tasks: tpl.tasks.length, relations: tpl.sequences.length })}
              </span>
            </RibbonMenuItem>
            <button
              style={{ padding: '0 10px', background: 'transparent', border: 'none', color: 'var(--error)', cursor: 'pointer' }}
              title={tMenu('ribbon.deleteTemplate')}
              onClick={() => { deleteWbsTemplate(tpl.id); setTemplates(listWbsTemplates()); }}
            >
              <Icon id="edit.delete" size={12} />
            </button>
          </div>
        ))
      )}
    </Popover>
  );
}

export function RecentFilesDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const [open, { close, toggle }] = useDisclosure();
  const allRecentFiles = useAppStore(s => s.recentFiles);
  const openRecentFile = useAppStore(s => s.openRecentFile);

  if (!supportsRecentFiles()) return null;
  const recentFiles = siteStorageAvailable() ? allRecentFiles : allRecentFiles.filter(e => e.ref.kind !== 'site');

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 280, maxWidth: 400, padding: '4px 0' }}
      trigger={
        <button
          className="ribbon-btn small"
          onClick={() => toggle()}
        >
          <span className="ribbon-btn-icon"><Icon id="project.recent" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('backstage.recent')}</span>
        </button>
      }
    >
      {recentFiles.length === 0 ? (
        <div className="!text-body" style={{ padding: '8px 12px', color: 'var(--theme-text-dim)' }}>
          {tMenu('ribbon.noRecentFiles')}
        </div>
      ) : (
        recentFiles.map(e => {
          const sub = e.ref.kind === 'path' ? e.ref.path : e.ref.kind === 'site' ? tMenu('backstage.recentOnSite') : e.name;
          return (
            <RibbonMenuItem
              key={e.id}
              overflow="ellipsis"
              title={sub}
              onClick={() => { void openRecentFile(e.id, buildImportLabels(tCommon)); close(); }}
            >
              {e.name}
              <span className="!text-caption" style={{ display: 'block', color: 'var(--theme-text-dim)', marginTop: 1 }}>
                {sub}
              </span>
            </RibbonMenuItem>
          );
        })
      )}
    </Popover>
  );
}

export function ExportDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const [open, { close, toggle }] = useDisclosure();
  const exportAs = useAppStore(s => s.exportAs);
  const notify = useAppStore(s => s.notify);
  const setUI = useAppStore(s => s.setUI);

  const formats: { label: string; format: ExportFormat; experimental: boolean }[] = EXPORT_FORMATS.map(
    (f) => ({ label: tMenu(f.shortLabelKey ?? f.labelKey), format: f.format, experimental: 'experimental' in f && f.experimental }),
  );

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 180, padding: '4px 0' }}
      trigger={
        <button
          className="ribbon-btn small"
          onClick={() => toggle()}
        >
          <span className="ribbon-btn-icon"><Icon id="file.export-options" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('backstage.export')}</span>
        </button>
      }
    >
      {formats.map((f) => (
        <RibbonMenuItem
          key={f.format}
          overflow="wrap"
          onClick={() => {
            void exportAs(f.format).then(result => {
              if (result.ok) return;
              const scheduleFailed = result.stage === 'schedule' ? scheduleFailedNotice(result) : null;
              if (scheduleFailed) notify({ ...scheduleFailed, replaceOnDedupe: true });
              else notify({ severity: 'error', messageKey: 'notifications.exportFailed', detail: scheduleErrorText(result, tCommon), dedupeKey: 'export-failed' });
            });
            close();
          }}
        >
          {f.label}
          {f.experimental && <span className="ops-experimental-badge" data-ops-experimental-badge>{tMenu('export.experimentalBadge')}</span>}
          <ExportProfileHint format={f.format} />
        </RibbonMenuItem>
      ))}
      {/* Alleen op een site die objecten bewaart (`records` op de host): de taken naar ERPNext. */}
      {siteRecordsAvailable() && (
        <RibbonMenuItem
          overflow="wrap"
          onClick={() => {
            setUI({ showSiteRecordsDialog: true });
            close();
          }}
        >
          {tMenu('export.tasksToSite')}
        </RibbonMenuItem>
      )}
    </Popover>
  );
}

export function ExtensionRibbonGroups({ tab }: { tab: RibbonTab }) {
  const buttons = useAppStore(s => s.extensionRibbonButtons);
  const forTab = buttons.filter(b => b.tab === tab);
  if (forTab.length === 0) return null;

  const groups = new Map<string, typeof forTab>();
  for (const b of forTab) {
    const list = groups.get(b.group) ?? [];
    list.push(b);
    groups.set(b.group, list);
  }

  return (
    <>
      {[...groups.entries()].map(([group, btns]) => (
        <span key={group} style={{ display: 'contents' }}>
          <div className="ribbon-separator" />
          <RibbonGroup label={group}>
            {btns.map(b => (
              <RibbonButton
                key={`${b.extensionId}:${b.label}`}
                label={b.label}
                icon={
                  <ExtensionIcon
                    raw={b.icon}
                    fallback={<Icon id="extension.item" size={24} />}
                    style={{ display: 'inline-flex', width: 20, height: 20 }}
                  />
                }
                onClick={b.onClick}
              />
            ))}
          </RibbonGroup>
        </span>
      ))}
    </>
  );
}

export function ResourceAssignDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tTask } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const [open, { close, toggle }] = useDisclosure();
  const [units, setUnits] = useState(1);
  const [curve, setCurve] = useState<ResourceCurve>('UNIFORM');
  const selectedTaskIds = useAppStore(s => s.selectedTaskIds);
  const tasks = useAppStore(s => s.tasks);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const assignResource = useAppStore(s => s.assignResource);

  const task = selectedTaskIds.length === 1 ? tasks.find(t => t.id === selectedTaskIds[0]) : undefined;
  const valid = !!task && isLeafTask(task);
  const assignedIds = new Set(assignments.filter(a => a.taskId === task?.id).map(a => a.resourceId));
  const available = resources.filter(r => !assignedIds.has(r.id) && (!task?.isMilestone || isCostResource(r)));
  const anyWorkResource = available.some(r => !isCostResource(r));

  if (!valid) {
    return <RibbonButton icon={<Icon id="resource.assign" size={24} />} label={tMenu('ribbon.assignResource')} disabled />;
  }

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ zIndex: 1000, minWidth: 200, maxHeight: 300, overflowY: 'auto', padding: '4px 0' }}
      trigger={
        <button className={`ribbon-btn${open ? ' active' : ''}`} onClick={() => toggle()}>
          <span className="ribbon-btn-icon"><Icon id="resource.assign" size={24} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.assignResource')}<Icon id="ui.dropdown" size={16} className="ribbon-label-caret" /></span>
        </button>
      }
    >
      {available.length === 0 ? (
            <div className="!text-body" style={{ padding: '8px 12px', color: 'var(--theme-text-dim)' }}>
              {resources.length === 0 ? tTask('properties.assignments.noResources') : tTask('properties.assignments.allAssigned')}
            </div>
          ) : (
            <>
              {anyWorkResource && (<>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px' }}>
                <label className="!text-small" style={{ color: 'var(--theme-text-dim)' }}>{tTask('properties.assignments.units')}</label>
                <UnitsInput
                  value={units}
                  ariaLabel={tTask('properties.assignments.units')}
                  onCommit={setUnits}
                  className="input !text-body !px-1.5 !py-1 !w-16 text-right"
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 12px 6px' }}>
                <label className="!text-small" style={{ color: 'var(--theme-text-dim)' }}>{tTask('properties.assignments.curve')}</label>
                <select
                  value={curve}
                  aria-label={tTask('properties.assignments.curve')}
                  onChange={e => setCurve(e.target.value as ResourceCurve)}
                  className="input !text-body !px-1.5 !py-1 flex-1"
                >
                  {RESOURCE_CURVES.map(c => (
                    <option key={c} value={c}>{tCommon(CURVE_KEY[c])}</option>
                  ))}
                </select>
              </div>
              <div style={{ height: 1, background: 'var(--theme-border)', margin: '2px 0' }} />
              </>)}
              {available.map(r => (
                <RibbonMenuItem
                  key={r.id}
                  onClick={() => {
                    if (isCostResource(r)) assignResource(task!.id, r.id, 1);
                    else assignResource(task!.id, r.id, units, curve);
                    close();
                  }}
                >
                  {r.name || r.id}
                </RibbonMenuItem>
              ))}
            </>
          )}
    </Popover>
  );
}

export function ScreenColorsPopoverButton() {
  const { t: tMenu } = useTranslation('menu');
  const selection = useAppStore(s => s.ui.barColorSelection);
  const setOverlays = useAppStore(s => s.setOverlays);
  const ctx = useFieldCatalogCtx();
  const fields = barColorFieldOptions(ctx);
  const control = effectiveBarColorControl(selection, ctx);
  const [open, { close, toggle }] = useDisclosure();

  const updateSelection = (next: typeof selection) => setOverlays({ barColors: next });
  const selectMode = (mode: typeof selection.mode) => {
    if (mode !== 'category') {
      updateSelection(changeBarColorMode(selection, { mode }));
      return;
    }
    const effectiveField = control.effective.mode === 'category'
      ? control.effective.field
      : fields[0]?.field;
    if (effectiveField) updateSelection(changeBarColorMode(selection, { mode: 'category', field: effectiveField }));
  };
  const effectiveFieldValue = control.effective.mode === 'category'
    ? encodeFieldRef(control.effective.field)
    : (fields[0] ? encodeFieldRef(fields[0].field) : '');

  return (
    <Popover
      open={open}
      onClose={() => close()}
      fitViewport
      panelClassName="!text-body"
      panelStyle={{
        marginTop: 2, zIndex: 9999, width: 280, padding: 6, overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: 2,
      }}
      trigger={
        <button
          className={`ribbon-btn small${selection.mode !== 'critical' ? ' active' : ''}`}
          title={tMenu('ribbon.screenColors')}
          aria-label={tMenu('ribbon.screenColors')}
          data-ops-bar-colors-toggle
          onClick={() => toggle()}
        >
          <span className="ribbon-btn-icon"><Icon id="planning.bar-colors" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.screenColors')}</span>
        </button>
      }
    >
      <div data-ops-bar-colors-menu className="ribbon-info !text-body" style={{ fontWeight: 600, padding: '2px 6px 4px', flex: 'none' }}>
        {tMenu('ribbon.screenColors')}
      </div>
      {(['critical', 'auto', 'category', 'wbsLevel'] as const).map(mode => {
        const selected = selection.mode === mode;
        return (
          <Fragment key={mode}>
            <button
              className="ribbon-check-item"
              aria-pressed={selected}
              data-ops-bar-color-mode={mode}
              onClick={() => selectMode(mode)}
            >
              <span className={`ribbon-check-box is-radio${selected ? ' is-checked' : ''}`} aria-hidden="true" />
              <span className="ribbon-check-label">{tMenu(`ribbon.screenColors_${mode}`)}</span>
            </button>
            {selected && mode === 'critical' && (
              <div className="ribbon-choice-block">
                <CriticalBarColorsEditor colors={selection.colors} onChange={colors => updateSelection({ ...selection, colors })} />
              </div>
            )}
            {selected && mode === 'wbsLevel' && (
              <div className="ribbon-choice-block">
                <WbsLevelColorsEditor selection={selection} onChange={updateSelection} />
              </div>
            )}
            {selected && mode === 'category' && fields.length > 0 && (
              <div className="ribbon-choice-detail">
                <div className="ribbon-choice-row">
                  <RibbonInlineSelect
                    value={effectiveFieldValue}
                    options={fields.map(option => ({ value: encodeFieldRef(option.field), label: option.label }))}
                    onChange={value => updateSelection(changeBarColorMode(selection, { mode: 'category', field: decodeFieldRef(value) }))}
                    ariaLabel={tMenu('ribbon.screenColors_category')}
                  />
                </div>
              </div>
            )}
          </Fragment>
        );
      })}
      {control.missingField && (
        <div className="ribbon-info !text-body" role="status" style={{ padding: '2px 6px', whiteSpace: 'normal' }}>
          {tMenu('ribbon.screenColorsMissingField')}
        </div>
      )}
      <div
        data-ops-bar-colors-hint
        className="ribbon-info !text-body"
        style={{ padding: '6px 6px 2px', borderTop: '1px solid var(--theme-border)', marginTop: 4, whiteSpace: 'normal', flex: 'none' }}
      >
        {tMenu('ribbon.screenColorsHint')}
      </div>
    </Popover>
  );
}

function GroupPopoverButton() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const group = useAppStore(s => s.view.group);
  const setGroup = useAppStore(s => s.setGroup);
  const ctx = useFieldCatalogCtx();
  const fields = groupFieldList(ctx);
  const options = fieldOptions(fields, ctx);
  const [open, { close, toggle }] = useDisclosure();

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{
        marginTop: 2, zIndex: 9999, minWidth: 300, padding: 8,
        display: 'flex', flexDirection: 'column', gap: 6,
      }}
      trigger={
        <button
          className={`ribbon-btn small${group.length > 0 ? ' active' : ''}`}
          title={tMenu('ribbon.group')}
          aria-label={tMenu('ribbon.group')}
          onClick={() => toggle()}
        >
          <span className="ribbon-btn-icon"><Icon id="list.group-by" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.group')}</span>
        </button>
      }
    >
      <span className="ribbon-info" style={{ fontWeight: 600 }}>{tCommon('view.group.title')}</span>
      <LevelListEditor
        levels={group}
        onChange={setGroup}
        options={options}
        maxLevels={2}
        emptyLabel={tCommon('view.group.noLevels')}
        addLabel={tCommon('view.group.addLevel')}
      />
    </Popover>
  );
}

function SortPopoverButton() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const sort = useAppStore(s => s.view.sort);
  const setSort = useAppStore(s => s.setSort);
  const ctx = useFieldCatalogCtx();
  const fields = sortFieldList(ctx);
  const options = fieldOptions(fields, ctx);
  const [open, { close, toggle }] = useDisclosure();

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{
        marginTop: 2, zIndex: 9999, minWidth: 300, maxHeight: 320, overflowY: 'auto', padding: 8,
        display: 'flex', flexDirection: 'column', gap: 6,
      }}
      trigger={
        <button
          className={`ribbon-btn small${sort.length > 0 ? ' active' : ''}`}
          title={tMenu('ribbon.sort')}
          aria-label={tMenu('ribbon.sort')}
          onClick={() => toggle()}
        >
          <span className="ribbon-btn-icon"><Icon id="list.sort-fields" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.sort')}</span>
        </button>
      }
    >
      <span className="ribbon-info" style={{ fontWeight: 600 }}>{tCommon('view.sort.title')}</span>
      <LevelListEditor
        levels={sort}
        onChange={setSort}
        options={options}
        emptyLabel={tCommon('view.sort.noLevels')}
        addLabel={tCommon('view.sort.addLevel')}
      />
    </Popover>
  );
}

export function LayoutGroupContent() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const showFilterDialog = useAppStore(s => s.ui.showFilterDialog);
  const showLayoutsDialog = useAppStore(s => s.ui.showLayoutsDialog);
  const toggleLayout = useAppStore(s => s.toggleLayout);
  const activeKey = useAppStore(s => activeLayoutIds(s).join('\n'));
  const activeIds = useMemo(() => new Set(activeKey ? activeKey.split('\n') : []), [activeKey]);

  const [layouts, setLayouts] = useState<Layout[]>([]);
  const reload = useCallback(() => { void loadLayouts().then(setLayouts, ignoreUnreadable); }, []);
  useEffect(() => { reload(); }, [reload]);
  useStoredSettingRefresh('ops-taskGridLayouts', reload);

  const dialogOpen = showLayoutsDialog || showFilterDialog;
  const prevOpenRef = useRef(dialogOpen);
  useEffect(() => {
    if (prevOpenRef.current && !dialogOpen) reload();
    prevOpenRef.current = dialogOpen;
  }, [dialogOpen, reload]);

  const buttons = useMemo(
    () => [...builtinLayouts(tCommon), ...layouts],
    [tCommon, layouts],
  );

  const [menuId, setMenuId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Layout | null>(null);
  const persist = (change: (current: Layout[]) => Layout[]) => { void updateLayouts(change).then(setLayouts, layoutsNotSaved); };
  const duplicate = (layout: Layout) => {
    const { id: _id, ...rest } = layout;
    const copy: Layout = { ...structuredClone(rest), id: generateId('layout'), name: tCommon('view.layout.copyName', { name: layout.name }) };
    persist(current => [...current, copy]);
    setMenuId(null);
  };

  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 2 }} data-ops-layout-buttons="true">
      {buttons.map(layout => {
        const builtin = isBuiltinLayoutId(layout.id);
        return (
          <Popover
            key={layout.id}
            open={menuId === layout.id}
            onClose={() => setMenuId(null)}
            panelStyle={{ marginTop: 2, zIndex: 9999, minWidth: 170, padding: 4, display: 'flex', flexDirection: 'column', gap: 2 }}
            trigger={
              <span
                data-ops-layout-button={layout.id}
                style={{ display: 'flex', height: '100%' }}
                onContextMenu={e => { e.preventDefault(); setMenuId(layout.id); }}
              >
                <RibbonButton
                  icon={layoutIcon(layout.icon ?? (isFilterOnlyLayout(layout) ? 'filter' : undefined), 24)}
                  label={layout.name}
                  active={activeIds.has(layout.id)}
                  onClick={() => toggleLayout(layout)}
                />
              </span>
            }
          >
            {builtin ? (
              <span className="ribbon-info" style={{ padding: '4px 6px', maxWidth: 220, whiteSpace: 'normal' }}>
                {tCommon('view.layout.builtinReadonly')}
              </span>
            ) : (
              <button className="ribbon-btn small" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { setMenuId(null); setUI({ showLayoutsDialog: true, layoutDialogTargetId: layout.id }); }}>
                <span className="ribbon-btn-label">{tCommon('view.layout.edit')}</span>
              </button>
            )}
            <button className="ribbon-btn small" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => duplicate(layout)}>
              <span className="ribbon-btn-label">{tCommon('view.layout.duplicate')}</span>
            </button>
            {!builtin && (
              <button className="ribbon-btn small" style={{ width: '100%', justifyContent: 'flex-start', color: 'var(--error)' }} onClick={() => { setMenuId(null); setPendingDelete(layout); }}>
                <span className="ribbon-btn-label">{tCommon('view.layout.delete')}</span>
              </button>
            )}
          </Popover>
        );
      })}
      <RibbonButton
        icon={<Icon id="layout.manage" size={24} />}
        label={tMenu('ribbon.addLayout')}
        onClick={() => setUI({ showLayoutsDialog: true, layoutDialogTargetId: null })}
      />
      {pendingDelete && (
        <ConfirmDialog
          message={`${tCommon('view.layout.delete')}: ${pendingDelete.name}?`}
          danger
          onConfirm={() => { const id = pendingDelete.id; persist(current => current.filter(l => l.id !== id)); setPendingDelete(null); }}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

export function PresentationGroupContent() {
  const { t: tMenu } = useTranslation('menu');
  const presentationMode = useAppStore(s => s.ui.presentationMode);
  const setPresentationMode = useAppStore(s => s.setPresentationMode);
  const splitView = useAppStore(s => s.view.splitView);
  const setSplitView = useAppStore(s => s.setSplitView);
  const showMiniMap = useAppStore(s => s.ui.showMiniMap);
  const zoom = useAppStore(s => s.view.zoom);
  const scrollX = useAppStore(s => s.view.scrollX);

  const toggleSplitView = () => {
    if (splitView) setSplitView(undefined);
    else setSplitView({ ratio: 0.5, secondaryZoom: zoom, secondaryScrollX: scrollX });
  };
  const toggleMiniMap = () => applySetting('showMiniMap', !showMiniMap, saveShowMiniMap);

  return (
    <RibbonButtonStack>
      <RibbonSmallButton
        icon={presentationMode ? <Icon id="view.fullscreen-exit" size={16} /> : <Icon id="view.fullscreen" size={16} />}
        label={tMenu('ribbon.presentationMode')}
        title={tMenu('ribbon.presentationMode')}
        onClick={() => setPresentationMode(!presentationMode)}
        active={presentationMode}
      />
      <RibbonSmallButton
        icon={<Icon id="view.gantt-split" size={16} />}
        label={tMenu('ribbon.splitView')}
        title={tMenu('ribbon.splitView')}
        onClick={toggleSplitView}
        active={!!splitView}
      />
      <RibbonSmallButton
        icon={<Icon id="view.minimap" size={16} />}
        label={tMenu('ribbon.miniMap')}
        title={tMenu('ribbon.miniMap')}
        onClick={toggleMiniMap}
        active={showMiniMap}
      />
    </RibbonButtonStack>
  );
}

export function TimeScaleGroupContent() {
  const { t: tMenu } = useTranslation('menu');
  const compact = useRibbonDensity() !== 'full';
  const zoom = useAppStore(s => s.view.zoom);
  const setZoom = useAppStore(s => s.setZoom);
  const setTimeScale = useAppStore(s => s.setTimeScale);
  const requestFitToProject = useAppStore(s => s.requestFitToProject);


  const zoomInOutButtons = (
    <>
      <RibbonSmallButton icon={<Icon id="view.zoom-in" size={16} />} label={tMenu('ribbon.zoomIn')} title={tMenu('ribbon.zoomInTitle')} onClick={() => setZoom(zoom + ZOOM_STEP)} />
      <RibbonSmallButton icon={<Icon id="view.zoom-out" size={16} />} label={tMenu('ribbon.zoomOut')} title={tMenu('ribbon.zoomOutTitle')} onClick={() => setZoom(zoom - ZOOM_STEP)} />
    </>
  );
  const resetFitButtons = (
    <>
      <RibbonSmallButton icon={<Icon id="view.zoom-default" size={16} />} label={tMenu('ribbon.zoomReset')} title={tMenu('ribbon.zoomResetTitle')} onClick={() => setZoom(DEFAULT_ZOOM)} />
      <RibbonSmallButton icon={<Icon id="view.fit" size={16} />} label={tMenu('ribbon.zoomFit')} title={tMenu('ribbon.zoomFitTitle')} onClick={() => requestFitToProject('explicit')} />
    </>
  );
  const dropdown = (
    <RibbonDropdown
      value={scaleFromZoom(zoom)}
      options={[
        { value: 'year', label: tMenu('ribbon.year') },
        { value: 'quarter', label: tMenu('ribbon.quarter') },
        { value: 'month', label: tMenu('ribbon.month') },
        { value: 'week', label: tMenu('ribbon.week') },
        { value: 'day', label: tMenu('ribbon.day') },
        { value: 'hour', label: tMenu('ribbon.hour') },
      ]}
      onChange={v => setTimeScale(v as TimeScale)}
    />
  );

  if (compact) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {zoomInOutButtons}
        {resetFitButtons}
        <div style={{ minWidth: 96 }}>{dropdown}</div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <div className="ribbon-time-scale-controls">
        <RibbonButtonStack>{zoomInOutButtons}</RibbonButtonStack>
        <RibbonButtonStack>{resetFitButtons}</RibbonButtonStack>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '2px 4px' }}>
        {dropdown}
        <span className="ribbon-info">{tMenu('ribbon.zoomLevel', { level: Math.round(zoom) })}</span>
      </div>
    </div>
  );
}

export function useColumnsButtonBinding() {
  const { t: tMenu } = useTranslation('menu');
  const setUI = useAppStore(s => s.setUI);
  const tableVisible = useAppStore(s => s.ui.activeRibbonTab === 'table'
    && !(s.ui.showResourcePanel && !s.ui.resourcePanelDocked));
  const chooserOpen = useAppStore(s => s.ui.showColumnsDialog);
  return {
    title: tMenu(tableVisible ? 'ribbon.columnsHintTable' : 'ribbon.columnsHintGoToTable'),
    onClick: () => setUI(tableVisible && chooserOpen
      ? { showColumnsDialog: false }
      : { activeRibbonTab: 'table', showColumnsDialog: true }),
  };
}

function SavedFilterDropdown() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const filter = useAppStore(s => s.view.filter);
  const setFilter = useAppStore(s => s.setFilter);
  const applyLayout = useAppStore(s => s.applyLayout);
  const showFilterDialog = useAppStore(s => s.ui.showFilterDialog);
  const showLayoutsDialog = useAppStore(s => s.ui.showLayoutsDialog);
  const [open, { close, toggle }] = useDisclosure();
  const [savedFilters, setSavedFilters] = useState<Layout[]>([]);

  const loadFilterLayouts = useCallback(() => loadLayouts().then(all => all.filter(isFilterOnlyLayout)), []);
  const reload = useCallback(() => { void loadFilterLayouts().then(setSavedFilters, ignoreUnreadable); }, [loadFilterLayouts]);
  useEffect(() => { reload(); }, [reload]);
  useStoredSettingRefresh('ops-taskGridLayouts', reload);
  const dialogOpen = showFilterDialog || showLayoutsDialog;
  const previousDialogOpen = useRef(dialogOpen);
  useEffect(() => {
    if (previousDialogOpen.current && !dialogOpen) reload();
    previousDialogOpen.current = dialogOpen;
  }, [dialogOpen, reload]);

  const openFilterControls = () => {
    void loadFilterLayouts().then(filters => {
      setSavedFilters(filters);
      if (filters.length === 0) {
        setUI({ showFilterDialog: true });
        close();
        return;
      }
      toggle();
    }, (error: unknown) => {
      ignoreUnreadable(error);
      setUI({ showFilterDialog: true });
      close();
    });
  };

  return (
    <Popover
      open={open}
      onClose={() => close()}
      panelStyle={{ marginTop: 2, zIndex: 9999, minWidth: 190, padding: 4, display: 'flex', flexDirection: 'column', gap: 2 }}
      trigger={
        <button
          className={`ribbon-btn small${filter !== null ? ' active' : ''}`}
          onClick={openFilterControls}
          title={tMenu('ribbon.filter')}
          aria-label={tMenu('ribbon.filter')}
        >
          <span className="ribbon-btn-icon"><Icon id="list.filter" size={16} /></span>
          <span className="ribbon-btn-label">{tMenu('ribbon.filter')}<Icon id="ui.dropdown" size={16} className="ribbon-label-caret" /></span>
        </button>
      }
    >
      <button className="ribbon-btn small" style={{ width: '100%' }} onClick={() => { setUI({ showFilterDialog: true }); close(); }}>
        <span className="ribbon-btn-icon"><Icon id="list.filter" size={16} /></span>
        <span className="ribbon-btn-label">{tMenu('ribbon.filter')}</span>
      </button>
      {filter !== null && (
        <button className="ribbon-btn small" style={{ width: '100%' }} onClick={() => { setFilter(null); close(); }}>
          <span className="ribbon-btn-label">{tCommon('view.filter.clear')}</span>
        </button>
      )}
      {savedFilters.map(saved => (
        <button key={saved.id} className="ribbon-btn small" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { applyLayout(saved); close(); }}>
          <span className="ribbon-btn-label">{saved.name}</span>
        </button>
      ))}
    </Popover>
  );
}

export function DisplayGroupContent() {
  const { t: tMenu } = useTranslation('menu');
  const columns = useColumnsButtonBinding();

  return (
    <div className="ribbon-display-grid icons">
      <RibbonSmallButton icon={<Icon id="table.columns" size={16} />} label={tMenu('ribbon.columns')} title={columns.title} onClick={columns.onClick} />
      <SavedFilterDropdown />
      <GroupPopoverButton />
      <SortPopoverButton />
    </div>
  );
}

export function OverallocationIndicator() {
  const { t: tMenu } = useTranslation('menu');
  const resources = useAppStore(s => s.resources);
  const resourceLoadResult = useAppStore(s => s.resourceLoadResult);

  const overallocatedCount = resources.length === 0
    ? 0
    : Object.values(resourceLoadResult?.overallocatedDays ?? {})
        .filter(d => (d?.length ?? 0) > 0).length;

  return (
    <div className="!text-large" style={{
      display: 'flex', alignItems: 'center', gap: 6, padding: '2px 8px',
      color: overallocatedCount > 0 ? 'var(--error)' : 'var(--theme-text-dim)',
    }}>
      {overallocatedCount > 0 && <Icon id="status.resource-overallocated" size={16} />}
      <span>
        {overallocatedCount > 0
          ? tMenu('ribbon.overallocationCount', { count: overallocatedCount })
          : tMenu('ribbon.overallocationNone')}
      </span>
    </div>
  );
}

export function IfcInfo() {
  const { t: tMenu } = useTranslation('menu');
  return <span className="ribbon-info">{tMenu('ribbon.ifcInfo')}</span>;
}
