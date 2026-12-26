import type { Command, CommandContext, CommandResult } from './command';
import { commandError, runEdit, type ItemRejection } from './runtime';
import { done, okDirect } from './helpers';
import { appForeignContentRoute, fileToolDeps, scopeFor } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { screen } from './screen';
import { readExternalSource } from '@/state/externalSource';
import { otherPlanningsOf, relationToTaskOf } from '@/state/otherPlannings';
import { sourceAnchorDate, type ExternalSourceDoc } from '@/engine/externalLinks';
import { externalLagOf, parseExternalLagInput } from '@/engine/taskGrid/relationFormat';
import type { ExternalLink, Task } from '@/types/task';
import { planningRelationLookup, type IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import type { AppState } from '@/state/appStore';
import { errorText } from '@/utils/errors';
import { sourceProposal } from '@/state/openSourceDocument';

const ANCHOR = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

const SOURCE_SCHEMA = {
  type: 'object',
  description:
    'The task in the other project. With `anchorDate` on the action: stored as given (projectId and taskId ' +
    'needed). Without it: `filePath` (read now; only files in the folders you may open from) or `planningId` ' +
    '(another planning of this IFCX file, open in a tab: document.list) gives the anchor.',
  properties: {
    taskId: { type: 'string', minLength: 1 },
    projectId: { type: 'string', minLength: 1 },
    projectName: { type: 'string' },
    taskName: { type: 'string' },
    filePath: { type: 'string', minLength: 1, description: 'Without `anchorDate`: an absolute path, read now. With it: stored as given.' },
    siteFileId: { type: 'string', minLength: 1 },
    planningId: { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1, description: 'The version of the source the anchor was read from.' },
    readAt: { type: 'string', minLength: 1, description: 'When the anchor was read (ISO).' },
  },
  required: ['taskId'],
  additionalProperties: false,
};

const ACTION_KEYS: Record<string, readonly string[]> = {
  add: ['action', 'taskId', 'direction', 'type', 'lag', 'anchorDate', 'sourceMissing', 'source'],
  update: ['action', 'linkId', 'taskId', 'direction', 'type', 'lag', 'anchorDate', 'sourceMissing', 'source'],
  remove: ['action', 'linkId', 'taskId'],
};

interface SourceParam {
  taskId: string; projectId?: string; projectName?: string; taskName?: string; filePath?: string;
  siteFileId?: string; planningId?: string; version?: string; readAt?: string;
}

interface LinkAction {
  action: 'add' | 'update' | 'remove'; taskId?: string; linkId?: string;
  direction?: ExternalLink['direction']; type?: ExternalLink['relType']; lag?: string;
  anchorDate?: string; sourceMissing?: boolean; source?: SourceParam;
}

type Resolved = { link: Omit<ExternalLink, 'id'>; relation?: IfcxPlanningRelation };

type Item = Record<string, unknown>;

function keyReason(item: Item, allowed: readonly string[]): string | null {
  const bad = Object.keys(item).filter((k) => !allowed.includes(k));
  return bad.length === 0 ? null : `unknown key(s) ${bad.map((k) => `\`${k}\``).join(', ')} for action '${String(item.action)}'; allowed are: ${allowed.join(', ')}`;
}

function labelOf(item: Item, index: number): string {
  return typeof item.linkId === 'string' ? item.linkId : typeof item.taskId === 'string' ? item.taskId : `#${index}`;
}

type Owner = { task: Task; link: ExternalLink };

function ownerOf(s: AppState, a: LinkAction): Owner | string {
  const owners = s.tasks.flatMap((task) => (a.taskId === undefined || task.id === a.taskId ? task.externalLinks ?? [] : [])
    .filter((link) => link.id === a.linkId).map((link) => ({ task, link })));
  if (owners.length === 1) return owners[0];
  if (owners.length === 0) return a.taskId === undefined ? `unknown external relationship '${a.linkId}'` : `task '${a.taskId}' has no external relationship '${a.linkId}'`;
  return `external relationship '${a.linkId}' belongs to ${owners.length} tasks; give \`taskId\``;
}

