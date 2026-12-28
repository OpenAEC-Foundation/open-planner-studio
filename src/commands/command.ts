import type { AppState, AppStoreContext } from '@/state/appStore';
import type { McpTransactions } from '@/state/runtime/createMcpTransactions';
import type { CommandId } from './ids';
import type { AgentFolders } from '@/services/agents/agentChoice';

export type { CommandId } from './ids';

export interface CommandInfo {
  id: string;
  description: string;
  params: object;
  needsApp: boolean;
  changes: boolean;
}

export type CommandPolicy = 'none' | 'look' | 'read' | 'edit' | 'write' | 'tab' | 'library';

export type CommandRun = (params: unknown, ctx: CommandContext) => CommandResult | Promise<CommandResult>;

export type CommandParams = Readonly<Record<string, unknown>>;

export type StateTest = (state: AppState, params: CommandParams) => boolean;

export interface CommandCall {
  id: CommandId;
  params?: CommandParams;
}

export interface Command {
  id: CommandId;
  keywords: readonly string[];
  description: string;
  params: object;
  policy: CommandPolicy;
  readsWhen?: (params: unknown) => boolean;
  readsSchedule?: (params: unknown) => boolean;
  needsApp?: true;
  onlyPerson?: true;
  enabled?: StateTest;
  active?: StateTest;
  hints?: Readonly<Record<string, string>>;
  run: CommandRun;
}

export type Caller = 'person' | 'assistant';

export type EnsureBackupFn = (docId: string) => Promise<string | null>;
export interface LibraryBackup { path: string; unused: () => void }
export type EnsureLibraryBackupFn = () => Promise<LibraryBackup | null>;

export interface RunningCommand {
  id: CommandId;
  policy: CommandPolicy;
}

export interface CommandContext {
  by: Caller;
  command?: RunningCommand;
  connectionMode: 'app' | 'headless';
  app: AppStoreContext;
  transactions: McpTransactions;
  expectedDocId: string | null;
  paused: boolean;
  readOnly: boolean;
  ensureBackup: EnsureBackupFn;
  ensureLibraryBackup?: EnsureLibraryBackupFn;
  backupWithheld?: () => string | null;
  markDuplicateBorn: (docId: string) => void;
  unavailable?: ReadonlySet<string>;
  folders?: AgentFolders;
  chosenFiles?: readonly string[];
  refusal?: string;
  coalesceKey?: string;
}

interface RecomputedRemainingWork {
  taskId: string;
  taskName: string;
  assignmentId: string;
  resourceId: string;
  beforeHours: number;
  afterHours: number;
}

export interface CommandEnvelope {
  activeDocumentId: string;
  documentTitle: string;
  scheduleStale: boolean;
  paused: boolean;
  readOnly: boolean;
  backupCreated?: string;
  libraryBackupCreated?: string;
  backupWithheld?: string;
  timephasedGuidanceLost?: number;
  remainingWorkRecomputed?: RecomputedRemainingWork[];
  scheduleRecalculated?: true;
  datesAsRecorded?: true;
  scheduleNote?: string;
  scheduleError?: string;
}

export interface CommandPicture { data: string; mediaType: 'image/png' }

export interface CommandOk {
  ok: true;
  envelope: CommandEnvelope;
  data: unknown;
  image?: CommandPicture;
}

export type CommandErrorCode =
  | 'DOC_DRIFT' | 'DIALOG_OPEN' | 'PAUSED' | 'READ_ONLY' | 'VALIDATION' | 'NEEDS_APP'
  | 'NOT_FOUND' | 'CYCLE' | 'STALE_PRECONDITION' | 'SCOPE' | 'BACKUP_FAILED' | 'INTERNAL';

export interface CommandErr {
  ok: false;
  envelope?: CommandEnvelope;
  error: string;
  code: CommandErrorCode;
  data?: unknown;
}

export type CommandResult = CommandOk | CommandErr;
