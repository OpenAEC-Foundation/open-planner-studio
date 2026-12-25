import { promises as fsp } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createAppStoreContext, type AppStoreContext } from '@/state/appStoreFactory';
import { createMcpTransactions } from '@/state/runtime/createMcpTransactions';
import { computeIfcOutputHere } from '@/state/prepareIfcOutput';
import { classifyIfcx } from '@/services/ifc/ifcx/ifcxReader';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { createMcpContext } from '@/services/mcp/context';
import { createAppBackupService } from '@/services/mcp/backupService';
import { fileToolDeps } from '@/commands/files';
import { installPathFiles } from '@/services/fileAccess/pathFiles';
import { installUnaskedSaveQuestions } from '@/commands/unaskedSaveQuestions';
import { guideToolDeps } from '@/commands/guide';
import { execute } from '@/commands/execute';
import type { TextAssetFetch } from '@/utils/textAsset';
import type { CommandContext } from '@/commands/command';
import { createNodeFileFs } from './nodeFs';
import { installXmlDomParser } from './xmlDom';
import { createNodeBackupFs } from './backupFs';
import { createAppLock, platformDiscoveryDirs, type AppLock } from './appLock';
import { ifcFullWriteBlocked } from '@/state/ifcForeignGuard';
import { installReportAssets } from '@/services/pdf/reportAssets';
import { reportToolDeps } from '@/commands/report';
import { DEFAULT_REPORT_SETTINGS } from '@/utils/reportSettings';
import { reportTranslationsFrom, type ReportFiles } from './reportFiles';
import {
  AGENT_SETTINGS_PLACE, agentFolders, agentRefusal, DEFAULT_AGENT_SETTINGS, type AgentChoice, type AgentFolders,
} from '@/services/agents/agentChoice';
import { chosen } from '@/services/agents/agentHost';

export const BACKUP_WITHHELD = 'No AI backup was made: this document comes from a file whose data from other programs this server ' +
  'cannot keep, so it writes no IFC for this document, not even a backup. The source file is untouched and stays the ' +
  'unchanged version.';

export interface HostOptions {
  root: string | null;
  agent?: () => AgentChoice;
  home?: string;
  documents?: string;
  dataDir: string;
  backup: boolean;
  readOnly: boolean;
  assets: Readonly<Record<string, string>>;
  reportFiles: ReportFiles;
  open?: string | null;
  discoveryDirs?: readonly string[];
  isPathOpenInApp?: AppLock;
}

export type McpMessageHandler = (body: string, ctx: CommandContext) => Promise<string>;

export interface HeadlessHost {
  app: AppStoreContext;
  root: string;
  dataDir: string;
  buildContext: () => CommandContext;
  handleMessage: McpMessageHandler;
}

const quoted = (folders: readonly string[]) => folders.map((folder) => `'${folder}'`).join(', ');

export function headlessInstructions(scope: string | AgentFolders): string {
  const files = typeof scope === 'string'
    ? `- Files only inside the working folder '${scope}' (app.folders): \`~/name.ifc\` is a file in it.`
    : `- Files only in the folders the user chose: open from ${quoted(scope.read)}, save to ${quoted(scope.write)} (app.folders). \`~\` is the user's home folder.`;
  return [
    '',
    'Headless mode: no desktop app and no user interface; the schedule lives in memory and nobody else edits it.',
    files,
    '- Save the active document with file.save, or with file.saveAs under a new file name; there is no auto-save, and what you do not save is lost when the server stops. file.export writes a copy (`overwrite: true` replaces only a target without a building model or data from other programs); a plan with a building model or data from another program is not saved here, so keep it with file.export under a new file name.',
    '- While the desktop app runs, the server does not replace an existing file (SCOPE): use a new file name. Reading still works.',
  ].join('\n');
}

export function embeddedAssetFetch(assets: Readonly<Record<string, string>>): TextAssetFetch {
  return async (url) => {
    const key = url.replace(/^\/+/, '');
    const text = Object.prototype.hasOwnProperty.call(assets, key) ? assets[key] : undefined;
    return text === undefined
      ? { ok: false, status: 404, text: async () => '' }
      : { ok: true, status: 200, text: async () => text };
  };
}

function withHeadlessInstructions(rawBody: string, response: string, scope: string | AgentFolders): string {
  if (response === '') return response;
  try {
    const req = JSON.parse(rawBody) as { method?: unknown };
    if (!req || typeof req !== 'object' || req.method !== 'initialize') return response;
    const parsed = JSON.parse(response) as { result?: { instructions?: unknown } };
    if (!parsed.result || typeof parsed.result.instructions !== 'string') return response;
    parsed.result.instructions += `\n${headlessInstructions(scope)}`;
    return JSON.stringify(parsed);
  } catch {
    return response;
  }
}

async function realFolder(folder: string): Promise<string> {
  let real: string;
  try {
    real = await fsp.realpath(folder);
  } catch {
    throw new Error(`The working folder '${folder}' does not exist`);
  }
  if (!(await fsp.stat(real)).isDirectory()) throw new Error(`The working folder '${folder}' is not a folder`);
  return real;
}

