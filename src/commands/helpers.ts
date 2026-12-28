import type { AppState } from '@/state/appStore';
import type { CommandContext, CommandOk, CommandResult } from './command';
import { commandError, contextEnvelope, refusedItems, type ItemRejection } from './runtime';

export const TEMP_ID_PATTERN = /^tmp[-_]/;

export const okEnvelope = contextEnvelope;

export function freshDates(state: AppState, ids: string[]): { id: string; earlyStart: string; earlyFinish: string }[] {
  const tasks = state.tasks;
  return ids.map((id) => {
    const t = tasks.find((x) => x.id === id);
    return { id, earlyStart: t?.time.earlyStart ?? '', earlyFinish: t?.time.earlyFinish ?? '' };
  });
}

export function projectEndInfo(state: AppState): { projectEnd: string; cappedTaskIds?: string[] } {
  const cpm = state.cpmResult;
  const cappedTaskIds = cpm?.cappedTaskIds && cpm.cappedTaskIds.length > 0 ? cpm.cappedTaskIds : undefined;
  return { projectEnd: cpm?.projectEnd ?? '', ...(cappedTaskIds ? { cappedTaskIds } : {}) };
}

export function enrichOk(res: CommandResult, build: () => unknown): CommandResult {
  if (res.ok) (res as CommandOk).data = build();
  return res;
}

export function okDirect(ctx: CommandContext, data: unknown, rejections: readonly ItemRejection[]): CommandResult {
  if (rejections.length === 0) return { ok: true, envelope: okEnvelope(ctx), data };
  const refused = refusedItems(rejections);
  return { ...commandError(ctx, refused.code, refused.message), ...(refused.data ? { data: refused.data } : {}) };
}

export const FILE_PATH_DESCRIPTION = 'Absolute, or starting with ~';

export function filePathParam(more = '.') {
  return { type: 'string', pattern: '\\S', description: `${FILE_PATH_DESCRIPTION}${more}` } as const;
}

export const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false } as const;

export function done(ctx: CommandContext, data: unknown = {}): CommandResult {
  return { ok: true, envelope: okEnvelope(ctx), data };
}

export const ON_PARAM = { type: 'boolean', description: 'Omitted: switch it to the other state.' } as const;

export type Item = Record<string, unknown>;

export function keyReason(item: Item, allowed: readonly string[]): string | null {
  const bad = Object.keys(item).filter((k) => !allowed.includes(k));
  return bad.length === 0 ? null : `unknown key(s) ${bad.map((k) => `\`${k}\``).join(', ')} for action '${String(item.action)}'; allowed are: ${allowed.join(', ')}`;
}

export function tempIdReason(item: Item, used: ReadonlySet<string>): string | null {
  if (item.tempId === undefined) return null;
  if (typeof item.tempId !== 'string' || !TEMP_ID_PATTERN.test(item.tempId)) return '`tempId` must start with `tmp-` or `tmp_`';
  return used.has(item.tempId) ? `\`tempId\` '${item.tempId}' was already used earlier in this call` : null;
}

export function labelOf(item: Item, index: number): string {
  return typeof item.id === 'string' ? item.id : typeof item.tempId === 'string' ? item.tempId : `#${index}`;
}
