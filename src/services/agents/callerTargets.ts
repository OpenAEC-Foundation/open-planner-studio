import type { CommandContext } from '@/commands/command';
import type { AppStoreContext } from '@/state/appStoreFactory';
import { isActivePristine } from '@/state/activePlaceholder';

export type Caller = string | null;

interface Target { documentId: string; projectId: string | null }

const LEFT_BEHIND: Target = { documentId: 'the one you worked in, which is not open here', projectId: null };

export function createCallerTargets(app: () => AppStoreContext) {
  const targets = new Map<Caller, Target>();

  const inFront = (): Target => {
    const { activeDocumentId, project } = app().store.getState();
    return { documentId: activeDocumentId, projectId: project.id };
  };

  function aim(caller: Caller, documentId: string): void {
    const front = inFront();
    if (documentId === front.documentId) targets.set(caller, front);
    else if (targets.get(caller)?.documentId !== documentId) targets.set(caller, { documentId, projectId: null });
  }

  function expected(caller: Caller): string {
    const target = targets.get(caller);
    const front = inFront();
    if (!target || (target === LEFT_BEHIND && isActivePristine(app().store.getState()))) return front.documentId;
    const replaced = target.documentId === front.documentId && target.projectId !== null && target.projectId !== front.projectId;
    return replaced ? `${target.documentId} before another file was opened in it` : target.documentId;
  }

  return {
    async run<T extends { ok: boolean }>(caller: Caller, ctx: CommandContext, run: (ctx: CommandContext) => Promise<T>): Promise<T> {
      const seen = inFront().documentId;
      const told = expected(caller);
      const own = { ...ctx, expectedDocId: told };
      const ran = await run(own);
      if (!ran.ok && targets.get(caller) === LEFT_BEHIND) return ran;
      const documentId = own.expectedDocId;
      if (documentId !== told || told === seen) aim(caller, documentId);
      return ran;
    },
    callersIn: (documentId: string, projectId: string): string[] =>
      [...targets].flatMap(([caller, target]) => (
        caller !== null && target.documentId === documentId && (target.projectId ?? projectId) === projectId ? [caller] : []
      )),
    leave(documentId: string): void {
      for (const [caller, target] of targets) if (target.documentId === documentId) targets.set(caller, LEFT_BEHIND);
    },
    resume(caller: Caller, callers: unknown, documentId: string | null): void {
      if (caller === null && documentId !== null) aim(null, documentId);
      if (!Array.isArray(callers)) return;
      const worksHere = (named: string) => (targets.get(named) ?? LEFT_BEHIND) !== LEFT_BEHIND;
      for (const named of callers) {
        if (typeof named !== 'string' || worksHere(named)) continue;
        if (documentId === null) targets.set(named, LEFT_BEHIND);
        else aim(named, documentId);
      }
      if (caller !== null && !targets.has(caller)) targets.set(caller, LEFT_BEHIND);
    },
  };
}

export type CallerTargets = ReturnType<typeof createCallerTargets>;
