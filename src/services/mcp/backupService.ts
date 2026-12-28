import type { EnsureBackupFn, EnsureLibraryBackupFn } from '@/commands/command';
import type { AppStoreContext } from '@/state/appStoreFactory';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { foreignSourceBackupRecord } from '@/services/ifc/foreign/foreignSourceMark';
import { DEFAULT_PROJECT_FILE_BASE } from '@/utils/documents';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { untilSourceSettled } from '@/state/documentSource';
import type { CompanyLibrary } from '@/types/library';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';

export const BACKUP_ROOT = 'ai-backups';
const LIBRARY_BACKUP_BUCKET = 'library';
const LIBRARY_BACKUP_TITLE = 'ops-library';

export const BACKUP_RETENTION = {
  recentDays: 7,
  recentMax: 20,
  weeklyUntilDays: 30,
  monthlyUntilDays: 365,
} as const;


export interface BackupFs {
  appDataDir(): Promise<string>;
  join(...parts: string[]): Promise<string>;
  mkdir(dir: string): Promise<void>;
  writeTextFile(path: string, content: string): Promise<void>;
  readFile?(path: string): Promise<Uint8Array>;
  readDir(dir: string): Promise<{ name: string; isDirectory?: boolean }[]>;
  remove(path: string): Promise<void>;
}

export type BackupDoc = ({ ifc: string } | { ifcx: string }) & {
  projectName: string;
  filePath?: string | null;
};

export interface BackupDeps {
  getFs: () => Promise<BackupFs>;
  getDoc: (docId: string) => Promise<BackupDoc | null> | BackupDoc | null;
  getLibrary: () => CompanyLibrary | null;
  autoBackupEnabled: () => Promise<boolean>;
  now: () => number;
  activeDocId: () => string | null;
}

export interface BackupService {
  ensureBackup: EnsureBackupFn;
  ensureLibraryBackup: EnsureLibraryBackupFn;
  makeManualBackup: () => Promise<string>;
  markDuplicateBorn: (docId: string) => void;
}

