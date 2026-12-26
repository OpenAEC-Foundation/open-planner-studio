import { generateId } from '@/utils/id';
import type { AppState } from '@/state/appStore';
import { canAddPlanningTo } from '@/state/otherPlannings';
import { bindExpectedDoc, buildEnvelope, commandError, driftGuard, mcpDocumentTitle, postAwaitGuards, runRead } from './runtime';
import { done } from './helpers';
import { newProjectCommand } from './newProject';
import type { Command, CommandResult } from './command';

interface DocumentRow {
  id: string;
  title: string;
  isActive: boolean;
  isDirty: boolean;
  taskCount: number;
  projectStart: string;
  projectEnd?: string;
  notCalculated?: true;
  calculationError?: string;
  scheduleStale?: true;
  datesAsRecorded?: true;
}

function listDocuments(s: AppState): { activeDocumentId: string; documents: DocumentRow[] } {
  const infos = new Map(s.getOpenDocuments().map((d) => [d.id, d]));
  const documents = s.documents.map((entry) => {
    const isActive = entry.id === s.activeDocumentId;
    const project = isActive ? s.project : entry.payload!.project;
    const tasks = isActive ? s.tasks : entry.payload!.tasks;
    const cpm = isActive ? s.cpmResult : entry.payload!.cpmResult;
    const stale = isActive ? s.scheduleStale : entry.payload!.scheduleStale;
    const asRecorded = isActive ? s.datesAsRecorded : entry.payload!.datesAsRecorded;
    const info = infos.get(entry.id);
    const row: DocumentRow = {
      id: entry.id,
      title: mcpDocumentTitle(info),
      isActive,
      isDirty: info ? info.isDirty : false,
      taskCount: tasks.length,
      projectStart: project.startDate,
    };
    if (cpm === null) {
      row.notCalculated = true;
    } else {
      if (cpm.projectEnd) row.projectEnd = cpm.projectEnd;
      if (cpm.error) row.calculationError = cpm.error;
    }
    if (stale) row.scheduleStale = stale;
    if (asRecorded) row.datesAsRecorded = asRecorded;
    return row;
  });
  return { activeDocumentId: s.activeDocumentId, documents };
}

const variantBackups = new Map<string, { variantId: string; apply: () => boolean }>();

export function forgetVariantBackup(backupId: string): void {
  variantBackups.delete(backupId);
}

const useVariant: Command = {
  id: 'document.useVariant',
  keywords: ['promote variant', 'take over variant', 'replace plan', 'scenario', 'what-if'],
  description:
    'Make the ACTIVE variant (document.duplicate with `variant: true`) the plan, as Use as main schedule does in the app. ' +
    'Step `backup` saves a backup of the plan and names its file; when it went to the browser\'s downloads (`viaDownload`), ' +
    'let the user confirm the file arrived. Step `apply` with the `backupId` that step returned then replaces the plan ' +
    'with the variant. Refused when the plan or ' +
    'the variant changed after the backup: make a new backup.',
  policy: 'write',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      step: { type: 'string', enum: ['backup', 'apply'] },
      backupId: { type: 'string', minLength: 1, description: 'With `apply`: the id step `backup` returned.' },
    },
    required: ['step'],
    additionalProperties: false,
  },
  run: async (args, ctx): Promise<CommandResult> => {
    const { step, backupId } = args as { step: 'backup' | 'apply'; backupId?: string };
    const s = ctx.app.store.getState();
    if (step === 'apply') {
      const pending = backupId === undefined ? undefined : variantBackups.get(backupId);
      if (backupId !== undefined) variantBackups.delete(backupId);
      if (!pending || pending.variantId !== s.activeDocumentId) return commandError(ctx, 'VALIDATION', 'Make the backup first: step `backup` on the active variant, then `apply` with the `backupId` it returned.');
      if (!pending.apply()) return commandError(ctx, 'VALIDATION', 'The plan or the variant changed after the backup; nothing was replaced. Make a new backup.');
      variantBackups.clear();
      bindExpectedDoc(ctx);
      return done(ctx, { applied: true });
    }
    const promotion = s.prepareVariantPromotion();
    if (!promotion) return commandError(ctx, 'VALIDATION', 'The active document is not a variant that can replace its plan now (the plan is not open, changed on disk, or is a different file).');
    const saved = await promotion.backup();
    const late = postAwaitGuards(ctx);
    if (late) return late;
    if (!saved) return commandError(ctx, 'VALIDATION', 'The backup of the plan stopped, or a document changed meanwhile; nothing was replaced.');
    const id = generateId('backup');
    variantBackups.set(id, { variantId: promotion.variantId, apply: saved.apply });
    return done(ctx, { backupId: id, backup: saved.name, ...(saved.viaDownload ? { viaDownload: true } : {}), ...(promotion.changed ? { planChangedSinceVariant: true } : {}) });
  },
};

