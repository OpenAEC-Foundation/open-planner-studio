import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { agentRefusal, DEFAULT_AGENT_SETTINGS, type AgentChoice } from '../../../src/services/agents/agentChoice';

export const DEFAULT_REQUEST_TIMEOUT_MS = 130_000;
export const STATUS_TOOL_NAME = 'open_planner_studio_status';
const FALLBACK_PROTOCOL_VERSION = '2025-06-18';

export type Mode = 'app' | 'headless';

export interface AppTarget {
  port: number;
  token: string;
  key: string;
  appVersion: string;
  pid: number;
}

export type HeadlessReply =
  | { type: 'reply'; json: unknown }
  | { type: 'none' }
  | { type: 'timeout' }
  | { type: 'exited'; detail: string };

export interface HeadlessChannel {
  readonly alive: boolean;
  request(message: unknown, timeoutMs: number): Promise<HeadlessReply>;
  close(): Promise<void>;
}

export interface HeadlessStarter {
  readonly root: string | null;
  start(): Promise<HeadlessChannel>;
}

export type ProxyFailure =
  | { kind: 'no-app' }
  | { kind: 'token' }
  | { kind: 'unreachable'; detail: string; maybeDelivered: boolean }
  | { kind: 'timeout' }
  | { kind: 'refused'; message: string }
  | { kind: 'http'; status: number }
  | { kind: 'headless'; message: string }
  | { kind: 'not-allowed'; message: string }
  | { kind: 'closed-by-choice' }
  | { kind: 'not-started' }
  | { kind: 'bridge-off' }
  | { kind: 'launch'; detail: string };

export function appFailureMessage(failure: ProxyFailure, port: number | null): string {
  const where = port === null ? 'the port in its runtime file' : `http://127.0.0.1:${port}/mcp`;
  switch (failure.kind) {
    case 'no-app':
      return 'The Open Planner Studio desktop app is not running, or its MCP bridge is off.';
    case 'token':
      return `Open Planner Studio refused the token from its runtime file (HTTP 401) on ${where}.`;
    case 'unreachable':
      return `Open Planner Studio does not answer on ${where} (${failure.detail}).`;
    case 'timeout':
      return `Open Planner Studio did not answer within ${Math.round(DEFAULT_REQUEST_TIMEOUT_MS / 1000)} seconds. `
        + 'It is not known whether the request was carried out. Ask the user to check the app '
        + '(an open dialog blocks the MCP client) and read the plan again before you retry a change.';
    case 'refused':
      return `Open Planner Studio refused the connection: ${failure.message}`;
    case 'http':
      return `Something answers on ${where}, but it is not the Open Planner Studio MCP bridge (HTTP ${failure.status}).`;
    case 'headless':
      return failure.message;
    case 'not-allowed':
      return failure.message;
    case 'closed-by-choice':
      return 'Open Planner Studio is closed, and the user chose that an assistant then does nothing. Ask the user to open the app.';
    case 'not-started':
      return `Open Planner Studio is closed; it starts when you call ${STATUS_TOOL_NAME} or a planner_ tool.`;
    case 'bridge-off':
      return 'Open Planner Studio is open, but its AI connection is off. Ask the user to click "Start bridge" on the MCP tab; '
        + 'without an MCP tab, first turn on "Allow MCP connection" in Settings › Advanced.';
    case 'launch':
      return `Open Planner Studio did not start for you: ${failure.detail}. Ask the user to open the app.`;
  }
}

export function offlineMessage(headless: ProxyFailure, app: ProxyFailure, port: number | null): string {
  return `${appFailureMessage(app, port)} ${appFailureMessage(headless, null)} `
    + 'To use the app, ask the user to open the Open Planner Studio desktop app, go to the MCP tab and click "Start bridge" '
    + '(without an MCP tab, first turn on "Allow MCP connection" in Settings › Advanced).';
}

export const SEARCH_TOOL = 'planner_command_search';
export const RUN_TOOL = 'planner_command_run';
export const DOCUMENT_CHOICE = 'document.switch';
const DOCUMENT_RECOVERY = new Set([DOCUMENT_CHOICE, 'file.new', 'file.open']);
export const EXPORT_COMMAND = 'file.export';
const OUTPUT_COMMANDS = new Set([EXPORT_COMMAND, 'report.pdf']);
const WRITING_COMMANDS = new Set([EXPORT_COMMAND, 'file.save', 'file.saveAs']);

