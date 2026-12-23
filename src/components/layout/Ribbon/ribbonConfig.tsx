import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Icon } from '@/components/icons';
import type { CommandCall } from '@/commands/command';
import { useAppData } from '@/hooks/useCommand';
import { isTreeMode } from '@/engine/view/visibleRows';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import type { RibbonTab } from '@/state/slices/types';
import { BaselineOverlaySplitButton } from './BaselineOverlaySplitButton';
import {
  BaselinesProgressGroupContent, DurationUnitDropdown, MilestoneDropdown, RelationDropdown, TemplatesDropdown, RecentFilesDropdown,
  ScreenColorsPopoverButton,
  ExportDropdown, ResourceAssignDropdown, LayoutGroupContent, PresentationGroupContent,
  TimeScaleGroupContent, DisplayGroupContent, OverallocationIndicator, IfcInfo,
  useColumnsButtonLook,
} from './ribbonWidgets';
import { AiServerGroup } from '@/components/ribbon/ai/AiServerGroup';
import { AiConnectionGroup } from '@/components/ribbon/ai/AiConnectionGroup';
import { AiSafetyGroup } from '@/components/ribbon/ai/AiSafetyGroup';
import { AiActivityGroup } from '@/components/ribbon/ai/AiActivityGroup';

import type { RibbonButtonLook } from './ribbonTypes';
export type { RibbonButtonLook } from './ribbonTypes';
export type NsKey = `${'menu' | 'common' | 'task' | 'report'}:${string}`;

export interface RibbonButtonSpec {
  kind: 'button' | 'small';
  id: string;
  icon: ReactNode;
  labelKey: NsKey;
  command: CommandCall;
  primary?: boolean;
  danger?: boolean;
  form?: string;
  useLook?: () => RibbonButtonLook;
}

interface RibbonStackSpec {
  kind: 'stack';
  id: string;
  items: (RibbonButtonSpec | RibbonComponentSpec)[];
}

export interface RibbonComponentSpec {
  kind: 'component';
  id: string;
  Component: React.ComponentType;
}

export type RibbonItemSpec = RibbonButtonSpec | RibbonStackSpec | RibbonComponentSpec;

export interface RibbonGroupSpec {
  id: string;
  labelKey: NsKey;
  items: RibbonItemSpec[];
  useVisible?: () => boolean;
}

type RibbonTabConfig = RibbonGroupSpec[];

function titled(key: ParseKeys<'menu'>): () => RibbonButtonLook {
  return function useTitle() {
    const { t } = useTranslation('menu');
    return { title: t(key) };
  };
}

function useStructureLockedTitle(): RibbonButtonLook {
  const treeMode = useAppData(s => isTreeMode(s.view));
  const { t } = useTranslation('common');
  return { title: treeMode ? undefined : t('view.structureLockedHint') };
}

const calcButton: RibbonButtonSpec = {
  kind: 'button', id: 'calc', icon: <Icon id="solver.run" size={24} />, labelKey: 'menu:ribbon.calculate', primary: true,
  command: { id: 'schedule.calculate' },
};

const addTaskButton: RibbonButtonSpec = {
  kind: 'button', id: 'addTask', icon: <Icon id="task.add" size={24} />, labelKey: 'menu:ribbon.task',
  command: { id: 'task.insert', params: { position: 'near' } },
  useLook: () => {
    const { t } = useTranslation('menu');
    const below = useAppData(s => s.selectedTaskIds.length > 0 && isTreeMode(s.view));
    return { title: t(below ? 'ribbon.taskHintBelow' : 'ribbon.taskHintAppend') };
  },
};

const relationDropdownItem: RibbonComponentSpec = {
  kind: 'component', id: 'relation', Component: RelationDropdown,
};

const splitTaskButton: RibbonButtonSpec = {
  kind: 'button', id: 'splitTask', icon: <Icon id="task.split-mode" size={24} />, labelKey: 'menu:ribbon.splitTask',
  command: { id: 'view.mode', params: { mode: 'splitTasks' } },
  useLook: () => {
    const { t } = useTranslation('menu');
    const splitMode = useAppData(s => s.ui.showSplitMode);
    const ganttVisible = useAppData(s => isGanttWorkspaceVisible(s.ui));
    return {
      title: !ganttVisible ? t('ribbon.ganttOnlyHint')
        : t(splitMode ? 'ribbon.splitTaskOffHint' : 'ribbon.splitTaskOnHint'),
    };
  },
};

