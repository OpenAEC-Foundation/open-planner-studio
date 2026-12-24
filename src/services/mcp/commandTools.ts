import type { CommandContext, CommandInfo } from '@/commands/command';
import { checkParams } from '@/commands/check';
import { listCommands } from '@/commands/registry';
import { MAX_COMMANDS_PER_RUN, runCommands, type CommandCall } from '@/commands/runCommands';

export const SEARCH_TOOL = 'planner_command_search';
export const RUN_TOOL = 'planner_command_run';
export const DEFAULT_MAX = 20;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: object;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export const COMMAND_TOOLS: readonly McpTool[] = [
  {
    name: SEARCH_TOOL,
    description:
      'Find what Open Planner Studio can do. Without `search` you get only the command ids, and in `changesNothing` the ' +
      'ones that only read or show. With `search` you get the commands that match, best first: what each does, its ' +
      'parameters (JSON Schema), whether it needs the open app (`needsApp`) and whether it changes something (`changes`). ' +
      'Not every word has to match. You get at most `max` of them; when some are left out, `total` says how many matched. ' +
      'When nothing matches, `groups` names the groups of commands. Run them with ' + RUN_TOOL + '.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'What it should do in a few English words, e.g. "add task" or "postpone the project", or a whole command id.' },
        max: { type: 'integer', minimum: 1, description: `With \`search\`: at most this many commands. Default ${DEFAULT_MAX}.` },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: RUN_TOOL,
    description:
      'Run one or more commands from ' + SEARCH_TOOL + ' in order. Each command is carried out whole or not at all; ' +
      'the run stops at the first command that fails, and the ones before it stay done. What one run changes in a document is one undo step: one edit.undo takes it all back. ' +
      'Nothing runs when a command or parameter is unknown. A `tempId` (`tmp-…`) a command creates can be used by ' +
      'the commands after it in the same run. A result repeats `envelope` only when it changed.',
    inputSchema: {
      type: 'object',
      properties: {
        commands: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_COMMANDS_PER_RUN,
          items: {
            type: 'object',
            properties: {
              command: { type: 'string', description: 'A command id, e.g. "project.get".' },
              params: { type: 'object' },
            },
            required: ['command'],
            additionalProperties: false,
          },
        },
      },
      required: ['commands'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];

export interface ToolAnswer {
  isError: boolean;
  structured: { ok: boolean } & Record<string, unknown>;
}

export async function callCommandTool(name: string, args: unknown, ctx: CommandContext): Promise<ToolAnswer | null> {
  const tool = COMMAND_TOOLS.find((t) => t.name === name);
  if (!tool) return null;
  const invalid = checkParams(name, tool.inputSchema, args);
  if (invalid) return { isError: true, structured: { ok: false, code: 'VALIDATION', error: invalid } };
  if (name === SEARCH_TOOL) {
    const { search = '', max = DEFAULT_MAX } = (args ?? {}) as { search?: string; max?: number };
    return { isError: false, structured: { ok: true, connectionMode: ctx.connectionMode, ...searchAnswer(search, max, ctx.unavailable) } };
  }
  const ran = await runCommands((args as { commands: CommandCall[] }).commands, ctx);
  return { isError: !ran.ok, structured: { ...ran } };
}

export const MAX_DETAIL_CHARS = 12_000;

function searchAnswer(search: string, max: number, unavailable?: ReadonlySet<string>): Record<string, unknown> {
  const matched = listCommands(search).filter((command) => !unavailable?.has(command.id));
  if (search.trim() === '') {
    return {
      names: matched.map((command) => command.id),
      changesNothing: matched.filter((command) => !command.changes).map((command) => command.id),
      note: `Only the command ids; \`changesNothing\` are the ones that only read or show. Call ${SEARCH_TOOL} with \`search\` ` +
        'to see what a command does and its parameters, for example a command id or a word such as "baseline".',
    };
  }
  if (matched.length === 0) {
    const groups = [...new Set(listCommands().filter((command) => !unavailable?.has(command.id)).map((command) => command.id.split('.')[0]))].sort();
    return { commands: [], groups, note: `Nothing matches "${search.trim()}". Search again with other words, or with the name of a group.` };
  }
  const commands: CommandInfo[] = [];
  let chars = 0;
  for (const command of matched.slice(0, max)) {
    chars += JSON.stringify(command).length;
    if (commands.length > 0 && chars > MAX_DETAIL_CHARS) break;
    commands.push(command);
  }
  if (commands.length === matched.length) return { commands };
  const more = commands.length < Math.min(max, matched.length) ? 'search narrower' : 'search narrower or raise `max`';
  return { commands, total: matched.length, note: `${commands.length} of ${matched.length} matching commands; ${more} to see the others.` };
}

export function unknownToolMessage(name: unknown): string {
  return `Unknown tool: ${String(name)}. Open Planner Studio has two tools: ${SEARCH_TOOL} and ${RUN_TOOL}.`;
}
