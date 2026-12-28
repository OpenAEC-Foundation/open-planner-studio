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
import { installXmlDomParser } from './xmlDom';
import { provideIfcxSaveModule } from '@/services/ifc/ifcx/ifcxSave';
import { ifcFullWriteBlocked } from '@/state/ifcForeignGuard';
import { installReportAssets } from '@/services/pdf/reportAssets';
import { reportToolDeps } from '@/commands/report';
import { DEFAULT_REPORT_SETTINGS } from '@/utils/reportSettings';
import { assetReportFiles, reportTranslationsFrom } from './reportFiles';
import { AGENT_SETTINGS_PLACE, agentFolders, agentRefusal, type AgentChoice, type AgentFolders } from '@/services/agents/agentChoice';
import { ASSET, type HeadlessPlatform } from './platform';
import { chosen } from '@/services/agents/agentHost';

export const BACKUP_WITHHELD = 'No AI backup was made: this document comes from a file whose data from other programs this server ' +
  'cannot keep, so it writes no IFC for this document, not even a backup. The source file is untouched and stays the ' +
  'unchanged version.';

export interface HostOptions {
  root: string | null;
  backup: boolean;
  readOnly: boolean;
  open?: string | null;
  chosenFiles?: readonly string[];
}

export type McpMessageHandler = (body: string, ctx: CommandContext) => Promise<string>;

export interface HeadlessHost {
  app: AppStoreContext;
  root: string;
  allow: (folders: AgentFolders) => Promise<AgentFolders>;
  buildContext: () => CommandContext;
  chosenContext: () => Promise<CommandContext>;
  choose: (file: string) => void;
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

export function assetFetch(asset: HeadlessPlatform['asset']): TextAssetFetch {
  return async (url) => {
    const bytes = await asset(ASSET.guide(url));
    return bytes === null
      ? { ok: false, status: 404, text: async () => '' }
      : { ok: true, status: 200, text: async () => new TextDecoder().decode(bytes) };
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

interface ExistingFolder { wanted: string; real: string; key: string }

export async function createHeadlessHost(platform: HeadlessPlatform, opts: HostOptions): Promise<HeadlessHost> {
  async function realFolder(folder: string): Promise<string> {
    const found = await platform.folder(folder);
    if (found === 'missing') throw new Error(`The working folder '${folder}' does not exist`);
    if (found === 'not-a-folder') throw new Error(`The working folder '${folder}' is not a folder`);
    return found.real;
  }
  async function existingFolders(folders: readonly string[]): Promise<ExistingFolder[]> {
    const found = await Promise.all(folders.map(async (folder) => {
      const wanted = platform.resolve(folder);
      const lookup = await platform.folder(wanted).catch(() => 'missing' as const);
      return typeof lookup === 'string' ? null : { wanted, real: lookup.real, key: `${wanted}|${lookup.key}` };
    }));
    return found.filter((folder): folder is ExistingFolder => folder !== null);
  }

  const explicitRoot = opts.root === null ? null : await realFolder(opts.root);
  const home = explicitRoot ?? platform.home;

  installXmlDomParser();
  provideIfcxSaveModule(async () => {
    const wasm = await platform.asset(ASSET.ifcxSave);
    if (wasm === null) throw new Error('The IFCX writer is missing from this server.');
    return wasm;
  });

  const app = createAppStoreContext({
    emitHostEvents: false, ifcSaveCompute: computeIfcOutputHere, ifcxClassify: async bytes => classifyIfcx(bytes),
  });

  async function installFiles(real: AgentFolders): Promise<void> {
    const fileFs = await platform.files({ ...real, home });
    fileToolDeps.getFs = async () => fileFs;
    installPathFiles(fileFs.paths);
  }
  let used: { key: string; folders: AgentFolders } | null = null;
  async function useChosenFolders(choice: AgentChoice): Promise<AgentFolders> {
    const wanted = agentFolders(choice.settings, platform.documents);
    const [read, write] = await Promise.all([existingFolders(wanted.read), existingFolders(wanted.write)]);
    const key = JSON.stringify([read.map((f) => f.key), write.map((f) => f.key)]);
    if (used?.key === key) return used.folders;
    await installFiles({ read: read.map((f) => f.real), write: write.map((f) => f.real) });
    used = { key, folders: { read: read.map((f) => f.wanted), write: write.map((f) => f.wanted) } };
    return used.folders;
  }
  let rootFolders: AgentFolders | null = explicitRoot === null ? null : { read: [explicitRoot], write: [explicitRoot] };
  let rootScope: string | AgentFolders | null = explicitRoot;
  if (rootFolders !== null) await installFiles(rootFolders);
  let current = rootFolders ?? await useChosenFolders(platform.agentChoice()).catch(() => null);
  installUnaskedSaveQuestions();
  fileToolDeps.mainRouteUnlessForeign = true;
  guideToolDeps.fetchImpl = assetFetch(platform.asset);
  const reportFiles = assetReportFiles(platform.asset);
  installReportAssets(reportFiles);
  reportToolDeps.translations = reportTranslationsFrom(reportFiles);
  reportToolDeps.ownLayouts = async () => [];
  reportToolDeps.settings = () => ({ ...DEFAULT_REPORT_SETTINGS });

  const backupService = createAppBackupService(app, {
    getFs: async () => platform.backup,
    autoBackupEnabled: async () => opts.backup,
  });
  const backup = {
    ensureBackup: backupService.ensureBackup,
    markDuplicateBorn: backupService.markDuplicateBorn,
    withheld: () => (ifcFullWriteBlocked(app.store.getState()) ? BACKUP_WITHHELD : null),
  };

  const choose = (file: string) => app.store.getState().chooseFile(file);
  for (const file of opts.chosenFiles ?? []) choose(file);

  const buildContext = (): CommandContext => ({
    ...createMcpContext(app, createMcpTransactions(app), backup, 'headless'),
    ...(app.store.getState().chosenFiles.length > 0 ? { chosenFiles: [...app.store.getState().chosenFiles] } : {}),
    ...(current ? { folders: current } : {}),
  });

  async function withChoice(ctx: CommandContext): Promise<CommandContext> {
    const choice = platform.agentChoice();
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
    return withHeadlessInstructions(body, await handleMcpMessage(body, chosen), rootScope ?? chosen.folders ?? { read: [], write: [] });
  };

  async function allow(folders: AgentFolders): Promise<AgentFolders> {
    const [read, write] = await Promise.all([Promise.all(folders.read.map(realFolder)), Promise.all(folders.write.map(realFolder))]);
    await installFiles({ read: [...new Set([...read, ...write])], write: [...new Set(write)] });
    const named = (list: readonly string[]) => list.map((folder) => platform.resolve(folder));
    const wanted = { read: [...new Set([...named(folders.read), ...named(folders.write)])], write: [...new Set(named(folders.write))] };
    const either = { read: [...new Set([...wanted.read, ...read, ...write])], write: [...new Set([...wanted.write, ...write])] };
    rootFolders = either;
    rootScope = wanted;
    current = either;
    return wanted;
  }

  async function openAtStart(file: string): Promise<void> {
    const result = await execute('file.open', { path: platform.resolve(explicitRoot ?? home, file) }, buildContext());
    if (!result.ok) throw new Error(`Could not open '${file}': ${result.error}`);
  }

  if (opts.open) await openAtStart(opts.open);
  if (opts.readOnly) app.store.getState().setUI({ aiReadOnly: true });

  return {
    app, root: explicitRoot ?? current?.write[0] ?? home, allow, buildContext, chosenContext: () => withChoice(buildContext()), choose, handleMessage,
  };
}