const calendarButton: RibbonButtonSpec = {
  kind: 'button', id: 'calendar', icon: <Icon id="calendar.manage" size={24} />, labelKey: 'menu:ribbon.calendar',
  command: { id: 'view.dialog', params: { dialog: 'calendar' } },
};

const tasksGroup: RibbonGroupSpec = {
  id: 'tasks', labelKey: 'menu:ribbon.tasks',
  items: [
    addTaskButton,
    { kind: 'component', id: 'milestone', Component: MilestoneDropdown },
    relationDropdownItem,
    splitTaskButton,
  ],
};

const traceGroup: RibbonGroupSpec = {
  id: 'trace', labelKey: 'menu:ribbon.trace',
  items: [
    {
      kind: 'button', id: 'tracePred', icon: <Icon id="planning.trace-predecessors" size={24} />, labelKey: 'menu:ribbon.tracePredecessors',
      command: { id: 'view.trace', params: { direction: 'predecessors' } },
    },
    {
      kind: 'button', id: 'traceSucc', icon: <Icon id="planning.trace-successors" size={24} />, labelKey: 'menu:ribbon.traceSuccessors',
      command: { id: 'view.trace', params: { direction: 'successors' } },
    },
  ],
};

const fileGroup: RibbonGroupSpec = {
  id: 'file', labelKey: 'menu:ribbon.file',
  items: [
    {
      kind: 'stack', id: 'fileStack1', items: [
        {
          kind: 'small', id: 'new', icon: <Icon id="file.new" size={16} />, labelKey: 'menu:ribbon.new',
          command: { id: 'view.dialog', params: { dialog: 'newProject' } },
        },
        {
          kind: 'small', id: 'save', icon: <Icon id="file.save" size={16} />, labelKey: 'menu:ribbon.save',
          command: { id: 'file.save' },
        },
        {
          kind: 'small', id: 'open', icon: <Icon id="file.open" size={16} />, labelKey: 'menu:ribbon.open',
          command: { id: 'file.open' },
        },
      ],
    },
    {
      kind: 'stack', id: 'fileStack2', items: [
        {
          kind: 'small', id: 'saveAs', icon: <Icon id="file.save-as" size={16} />, labelKey: 'menu:backstage.saveAs',
          command: { id: 'file.saveAs' },
        },
        { kind: 'component', id: 'recentFiles', Component: RecentFilesDropdown },
        { kind: 'component', id: 'export', Component: ExportDropdown },
      ],
    },
  ],
};

const editGroup: RibbonGroupSpec = {
  id: 'edit', labelKey: 'menu:ribbon.edit',
  items: [
    {
      kind: 'stack', id: 'editStack', items: [
        {
          kind: 'small', id: 'undo', icon: <Icon id="edit.undo" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.undo',
          command: { id: 'edit.undo' },
        },
        {
          kind: 'small', id: 'redo', icon: <Icon id="edit.redo" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.redo',
          command: { id: 'edit.redo' },
        },
        {
          kind: 'small', id: 'delete', icon: <Icon id="edit.delete" size={16} />, labelKey: 'menu:ribbon.delete', danger: true,
          command: { id: 'task.delete' },
        },
      ],
    },
    {
      kind: 'stack', id: 'editStack2', items: [
        {
          kind: 'small', id: 'dissolve', icon: <Icon id="planning.relations-menu" size={16} />, labelKey: 'menu:ribbon.dissolve',
          command: { id: 'task.dissolve' },
          useLook: titled('ribbon.dissolveTitle'),
        },
      ],
    },
  ],
};

const scheduleGroup: RibbonGroupSpec = {
  id: 'schedule', labelKey: 'menu:ribbon.schedule', items: [calcButton],
};

const tableColumnsGroup: RibbonGroupSpec = {
  id: 'tableColumns', labelKey: 'common:view.columns.title',
  items: [{
    kind: 'button', id: 'tableColumns', icon: <Icon id="table.columns" size={24} />, labelKey: 'menu:ribbon.columns',
    command: { id: 'view.panel', params: { panel: 'columns' } },
    useLook: useColumnsButtonLook,
  }],
};