function shapeReason(a: LinkAction): string | null {
  if (a.action === 'remove') return a.linkId ? null : '`remove` needs `linkId`';
  const missing = [a.action === 'add' ? 'taskId' : 'linkId', 'direction', 'type', 'source'].filter((k) => a[k as keyof LinkAction] === undefined);
  if (missing.length > 0) return `\`${a.action}\` needs ${missing.map((k) => `\`${k}\``).join(', ')}`;
  if (a.lag !== undefined && parseExternalLagInput(a.lag) === null) return `\`lag\` '${a.lag}' is not a lag like +2d, -1d or +4h`;
  if (a.anchorDate !== undefined && a.anchorDate !== '') {
    const full = a.anchorDate.length === 10 ? `${a.anchorDate}T00:00` : a.anchorDate;
    const parsed = new Date(`${full}:00Z`);
    if (!ANCHOR.test(a.anchorDate) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 16) !== full) return '`anchorDate` must be an existing date (YYYY-MM-DD) or date-time (YYYY-MM-DDTHH:mm)';
  }
  const src = a.source!;
  if (a.anchorDate !== undefined) return src.projectId ? null : 'a link with `anchorDate` needs `source.projectId`';
  if (src.planningId && src.filePath) return 'give `source.planningId` or `source.filePath`, not both';
  return src.planningId || src.filePath ? null : 'give `anchorDate`, or `source.filePath` or `source.planningId` to read the anchor from';
}

async function readSources(ctx: CommandContext, actions: LinkAction[]): Promise<Map<string, ExternalSourceDoc | string>> {
  const out = new Map<string, ExternalSourceDoc | string>();
  const paths = [...new Set(actions.flatMap((a) => (a.anchorDate === undefined && a.source?.filePath && !a.source.planningId ? [a.source.filePath] : [])))];
  if (paths.length === 0) return out;
  const fs = await fileToolDeps.getFs();
  for (const filePath of paths) {
    const scope = await scopeFor(ctx, fs, filePath, 'read');
    if (!scope.ok) { out.set(filePath, scope.reason); continue; }
    try {
      const escaped = await fs.confine?.(scope.path);
      if (escaped) { out.set(filePath, escaped); continue; }
      const version = await fs.stat(scope.path).then((info) => info.mtime?.toISOString(), () => undefined);
      const read = await readExternalSource(filePath, {
        readTextFile: () => fs.readTextFile(scope.path),
        readFile: () => fs.readFile(scope.path),
      }, undefined, { ifcBytes: appForeignContentRoute() });
      out.set(filePath, { ...read, filePath: scope.path, ...(version ? { version } : {}), readAt: new Date().toISOString() });
    } catch (e) {
      out.set(filePath, e instanceof ScopeEscapeError ? e.message : `could not read '${filePath}': ${errorText(e)}`);
    }
  }
  return out;
}

