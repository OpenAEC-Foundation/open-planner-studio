import type { Task } from '@/types/task';
import type { SharedSpan } from '../dateProjection';
import type { RecordedFieldKey } from '../../ifcTaskSlots';

export interface TaskWriteSource {
  readonly task: Task;
  readonly path: string;
  readonly parentPath?: string;
  readonly schedulePath?: string;
  readonly calendarPath?: string;
  readonly place?: number;
  readonly span: SharedSpan;
  readonly derivesDays: boolean;
  readonly derivesRemaining: boolean;
  readonly unrecorded: readonly RecordedFieldKey[];
}

export interface TaskReadTarget {
  readonly task: Task;
  readonly path: string;
  parentPath?: string;
  calendarPath?: string;
  place?: number;
  unrecorded: readonly RecordedFieldKey[];
  timeInFile?: ReadonlySet<string>;
}
