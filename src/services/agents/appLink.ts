import { runAsOne, runOne, type CommandCall, type RanCommand } from '@/commands/runCommands';
import type { CommandContext } from '@/commands/command';
import { appStoreContext, type AppStoreContext } from '@/state/appStore';
import { createSerialQueue } from '@/services/asyncUtil';
import { record } from '@/services/mcp/activityLog';
import { errorText } from '@/utils/errors';
import { withAgentChoice } from './agentHost';
import { continueDocument, openForContinue, type Continued } from './continueDocument';

export const AGENT_COMMAND_EVENT = 'ops://agent-command';
const CONTINUE = 'document.continue';
const RUN = 'document.run';

interface Asked {
  ticket: number;
  command: string;
  params: unknown;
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
}

export interface AppLinkDeps {
  app: AppStoreContext;
  listen: (event: string, handler: (asked: Asked) => void) => Promise<() => void>;
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  context: () => Promise<CommandContext>;
}

function replyOf(ran: RanCommand | Continued): Reply {
  if (ran.ok) return { ok: ran, error: null };
  const data = 'data' in ran && ran.data !== undefined ? `\n${JSON.stringify(ran.data)}` : '';
  return { ok: null, error: `${ran.error}${data}` };
}

function recorded(asked: Asked, reply: Reply, started: number): void {
  record({
    ts: started, tool: asked.command, summary: asked.command, durationMs: Date.now() - started, ok: reply.error === null,
    ...(reply.error === null ? {} : { error: reply.error }),
    argsJson: JSON.stringify(asked.params ?? {}), resultJson: JSON.stringify(reply.ok ?? reply.error),
  });
}

export async function startAppLink({ app, listen, invoke, context: assistant }: AppLinkDeps): Promise<() => void> {
  const queue = createSerialQueue();
  const chosenFiles: string[] = [];
  const assistantFiles = new Set<string>();
  let atWork = false;
  const choose = (path: string) => { if (!chosenFiles.includes(path)) chosenFiles.push(path); };
  const notice = (path: string | null) => {
    if (path === null || chosenFiles.includes(path) || assistantFiles.has(path)) return;
    if (atWork) assistantFiles.add(path);
    else choose(path);
  };
  const context = async (): Promise<CommandContext> => {
    const ctx = await assistant();
    return chosenFiles.length > 0 ? { ...ctx, chosenFiles: [...chosenFiles] } : ctx;
  };
  const open = async (path: string, part: string | undefined): Promise<Continued> => {
    const ctx = await context();
    return openForContinue(app, path, part, (call) => runOne(call, ctx));
  };

  async function carryOut(asked: Asked): Promise<Reply> {
    if (asked.command === CONTINUE) return replyOf(await continueDocument(asked.params, { app, open, choose }));
    if (asked.command === RUN) {
      const calls = (asked.params as { commands?: CommandCall[] } | null)?.commands ?? [];
      const ran = await runAsOne(calls, await context());
      return { ok: ran.ok ? ran.results : { at: ran.at, error: ran.error }, error: null };
    }
    return replyOf(await runOne({ command: asked.command, params: asked.params ?? {} }, await context()));
  }

  async function obey(asked: Asked): Promise<void> {
    const started = Date.now();
    atWork = true;
    const reply = await carryOut(asked).catch((error: unknown): Reply => ({ ok: null, error: errorText(error) }))
      .finally(() => { atWork = false; });
    if (asked.command !== CONTINUE) recorded(asked, reply, started);
    await invoke('agent_link_reply', { ticket: asked.ticket, ...reply });
  }

  let told = '';
  const tell = () => {
    const state = app.store.getState();
    notice(state.filePath);
    const path = state.filePath;
    const part = state.ifcxReferences?.planning;
    const front: Front = {
      path, chosen: path !== null && chosenFiles.includes(path), elsewhere: path === null && state.siteFileId !== null, unsaved: state.isDirty,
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
    import('@tauri-apps/api/core'), import('@tauri-apps/api/event'), import('@/services/mcp/server'),
  ]);
  return startAppLink({
    app: appStoreContext,
    listen: (event, handler) => listen<Asked>(event, ({ payload }) => handler(payload)),
    invoke: (command, args) => invoke(command, args),
    context: () => withAgentChoice(buildMcpContext()),
  });
}