const startTab: RibbonTabConfig = [
  fileGroup,
  editGroup,
  tasksGroup,
  scheduleGroup,
  {
    id: 'zoom', labelKey: 'menu:ribbon.zoom',
    items: [
      {
        kind: 'stack', id: 'zoomStack', items: [
          {
            kind: 'small', id: 'zoomIn', icon: <Icon id="view.zoom-in" size={16} />, labelKey: 'menu:ribbon.zoomIn',
            command: { id: 'view.zoom', params: { to: 'in' } },
          },
          {
            kind: 'small', id: 'zoomOut', icon: <Icon id="view.zoom-out" size={16} />, labelKey: 'menu:ribbon.zoomOut',
            command: { id: 'view.zoom', params: { to: 'out' } },
          },
        ],
      },
    ],
  },
];

const moveProjectButton: RibbonButtonSpec = {
  kind: 'button', id: 'moveProject', icon: <Icon id="planning.move-date" size={24} />, labelKey: 'menu:ribbon.moveProject',
  command: { id: 'view.dialog', params: { dialog: 'moveProject' } },
};

const progressImportButton: RibbonButtonSpec = {
  kind: 'small', id: 'progressImport', icon: <Icon id="planning.progress-sheet-import" size={16} />, labelKey: 'menu:ribbon.progressImport',
  command: { id: 'view.dialog', params: { dialog: 'progressImport' } },
};

const progressExportButton: RibbonButtonSpec = {
  kind: 'small', id: 'progressExport', icon: <Icon id="planning.progress-sheet-export" size={16} />, labelKey: 'menu:ribbon.progressExport',
  command: { id: 'file.exportAs', params: { format: 'progress-xlsx' } },
};

const progressGroup: RibbonGroupSpec = {
  id: 'progress', labelKey: 'menu:ribbon.progressGroup',
  items: [{ kind: 'stack', id: 'progressStack', items: [progressExportButton, progressImportButton] }],
};

const warningsPanelButton: RibbonButtonSpec = {
  kind: 'button', id: 'warningsPanel', icon: <Icon id="panel.warnings" size={24} />, labelKey: 'menu:ribbon.warningsPanel',
  command: { id: 'view.panel', params: { panel: 'warnings' } },
};

const scheduleShiftPanelButton: RibbonButtonSpec = {
  kind: 'button', id: 'scheduleShiftPanel', icon: <Icon id="panel.schedule-shift" size={24} />, labelKey: 'menu:ribbon.scheduleShiftPanel',
  command: { id: 'view.panel', params: { panel: 'scheduleShift' } },
};

function scheduleModeButton(manual: boolean): RibbonButtonSpec {
  return {
    kind: 'small',
    id: manual ? 'manualSchedule' : 'autoSchedule',
    icon: <Icon id={manual ? 'status.structure-locked' : 'planning.driving'} size={16} />,
    labelKey: manual ? 'menu:ribbon.manualSchedule' : 'menu:ribbon.autoSchedule',
    command: { id: 'task.setScheduling', params: { mode: manual ? 'manual' : 'auto' } },
    useLook: titled(manual ? 'ribbon.manualScheduleTitle' : 'ribbon.autoScheduleTitle'),
  };
}

const scheduleModeGroup: RibbonGroupSpec = {
  id: 'scheduleMode', labelKey: 'menu:ribbon.scheduleMode',
  items: [{ kind: 'stack', id: 'scheduleModeStack', items: [
    scheduleModeButton(true), scheduleModeButton(false), { kind: 'component', id: 'durationUnit', Component: DurationUnitDropdown },
  ] }],
};

