import type { AppState } from '@/state/appStore';
import type { Command, CommandContext, CommandResult } from './command';
import { EXPORT_FORMATS, type ExportFormat } from '@/services/formatRegistry';
import { canWriteToRefWithoutPrompt, sameFileRefSync, saveTargetRef, supportsHandles } from '@/services/fileAccess';
import { saveAutoSaveByDefault, shouldOfferAutoSaveDefault } from '@/utils/settingsStore';
import { scheduleErrorText } from '@/i18n/scheduleErrors';
import { errorText } from '@/utils/errors';
import { bindExpectedDoc, commandError, postAwaitGuards } from './runtime';
import { exampleList, exampleText } from '@/services/examples';
import { applyDemoLibraryToShowcaseProject } from '@/state/demoLibraryShowcase';
import { done, NO_PARAMS, ON_PARAM } from './helpers';
import { screen, type WindowAction } from './screen';
import { assistantOwnFileRefusal, assistantStillOnCheckedDocument, fileToolDeps } from './files';
import { agentHost, agentSettingsChanged } from '@/services/agents/agentHost';
import { WHEN_APP_CLOSED, isNetworkPath, type AgentSettings, type WhenAppClosed } from '@/services/agents/agentChoice';

const ON_PARAMS = { type: 'object', properties: { on: ON_PARAM }, additionalProperties: false } as const;

function onOf(params: unknown, current: boolean): boolean {
  return (params as { on?: boolean }).on ?? !current;
}

function aiSwitch(id: 'ai.pause' | 'ai.readOnly', description: string, read: (s: AppState) => boolean, write: (s: AppState, on: boolean) => void): Command {
  return {
    id,
    keywords: [],
    description,
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: ON_PARAMS,
    active: read,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const on = onOf(params, read(s));
      write(s, on);
      return done(ctx, { on });
    },
  };
}

async function failsAsError(ctx: CommandContext, action: () => Promise<unknown>): Promise<CommandResult> {
  try {
    return done(ctx, { result: await action() });
  } catch (e) {
    return commandError(ctx, 'INTERNAL', errorText(e));
  }
}

function windowCommand(action: WindowAction, description: string, keywords: readonly string[]): Command {
  return {
    id: `window.${action}`,
    keywords,
    description,
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    run: async (_params, ctx) => {
      await screen().window(action);
      return done(ctx);
    },
  };
}

function autoSaveTarget(s: AppState) {
  const target = saveTargetRef(s);
  const onSite = target?.kind === 'site';
  const ref = onSite ? null : target;
  const canPrepare = !target && supportsHandles() && s.autoSaveStart !== 'off';
  return { onSite, ref, canPrepare };
}

export function autoSaveActive(s: AppState): boolean {
  const { ref, canPrepare } = autoSaveTarget(s);
  return s.autoSaveToFile && (!!ref || canPrepare);
}

async function switchAutoSave(ctx: CommandContext, on: boolean): Promise<CommandResult> {
  const state = ctx.app.store.getState();
  if (!on) {
    state.setAutoSaveToFile(false);
    return done(ctx, { on: false });
  }
  const { ref, canPrepare } = autoSaveTarget(state);
  if (!ref) {
    if (!canPrepare) return commandError(ctx, 'VALIDATION', 'This document has no file to save to automatically; save it first.');
    state.setAutoSaveToFile(true);
    return done(ctx, { on: true });
  }
  const canWrite = await canWriteToRefWithoutPrompt(ref);
  const current = ctx.app.store.getState();
  const target = saveTargetRef(current);
  if (!canWrite || current.activeDocumentId !== state.activeDocumentId || !target || !sameFileRefSync(target, ref)) {
    return commandError(ctx, 'VALIDATION', 'The app may not write to this file without asking; save it once with Save.');
  }
  if (!current.autoSaveToFile) current.setAutoSaveToFile(true);
  return done(ctx, { on: true, offerAsDefault: !current.ui.autoSaveByDefault && shouldOfferAutoSaveDefault() });
}

