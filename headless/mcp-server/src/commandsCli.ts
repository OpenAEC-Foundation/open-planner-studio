import { commandInfo, nothingMatches, rankedCommands } from '@/commands/registry';
import { MCP_SERVER_VERSION } from '@/services/mcp/dispatcher';

export const COMMANDS_HELP = `Usage: node server.mjs commands [--search <words>] [--json]

  without options     the name of every command
  --search <words>    the commands that match, best first, with their parameters
  --json              everything, for programs: {"app","name","version","commands"}, with the keywords
`;

interface Param { type?: string; description?: string }

export function commandsOutput(argv: readonly string[]): { text: string; code: number } {
  let search: string | null = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if (arg === '--search' && argv[i + 1] !== undefined) search = argv[++i];
    else if (arg.startsWith('--search=')) search = arg.slice('--search='.length);
    else if (arg === '--help') return { text: COMMANDS_HELP, code: 0 };
    else return { text: `Unexpected argument '${arg}'.\n\n${COMMANDS_HELP}`, code: 2 };
  }
  const found = rankedCommands(search ?? '');
  const none = search !== null && found.length === 0 ? nothingMatches(search, rankedCommands().map((command) => command.id)) : null;
  if (json) {
    const commands = found.map((command) => ({
      ...commandInfo(command),
      ...(command.keywords.length > 0 ? { keywords: command.keywords } : {}),
    }));
    const all = { app: 'planner', name: 'Open Planner Studio', version: MCP_SERVER_VERSION, commands, ...(none ? { groups: none.groups } : {}) };
    return { text: `${JSON.stringify(all, null, 2)}\n`, code: 0 };
  }
  if (none) return { text: `${none.note}\nGroups: ${none.groups.join(', ')}\n`, code: 0 };
  if (search === null) return { text: found.map((command) => `${command.id}\n`).join(''), code: 0 };
  const lines = found.flatMap((command) => {
    const params = command.params as { properties?: Record<string, Param>; required?: string[] };
    return [
      `${command.id}${command.needsApp ? '  (needs the open app)' : ''}`,
      `    ${command.description}`,
      ...Object.entries(params.properties ?? {}).map(([name, schema]) =>
        `    ${name}: ${schema.type ?? 'value'}${params.required?.includes(name) ? ', required' : ''}  ${schema.description ?? ''}`.trimEnd()),
    ];
  });
  return { text: lines.map((line) => `${line}\n`).join(''), code: 0 };
}
