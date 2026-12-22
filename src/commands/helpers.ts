import type { AppState } from '@/state/appStore';
import type { CommandContext, CommandOk, CommandResult } from './command';
import { contextEnvelope } from './runtime';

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

export function okDirect(
  ctx: CommandContext,
  data: unknown,
  rejections: { id: string; reason: string }[],
): CommandResult {
  const ok: CommandOk = {
    ok: true,
    envelope: okEnvelope(ctx),
    data,
    ...(rejections.length > 0 ? { itemRejections: rejections } : {}),
  };
  return ok;
}
