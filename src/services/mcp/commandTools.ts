import type { CommandContext, CommandInfo } from '@/commands/command';
import { checkParams } from '@/commands/check';
import { listCommands } from '@/commands/registry';
import { MAX_COMMANDS_PER_RUN, runCommands, type CommandCall } from '@/commands/runCommands';

export const SEARCH_TOOL = 'planner_command_search';
export const RUN_TOOL = 'planner_command_run';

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
      'ones that only read or show. With `search` you get the ' +
      'commands whose id or description holds every word: what each does, its parameters (JSON Schema), whether it ' +
      'needs the open app (`needsApp`) and whether it changes something (`changes`). When they are too many to show ' +
      'like that, you get only their ids: search narrower, for example with a command id. Run them with ' + RUN_TOOL + '.',
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string', description: 'Words that must all appear, e.g. "baseline" or "task.update".' } },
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
    const { search = '' } = (args ?? {}) as { search?: string };
    return { isError: false, structured: { ok: true, connectionMode: ctx.connectionMode, ...listAnswer(search) } };
  }
  const ran = await runCommands((args as { commands: CommandCall[] }).commands, ctx);
  return { isError: !ran.ok, structured: { ...ran } };
}

export const MAX_DETAIL_CHARS = 12_000;

function namesOnly(commands: readonly CommandInfo[], note: string): Record<string, unknown> {
  return {
    names: commands.map((command) => command.id),
    changesNothing: commands.filter((command) => !command.changes).map((command) => command.id),
    note,
  };
}

function listAnswer(search: string): Record<string, unknown> {
  const commands = listCommands(search);
  if (search.trim() === '') {
    return namesOnly(commands, `Only the command ids; \`changesNothing\` are the ones that only read or show. Call ${SEARCH_TOOL} ` +
      'with `search` to see what a command does and its parameters, for example a command id or a word such as "baseline".');
  }
  if (JSON.stringify(commands).length <= MAX_DETAIL_CHARS) return { commands };
  return namesOnly(commands, `${commands.length} commands match, too many to show with their parameters. Search narrower, for example with a command id.`);
}

export function unknownToolMessage(name: unknown): string {
  return `Unknown tool: ${String(name)}. Open Planner Studio has two tools: ${SEARCH_TOOL} and ${RUN_TOOL}.`;
}