const planningTab: RibbonTabConfig = [
  { id: 'schedule', labelKey: 'menu:ribbon.schedule', items: [calcButton, moveProjectButton, warningsPanelButton, scheduleShiftPanelButton] },
  scheduleModeGroup,
  {
    id: 'relations', labelKey: 'menu:ribbon.relations',
    items: [relationDropdownItem, splitTaskButton],
  },
  traceGroup,
  {
    id: 'calendar', labelKey: 'menu:ribbon.calendar',
    items: [calendarButton],
  },
  {
    id: 'structure', labelKey: 'menu:ribbon.structure',
    items: [
      {
        kind: 'button', id: 'codesFields', icon: <Icon id="planning.structure" size={24} />, labelKey: 'menu:ribbon.codesFields',
        command: { id: 'view.dialog', params: { dialog: 'structure' } },
      },
      {
        kind: 'stack', id: 'structureStack1', items: [
          {
            kind: 'small', id: 'wbsAuto', icon: <Icon id="wbs.auto-number" size={16} />, labelKey: 'menu:ribbon.wbsAuto',
            command: { id: 'project.wbsAutoNumber' },
          },
          {
            kind: 'small', id: 'renumberWbs', icon: <Icon id="wbs.renumber" size={16} />, labelKey: 'menu:ribbon.renumberWbs',
            command: { id: 'project.renumberWbs' },
          },
          { kind: 'component', id: 'templates', Component: TemplatesDropdown },
        ],
      },
      {
        kind: 'stack', id: 'structureStack2', items: [
          {
            kind: 'small', id: 'indent', icon: <Icon id="task.indent" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.indent',
            command: { id: 'task.indent' },
            useLook: useStructureLockedTitle,
          },
          {
            kind: 'small', id: 'outdent', icon: <Icon id="task.outdent" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.outdent',
            command: { id: 'task.outdent' },
            useLook: useStructureLockedTitle,
          },
        ],
      },
    ],
  },
  {
    id: 'baselines', labelKey: 'menu:ribbon.baselines',
    items: [{ kind: 'component', id: 'baselinesProgress', Component: BaselinesProgressGroupContent }],
  },
  progressGroup,
];

const openResourcePanelButton: RibbonButtonSpec = {
  kind: 'button', id: 'openResourcePanel', icon: <Icon id="resource.workspace" size={24} />, labelKey: 'menu:ribbon.openResourcePanel',
  command: { id: 'view.panel', params: { panel: 'resources' } },
  useLook: titled('ribbon.openResourcePanelTitle'),
};

const dockResourcePanelButton: RibbonButtonSpec = {
  kind: 'button', id: 'dockResourcePanel', icon: <Icon id="resource.dock" size={24} className="ops-icon-rail" />,
  labelKey: 'menu:ribbon.dockResourcePanel',
  command: { id: 'view.panel', params: { panel: 'resourcesDocked' } },
  useLook: titled('ribbon.dockResourcePanelTitle'),
};

const toggleHistogramButton: RibbonButtonSpec = {
  kind: 'button', id: 'toggleHistogram', icon: <Icon id="data.chart" size={24} />, labelKey: 'menu:ribbon.toggleHistogram',
  command: { id: 'view.panel', params: { panel: 'histogram' } },
};

const resourcesTab: RibbonTabConfig = [
  {
    id: 'resourceManagement', labelKey: 'menu:ribbon.resourceManagement',
    items: [
      openResourcePanelButton,
      dockResourcePanelButton,
      {
        kind: 'button', id: 'newResource', icon: <Icon id="company.new" size={24} />, labelKey: 'menu:ribbon.newResource',
        command: { id: 'view.dialog', params: { dialog: 'newResource' } },
      },
    ],
  },
  {
    id: 'resourceAssignment', labelKey: 'menu:ribbon.resourceAssignment',
    items: [{ kind: 'component', id: 'resourceAssign', Component: ResourceAssignDropdown }],
  },
  {
    id: 'histogram', labelKey: 'menu:ribbon.histogram',
    items: [
      toggleHistogramButton,
      {
        kind: 'stack', id: 'histogramStack', items: [
          {
            kind: 'small', id: 'prevResource', icon: <Icon id="resource.previous" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.prevResource',
            command: { id: 'view.histogramResource', params: { step: 'previous' } },
          },
          {
            kind: 'small', id: 'nextResource', icon: <Icon id="resource.next" size={16} className="ops-icon-inline-flip" />, labelKey: 'menu:ribbon.nextResource',
            command: { id: 'view.histogramResource', params: { step: 'next' } },
          },
        ],
      },
    ],
  },
  {
    id: 'leveling', labelKey: 'menu:ribbon.leveling',
    items: [
      {
        kind: 'button', id: 'levelResources', icon: <Icon id="resource.level" size={24} />, labelKey: 'menu:ribbon.levelResourcesDialog',
        command: { id: 'view.dialog', params: { dialog: 'leveling' } },
      },
      {
        kind: 'button', id: 'clearLeveling', icon: <Icon id="resource.clear-level" size={24} />, labelKey: 'menu:ribbon.clearLeveling',
        command: { id: 'resource.clearLeveling' },
      },
    ],
  },
  {
    id: 'overallocationIndicator', labelKey: 'menu:ribbon.overallocationIndicator',
    items: [{ kind: 'component', id: 'overallocation', Component: OverallocationIndicator }],
  },
];

