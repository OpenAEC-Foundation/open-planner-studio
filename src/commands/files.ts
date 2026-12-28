import { errorText } from '@/utils/errors';
import { dirnameOf } from '@/utils/filePath';
import { ScopeEscapeError } from './fileScopeError';
import { FileTextDecodingError } from './fileTextError';
import { isTauri } from '@/utils/platform';
import { AGENT_SETTINGS_PLACE, isNetworkPath } from '@/services/agents/agentChoice';
import { prepareIfcOutput, IfcWriteBlockedError } from '@/state/prepareIfcOutput';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { settledUnchanged } from '@/state/documentSource';
import { documentContentOf } from '@/state/documentSaveState';
import { detectXmlFlavor, parseOpenedFile, readFormatForFile, readFormatInput, type FormatInput, type FormatReadOptions } from '@/services/formatRegistry';
import { IFC_FOREIGN_OPEN_WARN_MIB, opensLargeForeignSource } from '@/services/ifc/foreignOpenSize';
import { buildExportIFCInput, sameIFCSource } from '@/state/ifcSaveInput';
import { exportHitsOwnFile } from '@/state/savedLiteralCalendars';
import { runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { ifcSchemaBlocksSilentWrite, ifcSchemaQuestionFor } from '@/services/ifc/ifcSchemaQuestion';
import { DEFAULT_IFC_SCHEMA, projectIfcSchema } from '@/types/project';
import { extensionOf, isIfcxName } from '@/utils/filePath';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import { screen } from './screen';
import { findIfcxModels, ifcxModelPathNextTo, ifcxModelsIn, refuseIfcxModel } from '@/services/ifc/ifcxModelSession';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';
import { bindExpectedDoc, buildEnvelope, commandError, driftGuard, postAwaitGuards } from './runtime';
import type { Command, CommandContext, CommandResult } from './command';
import { filePathParam } from './helpers';
import { writeUserTextFileTauri, writeNewUserBytesTauri } from '@/services/fileAccess/atomicWrite';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { compareFilePaths, type FileIdentityFs } from '@/services/fileAccess/fileIdentity';
import { canPickSaveTarget, saveTargetRef, type FileRef, type PickedSaveTarget, type RefuseBeforePlace } from '@/services/fileAccess';
import { observeRegularFileTauri, scanTargetPathTauri } from '@/services/fileAccess/tauriBackend';
import { replaceOwnPathWithRecovery, type OwnPathReplaceResult } from '@/state/ownFileReplace';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { capturedTargetReaders, samePath } from '@/services/fileAccess/foreignSourceTarget';
import { textWriteCheck, type TargetForeignScan } from '@/services/ifc/foreign/targetForeignScan';
import { noticedUnreadableJson, writeIFC } from '@/services/ifc/ifcWriter';
import type { AppState } from '@/state/appStore';
import type { ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import {
  exportTargetPermission, ifcFullWriteBlocked, isIfcxModelPath, protectIfcxModels, refusedTargetContent, refusedTargetIdentity, refusedWriteTarget,
  type WriteTargetDeps, type WriteTargetRefusal,
} from '@/state/ifcForeignGuard';
import { openTabsFor, readsOwnIfcx, readVersionOf, readWithoutSource, hashedForTabs, switchToOpenDocument } from '@/state/openDocumentFor';
import { writtenForeignChangeCount } from '@/state/foreignChangesWrittenNotice';
import { pathFiles } from '@/services/fileAccess/pathFiles';
import { hearingUnasked } from './unaskedSaveQuestions';
import type { AppNotification, NotifyInput } from '@/state/slices/types';

const FOREIGN_CONTENT_REFUSAL = 'The active document contains a building model or data from other programs. The app cannot ' +
  'save or export it as IFC yet, because the IFC would lose that content. Other export formats still work.';

const UNKEPT_SOURCE_REFUSAL = 'The file this document was opened from has, or may have, data from other programs that this ' +
  'server cannot keep: for example an IFC2X3 file with such data, a value from another program in a schedule field, or a ' +
  'file it could not read completely. An IFC written now could lose that data, so nothing was written. Reading and ' +
  'changing the schedule still work, but the changes made through this server stay in its memory only: neither route ' +
  'below includes them, so make them again after the new import. What the user can do: open the file in the Open ' +
  'Planner Studio app and save it there; the app keeps data from other programs in IFC4 and IFC4X3 files, and says so ' +
  'when it cannot open or keep a file. Otherwise save the file again as IFC4 or IFC4X3 in the program that made it and ' +
  'import it again.';

function foreignContentRefusal(ctx: CommandContext): string {
  return fileToolDeps.mainRouteUnlessForeign && ctx.app.store.getState().foreignSourceMark?.sourceMissing
    ? UNKEPT_SOURCE_REFUSAL : FOREIGN_CONTENT_REFUSAL;
}

const OPEN_DOCUMENT_TARGET_REFUSAL = (path: string) => `'${path}' is the file of another open document. Writing here ` +
  'would replace that document\'s file. Export to another path, or close that document first.';

const BUILDING_MODEL_TARGET_REFUSAL = (path: string) => `'${path}' already contains a building model. Writing here ` +
  'would replace the model with only the schedule. Export to another path.';

const UNREADABLE_TARGET_REFUSAL = (path: string) => `'${path}' is an IFC/STEP file the app cannot read reliably; it may ` +
  'contain a building model. Writing here could replace that model with only the schedule. Export to another path.';

const exportIfcDescription = (replaces: boolean) =>
  'Write the ACTIVE document to `path` as IFC (complete, the native format), in a folder you may save to (app.folders `write`). ' +
  (replaces ? 'Replaces an existing file only with `overwrite: true`; the replaced file is then gone.'
    : 'Replaces a file only with `overwrite: true`; documents with preserved foreign content require a new file name.') +
  ' Returns characters for text or byteLength for bytes. An export, not "save as": the document stays unsaved. Tell ' +
  `the user the path; pass on \`schemaNotice\`${replaces ? ' and `replaceNotice`' : ''}. Writing over the source file of an ` +
  'unwritable schema (e.g. IFC2X3), or over a file not provably different from it, is refused: choose a new file name or ' +
  'let the user save in the app. The file of another open document is refused too, even with `overwrite: true`.';

const OWN_FILE_TARGET_REFUSAL = (path: string) => `'${path}' is the file of the active document itself. An export does not ` +
  "update a document's own file: ask the user to save in the app, or export to another path.";

const TARGET_CHANGED = (path: string) => `'${path}' changed after the app read it (another program wrote, moved or removed it). ` +
  'Nothing was replaced. Export again with overwrite: true if you still mean to replace it.';

const NOT_SAFELY_REPLACEABLE = (path: string) => `'${path}' cannot be replaced safely here (a link, or a file system without ` +
  'a safe replacement). Nothing was written. Export to a new file name.';

function writeTargetError(ctx: CommandContext, path: string, reason: WriteTargetRefusal | null): CommandResult | null {
  switch (reason) {
    case null: return null;
    case 'open-source': return commandError(ctx, 'VALIDATION', OWN_FILE_TARGET_REFUSAL(path));
    case 'open-document': case 'source-not-secured': return commandError(ctx, 'VALIDATION', OPEN_DOCUMENT_TARGET_REFUSAL(path));
    case 'foreign-content': return commandError(ctx, 'VALIDATION', `'${path}' already contains data from other programs. Export to another path.`);
    case 'building-model': return commandError(ctx, 'VALIDATION', BUILDING_MODEL_TARGET_REFUSAL(path));
    case 'unreadable-target': return commandError(ctx, 'VALIDATION', UNREADABLE_TARGET_REFUSAL(path));
  }
}

const DOCUMENT_CHANGED_DURING_EXPORT = 'The document changed during the export. Nothing was written. Retry the export.';

function replaceError(ctx: CommandContext, path: string, result: OwnPathReplaceResult, stopped: CommandResult | null): CommandResult | null {
  switch (result.code) {
    case 'replaced': return null;
    case 'stopped': return stopped ?? commandError(ctx, 'VALIDATION', DOCUMENT_CHANGED_DURING_EXPORT);
    case 'planning-changed': return commandError(ctx, 'VALIDATION', `The document changed during the export. '${path}' was not replaced; ` +
      'the file is as it was. Retry the export.');
    case 'target-changed': return commandError(ctx, 'VALIDATION', TARGET_CHANGED(path));
    case 'save-as-only': return commandError(ctx, 'VALIDATION', NOT_SAFELY_REPLACEABLE(path));
    case 'not-recorded': return commandError(ctx, 'INTERNAL', `'${path}' cannot be replaced safely right now, because crash recovery ` +
      'could not be updated. Nothing was written. Export to a new file name.');
    case 'failed': return commandError(ctx, 'INTERNAL', `Replacing '${path}' failed: ${result.detail}. The file is as it was.`);
    case 'unknown': return commandError(ctx, 'INTERNAL', `The app does not know whether '${path}' was written correctly: something ` +
      'changed in the folder during the write. Nothing was restored or cleaned up. Check the file, or export again to a new file name.');
    case 'target-taken': return commandError(ctx, 'INTERNAL', `While replacing '${path}', another program put a new file there. There ` +
      `are now three files: that new file at '${result.target}', the export in '${result.temp}' and the previous version in '${result.previous}'.`);
    case 'previous-stranded': return commandError(ctx, 'INTERNAL', `Replacing '${path}' failed, and the previous version could not be ` +
      `put back. It is now in '${result.previous}'.`);
  }
}

function replacedNotice(path: string, result: Extract<OwnPathReplaceResult, { code: 'replaced' }>): string | undefined {
  const lines = [
    ...(result.otherVersion ? [`Another program changed '${path}' while the app replaced it. That version was kept as '${result.otherVersion}'.`] : []),
    ...(result.leftOver ? [`A file from the replacement was left at '${result.leftOver}'. Check whether it is still needed.`] : []),
  ];
  return lines.length > 0 ? lines.join(' ') : undefined;
}

export interface McpFileFs extends FileIdentityFs {
  readonly warnsLargeForeignSource?: boolean;
  homeDir(): Promise<string>;
  exists(path: string): Promise<boolean>;
  writeTextFile(path: string, content: string, refuseBeforePlace?: RefuseBeforePlace): Promise<void>;
  writeNewUserBytes?(path: string, bytes: Uint8Array, refuseBeforePlace?: RefuseBeforePlace): Promise<void>;
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  confine?(path: string): Promise<string | null>;
  realPath?(path: string): Promise<string>;
  scanTarget?(path: string): Promise<TargetForeignScan | null>;
  readonly replaceUserBytes?: UserFileReplace;
}

interface UserFileReplace {
  observe(path: string): Promise<PickedSaveTarget['current'] | 'missing'>;
  replace(path: string, prepared: { bytes: Uint8Array; sha256: string }, expected: Uint8Array, guards: {
    stopBeforeWrite: () => Promise<boolean>; refuseBeforePlace: RefuseBeforePlace; planningChanged: () => boolean;
  }): Promise<OwnPathReplaceResult>;
}

export async function realFs(): Promise<McpFileFs> {
  if (!isTauri()) {
    throw new Error(
      'The file tools only work in the desktop app (Tauri): the browser version has no direct file system ' +
      'access. Use File → Open/Export there.',
    );
  }
  const { exists, stat, readTextFile, readFile, mkdir } = await import('@tauri-apps/plugin-fs');
  const { homeDir } = await import('@tauri-apps/api/path');
  return {
    warnsLargeForeignSource: true,
    homeDir: () => homeDir(),
    exists: (p) => exists(p),
    stat: (p) => stat(p),
    readTextFile: (p) => readTextFile(p),
    readFile: (p) => readFile(p),
    scanTarget: (p) => scanTargetPathTauri(p),
    realPath: async (p) => (await import('@tauri-apps/api/core')).invoke<string>('real_path', { path: p }),
    replaceUserBytes: {
      observe: observeRegularFileTauri,
      replace: async (p, prepared, expected, guards) => replaceOwnPathWithRecovery({
        documentId: null, path: p, prepared, source: { bytes: expected, sha256: await precomputeSha256(expected) },
        commit: () => {}, ...guards,
      }),
    },
    writeNewUserBytes: async (p, bytes, refuseBeforePlace) => {
      const dir = dirnameOf(p);
      if (dir) await mkdir(dir, { recursive: true });
      await writeNewUserBytesTauri(p, bytes, refuseBeforePlace);
    },
    writeTextFile: async (p, content, refuseBeforePlace) => {
      const dir = dirnameOf(p);
      if (dir) await mkdir(dir, { recursive: true });
      await writeUserTextFileTauri(p, content, refuseBeforePlace);
    },
  };
}

export const fileToolDeps: { getFs: () => Promise<McpFileFs>; mainRouteUnlessForeign: boolean } = {
  getFs: realFs, mainRouteUnlessForeign: false,
};

export function appForeignContentRoute(): boolean {
  return !fileToolDeps.mainRouteUnlessForeign;
}

async function keptForeignContent(input: FormatInput): Promise<OpenedImport | null> {
  try {
    const parsed = await parseOpenedFile(input, undefined, { ifcBytes: true });
    return !isMultiDocumentImport(parsed) && hasForeignContent(parsed.ifcSource) ? parsed : null;
  } catch {
    return null;
  }
}

interface HeadlessIfcRead {
  readonly parsed: OpenedImport;
  readonly unkept: (opened: AppState) => ForeignSourceMark | null;
}

async function headlessIfcRead(path: string, name: string, bytes: Uint8Array): Promise<HeadlessIfcRead> {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  const check = await textWriteCheck(text);
  if (typeof check !== 'function') {
    const kept = await keptForeignContent({ name, bytes });
    if (kept) return { parsed: kept, unkept: () => null };
  }
  const parsed = await parseOpenedFile({ name, text });
  const mark: ForeignSourceMark = {
    sha256: await precomputeSha256(bytes), byteLength: bytes.length, filePath: path, siteFileId: null, handle: null, sourceMissing: true,
  };
  return {
    parsed,
    unkept: (opened) => (typeof check !== 'function' || check(writeIFC(buildExportIFCInput(opened, 'merge'))) ? mark : null),
  };
}

const windowsDrive = /^[A-Za-z]:[\\/]/;

function chosenFileAt(ctx: CommandContext, path: string): string | null {
  const wanted = normalizeAbsolutePath(path);
  return wanted !== null && ctx.chosenFiles?.some((chosen) => samePath(chosen, wanted)) ? wanted : null;
}

export function normalizeAbsolutePath(input: string): string | null {
  if (isNetworkPath(input)) return null;
  const root = windowsDrive.test(input) ? input.slice(0, 2) : '';
  if (!root && !input.startsWith('/')) return null;
  const rest = root ? input.slice(2).replace(/\\/g, '/') : input;
  const out: string[] = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return `${root}/${out.join('/')}`;
}

type ScopeCheck = { ok: true; path: string } | { ok: false; reason: string; outside?: true };

function expandHome(home: string, input: string): string {
  const windows = windowsDrive.test(home);
  const path = input.startsWith('~\\') ? input.replace(/\\/g, '/') : input;
  return path === '~' || path.startsWith('~/')
    ? `${home.replace(windows ? /[\\/]+$/ : /\/+$/, '')}/${path.slice(2)}`
    : path;
}

export function checkScope(home: string, input: string): ScopeCheck {
  const windows = windowsDrive.test(home);
  const expanded = expandHome(home, input);
  if (isNetworkPath(expanded) || isNetworkPath(home)) {
    return {
      ok: false,
      reason: 'UNC/network and Windows device paths are not supported by the file tools. ' +
        'Use a local absolute path and a local home/working folder instead; no file was read or written.',
    };
  }
  const target = normalizeAbsolutePath(expanded);
  const root = normalizeAbsolutePath(home);
  if (target === null || root === null) {
    return {
      ok: false,
      reason:
        `Path '${input}' is not usable: give an ABSOLUTE path inside '${home}' (a relative path, or a path ` +
        'that climbs above the root via \'..\', is refused).',
    };
  }
  const t = windows ? target.toLowerCase() : target;
  const r = windows ? root.toLowerCase() : root;
  const prefix = r.endsWith('/') ? r : `${r}/`;
  if (!t.startsWith(prefix)) {
    return {
      ok: false,
      outside: true,
      reason:
        `Path '${input}' is outside the allowed file scope. The app may only read and write inside the home ` +
        `folder '${home}'; choose a path inside it.`,
    };
  }
  return { ok: true, path: target };
}

export async function scopeFor(ctx: CommandContext, fs: McpFileFs, input: string, kind: 'read' | 'write'): Promise<ScopeCheck> {
  const home = await fs.homeDir();
  const folders = ctx.by === 'assistant' ? ctx.folders?.[kind] : undefined;
  if (!folders) return checkScope(home, input);
  const expanded = expandHome(home, input);
  const checks = folders.map((folder) => checkScope(folder, expanded));
  const inside = checks.find((check) => check.ok);
  if (inside?.ok) return await throughLink(fs, folders, inside.path, input, kind) ?? inside;
  const unusable = checks.find((check) => !check.ok && !check.outside);
  if (unusable) return unusable;
  const target = normalizeAbsolutePath(expanded);
  if (kind === 'read' && target !== null && (ctx.chosenFiles?.length ?? 0) > 0
    && (fs.confine ? await fs.confine(target) === null : chosenFileAt(ctx, target) !== null)) {
    return { ok: true, path: target };
  }
  if (folders.length === 0) {
    return {
      ok: false,
      reason: `None of the folders the person lets an assistant ${kind === 'read' ? 'open from' : 'save to'} exists on this computer. ` +
        `Ask the person to choose one in the app, under ${AGENT_SETTINGS_PLACE}.`,
    };
  }
  return {
    ok: false,
    reason: `Path '${input}' is outside the folders the person lets an assistant ${kind === 'read' ? 'open from' : 'save to'}: ` +
      `${folders.join(', ')}. Choose a path inside ${folders.length === 1 ? 'it' : 'one of them'}; app.folders lists them.`,
  };
}

async function throughLink(fs: McpFileFs, folders: readonly string[], path: string, input: string, kind: 'read' | 'write'): Promise<ScopeCheck | null> {
  const realPath = fs.realPath;
  if (!realPath) return null;
  const real = (p: string) => realPath(p).catch((error: unknown) => ({ error: errorText(error) }));
  const [target, ...roots] = await Promise.all([path, ...folders].map(real));
  if (typeof target !== 'string') return { ok: false, reason: target.error };
  if (roots.some((root) => typeof root === 'string' && checkScope(root, target).ok)) return null;
  return {
    ok: false,
    reason: `Path '${input}' leads through a link to '${target}', outside the folders the person lets an assistant ` +
      `${kind === 'read' ? 'open from' : 'save to'}: ${folders.join(', ')}. Choose a path inside ${folders.length === 1 ? 'it' : 'one of them'}.`,
  };
}

const IFCX_EXPORT_REFUSAL = 'file.export writes IFC (STEP), never IFCX: choose a path ending in .ifc.';

function formatOf(path: string, content: string): 'IFC' | 'CSV' | 'P6-XML' | 'MSPDI-XML' | 'MPP14' | 'XER' {
  const ext = extensionOf(path);
  if (ext === 'csv') return 'CSV';
  if (ext === 'mpp') return 'MPP14';
  if (ext === 'xer') return 'XER';
  if (ext === 'xml') return detectXmlFlavor(content) === 'p6' ? 'P6-XML' : 'MSPDI-XML';
  return 'IFC';
}

async function refuseSilentSchemaChange(ctx: CommandContext, fs: McpFileFs, path: string): Promise<CommandResult | null> {
  const state = ctx.app.store.getState();
  const own = saveTargetRef(state, true);
  if (!ifcSchemaBlocksSilentWrite(state.project, state.ifcSource) || own?.kind !== 'path') return null;
  const identity = await compareFilePaths(fs, path, own.path);
  if (identity === 'different') return null;
  if (identity === 'unknown') {
    return commandError(ctx, 'VALIDATION',
      `Could not establish that '${path}' is a different file from the document's own file. ` +
      'File identity metadata is unavailable or could not be read. Export to a new file name, or ask ' +
      'the user to save the document in the app and choose its IFC schema.');
  }
  const fileSchema = ifcSchemaQuestionFor(state.project, state.ifcSource)?.fileSchema ?? '?';
  return commandError(
    ctx,
    'VALIDATION',
    `'${path}' is the document's own file, opened as ${fileSchema}. The app cannot write ${fileSchema}; ` +
    `writing here would silently change the file type to ${DEFAULT_IFC_SCHEMA}. Ask the user to save the ` +
    'document in the app (Save asks which schema to use), or export to another path.',
  );
}

export function assistantStillOnCheckedDocument(ctx: CommandContext): CommandResult | null {
  return ctx.by === 'assistant' ? postAwaitGuards(ctx) ?? driftGuard(ctx) : null;
}

export async function assistantOwnFileRefusal(ctx: CommandContext, id: string): Promise<CommandResult | null> {
  if (ctx.by !== 'assistant') return null;
  const { filePath } = ctx.app.store.getState();
  if (!filePath) return commandError(ctx, 'VALIDATION', `${id}: this document has no file yet: save it with file.saveAs and a path.`);
  if (chosenFileAt(ctx, filePath) !== null) return null;
  const scope = await scopeFor(ctx, await fileToolDeps.getFs(), filePath, 'write');
  return scope.ok ? null : commandError(ctx, 'SCOPE', `${id}: ${scope.reason} Save it elsewhere with file.saveAs and a path.`);
}

function withoutAppRefusal(ctx: CommandContext): CommandResult | null {
  if (pathFiles()?.replacesWithRecords !== false) return null;
  const state = ctx.app.store.getState();
  if (!hasForeignContent(state.ifcSource) && !state.foreignSourceMark) return null;
  return commandError(ctx, 'VALIDATION', 'This plan carries data from another program, such as a building model. Without the app ' +
    'it is not saved to a file of its own: open it in the app to save it, or write a copy with file.export.');
}

type SaveNotice = Pick<AppNotification, 'severity' | 'messageKey'>
  & Partial<Pick<AppNotification, 'params' | 'numberParams' | 'detail' | 'detailKey' | 'detailParams' | 'detailLines'>>;

function noticeOf(n: NotifyInput): SaveNotice {
  const { severity, messageKey, params, numberParams, detail, detailKey, detailParams, detailLines } = n;
  const notice: SaveNotice = { severity, messageKey, params, numberParams, detail, detailKey, detailParams, detailLines };
  return Object.fromEntries(Object.entries(notice).filter(([, value]) => value !== undefined)) as SaveNotice;
}

async function savedOrNot(ctx: CommandContext, save: () => Promise<boolean>): Promise<CommandResult> {
  const store = ctx.app.store;
  const notices: SaveNotice[] = [];
  const notify = store.getState().notify;
  const hearing: typeof notify = (n) => {
    notices.push(noticeOf(n));
    notify(n);
  };
  store.setState({ notify: hearing });
  let outcome: { value: boolean; unasked: string[] };
  try {
    outcome = await hearingUnasked(save);
  } finally {
    if (store.getState().notify === hearing) store.setState({ notify });
  }
  const file = store.getState().filePath;
  if (outcome.value) return { ok: true, envelope: buildEnvelope(ctx), data: { file, ...(notices.length > 0 ? { notices } : {}) } };
  const reason = outcome.unasked.length > 0 ? `Not saved. ${outcome.unasked.join(' ')}`
    : notices.length > 0 ? 'Not saved; `notices` says why.' : 'Not saved.';
  return { ...commandError(ctx, 'VALIDATION', reason), data: { notices } };
}

async function saveTo(path: string, overwrite: boolean, ctx: CommandContext): Promise<CommandResult> {
  const refused = withoutAppRefusal(ctx);
  if (refused) return refused;
  const ext = extensionOf(path);
  if (ext !== 'ifcx' && ext !== 'ifc') return commandError(ctx, 'VALIDATION', 'Saving writes a plan: choose a path ending in .ifcx or .ifc.');
  const fs = await fileToolDeps.getFs();
  const scope = await scopeFor(ctx, fs, path, 'write');
  if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
  const escaped = await fs.confine?.(scope.path);
  if (escaped) return commandError(ctx, 'SCOPE', escaped);
  const there = await fs.exists(scope.path);
  if (there && !pathFiles()?.replacesWithRecords) {
    return commandError(ctx, 'VALIDATION', `'${path}' already exists. Without the app, saving to a path only writes a new file: choose a name that does not exist yet, or call file.save without a path to save the open document to its own file.`);
  }
  if (there && ctx.by === 'assistant') {
    return commandError(ctx, 'VALIDATION', `'${path}' already exists. An assistant only saves to a new file: choose a name that does not exist yet, or save the open file with file.save.`);
  }
  if (there && !overwrite) {
    return commandError(ctx, 'VALIDATION', `'${path}' already exists. Pass overwrite: true to replace it, or choose a name that does not exist yet.`);
  }
  const late = assistantStillOnCheckedDocument(ctx);
  if (late) return late;
  return savedOrNot(ctx, () => ctx.app.store.getState().saveFileAs(scope.path, ctx.by));
}

export const fileCommands: Command[] = [
  {
    id: 'file.save',
    keywords: ['ctrl s', 'ifcx', 'keep'],
    description: 'Save the active document to its own file, or to `path`, as Save does in the app. An assistant saves only into ' +
      'the folders the person lets it save to (app.folders).',
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        path: filePathParam('; ending in .ifcx or .ifc. Another file to save to and keep working in.'),
        overwrite: { type: 'boolean', description: 'With `path`: replace a file that is there. An assistant, and the planner without the app, only write a new file.' },
      },
      additionalProperties: false,
    },
    run: async (args, ctx) => {
      const { path, overwrite = false } = args as { path?: string; overwrite?: boolean };
      if (path !== undefined) return saveTo(path, overwrite, ctx);
      const refused = await assistantOwnFileRefusal(ctx, 'file.save') ?? assistantStillOnCheckedDocument(ctx) ?? withoutAppRefusal(ctx);
      if (refused) return refused;
      const state = ctx.app.store.getState();
      if (!saveTargetRef(state) && !canPickSaveTarget()) {
        return commandError(ctx, 'VALIDATION', 'This document has no file yet: save it with file.saveAs and a path.');
      }
      return savedOrNot(ctx, () => state.saveFile(ctx.by));
    },
  },
  {
    id: 'file.saveAs',
    keywords: ['other name', 'ifcx', 'rename file'],
    description: 'Save the active document to another file and keep working in that file, as Save as does in the app. ' +
      'Without `path` the app asks the user where. An assistant always passes `path`: a file that does not exist yet, inside the folders it may save to (app.folders).',
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        path: filePathParam('; ending in .ifcx or .ifc.'),
      },
      additionalProperties: false,
    },
    run: async (args, ctx) => {
      const raw = args as { path?: string };
      if (raw.path !== undefined) return saveTo(raw.path, true, ctx);
      const refused = withoutAppRefusal(ctx);
      if (refused) return refused;
      if (ctx.by === 'assistant') return commandError(ctx, 'VALIDATION', 'file.saveAs: path is required.');
      if (!canPickSaveTarget()) return commandError(ctx, 'VALIDATION', 'file.saveAs needs `path` without the app.');
      return savedOrNot(ctx, () => ctx.app.store.getState().saveFileAs(undefined, ctx.by));
    },
  },
  {
    id: 'file.export',
    keywords: ['save copy', 'write copy', 'output', 'download'],
    get description() { return exportIfcDescription(appForeignContentRoute()); },
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        path: filePathParam(),
        overwrite: { type: 'boolean' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    run: async (args, ctx): Promise<CommandResult> => {
      const asking = ctx.app.store.getState();
      if (!(await settledUnchanged(ctx.app.store.getState, documentContentOf(asking, asking.activeDocumentId)!))) {
        return postAwaitGuards(ctx) ?? driftGuard(ctx) ?? commandError(ctx, 'VALIDATION', DOCUMENT_CHANGED_DURING_EXPORT);
      }
      if (ifcFullWriteBlocked(ctx.app.store.getState())) return commandError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
      const raw = args as { path: string; overwrite?: boolean };
      const overwrite = raw.overwrite === true;
      if (isIfcxName(raw.path.trim())) {
        return commandError(ctx, 'VALIDATION', IFCX_EXPORT_REFUSAL);
      }

      let fs: McpFileFs;
      try {
        fs = await fileToolDeps.getFs();
      } catch (e) {
        return commandError(ctx, 'INTERNAL', errorText(e));
      }

      let path: string;
      let existed: boolean;
      try {
        const scope = await scopeFor(ctx, fs, raw.path, 'write');
        if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
        path = scope.path;
        const escaped = await fs.confine?.(path);
        if (escaped) return commandError(ctx, 'SCOPE', escaped);
        existed = await fs.exists(path);
        if (existed && !overwrite) {
          return commandError(
            ctx,
            'VALIDATION',
            `A file already exists at '${path}'. Pass 'overwrite': true to replace it, or choose another ` +
            'path — the AI does not overwrite on its own.',
          );
        }
      } catch (e) {
        return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Could not check the target path: ${errorText(e)}`);
      }

      const lateBlocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
      if (lateBlocked) return lateBlocked;
      const checked = ctx.app.store.getState();
      const refused = await refuseSilentSchemaChange(ctx, fs, path);
      const ref = { kind: 'path', path } as const;
      const pathReaders = () => (fs.scanTarget ? { scanPath: (p: string) => fs.scanTarget!(p) } : {});
      const identityDeps = {
        identityFs: async () => fs, openDocumentsExcept: checked.activeDocumentId,
      };
      const identity = await refusedTargetIdentity(checked, ref, identityDeps);
      const live = ctx.app.store.getState();
      const replacing = !refused && identity === 'check-content' && existed && overwrite && hasForeignContent(checked.ifcSource)
        && live.activeDocumentId === checked.activeDocumentId && live.ifcSource === checked.ifcSource && !ifcFullWriteBlocked(live)
        ? fs.replaceUserBytes : undefined;
      const observed = replacing ? await replacing.observe(path) : undefined;
      if (observed === 'missing') return commandError(ctx, 'VALIDATION', TARGET_CHANGED(path));
      const targetDeps: WriteTargetDeps = {
        ...identityDeps,
        readers: observed === undefined ? pathReaders : capturedTargetReaders(observed, pathReaders),
        ...(observed === undefined ? {} : exportTargetPermission(checked.ifcSource, { path, current: observed })),
      };
      const foreignTarget = identity === 'check-content' ? await refusedTargetContent(ref, targetDeps) : identity;
      const identityBlocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
      if (identityBlocked) return identityBlocked;
      const state = ctx.app.store.getState();
      if (state.filePath !== checked.filePath || state.fileHandle !== checked.fileHandle
        || state.siteFileId !== checked.siteFileId
        || projectIfcSchema(state.project) !== projectIfcSchema(checked.project)
        || state.project.ifcSchemaUnconfirmed !== checked.project.ifcSchemaUnconfirmed) {
        return commandError(ctx, 'VALIDATION', 'The document save target or IFC schema changed during the file identity check. Retry the export.');
      }
      if (refused) return refused;
      const targetError = writeTargetError(ctx, path, foreignTarget);
      if (targetError) return targetError;
      if (ifcFullWriteBlocked(state)) return commandError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
      const input = buildExportIFCInput(state, 'merge');
      let output: Awaited<ReturnType<typeof prepareIfcOutput>>;
      try { output = await prepareIfcOutput(state, input); }
      catch (error) {
        if (error instanceof IfcWriteBlockedError) return commandError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
        if (error instanceof MergeNeedsPhase2Error) return commandError(ctx, 'VALIDATION',
          `IFC export refused (${error.message}): the building model or data from other programs would not be fully preserved. ` +
          'Undo the last change or export the schedule to another format.');
        throw error;
      }
      const replacement = output.prepared && existed && replacing && observed instanceof Uint8Array
        ? { replacing, prepared: output.prepared, expected: observed } : null;
      if (output.prepared && existed && !replacement) return commandError(ctx, 'VALIDATION',
        replacing ? NOT_SAFELY_REPLACEABLE(path)
          : 'IFC export with a building model or data from other programs requires a new file name, even with overwrite: true.');
      const ifcSchema = fileToolDeps.mainRouteUnlessForeign && output.prepared ? output.prepared.source.schemaName : projectIfcSchema(input.project);
      const question = ifcSchemaQuestionFor(state.project, state.ifcSource);
      let replaceNotice: string | undefined;
      const changedWhileWaiting = (): CommandResult | null => {
        const blocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
        if (blocked) return blocked;
        const now = ctx.app.store.getState();
        if (now.activeDocumentId !== state.activeDocumentId || !sameIFCSource(state, now)
          || (output.prepared && now.ifcSource !== state.ifcSource)
          || now.filePath !== state.filePath || now.fileHandle !== state.fileHandle || now.siteFileId !== state.siteFileId) {
          return commandError(ctx, 'VALIDATION', 'The document changed while the export waited for another save. Nothing was written. Retry the export.');
        }
        return ifcFullWriteBlocked(now) ? commandError(ctx, 'VALIDATION', foreignContentRefusal(ctx)) : null;
      };
      const writeError = await runProjectFileWrite(async () => {
        const waitBlocked = changedWhileWaiting();
        if (waitBlocked) return waitBlocked;
        try {
          if (replacement) {
            let stopped: CommandResult | null = null;
            const result = await replacement.replacing.replace(path, replacement.prepared, replacement.expected, {
              stopBeforeWrite: async () => {
                const reason = await refusedWriteTarget(ctx.app.store.getState(), ref, targetDeps);
                stopped = writeTargetError(ctx, path, reason) ?? changedWhileWaiting();
                return stopped !== null;
              },
              refuseBeforePlace: () => (stopped = changedWhileWaiting()) !== null,
              planningChanged: () => {
                const now = ctx.app.store.getState();
                return now.activeDocumentId !== state.activeDocumentId || !sameIFCSource(state, now) || now.ifcSource !== state.ifcSource;
              },
            });
            const failure = replaceError(ctx, path, result, stopped);
            if (failure) return failure;
            if (result.code === 'replaced') replaceNotice = replacedNotice(path, result);
          } else {
            let stopped: CommandResult | null = null;
            const refuseModel = () => {
              stopped = commandError(ctx, 'VALIDATION', `'${path}' may be a model linked to an open IFCX schedule. Nothing was written. Export to another path.`);
            };
            const guard = protectIfcxModels(ctx.app.store.getState, () => {
              stopped = changedWhileWaiting();
              if (!stopped && isIfcxModelPath(ctx.app.store.getState(), path)) refuseModel();
              return stopped !== null;
            }, refuseModel);
            if (existed && !output.prepared) {
              await fs.writeTextFile(path, output.content, guard);
            } else {
              if (!fs.writeNewUserBytes) return commandError(ctx, 'VALIDATION',
                'This file host cannot create an exclusive new byte file. Nothing was written.');
              const bytes = output.prepared?.bytes ?? output.bytes ?? new TextEncoder().encode(output.content);
              await fs.writeNewUserBytes(path, bytes, guard);
            }
            if (stopped) return stopped;
          }
        } catch (e) {
          if (e instanceof ByteWriteError && e.reason === 'create-new'
            && (e.cause === undefined || await fs.exists(path).catch(() => false))) {
            const retry = !output.prepared || fs.replaceUserBytes
              ? 'export again with overwrite: true if you mean to replace it.' : 'export again to a new file name.';
            return commandError(ctx, 'VALIDATION',
              `'${path}' exists now; it did not exist when the export checked it. Nothing was written there. Check that file, and ${retry}`);
          }
          if (e instanceof ByteWriteError && e.reason === 'direct-write') return commandError(ctx, 'INTERNAL',
            `Writing to '${path}' failed after creating the file. It may be incomplete. ` +
            `Check the file and retry the export to a new file name. ${errorText(e.cause)}`);
          if (e instanceof ByteWriteError && e.reason === 'source-changed') return commandError(ctx, 'INTERNAL',
            `The app does not know whether '${path}' was written correctly: something changed in the folder during the write. ` +
            'Nothing was restored or cleaned up. Check the file, or export again to a new file name.');
          const cause = e instanceof ByteWriteError && e.cause !== undefined ? e.cause : e;
          return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Writing to '${path}' failed: ${errorText(cause)}`);
        }
        const settling = ctx.app.store.getState().settleFingerprintAfterExport(state.activeDocumentId, output.prepared ? output.prepared.bytes : output.content);
        if (settling) await settling;
        if (!output.prepared && output.literalCalendarIds.length > 0 && await exportHitsOwnFile(saveTargetRef(state, true), { kind: 'path', path }, fs)) {
          ctx.app.store.getState().recordLiteralCalendarsWritten(state.activeDocumentId, output.literalCalendarIds);
        }
        return null;
      }, () => commandError(ctx, 'VALIDATION', 'The app is closing or installing an update. Nothing was written.'));
      if (writeError) return writeError;
      const foreignDataChanged = writtenForeignChangeCount(output.prepared);
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          path,
          ...(output.prepared
            ? { byteLength: output.prepared.bytes.byteLength }
            : { characters: output.content.length }),
          tasks: state.tasks.length,
          overwritten: existed,
          ...(state.ifcxReferences ? {
            notice: 'The model reference and element links stay in the IFCX schedule. The IFC export omits them.',
          } : {}),
          ...(replaceNotice ? { replaceNotice } : {}),
          ...(foreignDataChanged > 0 ? {
            foreignDataChanged,
            foreignDataNotice: `${foreignDataChanged} IFC item(s) outside the schedule referred to something that was deleted from the schedule. `
              + 'They were adjusted or removed in this file.',
          } : {}),
          ifcSchema,
          ...(question && question.fileSchema !== ifcSchema ? {
            schemaNotice: `The document was opened from a ${question.fileSchema} file. The app cannot write ` +
              `that schema, so this file is ${ifcSchema}. The document itself keeps its open schema question.`,
          } : {}),
        },
      };
    },
  },
  {
    id: 'file.open',
    keywords: ['import', 'primavera', 'microsoft project', 'excel', 'spreadsheet'],
    description:
      'Open a schedule file (.ifc, .ifcx, .xml from P6 or MS Project, .csv, .xer, .mpp) from a folder you may open from (app.folders `read`) in a ' +
      'new active tab, reusing an empty unchanged tab when available. Documents stay separate. For an IFCX schedule saved ' +
      'by this app, or for IFC when the running app (not the headless planner) answers, opening the same resolved path ' +
      'switches to the existing tab and returns `alreadyOpen: true`. The tab keeps its own content. ' +
      'If the file differs from the version that tab last read or saved, the response also has `changedOnDisk: true` and the app ' +
      'shows the user a strip that says to close the tab and open the file again to see the new version. If the app does not ' +
      'know which version that tab has, the ' +
      'file opens in a new tab. Tell the user what is lost: CSV has no calendar (dates can ' +
      'shift), resources or assignments; P6 XML maps Nonlabor resources to EQUIPMENT; MPP has no baselines or custom fields. ' +
      'Also pass on `notice`. Use `documents` in the response (one file can open several). Ids are per ' +
      'document; rebuild calendars with calendar.update. Without `path` the app asks the user which file to open; ' +
      'an assistant always passes `path`.',
    policy: 'tab',
    params: {
      type: 'object',
      properties: {
        path: filePathParam(),
      },
      additionalProperties: false,
    },
    run: async (args, ctx): Promise<CommandResult> => {
      const raw = args as { path?: string };
      if (raw.path === undefined) {
        if (ctx.by === 'assistant') return commandError(ctx, 'VALIDATION', 'file.open: path is required.');
        void ctx.app.store.getState().openFile(screen().importLabels());
        return { ok: true, envelope: buildEnvelope(ctx), data: {} };
      }

      let fs: McpFileFs;
      try {
        fs = await fileToolDeps.getFs();
      } catch (e) {
        return commandError(ctx, 'INTERNAL', errorText(e));
      }

      let path: string;
      try {
        const scope = await scopeFor(ctx, fs, raw.path, 'read');
        if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
        path = scope.path;
        const escaped = await fs.confine?.(path);
        if (escaped) return commandError(ctx, 'SCOPE', escaped);
      } catch (e) {
        return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Could not check the source path: ${errorText(e)}`);
      }
      let input: FormatInput;
      let readOptions: FormatReadOptions = {};
      const keepsForeignOnly = fileToolDeps.mainRouteUnlessForeign && readFormatForFile(path).id === 'ifc';
      try {
        readOptions = { ifcBytes: keepsForeignOnly || appForeignContentRoute() };
        input = await readFormatInput(path, fs, readOptions);
      } catch (e) {
        const code = e instanceof ScopeEscapeError ? 'SCOPE' : e instanceof FileTextDecodingError ? 'VALIDATION' : 'NOT_FOUND';
        return commandError(ctx, code, `Could not read '${path}': ${errorText(e)}`);
      }
      const content = input.text ?? '';
      const headlessBytes = keepsForeignOnly ? input.bytes : undefined;

      let parsed: OpenedImport;
      let unkept: HeadlessIfcRead['unkept'] | null = null;
      try {
        if (headlessBytes) ({ parsed, unkept } = await headlessIfcRead(path, input.name, headlessBytes));
        else parsed = await parseOpenedFile(input, undefined, readOptions);
        if (!fileToolDeps.mainRouteUnlessForeign) {
          const readable = async (candidate: string) => (await scopeFor(ctx, fs, candidate, 'read')).ok && !await fs.confine?.(candidate);
          const allowed: IfcxModelReferences[] = [];
          for (const references of ifcxModelsIn(parsed)) {
            const source = references.modelSource;
            const candidate = source && ifcxModelPathNextTo(path, source.fileName);
            if (candidate && !await readable(candidate) && await fs.exists(candidate)) refuseIfcxModel(references);
            else allowed.push(references);
          }
          await findIfcxModels(allowed, { kind: 'path', path }, [], candidate => fs.readFile(candidate), fs);
        }
      } catch (e) {
        return commandError(ctx, 'VALIDATION', `'${path}' could not be read as a schedule: ${errorText(e)}`);
      }

      const format = formatOf(path, content);
      const ref: FileRef = { kind: 'path', path };
      const oneTab = (appForeignContentRoute() || readsOwnIfcx(parsed)) && readFormatForFile(path).canBeSaveTarget;
      if (oneTab) await hashedForTabs(() => ctx.app.store.getState(), ref, null, parsed);
      const lateBlocked = postAwaitGuards(ctx);
      if (lateBlocked) return lateBlocked;
      const withoutSource = readWithoutSource({ name: path, ref, content, bytes: input.bytes }, parsed);
      const tabs = oneTab
        ? openTabsFor(ctx.app.store.getState(), ref, null, readVersionOf(ref, parsed, null, withoutSource), parsed) : { existing: null, remaining: parsed };
      const tab = tabs.remaining === null ? tabs.existing : null;
      if (tab !== null) switchToOpenDocument(ctx.app.store.getState(), tab, fileToolDeps.mainRouteUnlessForeign ? undefined : parsed);
      const opened = tabs.remaining === null ? null
        : ctx.app.store.getState().openAsDocument(tabs.remaining, { name: path, ref, readWithoutSource: withoutSource });
      const mark = opened && unkept ? unkept(ctx.app.store.getState()) : null;
      if (mark) ctx.app.store.setState((s) => { s.foreignSourceMark = mark; });
      bindExpectedDoc(ctx);
      if (ctx.by === 'person') ctx.app.store.getState().chooseFile(path);

      const after = ctx.app.store.getState();
      const payloadById = new Map(after.getOpenDocumentPayloads().map(document => [
        document.id,
        document.payload,
      ]));
      const conversionById = new Map((opened?.minuteModelConversions ?? []).map(c => [c.documentId, c]));
      const documents = (opened?.documentIds ?? (tab ? [tab.id] : [])).map(documentId => {
        const payload = payloadById.get(documentId);
        if (!payload) throw new Error(`Opened document '${documentId}' is missing after the import`);
        const conversion = conversionById.get(documentId);
        return {
          documentId,
          projectId: payload.project.id,
          projectName: payload.project.name,
          tasks: payload.tasks.length,
          sequences: payload.sequences.length,
          resources: payload.resources.length,
          filePath: payload.filePath,
          ...(conversion ? { minuteModelConversion: {
            shiftedTasks: conversion.shifted.length,
            maxShiftWorkdays: conversion.maxWorkdays,
          } } : {}),
        };
      });
      const notices: string[] = [];
      if (tab !== null) {
        notices.push(tab.changedOnDisk
          ? 'This file was already open in a tab, so nothing new was opened: the app switched to that tab ' +
            `(document '${tab.id}'). The file is now a different version than that tab has; the tab keeps its own ` +
            'content, including unsaved changes, and the new version was not loaded. The app shows the user a strip above that ' +
            'tab that says to close the tab and open the file again to see the new version. Tell the user.'
          : 'This file was already open in a tab with this same version, so nothing new was opened: the app switched ' +
            `to that tab (document '${tab.id}'). That tab keeps its own content, including unsaved changes.`);
      }
      for (const document of documents) {
        if (!document.minuteModelConversion) continue;
        const { shiftedTasks, maxShiftWorkdays } = document.minuteModelConversion;
        notices.push(
          `${documents.length > 1 ? `Document '${document.documentId}': the` : 'The'} dates in this file ` +
          'were not calculated in minutes (for example an IFC from an older Open Planner Studio), so opening ' +
          `recalculated it: ${shiftedTasks} task${shiftedTasks === 1 ? ' has' : 's have'} a different start ` +
          `or finish; the largest shift is ${maxShiftWorkdays} workdays. Saving or exporting now writes the ` +
          'new dates; edit.undo restores the recorded dates (Dates as recorded). Tell the user.',
        );
      }
      if (opened) {
        if (fs.warnsLargeForeignSource && opensLargeForeignSource(parsed)) {
          notices.push(`This file is larger than ${IFC_FOREIGN_OPEN_WARN_MIB} MB. Saving can fail because memory runs out. ` +
            'Recent changes can then be lost. Tell the user.');
        }
        if (format === 'CSV') {
          notices.push('CSV contains no calendar (the document now runs on the DEFAULT calendar — dates may differ) and no resources/assignments.');
        } else if (format === 'P6-XML') {
          notices.push('P6 XML: Nonlabor resources were imported as EQUIPMENT.');
        } else if (format === 'MPP14') {
          notices.push('MPP import is read-only (best effort; baselines and custom fields are not included). Saving writes IFC; export to MS Project = MSPDI XML.');
        } else if (format === 'XER') {
          notices.push(
            `XER import is read-only; this step imports ${documents.length} non-empty P6 project` +
            `${documents.length === 1 ? '' : 's'} as ${documents.length} document` +
            `${documents.length === 1 ? '' : 's'}. Saving writes IFC.`,
          );
        }
        const unreadableJson = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => noticedUnreadableJson(r.ifcUnreadableJson)).map(entry => entry.label);
        if (unreadableJson.length > 0) {
          const one = unreadableJson.length === 1;
          notices.push(`${unreadableJson.length} stored OPS value${one ? '' : 's'} in this IFC file could not be read. ` +
            `The schedule skips ${unreadableJson.join(', ')}. Saving keeps ${one ? 'this value' : 'each value'} in the file until it is set again. Tell the user.`);
        }
        const readings = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => r.ifcTextReadings ?? []);
        if (readings.length > 0) {
          notices.push(`${readings.length} text${readings.length === 1 ? '' : 's'} in this IFC file read${readings.length === 1 ? 's' : ''} differently ` +
            'than in Open Planner Studio 0.1. The file comes from OPS 0.1 and was also written by another program, so ' +
            `${readings.length === 1 ? 'it is' : 'they are'} read as standard STEP: ` +
            readings.map(r => `${r.record}, field ${r.field}: ${r.boundary ? 'standard STEP does not end this text at its closing quote, so it is read with the OPS 0.1 boundary as' : 'read as'} "${r.standard}"; OPS 0.1 read "${r.literal}"`).join('; ') +
            '. Tell the user and ask them to check these texts.');
        }
        const repairs = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => r.ifcWorkingExceptionRepairs ?? []);
        const repaired = repairs.flatMap(({ calendar, exceptions }) => exceptions.map(name => `${name} (${calendar})`));
        const emptied = repairs.filter(({ exceptions }) => exceptions.length === 0).map(({ calendar }) => calendar);
        if (repaired.length > 0) {
          notices.push(`${repaired.length} calendar exception${repaired.length === 1 ? '' : 's'} in this IFC file read${repaired.length === 1 ? 's' : ''} as working: ` +
            `${repaired.join('; ')}. Another program, such as IfcOpenShell, renumbered the file, so the references to the working exceptions ` +
            'no longer pointed to those exceptions; an exception that the file gives working hours, its own or the normal ones, therefore counts as working. ' +
            'Saving after a change to the schedule writes the references again. Tell the user.');
        }
        if (emptied.length > 0) {
          notices.push(`In ${emptied.length} calendar${emptied.length === 1 ? '' : 's'} in this IFC file no exception reads as a working day any more: ` +
            `${emptied.join('; ')}. Another program, such as IfcOpenShell, renumbered the file, so the references to the working exceptions ` +
            'no longer pointed to exceptions with working hours, and they do not count. Saving after a change to the schedule drops them. Tell the user.');
        }
        if (format !== 'IFC') {
          notices.push('The document has NO save target yet: saving writes IFC, so the source file is not overwritten — the user chooses a path when saving.');
        }
      }
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          documentId: after.activeDocumentId,
          documentsOpened: opened ? documents.length : 0,
          documents,
          path,
          format: !isMultiDocumentImport(parsed) && (parsed.ifcxRead || parsed.ifcxModel) ? 'IFCX' : format,
          reusedActiveTab: opened?.reusedActiveTab ?? false,
          ...(tab !== null ? { alreadyOpen: true, ...(tab.changedOnDisk ? { changedOnDisk: true } : {}) } : {}),
          filePath: after.filePath,
          tasks: after.tasks.length,
          sequences: after.sequences.length,
          resources: after.resources.length,
          notice: notices.length > 0 ? notices.join(' ') : undefined,
        },
      };
    },
  },
];
