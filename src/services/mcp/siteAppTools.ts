import { AGENT_GUIDE_URL, publicAssetUrl, skillAssetPath } from '@/commands/guide';
import type { CommandContext, CommandInfo } from '@/commands/command';
import type { CommandsRan, RanCommand } from '@/commands/runCommands';
import { createRequestHandler, type McpResponseEvent } from './requestHandler';
import { COMMAND_TOOLS, LIST_TOOL, RUN_TOOL, type McpTool } from './commandTools';

export const SITE_APP_UNAVAILABLE_COMMANDS: ReadonlySet<string> = new Set(['file.export', 'file.open', 'file.save', 'file.saveAs']);

export const SITE_APP_MAX_RESPONSE_CHARS = 30_000;

export interface SiteAppTools {
  tools(): Promise<string[]>;
  definitions(): Promise<McpTool[]>;
  run(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

interface SiteAppToolsDeps {
  commands(): CommandInfo[];
  buildContext(): CommandContext;
  handleMessage(rawBody: string, ctx: CommandContext): Promise<string>;
}

class SiteAppToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SiteAppToolError';
    this.code = code;
  }
}

export function siteAppToolsJson(): string {
  return `${JSON.stringify(COMMAND_TOOLS, null, 1)}\n`;
}

interface PlannedCall { command: string; params: unknown }

function plannedCalls(name: string, args: unknown): PlannedCall[] {
  if (name !== RUN_TOOL) return [];
  return listIn(args, 'commands').flatMap((call) =>
    isRecord(call) && typeof call.command === 'string' ? [{ command: call.command, params: call.params }] : [],
  );
}

function unavailableCommand(calls: readonly PlannedCall[]): string | null {
  return calls.find((call) => SITE_APP_UNAVAILABLE_COMMANDS.has(call.command))?.command ?? null;
}

const sizeOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

function pagedFilters(info: CommandInfo | undefined): string[] | null {
  const properties = (info?.params as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  const keys = Object.keys(properties);
  return keys.includes('limit') && keys.includes('offset') ? keys : null;
}

function narrowHint(name: string, info: CommandInfo | undefined): string {
  const filters = pagedFilters(info);
  if (filters !== null) {
    const other = filters.filter((key) => key !== 'limit' && key !== 'offset');
    const narrow = other.length > 0 ? `, or narrow it with ${other.map((key) => `\`${key}\``).join(', ')}` : '';
    return `Ask for a smaller page with \`limit\` and \`offset\`${narrow}.`;
  }
  if (name === 'guide.get') {
    return (
      'Ask for one part: `part: "guide"` (for building) or `part: "progress-update"` (progress). ' +
      `If the requested part alone is too large, read the building guide at ${AGENT_GUIDE_URL} ` +
      `or the progress rules at ${publicAssetUrl(skillAssetPath('progress-update'))}.`
    );
  }
  if (name === 'resource.histogram') {
    return 'Ask for less detail: one resource at a time in `resourceIds`, a shorter window with `van`/`tot`, or a coarser `bucket` ("maand").';
  }
  if (name === 'document.inspect') {
    return 'Read the tasks page by page with task.list (`limit` and `offset`), and one task in full with task.get.';
  }
  return 'Ask for a smaller part: the tasks page by page with task.list (`limit` and `offset`), or one task with task.get.';
}

function tooLarge(name: string, chars: number, info: CommandInfo | undefined): SiteAppToolError {
  return new SiteAppToolError(
    'te_groot',
    `${name} answered with ${chars} characters (limit ${SITE_APP_MAX_RESPONSE_CHARS}). ${narrowHint(name, info)}`,
  );
}

export const SITE_APP_REAL_ID_JSON_CHARS = 29;

export const SITE_APP_REPORT_BASE_CHARS = 4_000;

export const SITE_APP_REPORT_STEP_CHARS = 220;

const SITE_APP_STEP_EXTRA_CHARS: Readonly<Record<string, number>> = { 'resource.level': 250 };