interface ExistingFolder { wanted: string; real: string; key: string }

async function existingFolder(folder: string): Promise<ExistingFolder | null> {
  try {
    const wanted = path.resolve(folder);
    const real = await fsp.realpath(wanted);
    const info = await fsp.stat(real, { bigint: true });
    return info.isDirectory() ? { wanted, real, key: `${wanted}|${real}|${info.dev}|${info.ino}` } : null;
  } catch {
    return null;
  }
}

async function existingFolders(folders: readonly string[]): Promise<ExistingFolder[]> {
  return (await Promise.all(folders.map(existingFolder))).filter((folder): folder is ExistingFolder => folder !== null);
}

export async function createHeadlessHost(opts: HostOptions): Promise<HeadlessHost> {
  const agent = opts.agent ?? ((): AgentChoice => ({ settings: { ...DEFAULT_AGENT_SETTINGS }, launcher: false }));
  const explicitRoot = opts.root === null ? null : await realFolder(opts.root);
  const home = explicitRoot ?? opts.home ?? homedir();
  const documents = opts.documents ?? path.join(opts.home ?? homedir(), 'Documents');

  installXmlDomParser();

  const app = createAppStoreContext({
    emitHostEvents: false, ifcSaveCompute: computeIfcOutputHere, ifcxClassify: async bytes => classifyIfcx(bytes),
  });

  const appLock = opts.isPathOpenInApp ?? createAppLock(opts.discoveryDirs ?? platformDiscoveryDirs());
  async function installFiles(real: AgentFolders): Promise<void> {
    const fileFs = await createNodeFileFs({ ...real, home }, appLock);
    fileToolDeps.getFs = async () => fileFs;
    installPathFiles(fileFs.paths);
  }
  let used: { key: string; folders: AgentFolders } | null = null;
  async function useChosenFolders(choice: AgentChoice): Promise<AgentFolders> {
    const wanted = agentFolders(choice.settings, documents);
    const [read, write] = await Promise.all([existingFolders(wanted.read), existingFolders(wanted.write)]);
    const key = JSON.stringify([read.map((f) => f.key), write.map((f) => f.key)]);
    if (used?.key === key) return used.folders;
    await installFiles({ read: read.map((f) => f.real), write: write.map((f) => f.real) });
    used = { key, folders: { read: read.map((f) => f.wanted), write: write.map((f) => f.wanted) } };
    return used.folders;
  }
  const rootFolders: AgentFolders | null = explicitRoot === null ? null : { read: [explicitRoot], write: [explicitRoot] };
  if (rootFolders !== null) await installFiles(rootFolders);
  let current = rootFolders ?? await useChosenFolders(agent()).catch(() => null);
  installUnaskedSaveQuestions();
  fileToolDeps.mainRouteUnlessForeign = true;
  guideToolDeps.fetchImpl = embeddedAssetFetch(opts.assets);
  installReportAssets(opts.reportFiles);
  reportToolDeps.translations = reportTranslationsFrom(opts.reportFiles);
  reportToolDeps.ownLayouts = async () => [];
  reportToolDeps.settings = () => ({ ...DEFAULT_REPORT_SETTINGS });

  const backupService = createAppBackupService(app, {
    getFs: async () => createNodeBackupFs(opts.dataDir),
    autoBackupEnabled: async () => opts.backup,
  });
  const backup = {
    ensureBackup: backupService.ensureBackup,
    markDuplicateBorn: backupService.markDuplicateBorn,
    withheld: () => (ifcFullWriteBlocked(app.store.getState()) ? BACKUP_WITHHELD : null),
  };

  const buildContext = (): CommandContext => ({
    ...createMcpContext(app, createMcpTransactions(app), backup, 'headless'),
    ...(current ? { folders: current } : {}),
  });

  async function withChoice(ctx: CommandContext): Promise<CommandContext> {
    const choice = agent();
    const refusal = agentRefusal(choice);
    if (rootFolders !== null) return chosen(ctx, rootFolders, refusal);
    try {
      current = await useChosenFolders(choice);
    } catch (error) {
      const missing = `${error instanceof Error ? error.message : String(error)}. The user chooses the folders for assistants in the app, under ${AGENT_SETTINGS_PLACE}.`;
      return chosen(ctx, undefined, refusal ?? missing);
    }
    return chosen(ctx, current, refusal);
  }

  const handleMessage: McpMessageHandler = async (body, ctx) => {
    const chosen = await withChoice(ctx);
    return withHeadlessInstructions(body, await handleMcpMessage(body, chosen), explicitRoot ?? chosen.folders ?? { read: [], write: [] });
  };

  async function openAtStart(file: string): Promise<void> {
    const result = await execute('file.open', { path: path.resolve(explicitRoot ?? home, file) }, buildContext());
    if (!result.ok) throw new Error(`Could not open '${file}': ${result.error}`);
  }

  if (opts.open) await openAtStart(opts.open);
  if (opts.readOnly) app.store.getState().setUI({ aiReadOnly: true });

  return { app, root: explicitRoot ?? current?.write[0] ?? home, dataDir: opts.dataDir, buildContext, handleMessage };
}
