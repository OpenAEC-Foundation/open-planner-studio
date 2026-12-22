import type { AppState, AppStoreContext } from '@/state/appStore';
import type { McpTransactions } from '@/state/runtime/createMcpTransactions';

export interface CommandInfo {
  id: string;
  description: string;
  params: object;
  needsApp: boolean;
  changes: boolean;
}

export type CommandPolicy = 'look' | 'read' | 'edit' | 'write' | 'tab';

export type CommandRun = (params: unknown, ctx: CommandContext) => CommandResult | Promise<CommandResult>;

export interface Command {
  id: string;
  description: string;
  params: object;
  policy: CommandPolicy;
  needsApp?: true;
  enabled?: (state: AppState) => boolean;
  hints?: Readonly<Record<string, string>>;
  run: CommandRun;
}

export type Caller = 'person' | 'assistant';

export type EnsureBackupFn = (docId: string) => Promise<string | null>;

export interface CommandContext {
  by: Caller;
  connectionMode: 'app' | 'headless';
  app: AppStoreContext;
  transactions: McpTransactions;
  expectedDocId: string | null;
  paused: boolean;
  readOnly: boolean;
  ensureBackup: EnsureBackupFn;
  backupWithheld?: () => string | null;
  markDuplicateBorn: (docId: string) => void;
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
  backupWithheld?: string;
  timephasedGuidanceLost?: number;
  remainingWorkRecomputed?: RecomputedRemainingWork[];
  scheduleRecalculated?: true;
  datesAsRecorded?: true;
  scheduleNote?: string;
  scheduleError?: string;
}

export interface CommandOk {
  ok: true;
  envelope: CommandEnvelope;
  data: unknown;
  itemRejections?: { id: string; reason: string }[];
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