export const siteAppStepReserve = (command: string) => SITE_APP_REPORT_STEP_CHARS + command.length + (SITE_APP_STEP_EXTRA_CHARS[command] ?? 0);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const listIn = (value: unknown, key: string): unknown[] =>
  isRecord(value) && Array.isArray(value[key]) ? (value[key] as unknown[]) : [];
const stringIn = (item: unknown, key: string): string[] =>
  isRecord(item) && typeof item[key] === 'string' ? [item[key] as string] : [];

interface IdLinkCommand {
  labels(args: unknown): string[];
  field: 'created' | 'calendars';
  linkOf?(entry: unknown): unknown;
  perLink: number;
}

export const SITE_APP_ID_LINK_COMMANDS: Readonly<Record<string, IdLinkCommand>> = {
  'task.add': {
    labels: (args) => listIn(args, 'tasks').flatMap((task) => stringIn(task, 'tempId')),
    field: 'created',
    perLink: 2,
  },
  'resource.edit': {
    labels: (args) =>
      listIn(args, 'actions').filter((a) => isRecord(a) && a.action === 'create').flatMap((a) => stringIn(a, 'tempId')),
    field: 'created',
    perLink: 2,
  },
  'calendar.update': {
    labels: (args) =>
      listIn(args, 'calendars').filter((c) => isRecord(c) && c.create === true).flatMap((c) => stringIn(c, 'id')),
    field: 'calendars',
    linkOf: (row) =>
      isRecord(row) && row.created === true && typeof row.requestedId === 'string'
        ? { requestedId: row.requestedId, id: row.id }
        : undefined,
    perLink: 23,
  },
};

function linksTooLarge(calls: readonly PlannedCall[]): SiteAppToolError | null {
  const reserve = SITE_APP_REPORT_BASE_CHARS + calls.reduce((sum, c) => sum + siteAppStepReserve(c.command), 0);
  let links = 0;
  let bound = 0;
  for (const call of calls) {
    const linking = SITE_APP_ID_LINK_COMMANDS[call.command];
    if (!linking) continue;
    for (const label of linking.labels(call.params)) {
      links += 1;
      bound += JSON.stringify(label).length + SITE_APP_REAL_ID_JSON_CHARS + linking.perLink;
    }
  }
  const budget = SITE_APP_MAX_RESPONSE_CHARS - reserve;
  if (links === 0 || bound <= budget) return null;
  const max = Math.max(0, Math.floor(budget / (bound / links)));
  return new SiteAppToolError(
    'te_groot',
    `${RUN_TOOL} would create ${links} items with a label (tempId, or id with create: true); their label → id links ` +
      `alone could exceed the answer limit of ${SITE_APP_MAX_RESPONSE_CHARS} characters. Nothing was changed. Send ` +
      `at most ${max} new items with these labels per call (shorter labels allow more), in several calls.`,
  );
}


export const SITE_APP_MAX_ERROR_CHARS = SITE_APP_MAX_RESPONSE_CHARS - 1_000;

function summariseChains(text: string): string {
  return text.replace(/[^\s→;,()]+(?: → [^\s→;,()]+){11,}/g, (chain) => {
    const parts = chain.split(' → ');
    return `${parts.slice(0, 5).join(' → ')} → … ${parts.length - 8} more … → ${parts.slice(-3).join(' → ')} (${parts.length} items in total)`;
  });
}

function boundedFailure(code: string, error: string): SiteAppToolError {
  const max = SITE_APP_MAX_ERROR_CHARS - code.length - 2;
  if (error.length <= max) return new SiteAppToolError(code, error);
  let text = summariseChains(error);
  if (text.length > max) {
    const head = 2_000;
    const tail = max - head - 80;
    text = `${text.slice(0, head)} … (${text.length - head - tail} characters left out) … ${text.slice(-tail)}`;
  }
  return new SiteAppToolError(code, text);
}

