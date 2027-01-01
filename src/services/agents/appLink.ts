import { runAsOne, runOne, type CommandCall, type RanCommand } from '@/commands/runCommands';
import type { CommandContext } from '@/commands/command';
import { appStoreContext, type AppStoreContext } from '@/state/appStore';
import { createSerialQueue } from '@/services/asyncUtil';
import { record } from '@/services/mcp/activityLog';
import { withoutPictures } from '@/services/mcp/pictures';
import { errorText } from '@/utils/errors';
import { withAgentChoice } from './agentHost';
import { dialogGuard } from '@/commands/runtime';
import { samePath } from '@/services/fileAccess/foreignSourceTarget';
import { continueDocument, type Continued, type KeptDocument } from './continueDocument';
import { createCallerTargets } from './callerTargets';

export const AGENT_COMMAND_EVENT = 'ops://agent-command';
const CONTINUE = 'document.continue';
const RUN = 'document.run';

interface Asked {
  ticket: number;
  command: string;
  params: unknown;
  caller: string | null;
}

interface Reply {
  ok: unknown;
  error: string | null;
}

interface Front {
  path: string | null;
  chosen: boolean;
  elsewhere: boolean;
  unsaved: boolean;
  part?: string;
  callers: string[];
}

export interface AppLinkDeps {
  app: AppStoreContext;
  listen: (event: string, handler: (asked: Asked) => void) => Promise<() => void>;
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  context: () => Promise<CommandContext>;
}

interface Outcome {
  reply: Reply;
  failure: string | null;
}

function failed(error: string): Outcome {
  return { reply: { ok: null, error }, failure: error };
}

function replyOf(ran: RanCommand | Continued): Outcome {
  if (ran.ok) return { reply: { ok: ran, error: null }, failure: null };
  const data = 'data' in ran && ran.data !== undefined ? `\n${JSON.stringify(ran.data)}` : '';
  return failed(`${ran.error}${data}`);
}

function commandsOf(asked: Asked): CommandCall[] {
  return (asked.params as { commands?: CommandCall[] } | null)?.commands ?? [];
}

function recorded(asked: Asked, { reply, failure }: Outcome, started: number): void {
  const summary = asked.command === RUN ? commandsOf(asked).map((call) => call.command).join(', ') : asked.command;
  record({
    ts: started, tool: asked.command, summary, durationMs: Date.now() - started, ok: failure === null,
    ...(failure === null ? {} : { error: failure }),
    argsJson: JSON.stringify(asked.params ?? {}), resultJson: JSON.stringify(withoutPictures(reply.ok ?? reply.error).rest),
  });
}

const CONTINUING = { id: 'document.switch', policy: 'tab' } as const;

export async function startAppLink({ app, listen, invoke, context: assistant }: AppLinkDeps): Promise<() => void> {
  const queue = createSerialQueue();
  const state = () => app.store.getState();
  const targets = createCallerTargets(() => app);
  const context = async (): Promise<CommandContext> => {
    const ctx = await assistant();
    const { chosenFiles } = state();
    return { ...ctx, ...(chosenFiles.length > 0 ? { chosenFiles } : {}) };
  };
  const forCaller = async <T extends { ok: boolean }>({ caller }: Asked, run: (ctx: CommandContext) => Promise<T>): Promise<T> =>
    targets.run(caller, await context(), run);

  async function carryOut(asked: Asked): Promise<Outcome> {
    if (asked.command === CONTINUE) {
      const ctx = await context();
      const continued = await continueDocument(asked.params, {
        app, run: async (call) => runOne(call, await context()), choose: (path) => state().chooseFile(path),
        attachment: async (name) => new Uint8Array(await invoke('agent_link_attachment', { name }) as ArrayBuffer),
        refuse: () => dialogGuard(ctx, CONTINUING)?.error ?? null,
      });
      if (continued.ok) targets.resume(asked.caller, (asked.params as KeptDocument).callers, continued.documentId);
      return replyOf(continued);
    }
    if (asked.command === RUN) {
      const ran = await forCaller(asked, (ctx) => runAsOne(commandsOf(asked), ctx));
      return { reply: { ok: ran.ok ? ran.results : { at: ran.at, error: ran.error }, error: null }, failure: ran.ok ? null : ran.error };
    }
    return replyOf(await forCaller(asked, (ctx) => runOne({ command: asked.command, params: asked.params ?? {} }, ctx)));
  }

  async function obey(asked: Asked): Promise<void> {
    const started = Date.now();
    const outcome = await carryOut(asked).catch((error: unknown) => failed(errorText(error)));
    if (asked.command !== CONTINUE) recorded(asked, outcome, started);
    tell();
    await invoke('agent_link_reply', { ticket: asked.ticket, ...outcome.reply });
  }

  let told = '';
  const tell = () => {
    const s = state();
    const path = s.filePath;
    const part = s.ifcxReferences?.planning;
    const front: Front = {
      path, chosen: path !== null && s.chosenFiles.some((chosen) => samePath(chosen, path)),
      elsewhere: path === null && s.siteFileId !== null, unsaved: s.isDirty,
      callers: targets.callersIn(s.activeDocumentId, s.project.id),
      ...(part === undefined ? {} : { part }),
    };
    const text = JSON.stringify(front);
    if (text === told) return;
    told = text;
    invoke('agent_link_front', { front }).catch(() => {});
  };
  const stopListening = await listen(AGENT_COMMAND_EVENT, (asked) => { void queue.run(() => obey(asked)).catch(() => {}); });
  await invoke('agent_link_start');
  tell();
  const stopTelling = app.store.subscribe(tell);
  return () => { stopTelling(); stopListening(); };
}

export async function startDesktopAppLink(): Promise<() => void> {
  const [{ invoke }, { listen }, { buildMcpContext }] = await Promise.all([
    import('@tauri-apps/api/core'), import('@tauri-apps/api/event'), import('@/services/mcp/appContext'),
  ]);
  return startAppLink({
    app: appStoreContext,
    listen: (event, handler) => listen<Asked>(event, ({ payload }) => handler(payload)),
    invoke: (command, args) => invoke(command, args),
    context: () => withAgentChoice(buildMcpContext()),
  });
}