export const SESSION_RESET_MESSAGE =
  'The connection to Open Planner Studio was reset (the app or its MCP bridge restarted), so this change was NOT carried out. '
  + 'Another document may be active now. Changes stay blocked until you choose the document explicitly: run the command '
  + `document.list, pick the document you mean, confirm it with ${DOCUMENT_CHOICE}, then send the change again. `
  + 'Alternatively, explicitly create a new plan with file.new or open a file with file.open.';

const inFolder = (root: string | null) => (root === null ? 'the folders the user chose in the app (app.folders)' : `the working folder '${root}'`);

export const SWITCH_TO_APP_MESSAGE =
  'The Open Planner Studio app is open now with its MCP bridge, so requests go to the app again. This change was NOT carried out: '
  + 'the documents in the app are not the ones you had open without the app. Run the command document.list, choose the document '
  + `with ${DOCUMENT_CHOICE} (or open a file with file.open), then send the change again.`;

export function switchToHeadlessMessage(root: string | null): string {
  return 'The Open Planner Studio app closed (or its MCP bridge stopped), so requests now go to the planner without the app, '
    + `which works on files in ${inFolder(root)}. This change was NOT carried out: the documents from the app are not open here. `
    + `Open a file with the command file.open${root === null ? '' : ' (a path like ~/plan.ifc is a file in that folder)'} or start a new plan with `
    + 'file.new, then send the change again. Changes here are only kept when you save them with file.save or file.saveAs; '
    + 'a plan with a building model or data from another program is kept only with file.export under a new file name.';
}

export function headlessLostMessage(root: string | null, detail: string): string {
  return `The planner without the app (${inFolder(root)}) stopped unexpectedly (${detail}). It is not known whether the `
    + 'last request was carried out, and changes that were not saved are lost. Changes stay blocked '
    + 'until you open a file again with file.open (or start a new plan with file.new).';
}

const NOTE_PREFIX = 'Note from the Open Planner Studio MCP server: ';
export const SWITCH_TO_APP_NOTE = `${NOTE_PREFIX}the Open Planner Studio app is open now, so this answer comes from the app. `
  + 'Choose the document again before you change anything.';
export function switchToHeadlessNote(root: string | null): string {
  return `${NOTE_PREFIX}the Open Planner Studio app closed, so this answer comes from the planner without the app, in `
    + `${inFolder(root)}. Documents from the app are not open here.`;
}
export const HEADLESS_RESTART_NOTE = `${NOTE_PREFIX}the planner without the app stopped unexpectedly and started again, `
  + 'so this answer comes from a new, empty planner. Changes that were not saved are lost.';
export const UNSAVED_STAY_NOTE = `${NOTE_PREFIX}the Open Planner Studio app is open now, but the planner without the app `
  + 'still has changes that are not saved. Requests stay with the planner without the app until you save them with file.save '
  + 'or file.saveAs. While the app runs, that planner does not replace an existing file, so save with file.saveAs under a '
  + 'new file name; a plan with a building model or data from another program is kept only with file.export under a new file name. After that, requests go to the app.';
export const HEADLESS_BUSY_MESSAGE = 'The planner without the app did not answer an earlier change in time, and it does '
  + 'not answer yet. This request was NOT carried out, so that the earlier change stays with the right document. Try '
  + 'again in a moment; commands that only read still work.';
export const UNKNOWN_OUTCOME_MESSAGE = 'The connection to the Open Planner Studio app broke before its answer came, so it is '
  + 'not known whether this change was carried out. The server does not send it again. Read the plan again before you '
  + 'retry the change.';

export function bundleInstructions(root: string | null): string {
  return '\n\nThis server uses the Open Planner Studio app while its MCP bridge runs. Otherwise it works on '
    + `files in ${inFolder(root)} (${root === null ? '' : '~/plan.ifc is a file there; '}no auto-save: keep changes with file.save or file.saveAs, or with file.export under a new file name for a plan with a building model or data from another program). It `
    + 'switches by itself when the app opens or closes and says so in the next tool answer; then choose the document again '
    + 'before you change anything.';
}

export interface PlannerProxyOptions {
  version: string;
  findApp: () => AppTarget | null;
  appRunning?: () => boolean;
  headless: HeadlessStarter;
  agent?: () => AgentChoice;
  launchApp?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  log?: (line: string) => void;
}

export interface PlannerProxy {
  handle(message: JSONRPCMessage): Promise<void>;
  close(): Promise<void>;
}

type Id = string | number;
type Json = Record<string, unknown>;

type Upstream =
  | { type: 'ok'; status: number; sessionId: string | null; json: unknown }
  | { type: 'session-lost' }
  | { type: 'fail'; failure: ProxyFailure };

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

