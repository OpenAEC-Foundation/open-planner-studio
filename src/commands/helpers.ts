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
  return commandError(ctx, refused.code, refused.message);
}

export const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false } as const;

export function onlyThePerson(ctx: CommandContext, id: string): CommandResult | null {
  return ctx.by === 'person' ? null : commandError(ctx, 'VALIDATION',
    `${id} is for the user in the app. To write the schedule to a file, use file.export.`);
}

export function done(ctx: CommandContext, data: unknown = {}): CommandResult {
  return { ok: true, envelope: okEnvelope(ctx), data };
}

export const ON_PARAM = { type: 'boolean', description: 'Omitted: switch it to the other state.' } as const;