export function sanitizeProjectName(name: string): string {
  const cleaned = (name ?? '')
    .replace(/[\/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80).replace(/[\uD800-\uDBFF]$/, '');
  return cleaned.length > 0 ? cleaned : DEFAULT_PROJECT_FILE_BASE;
}

function stamp(ts: number): string {
  return new Date(ts).toISOString().replace(/[:.]/g, '-');
}

const encoder = new TextEncoder();
const contentTag = async (bytes: Uint8Array) => (await precomputeSha256(bytes)).slice(0, 32);

export function backupFileName(projectName: string, ts: number, snapshot?: { tag: string; format: 'ifc' | 'ifcx' | 'json' }): string {
  const name = sanitizeProjectName(projectName);
  const suffix = `-${stamp(ts)}${snapshot ? `.ops-${snapshot.tag}.${snapshot.format}` : '.ifc'}`;
  const { read } = encoder.encodeInto(name, new Uint8Array(255 - suffix.length));
  return name.slice(0, read) + suffix;
}

export function backupBucket(docId: string, filePath: string | null | undefined): string {
  if (!filePath) return `unsaved-${docId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < filePath.length; i++) {
    hash ^= filePath.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const base = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]*$/, '') ?? '';
  return `file-${sanitizeProjectName(base).slice(0, 40)}-${hash.toString(16).padStart(8, '0')}`;
}

const TS_SUFFIX = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z(?:\.ifc|\.ops-([0-9a-f]{32})\.(?:ifcx?|json))$/;
export function backupTimeOf(fileName: string): number | null {
  const m = fileName.match(TS_SUFFIX);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isFinite(t) ? t : null;
}

const DAY_MS = 86_400_000;

function retentionPeriod(t: number, now: number, keepYearly: boolean): string {
  const age = now - t;
  if (age < BACKUP_RETENTION.recentDays * DAY_MS) return 'recent';
  if (age < BACKUP_RETENTION.weeklyUntilDays * DAY_MS) return `w${Math.floor((t + 3 * DAY_MS) / (7 * DAY_MS))}`;
  const d = new Date(t);
  if (age < BACKUP_RETENTION.monthlyUntilDays * DAY_MS) return `m${d.getUTCFullYear()}-${d.getUTCMonth()}`;
  return keepYearly ? `y${d.getUTCFullYear()}` : 'expired';
}

export function backupsToRemove(
  names: readonly string[],
  now: number,
  keepYearly: boolean,
  protectedNames: ReadonlySet<string> = new Set(),
): string[] {
  const ours = names
    .map((name) => ({ name, t: backupTimeOf(name) }))
    .filter((e): e is { name: string; t: number } => e.t !== null)
    .sort((a, b) => b.t - a.t || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  const kept = new Map<string, number>();
  const remove: string[] = [];
  for (const { name, t } of ours) {
    const period = retentionPeriod(t, now, keepYearly);
    const limit = period === 'recent' ? BACKUP_RETENTION.recentMax : period === 'expired' ? 0 : 1;
    const count = kept.get(period) ?? 0;
    if (count < limit || protectedNames.has(name)) kept.set(period, count + 1);
    else remove.push(name);
  }
  return remove;
}

function bucketKeepsYearly(bucket: string): boolean {
  return !bucket.startsWith('unsaved-');
}

export function createBackupService(deps: BackupDeps): BackupService {
  const autoBackedUp = new Set<string>();
  const duplicateBorn = new Set<string>();
  const writtenThisSession = new Set<string>();
  let sweptOtherBuckets = false;
  let lastStamp = 0;

  async function writeSnapshot(docId: string): Promise<string> {
    const doc = await deps.getDoc(docId);
    if (!doc) throw new Error(`MCP backup: document '${docId}' not found`);
    const content = 'ifcx' in doc ? doc.ifcx : doc.ifc;
    return writeBackup(backupBucket(docId, doc.filePath), doc.projectName, content, 'ifcx' in doc ? 'ifcx' : 'ifc');
  }

  async function writeBackup(bucket: string, title: string, content: string, format: 'ifc' | 'ifcx' | 'json'): Promise<string> {
    const fs = await deps.getFs();
    const base = await fs.appDataDir();
    const docDir = await fs.join(base, BACKUP_ROOT, bucket);
    await fs.mkdir(docDir);
    const tag = await contentTag(encoder.encode(content));
    const now = deps.now();
    lastStamp = Math.max(lastStamp + 1, now);
    const name = backupFileName(title, lastStamp, { tag, format });
    const path = await fs.join(docDir, name);
    await fs.writeTextFile(path, content);
    writtenThisSession.add(name);
    try {
      await prune(fs, docDir, bucketKeepsYearly(bucket), now);
      if (!sweptOtherBuckets) {
        sweptOtherBuckets = true;
        await sweepOtherBuckets(fs, await fs.join(base, BACKUP_ROOT), bucket, now);
      }
    } catch (err) {
      console.warn('MCP-backup: opruimen mislukt', err);
    }
    return path;
  }

  async function prune(fs: BackupFs, dir: string, keepYearly: boolean, now: number): Promise<boolean> {
    const entries = await fs.readDir(dir);
    const files = entries.filter(e => !e.isDirectory).map(e => e.name);
    const expired = (names: string[]) => backupsToRemove(names, now, keepYearly, writtenThisSession);
    const periods = new Set(expired(files).map(name => retentionPeriod(backupTimeOf(name)!, now, keepYearly)));
    if (!periods.size) return entries.length > 0;
    const intact = async (name: string) => {
      const tag = name.match(TS_SUFFIX)?.[6];
      if (!tag) return true;
      if (!fs.readFile) return false;
      try {
        return await contentTag(await fs.readFile(await fs.join(dir, name))) === tag;
      } catch {
        return false;
      }
    };
    const backups: string[] = [];
    for (const name of files) {
      const t = backupTimeOf(name);
      if (t !== null && periods.has(retentionPeriod(t, now, keepYearly)) && await intact(name)) backups.push(name);
    }
    let remaining = entries.length;
    for (const name of expired(backups)) {
      if (!await intact(name)) continue;
      await fs.remove(await fs.join(dir, name));
      remaining--;
    }
    return remaining > 0;
  }

  async function sweepOtherBuckets(fs: BackupFs, root: string, current: string, now: number): Promise<void> {
    for (const entry of await fs.readDir(root)) {
      if (!entry.isDirectory || entry.name === current) continue;
      try {
        const dir = await fs.join(root, entry.name);
        const keepYearly = bucketKeepsYearly(entry.name);
        const nonEmpty = await prune(fs, dir, keepYearly, now);
        if (!nonEmpty && !keepYearly) await fs.remove(dir);
      } catch (err) {
        console.warn(`MCP-backup: map '${entry.name}' opruimen mislukt`, err);
      }
    }
  }

  const ensureBackup: EnsureBackupFn = async (docId) => {
    if (duplicateBorn.has(docId)) return null;
    if (autoBackedUp.has(docId)) return null;
    if (!(await deps.autoBackupEnabled())) return null;
    const path = await writeSnapshot(docId);
    autoBackedUp.add(docId);
    return path;
  };

  let libraryBackedUp = false;
  let unusedLibraryBackup: { content: string; path: string } | null = null;
  const ensureLibraryBackup: EnsureLibraryBackupFn = async () => {
    if (libraryBackedUp) return null;
    if (!(await deps.autoBackupEnabled())) return null;
    const library = deps.getLibrary();
    if (!library) return null;
    const content = JSON.stringify(library);
    const path = unusedLibraryBackup?.content === content
      ? unusedLibraryBackup.path
      : await writeBackup(LIBRARY_BACKUP_BUCKET, LIBRARY_BACKUP_TITLE, content, 'json');
    libraryBackedUp = true;
    unusedLibraryBackup = null;
    return { path, unused: () => { libraryBackedUp = false; unusedLibraryBackup = { content, path }; } };
  };

  async function makeManualBackup(): Promise<string> {
    const docId = deps.activeDocId();
    if (!docId) throw new Error('MCP-backup: geen actief document om te back-uppen');
    const path = await writeSnapshot(docId);
    autoBackedUp.delete(docId);
    return path;
  }

  return {
    ensureBackup,
    ensureLibraryBackup,
    makeManualBackup,
    markDuplicateBorn: (docId: string) => { duplicateBorn.add(docId); },
  };
}

async function realFs(): Promise<BackupFs> {
  const { readFile, readDir, remove, mkdir } = await import('@tauri-apps/plugin-fs');
  const { writeNewUserBytesTauri } = await import('@/services/fileAccess/atomicWrite');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  return {
    appDataDir: () => appDataDir(),
    join: (...parts: string[]) => join(...parts),
    mkdir: async (dir: string) => { await mkdir(dir, { recursive: true }); },
    writeTextFile: async (p, c) => {
      try {
        await writeNewUserBytesTauri(p, encoder.encode(c));
      } catch (error) {
        throw error instanceof ByteWriteError && error.cause !== undefined ? error.cause : error;
      }
    },
    readFile: p => readFile(p),
    readDir: async (dir: string) => (await readDir(dir)).map((e) => ({ name: e.name, isDirectory: e.isDirectory })),
    remove: (p: string) => remove(p),
  };
}

function realDeps(app: AppStoreContext): BackupDeps {
  return {
    getFs: realFs,
    getDoc: async (docId) => {
      await untilSourceSettled(app.store.getState, () => docId);
      const state = app.store.getState();
      const found = state.getOpenDocumentPayloads().find((d) => d.id === docId);
      if (!found) return null;
      const { payload } = found;
      const input = buildWriteIFCInput(payload, 'planOnly');
      const destination = { projectName: payload.project.name, filePath: payload.filePath };
      if (payload.fileFormat === 'ifcx' || payload.ifcxReferences) {
        const { writeIfcx } = await import('@/services/ifc/ifcx');
        return { ...destination, ifcx: writeIfcx({ ...input, ...payload.ifcxReferences }) };
      }
      const recoveryForeignSource = foreignSourceBackupRecord(payload.foreignSourceMark);
      return { ...destination, ifc: writeIFC({ ...input, ...(recoveryForeignSource ? { recoveryForeignSource } : {}) }) };
    },
    autoBackupEnabled: () => import('@/utils/settingsStore').then((m) => m.loadAiAutoBackup()),
    now: () => Date.now(),
    getLibrary: () => {
      const { libraryLoaded, companies, defaultCompanyId, pools } = app.store.getState();
      return libraryLoaded ? { companies, defaultCompanyId, pools } : null;
    },
    activeDocId: () => app.store.getState().activeDocumentId,
  };
}

const appServices = new WeakMap<AppStoreContext, BackupService>();
export type AppBackupOverrides = Partial<
  Pick<BackupDeps, 'getFs' | 'autoBackupEnabled' | 'now'>
>;
export function createAppBackupService(
  app: AppStoreContext,
  overrides?: AppBackupOverrides,
): BackupService {
  if (overrides) return createBackupService({ ...realDeps(app), ...overrides });
  const existing = appServices.get(app);
  if (existing) return existing;
  const created = createBackupService(realDeps(app));
  appServices.set(app, created);
  return created;
}