function linksFrom(command: string, data: unknown): Record<string, unknown> | undefined {
  const links = SITE_APP_ID_LINK_COMMANDS[command];
  if (!links || !isRecord(data)) return undefined;
  const value = data[links.field];
  if (links.linkOf) {
    const pairs = Array.isArray(value) ? value.map((row) => links.linkOf!(row)).filter((pair) => pair !== undefined) : [];
    return pairs.length > 0 ? { [links.field]: pairs } : undefined;
  }
  return isRecord(value) ? { [links.field]: value } : undefined;
}

function isReadCall(info: CommandInfo | undefined, params: unknown): boolean {
  if (!info) return false;
  if (!info.changes) return true;
  const properties = (info.params as { properties?: Record<string, unknown> }).properties ?? {};
  return 'dryRun' in properties && isRecord(params) && params.dryRun === true;
}

interface Collection {
  path: string;
  holder: Record<string, unknown> | unknown[];
  key: string | number;
  value: unknown[] | Record<string, unknown>;
  size: number;
}

const isIdMap = (value: Record<string, unknown>) => {
  const keys = Object.keys(value);
  return keys.length >= 5 && keys.every((key) => /\d/.test(key));
};

function collections(node: unknown, path: string, holder: Record<string, unknown> | unknown[] | null, key: string | number, out: Collection[]): void {
  if (Array.isArray(node)) {
    if (holder && path !== 'results') out.push({ path, holder, key, value: node, size: sizeOf(node) });
    node.forEach((child, i) => collections(child, `${path}[${i}]`, node, i, out));
  } else if (isRecord(node)) {
    if (path.endsWith('.links') || path === 'compacted') return;
    if (holder && isIdMap(node)) out.push({ path, holder, key, value: node, size: sizeOf(node) });
    for (const [k, child] of Object.entries(node)) collections(child, path ? `${path}.${k}` : k, node, k, out);
  }
}

