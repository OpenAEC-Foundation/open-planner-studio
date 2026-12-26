import type { AppState } from '@/state/appStore';
import type { UIState } from '@/state/slices/types';
import { milestoneGroups } from '@/engine/renderer/milestoneGroups';
import { siteRecordsAvailable } from '@/services/fileAccess/siteHostRecords';
import type { Command, CommandParams } from './command';
import { commandError, dialogPatchGuard } from './runtime';
import { done, ON_PARAM } from './helpers';

const DIALOGS = [
  'task', 'newProject', 'newOrOpen', 'projectInfo', 'settings', 'calendar', 'structure', 'leveling', 'baselines',
  'moveProject', 'progressImport', 'weeklyUpdate', 'layouts', 'filter', 'shortcuts', 'feedback', 'newResource',
  'projectOverview', 'siteTasks', 'tour',
] as const;
type Dialog = typeof DIALOGS[number];

const FLAG: Record<Exclude<Dialog, 'task' | 'newResource' | 'tour'>, keyof UIState> = {
  newProject: 'showNewProjectDialog',
  newOrOpen: 'showNewOrOpenProjectDialog',
  projectInfo: 'showProjectInfoDialog',
  settings: 'showSettingsDialog',
  calendar: 'showCalendarDialog',
  structure: 'showStructureDialog',
  leveling: 'showLevelingDialog',
  baselines: 'showBaselineDialog',
  moveProject: 'showMoveProjectDialog',
  progressImport: 'showProgressImportDialog',
  weeklyUpdate: 'showWeeklyDialog',
  layouts: 'showLayoutsDialog',
  filter: 'showFilterDialog',
  shortcuts: 'showShortcutsDialog',
  feedback: 'showFeedbackDialog',
  projectOverview: 'showProjectOverview',
  siteTasks: 'showSiteRecordsDialog',
};

export function singleSelectedTask(s: AppState): string | undefined {
  const id = s.selectedTaskIds[0];
  return id && !milestoneGroups(s.viewRows).has(id) ? id : undefined;
}

function isOpen(ui: UIState, dialog: Dialog): boolean {
  if (dialog === 'task') return ui.showTaskDialog;
  if (dialog === 'newResource') return ui.pendingNewResource;
  if (dialog === 'tour') return ui.showTourOverlay;
  return ui[FLAG[dialog]] === true;
}

function enabled(s: AppState, params: CommandParams): boolean {
  switch (params.dialog as Dialog) {
    case 'moveProject': return !!s.project.startDate;
    case 'progressImport': return s.tasks.length > 0;
    case 'siteTasks': return siteRecordsAvailable();
    case 'task': return params.taskId !== undefined || singleSelectedTask(s) !== undefined;
    default: return true;
  }
}

function openPatch(s: AppState, dialog: Dialog, params: { taskId?: string; layoutId?: string }): Partial<UIState> | string {
  switch (dialog) {
    case 'task': {
      const taskId = params.taskId ?? singleSelectedTask(s);
      if (!taskId) return 'Select one task first, or pass `taskId`.';
      if (!s.tasks.some((t) => t.id === taskId)) return `Unknown task '${taskId}'.`;
      return { showTaskDialog: true, editingTaskId: taskId };
    }
    case 'layouts': return { showLayoutsDialog: true, layoutDialogTargetId: params.layoutId ?? null };
    case 'newResource': return { showResourcePanel: true, resourcePanelDocked: false, pendingNewResource: true };
    case 'tour': return { showTourOverlay: true, tourStepIndex: 0 };
    case 'weeklyUpdate': return { activeRibbonTab: 'start', showWeeklyDialog: true };
    default: return { [FLAG[dialog]]: true };
  }
}

function closePatch(dialog: Dialog): Partial<UIState> {
  switch (dialog) {
    case 'task': return { showTaskDialog: false, editingTaskId: null };
    case 'newResource': return { pendingNewResource: false };
    case 'tour': return { showTourOverlay: false };
    default: return { [FLAG[dialog]]: false };
  }
}

export const dialogCommands: Command[] = [
  {
    id: 'view.dialog',
    keywords: ['window', 'popup', 'form', 'screen', 'preferences'],
    description:
      'Open or close a dialog of the app for the user: task (the task dialog of `taskId`, or of the one selected ' +
      'task), newProject, newOrOpen, projectInfo, settings, calendar, structure (codes and fields), leveling, ' +
      'baselines, moveProject, progressImport, weeklyUpdate, layouts (`layoutId` to edit one), filter, shortcuts, ' +
      'feedback, newResource, projectOverview, siteTasks (only on a site that keeps tasks) or tour. While the user has a dialog open, the AI keeps ' +
      'working on the schedule but cannot open or close a dialog.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        dialog: { type: 'string', enum: [...DIALOGS] },
        open: ON_PARAM,
        taskId: { type: 'string', minLength: 1 },
        layoutId: { type: 'string', minLength: 1 },
      },
      required: ['dialog'],
      additionalProperties: false,
    },
    enabled,
    active: (s, params) => isOpen(s.ui, params.dialog as Dialog),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { dialog, open, ...rest } = params as { dialog: Dialog; open?: boolean; taskId?: string; layoutId?: string };
      const next = open ?? !isOpen(s.ui, dialog);
      const patch = next ? openPatch(s, dialog, rest) : closePatch(dialog);
      if (typeof patch === 'string') return commandError(ctx, 'VALIDATION', patch);
      const refused = dialogPatchGuard(ctx, patch);
      if (refused) return refused;
      s.setUI(patch);
      return done(ctx, { dialog, open: next });
    },
  },
];
