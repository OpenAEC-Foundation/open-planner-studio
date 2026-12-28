import type { Command } from './command';
import { commandError } from './runtime';
import { done } from './helpers';
import { ensureFreshSchedule } from './freshness';
import { saveRecords, siteHostRecords, tasksToRecords } from '@/services/fileAccess/siteHostRecords';
import { siteErrorMessage } from '@/services/fileAccess/siteHost';
import { ifcGuid128, ifcObjectSeed } from '@/services/ifc/ifcWriter';
import type { AppState } from '@/state/appStore';

function scheduleRecords(s: AppState) {
  return tasksToRecords(s.tasks, s, (id) => {
    const seed = ifcObjectSeed('task', id);
    return s.ifcGlobalIds?.[seed] ?? ifcGuid128(seed);
  });
}

const NO_SITE = 'This app runs without a site that keeps records.';

const listProjects: Command = {
  id: 'site.projects',
  keywords: ['site', 'records', 'project on the site'],
  description: 'The projects on the site this app runs on, where site.saveTasks can keep the tasks of the open planning.',
  policy: 'read',
  needsApp: true,
  params: { type: 'object', properties: {}, additionalProperties: false },
  run: async (_params, ctx) => {
    const host = siteHostRecords();
    if (!host) return commandError(ctx, 'VALIDATION', NO_SITE);
    try {
      return done(ctx, { projects: await host.projects() });
    } catch (e) {
      return commandError(ctx, 'VALIDATION', siteErrorMessage(e));
    }
  },
};

const saveTasks: Command = {
  id: 'site.saveTasks',
  keywords: ['site', 'records', 'publish tasks', 'share schedule'],
  description: 'Keep the tasks of the open planning, with their calculated dates, as records in a `project` on the site (site.projects lists them). Recalculates first when needed.',
  policy: 'write',
  needsApp: true,
  params: { type: 'object', properties: { project: { type: 'string', minLength: 1 } }, required: ['project'], additionalProperties: false },
  run: async (params, ctx) => {
    const { project } = params as { project: string };
    const host = siteHostRecords();
    if (!host) return commandError(ctx, 'VALIDATION', NO_SITE);
    const s = ctx.app.store.getState();
    if (!(s.siteFileId || s.fileHandle || s.filePath)) return commandError(ctx, 'VALIDATION', 'Save the planning first: tasks are kept for a planning with its own file.');
    const fresh = ensureFreshSchedule(ctx.app);
    const failed = fresh.error ?? ctx.app.store.getState().cpmResult?.error;
    if (failed) return { ...commandError(ctx, 'VALIDATION', `The schedule could not be calculated: ${failed}`), data: { refusal: 'scheduleFailed' } };
    try {
      return done(ctx, { project, saved: await saveRecords(host, scheduleRecords(ctx.app.store.getState()), project) });
    } catch (e) {
      return commandError(ctx, 'VALIDATION', siteErrorMessage(e));
    }
  },
};

export const siteCommands: Command[] = [listProjects, saveTasks];