const outlineGroup: RibbonGroupSpec = {
  id: 'outline', labelKey: 'menu:ribbon.outline',
  items: [{
    kind: 'stack', id: 'outlineStack', items: [
      {
        kind: 'small', id: 'collapseTasks', icon: <Icon id="tree.collapse-scope" size={16} />, labelKey: 'menu:ribbon.collapseTasks',
        command: { id: 'view.collapse' },
        useLook: () => {
          const grouped = useAppData(s => (s.view.group?.length ?? 0) > 0);
          const { t } = useTranslation('menu');
          return { title: t(grouped ? 'ribbon.collapseGroupsTitle' : 'ribbon.collapseTasksTitle') };
        },
      },
      {
        kind: 'small', id: 'expandTasks', icon: <Icon id="tree.expand-scope" size={16} />, labelKey: 'menu:ribbon.expandTasks',
        command: { id: 'view.expand' },
        useLook: () => {
          const grouped = useAppData(s => (s.view.group?.length ?? 0) > 0);
          const { t } = useTranslation('menu');
          return { title: t(grouped ? 'ribbon.expandGroupsTitle' : 'ribbon.expandTasksTitle') };
        },
      },
    ],
  }],
};

const beeldTab: RibbonTabConfig = [
  { id: 'timeScale', labelKey: 'menu:ribbon.timeScale', items: [{ kind: 'component', id: 'timeScale', Component: TimeScaleGroupContent }] },
  {
    id: 'display', labelKey: 'menu:ribbon.display',
    items: [{ kind: 'component', id: 'display', Component: DisplayGroupContent }],
    useVisible: () => useAppData(s => s.ui.showClassicViewControls),
  },
  outlineGroup,
  { id: 'layout', labelKey: 'menu:ribbon.layout', items: [{ kind: 'component', id: 'layout', Component: LayoutGroupContent }] },
  { id: 'presentation', labelKey: 'menu:ribbon.presentationMode', items: [{ kind: 'component', id: 'presentation', Component: PresentationGroupContent }] },
  {
    id: 'panels', labelKey: 'menu:ribbon.panels',
    items: [
      {
        kind: 'button', id: 'properties', icon: <Icon id="panel.properties" size={24} />, labelKey: 'menu:ribbon.properties',
        command: { id: 'view.panel', params: { panel: 'properties' } },
        useLook: () => {
          const visible = useAppData(s => s.ui.showPropertiesPanel && !s.ui.rightPanelCollapsed && !(s.ui.showResourcePanel && !s.ui.resourcePanelDocked));
          return { icon: visible ? <Icon id="panel.properties" size={24} /> : <Icon id="panel.properties-hidden" size={24} /> };
        },
      },
      openResourcePanelButton,
      dockResourcePanelButton,
      toggleHistogramButton,
      warningsPanelButton,
      scheduleShiftPanelButton,
    ],
  },
  {
    id: 'overlays', labelKey: 'menu:ribbon.baselines',
    items: [
      { kind: 'component', id: 'toggleBaselineOverlay', Component: BaselineOverlaySplitButton },
      {
        kind: 'stack', id: 'overlaysStack', items: [
          {
            kind: 'small', id: 'toggleProgressLine', icon: <Icon id="planning.progress-line" size={16} />, labelKey: 'menu:ribbon.toggleProgressLine',
            command: { id: 'view.overlay', params: { overlay: 'progressLine' } },
          },
          {
            kind: 'small', id: 'toggleStatusDateLine', icon: <Icon id="planning.status-date-line" size={16} />, labelKey: 'menu:ribbon.toggleStatusDateLine',
            command: { id: 'view.overlay', params: { overlay: 'statusDateLine' } },
          },
        ],
      },
    ],
  },
  {
    id: 'bars', labelKey: 'menu:ribbon.barsGroup',
    items: [
      {
        kind: 'stack', id: 'colorAccentStack', items: [
          { kind: 'component', id: 'screenColors', Component: ScreenColorsPopoverButton },
          {
            kind: 'small', id: 'toggleResourceAccent', icon: <Icon id="planning.resource-accent" size={16} />, labelKey: 'menu:ribbon.toggleResourceAccent',
            command: { id: 'view.overlay', params: { overlay: 'resourceAccent' } },
          },
          {
            kind: 'small', id: 'toggleFloatBand', icon: <Icon id="planning.float-band" size={16} />, labelKey: 'menu:ribbon.toggleFloatBand',
            command: { id: 'view.overlay', params: { overlay: 'floatBand' } },
          },
        ],
      },
      {
        kind: 'stack', id: 'relationsStack', items: [
          {
            kind: 'small', id: 'toggleRelations', icon: <Icon id="planning.relations-visible" size={16} />, labelKey: 'menu:ribbon.toggleRelations',
            command: { id: 'view.overlay', params: { overlay: 'relations' } },
          },
          {
            kind: 'small', id: 'toggleBarDates', icon: <Icon id="status.recorded-dates" size={16} />, labelKey: 'menu:ribbon.toggleBarDates',
            command: { id: 'view.overlay', params: { overlay: 'barDates' } },
          },
        ],
      },
    ],
  },
];

