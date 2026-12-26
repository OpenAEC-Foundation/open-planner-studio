import { errorText } from '@/utils/errors';
import type { Command, CommandResult } from './command';
import { ScopeEscapeError } from './fileScopeError';
import type { ExternalSourceDoc } from '@/engine/externalLinks';
import { normalizeExternalSourcePath } from '@/engine/taskGrid/relationFormat';
import { readExternalSource } from '@/state/externalSource';
import { appForeignContentRoute, scopeFor, fileToolDeps, type McpFileFs } from './files';
import { commandError, runEdit } from './runtime';
import { done } from './helpers';
import { screen } from './screen';

type SourceReport =
  | { path: string; status: 'read'; projectName: string }
  | { path: string; status: 'outOfScope' | 'unreadable'; reason: string };

export const externalLinkCommands: Command[] = [
  {
    id: 'externalLink.refresh',
    keywords: ['cross project', 'inter project', 'programme', 'reload', 'sync'],
    description:
      'Re-read external relationship anchors (links to a task in another project file) from their source ' +
      'files: read-only, not opened. Updates anchors and `sourceMissing` in one undo step, then recalculates. ' +
      'Reads only files in the folders you may open from (app.folders `read`); links to an unread file and site links (`siteLinks`) keep ' +
      'their anchor. A link without a file path refreshes only via another link to the same source project ' +
      '(`manualLinks`). Report `sources` (read per file) and `changes` (`anchorBefore` → `anchorAfter`).',
    policy: 'edit',
    params: {
      type: 'object',
      properties: {
        chooseFiles: { type: 'boolean', description: 'The app only: let the user pick the source files.' },
        linkId: { type: 'string', minLength: 1, description: 'Re-read only the source of this external relationship; every link to that source gets its anchor.' },
        taskId: { type: 'string', minLength: 1, description: 'With `linkId`: the task the relationship belongs to, needed when that id is on more than one task.' },
      },
      additionalProperties: false,
    },
    enabled: (s) => s.tasks.some((task) => (task.externalLinks?.length ?? 0) > 0),
    run: async (args, ctx): Promise<CommandResult> => {
      const start = ctx.app.store.getState();
      const { linkId, taskId } = args as { linkId?: string; taskId?: string };
      const matches = linkId === undefined ? [] : start.tasks.flatMap((task) => (taskId === undefined || task.id === taskId ? task.externalLinks ?? [] : [])
        .filter((link) => link.id === linkId).map((link) => ({ task, link })));
      if (linkId !== undefined && matches.length === 0) return commandError(ctx, 'NOT_FOUND', `No external relationship '${linkId}'${taskId === undefined ? '' : ` on task '${taskId}'`}; task.get lists them.`);
      if (matches.length > 1) return commandError(ctx, 'VALIDATION', `External relationship '${linkId}' belongs to ${matches.length} tasks; give \`taskId\`.`);
      const only = matches[0];
      if (ctx.by === 'person') {
        const labels = screen().importLabels();
        if (only) {
          const read = only.link.sourceRef.filePath
            ? await start.refreshExternalAnchorsFrom(only.link.sourceRef.filePath, labels)
            : await start.refreshExternalProjectAnchors(only.task.id, only.link.id, labels);
          return read ? done(ctx, read) : commandError(ctx, 'NOT_FOUND', `The source of '${linkId}' could not be read.`);
        }
        const chooseFiles = (args as { chooseFiles?: boolean }).chooseFiles === true;
        return done(ctx, chooseFiles ? await start.refreshExternalAnchorsFromChosenFiles(labels) : await start.refreshAllExternalAnchors(labels));
      }
      if ((args as { chooseFiles?: boolean }).chooseFiles) return commandError(ctx, 'VALIDATION', 'Only the user picks files; leave out `chooseFiles`.');
      if (only && !only.link.sourceRef.filePath) return commandError(ctx, 'VALIDATION', `'${linkId}' has no source file path to read.`);
      const refresh = start.beginExternalSourceRefresh();

      const paths = new Map<string, string>();
      let manualLinks = 0;
      let siteLinks = 0;
      let unusablePaths = 0;
      for (const task of only ? [only.task] : start.tasks) {
        for (const link of only ? [only.link] : task.externalLinks ?? []) {
          if (link.sourceRef.siteFileId?.trim()) { siteLinks++; continue; }
          const filePath = link.sourceRef.filePath;
          if (!filePath) { manualLinks++; continue; }
          const normalized = normalizeExternalSourcePath(filePath);
          if (normalized === null) { unusablePaths++; continue; }
          if (!paths.has(normalized)) paths.set(normalized, filePath);
        }
      }

      let fs: McpFileFs;
      try {
        fs = await fileToolDeps.getFs();
      } catch (e) {
        return commandError(ctx, 'INTERNAL', errorText(e));
      }
      const sources: ExternalSourceDoc[] = [];
      const report: SourceReport[] = [];
      for (const filePath of paths.values()) {
        const scope = await scopeFor(ctx, fs, filePath, 'read');
        if (!scope.ok) {
          report.push({ path: filePath, status: 'outOfScope', reason: scope.reason });
          continue;
        }
        try {
          const escaped = await fs.confine?.(scope.path);
          if (escaped) {
            report.push({ path: filePath, status: 'outOfScope', reason: escaped });
            continue;
          }
          const observe = refresh.observe();
          const version = await fs.stat(scope.path).then(info => info.mtime?.toISOString(), () => undefined);
          const read = await readExternalSource(filePath, {
            readTextFile: () => fs.readTextFile(scope.path),
            readFile: () => fs.readFile(scope.path),
          }, undefined, { ifcBytes: appForeignContentRoute() });
          const source = { ...read, ...(version ? { version } : {}), readAt: new Date().toISOString() };
          observe(source);
          if (read.ifcPlanningRepairs) {
            const { ifcPlanningRepairNotice } = await import('@/state/ifcPlanningRepairNotice');
            const repair = ifcPlanningRepairNotice(read.ifcPlanningRepairs);
            if (repair) ctx.app.store.getState().notify(repair);
          }
          sources.push(source);
          report.push({ path: filePath, status: 'read', projectName: source.projectName });
        } catch (e) {
          report.push({
            path: filePath,
            status: e instanceof ScopeEscapeError ? 'outOfScope' : 'unreadable',
            reason: errorText(e),
          });
        }
      }

      let publication: ReturnType<typeof refresh.prepareBatch> | undefined;
      return runEdit(ctx, () => {
        const s = ctx.app.store.getState();
        publication = refresh.prepareBatch(s.tasks, sources);
        const { result } = publication;
        const changes: Array<{ taskId: string; taskName: string; linkId: string; anchorBefore: string; anchorAfter: string; sourceMissing: boolean }> = [];
        if (result.changed) {
          const beforeById = new Map(s.tasks.map(task => [task.id, task] as const));
          for (const task of result.tasks) {
            const before = beforeById.get(task.id);
            if (!before || before === task) continue;
            for (const link of task.externalLinks ?? []) {
              const old = before.externalLinks?.find(candidate => candidate.id === link.id);
              if (!old || old === link) continue;
              const { id, ...fields } = link;
              s.updateExternalLink(task.id, id, fields);
              if (old.anchorDate !== link.anchorDate || old.sourceMissing !== link.sourceMissing) {
                changes.push({
                  taskId: task.id, taskName: task.name, linkId: id,
                  anchorBefore: old.anchorDate, anchorAfter: link.anchorDate, sourceMissing: link.sourceMissing,
                });
              }
            }
          }
        }
        return {
          data: {
            sources: report,
            refreshed: result.refreshed,
            missing: result.missing + unusablePaths,
            manualLinks,
            siteLinks,
            changes,
          },
        };
      }, { afterTransaction: () => {
        if (publication) refresh.publish(publication.accepted, publication.result.matchedLinks);
      } });
    },
  },
  {
    id: 'externalLink.findDependents',
    keywords: ['cross project', 'inter project', 'impact', 'programme', 'downstream projects'],
    description:
      'Ask the user for a folder and look there for projects that depend on this one through external ' +
      'relationships; the app shows what it finds.',
    policy: 'look',
    needsApp: true,
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: async (_args, ctx) => {
      await screen().searchDependents();
      return done(ctx);
    },
  },
];