function resolve(s: AppState, a: LinkAction, existing: ExternalLink | undefined, existingRelation: { readonly sequence?: string } | undefined, sources: Map<string, ExternalSourceDoc | string>): Resolved | string {
  const src = a.source!;
  const lag = a.lag !== undefined ? parseExternalLagInput(a.lag)! : existing ? externalLagOf(existing) : { lagDays: 0 };
  const base = { direction: a.direction!, relType: a.type!, ...lag };
  if (a.anchorDate !== undefined) {
    const sameIdentity = existing?.sourceRef.projectId === src.projectId && existing?.sourceRef.taskId === src.taskId;
    const keepProvenance = sameIdentity && existing?.anchorDate === a.anchorDate && src.version === undefined && src.readAt === undefined;
    return {
      link: {
        ...base,
        anchorDate: a.anchorDate,
        sourceRef: {
          projectId: src.projectId!, taskId: src.taskId,
          ...(src.projectName ? { projectName: src.projectName } : {}),
          ...(src.taskName ? { taskName: src.taskName } : {}),
          ...(src.filePath ? { filePath: src.filePath } : {}),
          ...(src.siteFileId ? { siteFileId: src.siteFileId } : {}),
        },
        sourceMissing: a.sourceMissing ?? (sameIdentity && existing ? existing.sourceMissing : src.readAt === undefined),
        ...(src.version ?? (keepProvenance ? existing?.sourceVersion : undefined) ? { sourceVersion: src.version ?? existing!.sourceVersion } : {}),
        ...(src.readAt ?? (keepProvenance ? existing?.anchorReadAt : undefined) ? { anchorReadAt: src.readAt ?? existing!.anchorReadAt } : {}),
      },
    };
  }
  let source: ExternalSourceDoc;
  let planningPayload: Parameters<typeof relationToTaskOf>[0] | undefined;
  if (src.planningId) {
    const planning = otherPlanningsOf(s, s.activeDocumentId, s.getOpenDocumentPayloads()).find((p) => p.id === src.planningId);
    if (!planning) return `'${src.planningId}' is not another planning of this IFCX file open in a tab`;
    source = planning.source;
    planningPayload = planning.payload;
  } else {
    const read = sources.get(src.filePath!);
    if (read === undefined || typeof read === 'string') return read ?? `could not read '${src.filePath}'`;
    source = read;
  }
  const srcTask = source.tasks.find((t) => t.id === src.taskId);
  if (!srcTask) return `the source has no task '${src.taskId}'`;
  const relation = planningPayload ? relationToTaskOf(planningPayload, srcTask.id, existingRelation?.sequence ?? crypto.randomUUID()) ?? undefined : undefined;
  if (planningPayload && !relation) return `task '${src.taskId}' is not saved in that planning yet`;
  return {
    link: {
      ...base,
      anchorDate: sourceAnchorDate(base, srcTask, source),
      sourceRef: {
        projectId: source.projectId, taskId: srcTask.id, taskName: srcTask.name,
        ...(source.projectName ? { projectName: source.projectName } : {}),
        ...(source.filePath ? { filePath: source.filePath } : {}),
        ...(source.siteFileId ? { siteFileId: source.siteFileId } : {}),
      },
      sourceMissing: false,
      ...(source.version !== undefined ? { sourceVersion: source.version } : {}),
      ...(source.readAt !== undefined ? { anchorReadAt: source.readAt } : {}),
    },
    relation,
  };
}

const editLinks: Command = {
  id: 'externalLink.edit',
  keywords: ['cross project', 'inter project', 'external relationship', 'link to other project', 'programme', 'anchor'],
  description:
    'Add, change or remove external relationships: a link from a task to a task in another project, with a ' +
    'frozen `anchorDate`. add (`taskId`), update and remove (`linkId`; `taskId` too when that id is on more than one task); `direction` predecessor ' +
    '(the other task comes first) or successor, `type` FS/SS/FF/SF and `lag` (+2d, -4h; left out on update: unchanged) as ' +
    'task.get shows them. The anchor comes from the source (see `source`) or from `anchorDate`. One refused action changes nothing.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['add', 'update', 'remove'] },
            taskId: { type: 'string', minLength: 1 },
            linkId: { type: 'string', minLength: 1 },
            direction: { type: 'string', enum: ['predecessor', 'successor'] },
            type: { type: 'string', enum: ['FS', 'SS', 'FF', 'SF'] },
            lag: { type: 'string' },
            anchorDate: { type: 'string', description: 'Store this anchor instead of reading it.' },
            sourceMissing: { type: 'boolean', description: 'With `anchorDate`: whether the source task was not found.' },
            source: SOURCE_SCHEMA,
          },
          additionalProperties: false,
        },
      },
    },
    required: ['actions'],
    additionalProperties: false,
  },
  run: async (params, ctx): Promise<CommandResult> => {
    const actions = (params as { actions: LinkAction[] }).actions;
    const rejections: ItemRejection[] = [];
    actions.forEach((a, index) => {
      const reason = keyReason(a as unknown as Item, ACTION_KEYS[a.action]) ?? shapeReason(a);
      if (reason) rejections.push({ id: labelOf(a as unknown as Item, index), reason });
    });
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    let sources: Map<string, ExternalSourceDoc | string>;
    try {
      sources = await readSources(ctx, actions);
    } catch (e) {
      return commandError(ctx, 'INTERNAL', errorText(e));
    }
    return runEdit(ctx, () => {
      const added: string[] = [];
      const failed: ItemRejection[] = [];
      actions.forEach((a, index) => {
        const s = ctx.app.store.getState();
        const at = labelOf(a as unknown as Item, index);
        const found = a.action === 'add' ? undefined : ownerOf(s, a);
        if (typeof found === 'string') { failed.push({ id: at, reason: found }); return; }
        if (a.action === 'remove') { s.removeExternalLink(found!.task.id, found!.link.id); return; }
        const owner = found;
        const task = a.action === 'add' ? s.tasks.find((t) => t.id === a.taskId) : owner?.task;
        if (!task) { failed.push({ id: at, reason: `unknown task '${a.taskId}'` }); return; }
        const resolved = resolve(s, a, owner?.link, owner ? planningRelationLookup(s.ifcxReferences?.planningRelations)(owner.link) : undefined, sources);
        if (typeof resolved === 'string') { failed.push({ id: at, reason: resolved }); return; }
        if (owner) s.updateExternalLink(task.id, owner.link.id, resolved.link, resolved.relation);
        else added.push(s.addExternalLink(task.id, resolved.link, resolved.relation));
      });
      return { data: { added }, itemRejections: failed };
    });
  },
};