const instellingenTab: RibbonTabConfig = [
  {
    id: 'project', labelKey: 'menu:ribbon.project',
    items: [
      {
        kind: 'button', id: 'projectInfo', icon: <Icon id="project.properties" size={24} />, labelKey: 'menu:ribbon.projectInfo',
        command: { id: 'view.dialog', params: { dialog: 'projectInfo' } },
      },
      {
        kind: 'button', id: 'projectSettings', icon: <Icon id="ui.settings" size={24} />, labelKey: 'menu:ribbon.projectSettings',
        command: { id: 'view.dialog', params: { dialog: 'settings' } },
      },
    ],
  },
  { id: 'calendar', labelKey: 'menu:ribbon.calendar', items: [calendarButton] },
  {
    id: 'shortcuts', labelKey: 'common:shortcuts.title',
    items: [{
      kind: 'small', id: 'shortcuts', icon: <Icon id="ui.shortcuts" size={16} />, labelKey: 'common:shortcuts.title',
      command: { id: 'view.dialog', params: { dialog: 'shortcuts' } },
    }],
  },
];

const tableTab: RibbonTabConfig = [
  fileGroup,
  editGroup,
  tasksGroup,
  scheduleGroup,
  traceGroup,
  tableColumnsGroup,
  progressGroup,
];

const ifcTab: RibbonTabConfig = [
  { id: 'ifc', labelKey: 'menu:ribbon.ifc', items: [{ kind: 'component', id: 'ifcInfo', Component: IfcInfo }] },
];

const reportTab: RibbonTabConfig = [];

const aiTab: RibbonTabConfig = [
  { id: 'aiServer', labelKey: 'menu:ribbon.aiServer', items: [{ kind: 'component', id: 'aiServer', Component: AiServerGroup }] },
  { id: 'aiConnection', labelKey: 'menu:ribbon.aiConnection', items: [{ kind: 'component', id: 'aiConnection', Component: AiConnectionGroup }] },
  { id: 'aiSafety', labelKey: 'menu:ribbon.aiSafety', items: [{ kind: 'component', id: 'aiSafety', Component: AiSafetyGroup }] },
  { id: 'aiActivity', labelKey: 'menu:ribbon.aiActivity', items: [{ kind: 'component', id: 'aiActivity', Component: AiActivityGroup }] },
];

export const RIBBON_TABS: Record<Exclude<RibbonTab, 'file'>, RibbonTabConfig> = {
  start: startTab,
  planning: planningTab,
  resources: resourcesTab,
  beeld: beeldTab,
  instellingen: instellingenTab,
  table: tableTab,
  ifc: ifcTab,
  report: reportTab,
  ai: aiTab,
};
