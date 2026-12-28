import type { CommandContext } from '@/commands/command';

export type Caller = string | null;

export function createCallerTargets() {
  const targets = new Map<Caller, string>();

  function aim(caller: Caller, documentId: string | null): void {
    if (documentId === null) targets.delete(caller);
    else targets.set(caller, documentId);
  }

  return {
    aim,
    async run<T>(caller: Caller, ctx: CommandContext, run: (ctx: CommandContext) => Promise<T>): Promise<T> {
      const own = { ...ctx, expectedDocId: targets.get(caller) ?? null };
      const ran = await run(own);
      aim(caller, own.expectedDocId);
      return ran;
    },
    callersIn: (documentId: string): string[] =>
      [...targets].flatMap(([caller, target]) => (caller !== null && target === documentId ? [caller] : [])),
    resume(caller: Caller, callers: unknown, documentId: string): void {
      if (caller === null) aim(null, documentId);
      for (const named of Array.isArray(callers) ? callers : []) if (typeof named === 'string') aim(named, documentId);
    },
    forget(documentIds: readonly string[]): void {
      for (const [caller, target] of targets) if (documentIds.includes(target)) targets.delete(caller);
    },
  };
}

export type CallerTargets = ReturnType<typeof createCallerTargets>;
