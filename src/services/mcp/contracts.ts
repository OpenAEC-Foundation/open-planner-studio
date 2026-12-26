import type { EnsureBackupFn, EnsureLibraryBackupFn } from '@/commands/command';

export interface McpBackupBinding {
  ensureBackup: EnsureBackupFn;
  ensureLibraryBackup?: EnsureLibraryBackupFn;
  markDuplicateBorn: (docId: string) => void;
  withheld?: () => string | null;
}

export interface ActivityEntry {
  ts: number;
  tool: string;
  summary: string;
  summaryKind?: 'unparseableRequest';
  errorKind?: 'unparseableResponse' | 'error';
  durationMs: number;
  ok: boolean;
  error?: string;
  substeps?: ActivityEntry[];
  argsJson: string;
  resultJson: string;
}

export interface McpServerStatus {
  state: 'off' | 'live' | 'port-busy' | 'error';
  port: number;
  message?: string;
}