export const documentCommands: Command[] = [
  newProjectCommand,
  {
    id: 'document.list',
    keywords: ['open files', 'windows'],
    description:
      'Open documents (tabs) with id, project end and which is active. `title` is a ' +
      'display title, not the project name. Only the active document is recalculated; others may be ' +
      '`scheduleStale`.',
    policy: 'read',
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: (_args, ctx) => runRead(ctx, (s) => listDocuments(s), { freshSchedule: true }),
  },
  {
    id: 'file.new',
    keywords: ['blank', 'fresh', 'project', 'schedule', 'plan'],
    description:
      'Open a new empty document and make it active; later calls go there. For a copy use ' +
      'document.duplicate.',
    policy: 'tab',
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: (_args, ctx): CommandResult => {
      const s = ctx.app.store.getState();
      const documentId = s.newDocument();
      bindExpectedDoc(ctx);
      const info = ctx.app.store.getState().getOpenDocuments().find((d) => d.id === documentId);
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: { documentId, title: mcpDocumentTitle(info) },
      };
    },
  },
  {
    id: 'document.addPlanning',
    keywords: ['planning in file', 'second planning', 'ifcx', 'another schedule in the same file'],
    description:
      'Add a new empty planning to the IFCX file of the active document. It opens in a new active tab and is saved ' +
      'into that same file, next to the plannings already in it. Only for a saved IFCX file.',
    policy: 'tab',
    needsApp: true,
    params: {
      type: 'object',
      properties: { name: { type: 'string', pattern: '\\S' } },
      required: ['name'],
      additionalProperties: false,
    },
    enabled: canAddPlanningTo,
    run: (args, ctx): CommandResult => {
      const drifted = driftGuard(ctx);
      if (drifted) return drifted;
      const s = ctx.app.store.getState();
      if (!canAddPlanningTo(s)) return commandError(ctx, 'VALIDATION', 'The active document is not a saved IFCX file; save it as .ifcx first (file.saveAs).');
      const documentId = s.addPlanningToFile((args as { name: string }).name.trim());
      if (!documentId) return commandError(ctx, 'VALIDATION', 'No planning could be added to this file.');
      bindExpectedDoc(ctx);
      return { ok: true, envelope: buildEnvelope(ctx), data: { documentId } };
    },
  },
  {
    id: 'document.duplicate',
    keywords: ['scenario', 'alternative', 'fork'],
    description:
      'Copy the ACTIVE document into a new active tab, for what-if variants. Later calls go to the copy: switch back before making another variant. Leave closing to the user. ' +
      '`variant: true` makes it a variant of the plan, as Create variant does in the app: the user can later take it over as the plan.',
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        variant: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    run: (args, ctx): CommandResult => {
      const { name: given, variant } = args as { name?: string; variant?: boolean };
      const name = given?.trim() || undefined;
      const documentId = ctx.app.store.getState().duplicateDocument(name, variant === true);
      ctx.markDuplicateBorn(documentId);
      bindExpectedDoc(ctx);
      const s = ctx.app.store.getState();
      const info = s.getOpenDocuments().find((d) => d.id === documentId);
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          documentId,
          title: mcpDocumentTitle(info),
          projectName: s.project.name,
          taskCount: s.tasks.length,
        },
      };
    },
  },
  {
    id: 'document.switch',
    keywords: ['go to', 'focus', 'other file'],
    description:
      'Make another open document active, by its id or by its place among the tabs (1 = the first). Also ' +
      'resolves DOC_DRIFT (the user switched tabs): confirm the target here.',
    policy: 'tab',
    params: {
      type: 'object',
      properties: {
        documentId: { type: 'string', minLength: 1 },
        position: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
    enabled: (s) => s.ui.pendingActualStartQuestion === null,
    run: (args, ctx): CommandResult => {
      const given = args as { documentId?: string; position?: number };
      const s = ctx.app.store.getState();
      if ((given.documentId === undefined) === (given.position === undefined)) {
        return commandError(ctx, 'VALIDATION', 'Give either `documentId` or `position`.');
      }
      const documentId = given.documentId ?? s.documents[given.position! - 1]?.id;
      if (documentId === undefined) {
        return commandError(ctx, 'NOT_FOUND', `There is no tab ${given.position}; ${s.documents.length} documents are open.`);
      }
      if (!s.documents.some((d) => d.id === documentId)) {
        return commandError(ctx, 'NOT_FOUND', `Unknown document id '${documentId}'; open documents are: ${s.documents.map((d) => d.id).join(', ')}`);
      }
      s.switchDocument(documentId);
      bindExpectedDoc(ctx);
      const after = ctx.app.store.getState();
      const info = after.getOpenDocuments().find((d) => d.id === documentId);
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          documentId,
          title: mcpDocumentTitle(info),
          taskCount: after.tasks.length,
        },
      };
    },
  },
  useVariant,
];
