import type { Task } from '@/types/task';
import type { TaskColumnContext, TaskColumnId } from '@/types/taskGrid';
import { parseLagInput } from '@/utils/lagFormat';
import { isFiniteNumber } from '@/utils/guards';
import { taskRelations } from './relationIndex';
import { buildRelationCellItems, parseRelationCellText } from './relationCell';
import type { ParsedRelationToken } from './relationPlan';

export const EXACT_LAG_CLIPBOARD_TYPE = 'application/x-ops-task-grid-lags';

export interface ExactLagToken {
  index: number;
  text: string;
  lagMinutes: number;
}

export interface ExactLagCell {
  row: number;
  column: number;
  tokens: readonly ExactLagToken[];
}

export interface TaskGridExactLags {
  text: string;
  cells: readonly ExactLagCell[];
}

const sameText = (text: string) => text.replace(/\r\n/g, '\n');

function relationDirection(columnId: TaskColumnId): 'predecessor' | 'successor' | null {
  return columnId === 'relation.predecessors' ? 'predecessor' : columnId === 'relation.successors' ? 'successor' : null;
}

export function exactLagTokens(task: Task, columnId: TaskColumnId, ctx: TaskColumnContext): ExactLagToken[] {
  const direction = relationDirection(columnId);
  if (!direction) return [];
  const entries = taskRelations(ctx.relationIndex, task.id, direction);
  const items = buildRelationCellItems({ ownerTaskId: task.id, direction, entries, context: ctx });
  const tokens: ExactLagToken[] = [];
  items.forEach((item, index) => {
    const entry = entries[index];
    if (entry?.kind !== 'internal') return;
    const lagMinutes = entry.sequence.lagMinutes;
    if (!isFiniteNumber(lagMinutes) || lagMinutes === 0 || isFiniteNumber(entry.sequence.lagPercent)) return;
    const parsed = parseRelationCellText({ text: item.clipboardText, ownerTaskId: task.id, direction });
    const token = parsed.ok ? parsed.value[0] : undefined;
    if (token?.kind !== 'internal' || parseLagInput(token.lagText)?.lagMinutes === lagMinutes) return;
    tokens.push({ index, text: item.clipboardText, lagMinutes });
  });
  return tokens;
}

export function readTaskGridExactLags(json: string, pastedText: string): TaskGridExactLags | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  const { text, cells } = value as Partial<TaskGridExactLags>;
  if (typeof text !== 'string' || sameText(text) !== sameText(pastedText) || !Array.isArray(cells)) return undefined;
  const isToken = (token: Partial<ExactLagToken> | null): boolean => !!token && Number.isInteger(token.index)
    && typeof token.text === 'string' && isFiniteNumber(token.lagMinutes);
  const isCell = (cell: Partial<ExactLagCell> | null): boolean => !!cell
    && Number.isInteger(cell.row) && Number.isInteger(cell.column)
    && Array.isArray(cell.tokens) && (cell.tokens as (Partial<ExactLagToken> | null)[]).every(isToken);
  return (cells as (Partial<ExactLagCell> | null)[]).every(isCell) ? { text, cells } : undefined;
}

export function withExactLags(
  value: unknown,
  exactLags: TaskGridExactLags | undefined,
  row: number,
  column: number,
): unknown {
  const cell = exactLags?.cells.find(candidate => candidate.row === row && candidate.column === column);
  if (!cell || !Array.isArray(value)) return value;
  return (value as ParsedRelationToken[]).map(token => {
    if (token.kind !== 'internal') return token;
    const exact = cell.tokens.find(candidate => candidate.index === token.source.index && candidate.text === token.source.text);
    const lag = exact ? parseLagInput(token.lagText) : null;
    return exact && lag?.lagMinutes !== undefined && Math.round(exact.lagMinutes) === lag.lagMinutes
      ? { ...token, exactLagMinutes: exact.lagMinutes }
      : token;
  });
}