function compactRun(
  calls: readonly PlannedCall[],
  ran: CommandsRan,
  chars: number,
  infoOf: (command: string) => CommandInfo | undefined,
): Record<string, unknown> {
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let readSteps = 0;
  const results = ran.results.map((result: RanCommand, i) => {
    const out = clone(result) as Record<string, unknown>;
    if (!result.ok) return out;
    if (result.data !== undefined && isReadCall(infoOf(result.command), calls[i]?.params)) {
      delete out.data;
      out.readOutputOmitted = true;
      readSteps += 1;
      return out;
    }
    const links = linksFrom(result.command, result.data);
    if (links) {
      out.links = links;
      if (isRecord(out.data) && SITE_APP_ID_LINK_COMMANDS[result.command]?.field === 'created') delete out.data.created;
    }
    return out;
  });
  const answer: Record<string, unknown> = { ...clone(ran), results };
  const shortened: Record<string, { total: number; omitted: number }> = {};
  const compacted = {
    originalChars: chars,
    limit: SITE_APP_MAX_RESPONSE_CHARS,
    note:
      'The full answer was too large, so it was shortened. The label → id links are in `links`' +
      (readSteps > 0 ? '. The output of reading commands was left out (`readOutputOmitted`): run such a command on its own to read it' : '') +
      '. Long lists and maps keep their first entries; `shortened` gives per path the total and how many were left ' +
      'out. Read tasks again with task.list (`limit`, `offset`) or task.get.',
    shortened,
  };
  const whole = () => ({ compacted, ...answer });
  const over = () => sizeOf(whole()) - SITE_APP_MAX_RESPONSE_CHARS;
  const lineFor = (path: string) => (path in shortened ? 0 : path.length + 40);

  let excess = over();
  while (excess > 0) {
    const found: Collection[] = [];
    collections(answer, '', null, '', found);
    const candidates = found.filter((c) => (Array.isArray(c.value) ? c.value.length : Object.keys(c.value).length) > 0);
    if (candidates.length === 0) break;
    const largest = candidates.reduce((a, b) => (b.size > a.size ? b : a));
    const entries: [string | number, unknown][] = Array.isArray(largest.value)
      ? largest.value.map((v, i) => [i, v])
      : Object.entries(largest.value);
    const need = excess + lineFor(largest.path);
    let removed = 0;
    let keep = entries.length;
    while (keep > 0 && removed < need) {
      keep -= 1;
      const [k, v] = entries[keep];
      removed += sizeOf(v) + 1 + (typeof k === 'string' ? JSON.stringify(k).length + 1 : 0);
    }
    const before = shortened[largest.path];
    const total = before ? before.total : entries.length;
    shortened[largest.path] = { total, omitted: total - keep };
    const kept = Array.isArray(largest.value)
      ? largest.value.slice(0, keep)
      : Object.fromEntries(entries.slice(0, keep) as [string, unknown][]);
    (largest.holder as Record<string | number, unknown>)[largest.key] = kept;
    excess = over();
  }

  if (excess > 0) {
    const texts: { holder: Record<string, unknown> | unknown[]; key: string | number; path: string; value: string }[] = [];
    const walk = (node: unknown, path: string) => {
      if (path.endsWith('.links') || path === 'compacted') return;
      const children: [string | number, unknown][] = Array.isArray(node) ? node.map((v, i) => [i, v]) : isRecord(node) ? Object.entries(node) : [];
      for (const [k, v] of children) {
        const childPath = typeof k === 'number' ? `${path}[${k}]` : path ? `${path}.${k}` : k;
        if (typeof v === 'string' && v.length > 200) texts.push({ holder: node as Record<string, unknown>, key: k, path: childPath, value: v });
        else walk(v, childPath);
      }
    };
    walk(answer, '');
    texts.sort((a, b) => b.value.length - a.value.length);
    for (const text of texts) {
      if (excess <= 0) break;
      const cut = Math.min(text.value.length - 200, excess + lineFor(text.path));
      (text.holder as Record<string | number, unknown>)[text.key] = `${text.value.slice(0, text.value.length - cut)}…`;
      shortened[text.path] = { total: text.value.length, omitted: cut };
      excess = over();
    }
  }
  return whole();
}