async function changeAgentSettings(ctx: CommandContext, change: (settings: AgentSettings) => AgentSettings): Promise<CommandResult> {
  const host = agentHost();
  if (!host?.save) return commandError(ctx, 'VALIDATION', 'Only the desktop app keeps the choice about assistants.');
  const choice = await host.choice();
  if (choice.launcher) return commandError(ctx, 'VALIDATION', 'The OpenAEC launcher decides this for every OpenAEC app; change it there.');
  const settings = change(choice.settings);
  try {
    await host.save(settings);
  } catch (e) {
    return commandError(ctx, 'INTERNAL', errorText(e));
  }
  agentSettingsChanged();
  return done(ctx, settings);
}

const noQuestionPending = (s: AppState): boolean => s.ui.pendingActualStartQuestion === null;

export const appCommands: Command[] = [
  {
    id: 'ai.server',
    keywords: [],
    description: 'Start or stop the AI connection of the app.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: ON_PARAMS,
    active: (s) => s.ui.aiServerStatus.state === 'live',
    run: (params, ctx) => failsAsError(ctx, () => screen().ai.setServer(onOf(params, ctx.app.store.getState().ui.aiServerStatus.state === 'live'))),
  },
  {
    id: 'ai.port',
    keywords: [],
    description: 'Choose the port of the AI connection; the connection is stopped.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: {
      type: 'object',
      properties: { port: { type: 'integer', minimum: 1, maximum: 65535 } },
      required: ['port'],
      additionalProperties: false,
    },
    enabled: (s) => s.ui.aiServerStatus.state !== 'live',
    run: (params, ctx) => {
      const port = (params as { port: number }).port;
      screen().ai.savePort(port);
      ctx.app.store.getState().setAiServerStatus({ state: 'off', port });
      return done(ctx, { port });
    },
  },
  {
    id: 'ai.regenerateToken',
    keywords: [],
    description: 'Make a new token for the AI connection; connected assistants must connect again.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: NO_PARAMS,
    run: (_params, ctx) => failsAsError(ctx, () => screen().ai.regenerateToken()),
  },
  aiSwitch('ai.pause', 'Pause the AI: commands that change something are refused until it resumes.', (s) => s.ui.aiPaused, (s, on) => s.setAiPaused(on)),
  aiSwitch('ai.readOnly', 'Let the AI only read the schedule.', (s) => s.ui.aiReadOnly, (s, on) => s.setAiReadOnly(on)),
  {
    id: 'ai.autoBackup',
    keywords: [],
    description: 'Let the app make a backup before the first change an AI makes to a document.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false },
    run: async (params, ctx) => {
      const on = (params as { on: boolean }).on;
      await screen().ai.setAutoBackup(on);
      return done(ctx, { on });
    },
  },
  {
    id: 'ai.backup',
    keywords: [],
    description: 'Make a backup of the active document now.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: NO_PARAMS,
    run: (_params, ctx) => failsAsError(ctx, () => screen().ai.backupNow()),
  },
  {
    id: 'ai.openBackupFolder',
    keywords: [],
    description: 'Open the folder with the backups.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: NO_PARAMS,
    run: (_params, ctx) => failsAsError(ctx, () => screen().ai.openBackupFolder()),
  },
  {
    id: 'ai.allow',
    keywords: [],
    description: 'Let assistants use the app, also when it is closed, or let no assistant in.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false },
    run: (params, ctx) => changeAgentSettings(ctx, (settings) => ({ ...settings, allow: (params as { on: boolean }).on })),
  },
  {
    id: 'ai.whenAppClosed',
    keywords: [],
    description: 'Choose what happens to a request of an assistant while the app is closed: start the app, work without a window, or do nothing.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: {
      type: 'object',
      properties: { mode: { type: 'string', enum: [...WHEN_APP_CLOSED] } },
      required: ['mode'],
      additionalProperties: false,
    },
    run: (params, ctx) => changeAgentSettings(ctx, (settings) => ({ ...settings, whenAppClosed: (params as { mode: WhenAppClosed }).mode })),
  },
  {
    id: 'ai.folder',
    keywords: [],
    description: 'Choose the folder an assistant may open files from (read) or save files to (write); null is the folder Documents.',
    policy: 'look',
    needsApp: true,
    onlyPerson: true,
    params: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['read', 'write'] }, path: { type: ['string', 'null'] } },
      required: ['kind', 'path'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const { kind, path } = params as { kind: 'read' | 'write'; path: string | null };
      if (path !== null && isNetworkPath(path)) return commandError(ctx, 'VALIDATION', 'Choose a folder on this computer; the file commands do not work in a network folder.');
      return changeAgentSettings(ctx, (settings) => ({ ...settings, [kind === 'read' ? 'readFolder' : 'writeFolder']: (path ?? '').trim() }));
    },
  },
  {
    id: 'app.folders',
    keywords: ['allowed folders', 'where', 'directory', 'permission', 'scope'],
    description: 'The folders you may open files from (`read`) and save files to (`write`), as the user chose them.',
    policy: 'none',
    params: NO_PARAMS,
    run: async (_params, ctx) => {
      if (ctx.folders) return done(ctx, ctx.folders);
      try {
        const home = await (await fileToolDeps.getFs()).homeDir();
        return done(ctx, { read: [home], write: [home] });
      } catch (e) {
        return commandError(ctx, 'INTERNAL', errorText(e));
      }
    },
  },
  windowCommand('minimize', 'Minimize the app window.', ['hide', 'iconify', 'taskbar']),
  windowCommand('maximize', 'Maximize the app window, or restore it when it is maximized.', ['fullscreen', 'restore', 'bigger']),
  windowCommand('close', 'Close the app window, as its close button does: unsaved work is asked about first.', ['quit', 'exit', 'shut down']),
  {
    id: 'file.autoSave',
    keywords: ['autosave', 'automatic', 'continuous'],
    description:
      'Save the active document to its own file automatically after each change, or stop doing so. Needs a file ' +
      'the app may write to without asking; for an assistant, inside the folders it may save to (app.folders).',
    policy: 'write',
    needsApp: true,
    params: ON_PARAMS,
    enabled: (s) => {
      const { ref, canPrepare } = autoSaveTarget(s);
      return noQuestionPending(s) && (!!ref || canPrepare);
    },
    active: autoSaveActive,
    run: async (params, ctx) => {
      const on = onOf(params, ctx.app.store.getState().autoSaveToFile);
      return (on ? await assistantOwnFileRefusal(ctx, 'file.autoSave') ?? assistantStillOnCheckedDocument(ctx) : null) ?? switchAutoSave(ctx, on);
    },
  },
  {
    id: 'file.autoSaveByDefault',
    keywords: ['autosave', 'preference', 'setting'],
    description: 'Let new documents save to their own file automatically, or not. For the user only.',
    policy: 'write',
    needsApp: true,
    params: ON_PARAMS,
    active: (s) => s.ui.autoSaveByDefault,
    run: (params, ctx) => {
      if (ctx.by === 'assistant') {
        return commandError(ctx, 'VALIDATION', 'file.autoSaveByDefault is a setting for the user: it also covers files outside the folders an assistant may save to. Use file.autoSave for the active document.');
      }
      const on = onOf(params, ctx.app.store.getState().ui.autoSaveByDefault);
      ctx.app.store.getState().setUI({ autoSaveByDefault: on });
      void saveAutoSaveByDefault(on);
      return done(ctx, { on });
    },
  },
  {
    id: 'file.openRecent',
    keywords: ['history', 'last', 'reopen', 'previous'],
    description: 'Open a file from the list of recent files of the app.',
    policy: 'tab',
    needsApp: true,
    params: {
      type: 'object',
      properties: { recentId: { type: 'string', minLength: 1 } },
      required: ['recentId'],
      additionalProperties: false,
    },
    run: async (params, ctx) => {
      const s = ctx.app.store.getState();
      const recentId = (params as { recentId: string }).recentId;
      if (!s.recentFiles.some((f) => f.id === recentId)) return commandError(ctx, 'NOT_FOUND', `Unknown recent file '${recentId}'.`);
      await s.openRecentFile(recentId, screen().importLabels());
      return done(ctx);
    },
  },
  {
    id: 'file.openExample',
    keywords: ['example', 'sample', 'demo', 'showcase', 'template'],
    description:
      'Open one of the example schedules that come with the app in a new tab, as the Examples page does. An unknown ' +
      '`file` gets the list. A showcase example is linked to the demo resource library.',
    policy: 'tab',
    needsApp: true,
    params: {
      type: 'object',
      properties: { file: { type: 'string', minLength: 1 } },
      required: ['file'],
      additionalProperties: false,
    },
    run: async (params, ctx) => {
      const { file } = params as { file: string };
      let examples;
      try {
        examples = await exampleList();
      } catch (e) {
        return commandError(ctx, 'INTERNAL', `The list of examples could not be read: ${errorText(e)}`);
      }
      const example = examples.find((e) => e.file === file);
      if (!example) return commandError(ctx, 'NOT_FOUND', `Unknown example '${file}'; there are: ${examples.map((e) => `${e.file} (${e.name})`).join(', ')}.`);
      let content: string;
      try {
        content = await exampleText(example.file);
      } catch (e) {
        return commandError(ctx, 'INTERNAL', `The example '${example.name}' could not be read: ${errorText(e)}`);
      }
      let late = postAwaitGuards(ctx);
      if (late) return late;
      const opened = await ctx.app.store.getState().openExampleFromString(content, example.name, screen().importLabels(), () => {
        late = postAwaitGuards(ctx);
        return late === null;
      });
      if (late) return late;
      if (!opened) return commandError(ctx, 'VALIDATION', `The example '${example.name}' could not be opened.`);
      if (example.category === 'showcase') applyDemoLibraryToShowcaseProject(ctx.app.store);
      bindExpectedDoc(ctx);
      return done(ctx, { documentId: ctx.app.store.getState().activeDocumentId, name: example.name });
    },
  },
  {
    id: 'file.exportAs',
    keywords: ['xml', 'csv', 'excel', 'microsoft project', 'primavera', 'convert'],
    description:
      'Ask the user where to export the active document in a format, as Export does in the app. For `ifc`: ' +
      '`withLibrary` also writes the linked company\'s resource library to a second file; `withoutBuildingModel` ' +
      'leaves the building model out. An assistant writes to a path with file.export.',
    policy: 'write',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: EXPORT_FORMATS.map((f) => f.format) },
        withLibrary: { type: 'boolean', description: '`ifc` only, for a project linked to a company.' },
        withoutBuildingModel: { type: 'boolean', description: '`ifc` only, for a document with a building model.' },
      },
      required: ['format'],
      additionalProperties: false,
    },
    enabled: (s, params) => params.format !== 'progress-xlsx' || s.tasks.length > 0,
    run: async (params, ctx) => {
      const s = ctx.app.store.getState();
      const { format, withLibrary, withoutBuildingModel } = params as { format: ExportFormat; withLibrary?: boolean; withoutBuildingModel?: boolean };
      if ((withLibrary || withoutBuildingModel) && format !== 'ifc') return commandError(ctx, 'VALIDATION', '`withLibrary` and `withoutBuildingModel` are for `ifc`.');
      if (withLibrary && withoutBuildingModel) return commandError(ctx, 'VALIDATION', 'Pass `withLibrary` or `withoutBuildingModel`, not both: the export with the library asks about the building model itself.');
      if (withLibrary && !s.project.companyId) return commandError(ctx, 'VALIDATION', 'This project is not linked to a company of the resource library (library.link).');
      const result = withLibrary
        ? await s.exportProjectWithPool()
        : await s.exportAs(format, withoutBuildingModel ? { withoutBuildingModel: true } : undefined);
      if (result.ok) return done(ctx, { cancelled: result.cancelled === true });
      const reason = scheduleErrorText(result, (key: string, options?: Record<string, unknown>) => screen().text(key, 'common', options));
      if (result.stage !== 'schedule') {
        s.notify({ severity: 'error', messageKey: 'notifications.exportFailed', dedupeKey: 'export-failed', detail: reason });
      }
      return { ...commandError(ctx, 'VALIDATION', `The export failed: ${reason}`), data: { stage: result.stage, error: result.error, errorInfo: result.errorInfo } };
    },
  },
  {
    id: 'document.close',
    keywords: ['tab', 'file', 'dismiss'],
    description: 'Close an open document, as its close button does: unsaved work is asked about first. Omitted: the active one.',
    policy: 'tab',
    needsApp: true,
    params: {
      type: 'object',
      properties: { documentId: { type: 'string', minLength: 1 } },
      additionalProperties: false,
    },
    enabled: noQuestionPending,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const documentId = (params as { documentId?: string }).documentId ?? s.activeDocumentId;
      if (!s.documents.some((d) => d.id === documentId)) return commandError(ctx, 'NOT_FOUND', `Unknown document '${documentId}'; see document.list.`);
      s.requestCloseDocument(documentId);
      return done(ctx, { documentId });
    },
  },
];