interface Call { tool: string; commands: string[] }

function callOf(tool: string, args: unknown): Call {
  const listed = tool === RUN_TOOL && isObject(args) && Array.isArray(args.commands) ? args.commands : [];
  return { tool, commands: listed.map((item) => (isObject(item) && typeof item.command === 'string' ? item.command : '?')) };
}
const isId = (v: unknown): v is Id => typeof v === 'string' || typeof v === 'number';

function describeError(error: unknown): string {
  const cause = isObject(error) && isObject(error.cause) ? error.cause : null;
  const code = cause && typeof cause.code === 'string' ? cause.code : null;
  const message = error instanceof Error ? error.message : String(error);
  return code ? `${message} (${code})` : message;
}

const STATUS_TOOL = {
  name: STATUS_TOOL_NAME,
  title: 'Open Planner Studio connection status',
  description: 'Checks the connection of the Open Planner Studio MCP server. The planner_ tools appear while the desktop app '
    + 'runs with its MCP bridge started, or while the server may start the app or the planner without the app. '
    + 'Call this tool when they are missing: it connects if it can, and otherwise explains what the user must do.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const WORK_WITHOUT_WINDOW: AgentChoice = { settings: { ...DEFAULT_AGENT_SETTINGS, whenAppClosed: 'headless' }, launcher: false };

export function createPlannerProxy(opts: PlannerProxyOptions, send: (message: JSONRPCMessage) => Promise<void>): PlannerProxy {
  const agent = opts.agent ?? (() => WORK_WITHOUT_WINDOW);
  const launchApp = opts.launchApp ?? (async () => 'this MCP server cannot start the app');

  const appRunning = opts.appRunning ?? (() => false);

  function withoutApp(choice: AgentChoice, found: AppTarget | null, appFailure: ProxyFailure): ProxyFailure | null {
    if (choice.settings.whenAppClosed === 'headless') return null;
    if (found !== null) return appFailure;
    if (appRunning()) return { kind: 'bridge-off' };
    return choice.settings.whenAppClosed === 'error' ? { kind: 'closed-by-choice' } : { kind: 'not-started' };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const log = opts.log ?? (() => {});
  const root = opts.headless.root;

  let clientInitParams: Json | null = null;
  let toolsShown: 'planner' | 'status' | null = null;
  const readingCommands = new Set<string>();
  const queuedIds = new Set<Id>();
  const cancelledIds = new Set<Id>();
  let internalId = 0;
  let queue: Promise<void> = Promise.resolve();

  let mode: Mode | null = null;
  let blocked: string | null = null;
  let pendingNote: string | null = null;

  let app: AppTarget | null = null;
  let appConnected = false;
  let sessionId: string | null = null;
  let protocolVersion: string | null = null;
  let resumeSession: string | null = null;

  let channel: HeadlessChannel | null = null;
  let headlessReady = false;
  const unsaved = new Set<string>();
  let uncertainChange = false;
  let unsavedNoted = false;

  const endpoint = () => `http://127.0.0.1:${app?.port ?? 0}/mcp`;

  async function postApp(message: unknown, withSession: boolean): Promise<Upstream> {
    if (app === null) return { type: 'fail', failure: { kind: 'no-app' } };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${app.token}`,
    };
    const sentSession = withSession && sessionId !== null;
    if (sentSession) headers['Mcp-Session-Id'] = sessionId as string;
    if (withSession && protocolVersion) headers['Mcp-Protocol-Version'] = protocolVersion;
    let res: Response;
    try {
      res = await fetchImpl(endpoint(), {
        method: 'POST',
        headers,
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (isObject(error) && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        return { type: 'fail', failure: { kind: 'timeout' } };
      }
      const cause = isObject(error) && isObject(error.cause) ? error.cause : null;
      const maybeDelivered = cause?.code !== 'ECONNREFUSED';
      return { type: 'fail', failure: { kind: 'unreachable', detail: describeError(error), maybeDelivered } };
    }
    const text = await res.text().catch(() => '');
    if (res.status === 401) return { type: 'fail', failure: { kind: 'token' } };
    if (res.status === 404 && sentSession) {
      blocked = SESSION_RESET_MESSAGE;
      log('session lost (app restarted); changes are blocked until a document is chosen again');
      return { type: 'session-lost' };
    }
    let json: unknown;
    if (text !== '') {
      try { json = JSON.parse(text); } catch { json = undefined; }
    }
    if (res.status === 200 || res.status === 202 || isObject(json)) {
      return { type: 'ok', status: res.status, sessionId: res.headers.get('mcp-session-id'), json };
    }
    return { type: 'fail', failure: { kind: 'http', status: res.status } };
  }

  function initParams(): Json {
    return clientInitParams ?? {
      protocolVersion: FALLBACK_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'open-planner-studio-mcpb', version: opts.version },
    };
  }

  function adoptInitialize(reply: Upstream): ProxyFailure | null {
    if (reply.type === 'fail') return reply.failure;
    if (reply.type === 'session-lost') return { kind: 'http', status: 404 };
    const json = reply.json;
    if (!isObject(json) || !isObject(json.result)) {
      const error = isObject(json) && isObject(json.error) ? json.error : null;
      const message = error && typeof error.message === 'string' ? error.message : `no valid initialize answer (HTTP ${reply.status})`;
      return { kind: 'refused', message };
    }
    sessionId = reply.sessionId && reply.sessionId !== '' ? reply.sessionId : null;
    protocolVersion = typeof json.result.protocolVersion === 'string' ? json.result.protocolVersion : null;
    appConnected = true;
    return null;
  }

  const notifyToolsChanged = () => send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' } as JSONRPCMessage);

  async function markOnline(): Promise<void> {
    if (toolsShown === 'status') {
      toolsShown = null;
      await notifyToolsChanged();
    }
  }

  async function markOffline(): Promise<void> {
    if (toolsShown === 'planner') {
      toolsShown = null;
      await notifyToolsChanged();
    }
  }

  async function connectApp(): Promise<ProxyFailure | null> {
    sessionId = null;
    appConnected = false;
    const reply = await postApp({ jsonrpc: '2.0', id: `ops-mcpb-init-${++internalId}`, method: 'initialize', params: initParams() }, false);
    const failure = adoptInitialize(reply);
    if (failure) return failure;
    resumeSession = null;
    await postApp({ jsonrpc: '2.0', method: 'notifications/initialized' }, true);
    log(`connected to the app: ${endpoint()} (Open Planner Studio ${app?.appVersion}, pid ${app?.pid})${sessionId ? ', new session' : ''}`);
    if (mode === 'app' && blocked === null) {
      blocked = SESSION_RESET_MESSAGE;
      log('new session with the app; changes are blocked until a document is chosen again');
    }
    return null;
  }

  async function closeHeadless(): Promise<void> {
    const old = channel;
    channel = null;
    headlessReady = false;
    unsaved.clear();
    uncertainChange = false;
    if (old) await old.close();
  }

  async function connectHeadless(clientId?: Id): Promise<{ failure: ProxyFailure } | { json: unknown }> {
    await closeHeadless();
    let started: HeadlessChannel;
    try {
      started = await opts.headless.start();
    } catch (error) {
      return { failure: { kind: 'headless', message: error instanceof Error ? error.message : String(error) } };
    }
    channel = started;
    const init = await started.request({
      jsonrpc: '2.0', id: clientId ?? `ops-mcpb-init-${++internalId}`, method: 'initialize', params: initParams(),
    }, timeoutMs);
    if (init.type !== 'reply' || !isObject(init.json) || !isObject(init.json.result)) {
      const detail = init.type === 'exited' ? init.detail
        : init.type === 'timeout' ? `no answer within ${Math.round(timeoutMs / 1000)} seconds` : 'no valid initialize answer';
      await closeHeadless();
      return { failure: { kind: 'headless', message: `The planner without the app could not start (${detail}).` } };
    }
    if (clientId === undefined) await started.request({ jsonrpc: '2.0', method: 'notifications/initialized' }, timeoutMs);
    headlessReady = true;
    log(`started the planner without the app on ${inFolder(root)}`);
    return { json: init.json };
  }

  async function enter(next: Mode): Promise<void> {
    if (mode === next) return;
    const previous = mode;
    mode = next;
    if (previous === null) {
      log(`mode: ${next === 'app' ? `the app (${endpoint()})` : `without the app (${inFolder(root)})`}`);
      return;
    }
    resumeSession = null;
    if (next === 'app') {
      await closeHeadless();
      blocked = SWITCH_TO_APP_MESSAGE;
      pendingNote = SWITCH_TO_APP_NOTE;
      log(`switched to the app (${endpoint()}); the planner without the app stopped; changes are blocked until a document is chosen`);
    } else {
      appConnected = false;
      sessionId = null;
      blocked = switchToHeadlessMessage(root);
      pendingNote = switchToHeadlessNote(root);
      log(`switched to working without the app (${inFolder(root)}); changes are blocked until a document is opened`);
    }
    toolsShown = null;
    await notifyToolsChanged();
  }

  async function selectBackend(launch: boolean): Promise<Mode | ProxyFailure> {
    if (headlessReady && channel?.alive !== true) {
      headlessReady = false;
      unsaved.clear();
      uncertainChange = false;
      if (mode === 'headless') {
        blocked = headlessLostMessage(root, 'the process ended');
        pendingNote = HEADLESS_RESTART_NOTE;
      }
      log('the planner without the app ended unexpectedly; its unsaved changes are lost');
    }
    const choice = agent();
    const refusal = agentRefusal(choice);
    if (refusal !== null) return { kind: 'not-allowed', message: refusal };
    const pending = unsaved.size > 0 || uncertainChange;
    const keepsHeadlessWork = mode === 'headless' && headlessReady && channel?.alive === true && pending;
    let found = opts.findApp();
    if (found === null && launch && !keepsHeadlessWork && choice.settings.whenAppClosed === 'launch' && !appRunning()) {
      const failed = await launchApp();
      found = opts.findApp();
      if (found === null) return { kind: 'launch', detail: failed ?? 'it did not open its AI connection in time' };
    }
    if (found === null || !pending) unsavedNoted = false;
    const stayHeadless = found !== null && keepsHeadlessWork;
    if (stayHeadless && !unsavedNoted) {
      unsavedNoted = true;
      pendingNote = UNSAVED_STAY_NOTE;
      log('the app is open, but the planner without the app has changes that are not written yet; staying without the app');
    }
    let appFailure: ProxyFailure = { kind: 'no-app' };
    if (found !== null && !stayHeadless) {
      if (app === null || app.key !== found.key) {
        app = found;
        appConnected = false;
        sessionId = null;
        resumeSession = null;
      }
      if (!appConnected && resumeSession !== null) {
        sessionId = resumeSession;
        const ping = await postApp({ jsonrpc: '2.0', id: `ops-mcpb-ping-${++internalId}`, method: 'ping' }, true);
        if (ping.type === 'ok') {
          appConnected = true;
          resumeSession = null;
          log(`the session with the app on port ${found.port} is still valid; continuing`);
        } else {
          if (ping.type === 'session-lost') resumeSession = null;
          sessionId = null;
        }
      }
      const failure = appConnected ? null : await connectApp();
      if (failure === null) {
        await enter('app');
        return 'app';
      }
      if (failure.kind === 'timeout') return failure;
      appFailure = failure;
      log(appFailureMessage(failure, found.port));
    }
    if (!keepsHeadlessWork) {
      const failure = withoutApp(choice, found, appFailure);
      if (failure !== null) return failure;
    }
    if (!headlessReady) {
      const started = await connectHeadless();
      if ('failure' in started) {
        return { kind: 'headless', message: offlineMessage(started.failure, appFailure, found?.port ?? null) };
      }
    }
    await enter('headless');
    return 'headless';
  }

  const reply = (id: Id, result: Json) => send({ jsonrpc: '2.0', id, result } as JSONRPCMessage);
  const replyError = (id: Id, message: string, code = -32000) =>
    send({ jsonrpc: '2.0', id, error: { code, message } } as JSONRPCMessage);
  const toolError = (id: Id, text: string) => reply(id, { content: [{ type: 'text', text }], isError: true });

  async function answerOffline(id: Id, method: string, failure: ProxyFailure): Promise<void> {
    const message = appFailureMessage(failure, app?.port ?? null);
    if (method === 'tools/list') {
      toolsShown = 'status';
      await reply(id, { tools: [STATUS_TOOL] });
      return;
    }
    if (method === 'tools/call') await toolError(id, message);
    else if (method === 'ping') await reply(id, {});
    else await replyError(id, message);
    if (failure.kind !== 'timeout') await markOffline();
  }

  function rememberCommands(json: unknown): void {
    const answer = isObject(json) && isObject(json.result) && isObject(json.result.structuredContent)
      ? json.result.structuredContent : null;
    if (answer === null) return;
    const changesNothing = Array.isArray(answer.changesNothing) ? answer.changesNothing : [];
    const listed = Array.isArray(answer.commands)
      ? answer.commands.filter(isObject).map((command) => ({ id: command.id, reads: command.changes === false }))
      : Array.isArray(answer.names) ? answer.names.map((id) => ({ id, reads: changesNothing.includes(id) })) : [];
    for (const { id, reads } of listed) {
      if (typeof id !== 'string') continue;
      if (reads) readingCommands.add(id);
      else readingCommands.delete(id);
    }
  }

  async function learnCommands(): Promise<void> {
    const message = {
      jsonrpc: '2.0', id: `ops-mcpb-commands-${++internalId}`, method: 'tools/call',
      params: { name: SEARCH_TOOL, arguments: {} },
    };
    const answer = mode === 'app' ? await postApp(message, true)
      : mode === 'headless' && channel !== null ? await channel.request(message, timeoutMs) : null;
    if (answer !== null && (answer.type === 'ok' || answer.type === 'reply')) rememberCommands(answer.json);
  }

  const changing = (commands: readonly string[]) => commands.filter((command) => !readingCommands.has(command));

  const changesDocument = (commands: readonly string[]) =>
    changing(commands).some((command) => !DOCUMENT_RECOVERY.has(command) && !OUTPUT_COMMANDS.has(command));

  const ranCommands = (result: Json): Json[] => isObject(result.structuredContent) && Array.isArray(result.structuredContent.results)
    ? result.structuredContent.results.filter(isObject) : [];

  function documentOf(envelope: unknown, before: string | null): string | null {
    return isObject(envelope) && typeof envelope.activeDocumentId === 'string' ? envelope.activeDocumentId : before;
  }

  function trackUnsaved(result: Json): void {
    let docId: string | null = null;
    for (const ran of ranCommands(result)) {
      docId = documentOf(ran.envelope, docId);
      if (ran.ok !== true || typeof ran.command !== 'string') continue;
      if (WRITING_COMMANDS.has(ran.command)) unsaved.delete(docId ?? '(unknown)');
      else if (changesDocument([ran.command])) unsaved.add(docId ?? '(unknown)');
    }
  }

  async function resolveUncertain(): Promise<void> {
    const check = await (channel as HeadlessChannel).request({
      jsonrpc: '2.0', id: `ops-mcpb-check-${++internalId}`, method: 'tools/call',
      params: { name: RUN_TOOL, arguments: { commands: [{ command: 'document.list' }] } },
    }, timeoutMs);
    const result = check.type === 'reply' && isObject(check.json) && isObject(check.json.result) ? check.json.result : null;
    const docId = result ? documentOf(ranCommands(result)[0]?.envelope, null) : null;
    if (docId === null) return;
    unsaved.add(docId);
    uncertainChange = false;
    log(`the change without an answer counts as not written for document ${docId}`);
  }

  async function forwardReply(id: Id, method: string, call: Call | null, json: unknown, status: number): Promise<void> {
    if (Array.isArray(json)) {
      for (const item of json) await send(item as JSONRPCMessage);
      return;
    }
    if (!isObject(json)) {
      await replyError(id, `Open Planner Studio gave an empty answer (HTTP ${status}).`, -32603);
      return;
    }
    if (json.id === null || json.id === undefined) json.id = id;
    const result = isObject(json.result) ? json.result : null;
    if (method === 'initialize' && result) {
      const capabilities = isObject(result.capabilities) ? result.capabilities : {};
      const tools = isObject(capabilities.tools) ? capabilities.tools : {};
      result.capabilities = { ...capabilities, tools: { ...tools, listChanged: true } };
      if (typeof result.instructions === 'string') result.instructions += bundleInstructions(root);
    }
    if (method === 'tools/list' && result) {
      await learnCommands();
      toolsShown = 'planner';
    }
    if (method === 'tools/call' && result && call !== null) {
      if (call.tool === SEARCH_TOOL) rememberCommands(json);
      if (mode === 'headless') trackUnsaved(result);
      const chosen = ranCommands(result).find((ran) => ran.ok === true && DOCUMENT_RECOVERY.has(String(ran.command)));
      if (blocked !== null && chosen !== undefined) {
        blocked = null;
        log(`document chosen with ${String(chosen.command)}; changes are allowed again`);
      }
      if (pendingNote !== null && Array.isArray(result.content)) {
        result.content = [{ type: 'text', text: pendingNote }, ...result.content];
        pendingNote = null;
      }
    }
    await send(json as JSONRPCMessage);
  }

  async function refuseBlocked(id: Id): Promise<void> {
    await toolError(id, blocked as string);
    pendingNote = null;
  }

  async function handleStatusTool(id: Id): Promise<void> {
    if (mode === 'app' && appConnected) {
      const ping = await postApp({ jsonrpc: '2.0', id: `ops-mcpb-ping-${++internalId}`, method: 'ping' }, true);
      if (ping.type !== 'ok') {
        appConnected = false;
        if (ping.type === 'fail' && ping.failure.kind !== 'token') resumeSession = sessionId;
      }
    }
    const selected = await selectBackend(true);
    if (typeof selected !== 'string') {
      await toolError(id, appFailureMessage(selected, app?.port ?? null));
      if (selected.kind !== 'timeout') await markOffline();
      return;
    }
    const where = selected === 'app'
      ? `the Open Planner Studio app (version ${app?.appVersion}) on port ${app?.port}`
      : `the planner without the app, in ${inFolder(root)}`;
    await reply(id, {
      content: [{ type: 'text', text: `Connected to ${where}. The planner_ tools are available; ask for the tool list again if you do not see them.` }],
    });
    await markOnline();
  }

  async function handleInitialize(id: Id, params: Json): Promise<void> {
    clientInitParams = params;
    toolsShown = null;
    blocked = null;
    pendingNote = null;
    mode = null;
    appConnected = false;
    sessionId = null;
    resumeSession = null;
    await closeHeadless();
    let appFailure: ProxyFailure = { kind: 'no-app' };
    const choice = agent();
    const refusal = agentRefusal(choice);
    const found = refusal === null ? opts.findApp() : null;
    if (found !== null) {
      app = found;
      const result = await postApp({ jsonrpc: '2.0', id, method: 'initialize', params }, false);
      const failure = adoptInitialize(result);
      if (failure === null && result.type === 'ok') {
        await enter('app');
        await forwardReply(id, 'initialize', null, result.json, result.status);
        return;
      }
      appFailure = failure ?? { kind: 'refused', message: 'no valid initialize answer' };
      log(appFailureMessage(appFailure, found.port));
    }
    const refused: ProxyFailure | null = refusal !== null ? { kind: 'not-allowed', message: refusal }
      : appFailure.kind === 'timeout' ? appFailure
      : withoutApp(choice, found, appFailure);
    let message: string;
    if (refused !== null) {
      message = appFailureMessage(refused, found?.port ?? null);
    } else {
      const started = await connectHeadless(id);
      if ('json' in started) {
        await enter('headless');
        await forwardReply(id, 'initialize', null, started.json, 200);
        return;
      }
      message = offlineMessage(started.failure, appFailure, found?.port ?? null);
    }
    log(`not connected: ${message}`);
    await reply(id, {
      protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : FALLBACK_PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'open-planner-studio', version: opts.version },
      instructions: `Open Planner Studio is not available yet. ${message} `
        + `When the user has fixed this, call ${STATUS_TOOL_NAME}; the planner_ tools then appear.`,
    });
  }

  async function viaApp(id: Id, method: string, call: Call | null, mutates: boolean, message: Json): Promise<'done' | 'retry'> {
    queuedIds.delete(id);
    let result = await postApp(message, true);
    if (result.type === 'session-lost') {
      queuedIds.add(id);
      const failure = await connectApp();
      if (cancelledIds.has(id)) return 'done';
      if (failure) {
        if (failure.kind === 'timeout') await answerOffline(id, method, failure);
        else if (mutates) await toolError(id, SESSION_RESET_MESSAGE);
        else return 'retry';
        return 'done';
      }
      if (mutates) {
        await toolError(id, SESSION_RESET_MESSAGE);
        return 'done';
      }
      queuedIds.delete(id);
      result = await postApp(message, true);
      if (result.type === 'session-lost') {
        await answerOffline(id, method, { kind: 'refused', message: 'the new session was refused right away; try again' });
        return 'done';
      }
    }
    if (result.type === 'fail') {
      if (result.failure.kind === 'timeout') {
        await answerOffline(id, method, result.failure);
        return 'done';
      }
      appConnected = false;
      if (result.failure.kind !== 'token') resumeSession = sessionId;
      if (mutates && ((result.failure.kind === 'unreachable' && result.failure.maybeDelivered) || result.failure.kind === 'http')) {
        log(`${appFailureMessage(result.failure, app?.port ?? null)} The change may have been carried out; not sending it again.`);
        await toolError(id, UNKNOWN_OUTCOME_MESSAGE);
        return 'done';
      }
      log(`${appFailureMessage(result.failure, app?.port ?? null)} Choosing again.`);
      return 'retry';
    }
    await forwardReply(id, method, call, result.json, result.status);
    await markOnline();
    return 'done';
  }

  async function viaHeadless(id: Id, method: string, call: Call | null, message: Json): Promise<void> {
    if (uncertainChange) {
      await resolveUncertain();
      if (cancelledIds.has(id)) return;
      if (uncertainChange && call !== null && changing(call.commands).length > 0) {
        await toolError(id, HEADLESS_BUSY_MESSAGE);
        return;
      }
    }
    queuedIds.delete(id);
    const result = await (channel as HeadlessChannel).request(message, timeoutMs);
    if (result.type === 'exited') {
      headlessReady = false;
      blocked = headlessLostMessage(root, result.detail);
      log(`the planner without the app ended unexpectedly: ${result.detail}`);
      if (method === 'tools/call') await toolError(id, blocked);
      else await replyError(id, blocked);
      return;
    }
    if (result.type === 'timeout') {
      if (call !== null && changesDocument(call.commands)) {
        uncertainChange = true;
        log(`no answer in time to ${call.commands.join(', ')}; the planner without the app counts as having changes that are not written`);
      }
      const text = `The planner without the app did not answer within ${Math.round(timeoutMs / 1000)} seconds. `
        + 'It is not known whether the request was carried out. Read the plan again before you retry a change.';
      if (method === 'tools/call') await toolError(id, text);
      else await replyError(id, text);
      return;
    }
    if (result.type === 'none') {
      await replyError(id, 'The planner without the app gave no answer.', -32603);
      return;
    }
    await forwardReply(id, method, call, result.json, 200);
    await markOnline();
  }

  async function handleRequest(id: Id, method: string, message: Json): Promise<void> {
    if (method === 'initialize') {
      await handleInitialize(id, isObject(message.params) ? message.params : {});
      return;
    }
    const params = isObject(message.params) ? message.params : {};
    const call = method === 'tools/call' && typeof params.name === 'string' ? callOf(params.name, params.arguments) : null;
    if (call?.tool === STATUS_TOOL_NAME) {
      await handleStatusTool(id);
      return;
    }
    const changes = call === null ? [] : changing(call.commands);
    const mutates = changes.some((command) => command !== DOCUMENT_CHOICE);
    const refuses = () => mutates && blocked !== null && !DOCUMENT_RECOVERY.has(changes[0]);
    if (refuses()) {
      await refuseBlocked(id);
      return;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const selected = await selectBackend(method === 'tools/call');
      if (cancelledIds.has(id)) return;
      if (typeof selected !== 'string') {
        await answerOffline(id, method, selected);
        return;
      }
      if (refuses()) {
        await refuseBlocked(id);
        return;
      }
      if (selected === 'headless') {
        await viaHeadless(id, method, call, message);
        return;
      }
      if (await viaApp(id, method, call, mutates, message) === 'done') return;
    }
    await answerOffline(id, method, { kind: 'refused', message: 'the connection changed twice during this request; try again' });
  }

  async function handleNotification(message: Json): Promise<void> {
    if (message.method === 'notifications/cancelled' && isObject(message.params) && isId(message.params.requestId)
      && cancelledIds.delete(message.params.requestId)) {
      return;
    }
    if (mode === 'headless' && headlessReady && channel !== null) {
      await channel.request(message, timeoutMs);
      return;
    }
    if (mode !== 'app' || !appConnected) return;
    const result = await postApp(message, true);
    if (result.type === 'session-lost') await connectApp();
  }

  async function processMessage(message: JSONRPCMessage): Promise<void> {
    const raw = message as unknown as Json;
    const method = typeof raw.method === 'string' ? raw.method : null;
    if (method !== null && isId(raw.id)) {
      const id = raw.id;
      try {
        if (cancelledIds.has(id)) {
          log(`request ${String(id)} was cancelled before it was sent; dropped`);
          return;
        }
        await handleRequest(id, method, raw);
      } finally {
        queuedIds.delete(id);
      }
    } else if (method !== null) {
      await handleNotification(raw);
    }
  }

  return {
    handle(message) {
      const raw = message as unknown as Json;
      if (raw.method === 'notifications/cancelled' && isObject(raw.params) && isId(raw.params.requestId)
        && queuedIds.has(raw.params.requestId)) {
        cancelledIds.add(raw.params.requestId);
      }
      if (typeof raw.method === 'string' && isId(raw.id)) {
        queuedIds.add(raw.id);
        cancelledIds.delete(raw.id);
      }
      const next = queue.then(() => processMessage(message)).catch(async (error: unknown) => {
        log(`error while handling a message: ${describeError(error)}`);
        if (isId(raw.id) && typeof raw.method === 'string' && !cancelledIds.has(raw.id)) {
          await replyError(raw.id, `Internal error in the Open Planner Studio MCP server: ${describeError(error)}`, -32603)
            .catch(() => {});
        }
      });
      queue = next;
      return next;
    },
    close: closeHeadless,
  };
}
