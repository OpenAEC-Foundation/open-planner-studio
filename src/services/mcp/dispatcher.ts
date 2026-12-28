import type { CommandContext } from '@/commands/command';
import { withoutPictures } from './pictures';
import { callCommandTool, COMMAND_TOOLS, SEARCH_TOOL, RUN_TOOL, unknownToolMessage, type ToolAnswer } from './commandTools';

export const MCP_SERVER_NAME = 'open-planner-studio';
export const MCP_SERVER_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

export const MCP_INSTRUCTIONS = [
  'You edit a real construction schedule people rely on.',
  `Everything goes through two tools: ${SEARCH_TOOL} finds the commands (search it to see their parameters), ${RUN_TOOL} runs them.`,
  '- Start with milestones and delivery. Tasks: about a day to two weeks.',
  '- Use relationships (Finish-to-start default): each task needs a predecessor and successor except the first task and final milestone. Constraints only for user-given hard external dates; never negative lag.',
  '- Changes/reads recalculate; several changes in one run recalculate once, after the last, so results before it say `scheduleStale: true`. Check the result with the commands project.get and schedule.criticalPath. With `datesAsRecorded: true` in the envelope, say the dates are as recorded. `scheduleError`: the change is kept but the schedule could not be calculated; fix it first.',
  '- Progress needs the user\'s status date: never invent it; pass their actual dates.',
  '- Files: open and save only in the folders the user chose for you; the command app.folders lists them.',
  '- Report what you assumed (durations, relationships, capacities, calendars, constraints and why) and omitted.',
  'Before building or restructuring, run the command guide.get.',
].join('\n');

const KNOWN_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

type JsonRpcId = string | number | null;

function resultMsg(id: JsonRpcId, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function errorMsg(id: JsonRpcId, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

function wrapToolResult(answer: ToolAnswer): object {
  const { rest, pictures } = withoutPictures(answer.structured);
  return {
    content: [
      { type: 'text', text: JSON.stringify(rest) },
      ...pictures.map(({ data, mediaType }) => ({ type: 'image', data, mimeType: mediaType })),
    ],
    structuredContent: rest,
    isError: answer.isError,
  };
}

export async function handleMcpMessage(rawBody: string, ctx: CommandContext): Promise<string> {
  let msg: any;
  try {
    msg = JSON.parse(rawBody);
  } catch {
    return errorMsg(null, -32700, 'Parse error');
  }

  if (Array.isArray(msg)) {
    return errorMsg(null, -32600, 'Batch arrays of JSON-RPC messages are not supported');
  }
  if (msg === null || typeof msg !== 'object') {
    return errorMsg(null, -32600, 'Invalid JSON-RPC message');
  }

  const isNotification = !('id' in msg);
  const id: JsonRpcId = isNotification ? null : msg.id;
  const method: unknown = msg.method;

  if (typeof method !== 'string') {
    return isNotification ? '' : errorMsg(id, -32600, 'Invalid JSON-RPC message: missing method');
  }

  if (isNotification) {
    return '';
  }

  switch (method) {
    case 'initialize': {
      const clientVersion: unknown = msg.params?.protocolVersion;
      const protocolVersion =
        typeof clientVersion === 'string' && KNOWN_PROTOCOL_VERSIONS.has(clientVersion)
          ? clientVersion
          : DEFAULT_PROTOCOL_VERSION;
      return resultMsg(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
        instructions: MCP_INSTRUCTIONS,
      });
    }

    case 'ping':
      return resultMsg(id, {});

    case 'tools/list':
      return resultMsg(id, { tools: COMMAND_TOOLS });

    case 'tools/call': {
      const name: unknown = msg.params?.name;
      let answer: ToolAnswer | null;
      try {
        answer = typeof name === 'string' ? await callCommandTool(name, msg.params?.arguments, ctx) : null;
      } catch (e) {
        if (import.meta.env.DEV) console.error(`[mcp] '${String(name)}' gooide:`, e);
        return errorMsg(id, -32603, `Internal error while running tool ${String(name)}`);
      }
      if (!answer) return errorMsg(id, -32602, unknownToolMessage(name));
      return resultMsg(id, wrapToolResult(answer));
    }

    default:
      return errorMsg(id, -32601, `Unknown method: ${method}`);
  }
}