const listUpdates: Command = {
  id: 'externalLink.updates',
  keywords: ['source changed', 'new anchors', 'other project updated', 'notice'],
  description: 'The changed sources the app noticed for this document: per `key` the file, its version and how many links get another anchor. Settle one with externalLink.settleUpdate.',
  policy: 'read',
  needsApp: true,
  params: { type: 'object', properties: {}, additionalProperties: false },
  run: (_params, ctx) => {
    const s = ctx.app.store.getState();
    return done(ctx, {
      updates: s.ui.externalSourceUpdates.filter((u) => u.documentId === s.activeDocumentId).map((u) => ({
        key: u.key, fileName: u.fileName, version: u.siteVersionLabel ?? u.version, changedLinks: u.changedLinks,
        ...(u.author ? { author: u.author } : {}), ...(u.openDocumentId ? { fromOpenDocument: true } : {}),
      })),
    });
  },
};

const settleUpdate: Command = {
  id: 'externalLink.settleUpdate',
  keywords: ['source changed', 'accept anchors', 'later', 'notice'],
  description: 'Take the new anchors of a changed source (`accept: true`), or leave them until the source changes again (`accept: false`), as the notice bar does. ' +
    'With `proposal` (the key of the changes a review showed): refused when the source now gives other anchors.',
  policy: 'edit',
  needsApp: true,
  params: {
    type: 'object',
    properties: { key: { type: 'string', minLength: 1 }, accept: { type: 'boolean' }, proposal: { type: 'string', minLength: 1 } },
    required: ['key', 'accept'],
    additionalProperties: false,
  },
  run: async (params, ctx) => {
    const { key, accept, proposal } = params as { key: string; accept: boolean; proposal?: string };
    const s = ctx.app.store.getState();
    const update = s.ui.externalSourceUpdates.find((u) => u.documentId === s.activeDocumentId && u.key === key);
    if (!update) return commandError(ctx, 'NOT_FOUND', `No changed source '${key}' for this document; externalLink.updates lists them.`);
    if (!accept) {
      s.dismissExternalSourceUpdate(key);
      return done(ctx, { key, accepted: false });
    }
    const source = await s.readExternalSourceUpdate(update, screen().importLabels());
    if (!source) return commandError(ctx, 'VALIDATION', `The source '${update.fileName}' could not be read again, or changed once more; nothing was changed.`);
    const now = ctx.app.store.getState();
    if (now.activeDocumentId !== update.documentId) return commandError(ctx, 'DOC_DRIFT', 'Another document became active while the source was read; nothing was changed.');
    if (proposal !== undefined && sourceProposal(now.tasks, now.ifcxReferences?.planningRelations, source) !== proposal) {
      return commandError(ctx, 'VALIDATION', `The source '${update.fileName}' now gives other anchors than the review showed; nothing was changed.`);
    }
    return runEdit(ctx, () => ({ data: { key, accepted: true, changed: ctx.app.store.getState().acceptExternalSourceUpdate(source, { calculate: false }) } }), { calculate: true });
  },
};

export const externalLinkEditCommands: Command[] = [editLinks, listUpdates, settleUpdate];