function createSiteSession(deps: SiteAppToolsDeps): (body: (id: number) => string) => Promise<string> {
  const waiting = new Map<number, (response: McpResponseEvent) => void>();
  const handle = createRequestHandler({
    emit: (_event, payload) => {
      const response = payload as McpResponseEvent;
      const resolve = waiting.get(response.id);
      waiting.delete(response.id);
      resolve?.(response);
    },
    buildContext: () => deps.buildContext(),
    handleMessage: (rawBody, ctx) => deps.handleMessage(rawBody, ctx),
  });
  let nextId = 0;
  const send = (body: (id: number) => string, sessionId: string | null): Promise<McpResponseEvent> => {
    nextId += 1;
    const id = nextId;
    return new Promise<McpResponseEvent>((resolve, reject) => {
      waiting.set(id, resolve);
      handle({ id, body: body(id), sessionId }).catch((error: unknown) => {
        waiting.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  };
  let session: Promise<string> | null = null;
  const open = (): Promise<string> => {
    session ??= send(
      (id) => JSON.stringify({
        jsonrpc: '2.0', id, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'openaec-site', version: '1' } },
      }),
      null,
    ).then((response) => {
      if (!response.sessionId) throw new SiteAppToolError('JSONRPC_SESSION', 'could not open an MCP session');
      return response.sessionId;
    });
    session.catch(() => { session = null; });
    return session;
  };
  return async (body) => (await send(body, await open())).body;
}

function createdLinks(ran: CommandsRan): Record<string, unknown>[] {
  return ran.results.flatMap((result) => {
    const links = result.ok ? linksFrom(result.command, result.data) : undefined;
    return links ? [{ command: result.command, ...links }] : [];
  });
}

function listAnswer(answer: Record<string, unknown>): Record<string, unknown> {
  const commands = (Array.isArray(answer.commands) ? answer.commands as CommandInfo[] : [])
    .filter((info) => !SITE_APP_UNAVAILABLE_COMMANDS.has(info.id));
  const full = { ...answer, commands };
  if (sizeOf(full) <= SITE_APP_MAX_RESPONSE_CHARS) return full;
  const short = {
    ...answer,
    commands: commands.map(({ params: _params, ...rest }) => rest),
    note: 'The full list is too large here, so the commands are shown without their parameters. Ask again with ' +
      '`search` (for example the command id) to see the parameters.',
  };
  if (sizeOf(short) <= SITE_APP_MAX_RESPONSE_CHARS) return short;
  throw new SiteAppToolError('te_groot', `${LIST_TOOL} found ${commands.length} commands, too many to show here. Narrow it with \`search\`.`);
}

function createSiteAppTools(loadDeps: () => Promise<SiteAppToolsDeps>): SiteAppTools {
  let call: Promise<(body: (id: number) => string) => Promise<string>> | null = null;
  const session = () => (call ??= loadDeps().then(createSiteSession));
  return {
    async tools() {
      return COMMAND_TOOLS.map((tool) => tool.name);
    },
    async definitions() {
      return [...COMMAND_TOOLS];
    },
    async run(name, args = {}) {
      const calls = plannedCalls(name, args);
      const blocked = unavailableCommand(calls);
      if (blocked !== null) {
        throw new SiteAppToolError('niet_in_browser', `${blocked} — the user opens and saves files through the site`);
      }
      const tooMany = linksTooLarge(calls);
      if (tooMany !== null) throw tooMany;
      const raw = await (await session())((id) =>
        JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      );
      const response = JSON.parse(raw) as {
        result?: { structuredContent?: Record<string, unknown> & { ok?: boolean; code?: string; error?: string } };
        error?: { code?: number; message?: string };
      };
      if (response.error) {
        throw boundedFailure(`JSONRPC_${response.error.code ?? 'ERROR'}`, response.error.message ?? 'MCP error');
      }
      const answer = response.result?.structuredContent;
      if (!answer) throw new SiteAppToolError('JSONRPC_ERROR', 'MCP response without a result');
      if (answer.ok !== true && name !== RUN_TOOL) throw boundedFailure(answer.code ?? 'ERROR', answer.error ?? '');
      if (name !== RUN_TOOL) return listAnswer(answer);
      const ran = answer as unknown as CommandsRan;
      if (!ran.ok) {
        const links = createdLinks(ran);
        throw boundedFailure(ran.code ?? 'ERROR', `${ran.error ?? ''}${links.length > 0 ? `\nCreated before the failure: ${JSON.stringify(links)}` : ''}`);
      }
      const chars = sizeOf(ran);
      if (chars <= SITE_APP_MAX_RESPONSE_CHARS) return ran;
      const commands = (await loadDeps()).commands();
      const infoOf = (command: string) => commands.find((info) => info.id === command);
      if (calls.length === 1 && isReadCall(infoOf(calls[0].command), calls[0].params)) {
        throw tooLarge(calls[0].command, chars, infoOf(calls[0].command));
      }
      return compactRun(calls, ran, chars, infoOf);
    },
  };
}

export function installSiteAppTools(target: { __OPDS_APP__?: SiteAppTools } = window as never): void {
  let deps: Promise<SiteAppToolsDeps> | null = null;
  const loadDeps = () => {
    deps ??= (async (): Promise<SiteAppToolsDeps> => {
      const [{ handleMcpMessage }, { buildMcpContext }, { listCommands }] = await Promise.all([
        import('./dispatcher'),
        import('./server'),
        import('@/commands/registry'),
      ]);
      return { commands: () => listCommands(), buildContext: () => buildMcpContext(), handleMessage: handleMcpMessage };
    })();
    return deps;
  };
  target.__OPDS_APP__ = createSiteAppTools(loadDeps);
}
