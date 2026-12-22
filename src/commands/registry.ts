import type { Command, CommandInfo } from './command';
import { unsupportedKeywords } from './check';
import { readCommands } from './reads';
import { xerProvenanceCommands } from './xerProvenance';
import { taskCommands } from './tasks';
import { dependencyCommands } from './dependencies';
import { externalLinkCommands } from './externalLinks';
import { calendarAndProjectCommands } from './calendarsAndProject';
import { resourceCommands } from './resources';
import { baselineCommands } from './baselines';
import { documentCommands } from './documents';
import { fileCommands } from './files';
import { guideCommands } from './guide';
import { editCommands } from './edit';
import { viewCommands } from './view';

const COMMAND_ID = /^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/;

function register(lists: readonly Command[][]): ReadonlyMap<string, Command> {
  const byId = new Map<string, Command>();
  for (const list of lists) {
    for (const command of list) {
      if (!COMMAND_ID.test(command.id)) throw new Error(`Command id '${command.id}' is not group.name`);
      if (byId.has(command.id)) throw new Error(`Command '${command.id}' is registered twice`);
      if (command.description.trim() === '') throw new Error(`Command '${command.id}' has no description`);
      const params = command.params as { type?: unknown; additionalProperties?: unknown };
      if (params.type !== 'object' || params.additionalProperties !== false) {
        throw new Error(`Command '${command.id}' must list every parameter it takes (additionalProperties: false)`);
      }
      const unchecked = unsupportedKeywords(command.params);
      if (unchecked.length > 0) throw new Error(`Command '${command.id}' uses schema keywords checkParams does not check: ${unchecked.join(', ')}`);
      byId.set(command.id, command);
    }
  }
  return byId;
}

const COMMANDS = register([
  documentCommands,
  fileCommands,
  readCommands,
  taskCommands,
  dependencyCommands,
  externalLinkCommands,
  calendarAndProjectCommands,
  resourceCommands,
  baselineCommands,
  xerProvenanceCommands,
  guideCommands,
  editCommands,
  viewCommands,
]);

export function allCommands(): Command[] {
  return [...COMMANDS.values()];
}

export function getCommand(id: string): Command | undefined {
  return COMMANDS.get(id);
}

export function commandInfo(command: Command): CommandInfo {
  return {
    id: command.id,
    description: command.description,
    params: command.params,
    needsApp: command.needsApp === true,
    changes: command.policy !== 'read' && command.policy !== 'look',
  };
}

export function listCommands(search = ''): CommandInfo[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return allCommands()
    .filter((command) => {
      const text = `${command.id} ${command.description}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .map(commandInfo);
}

const MAX_SUGGESTIONS = 12;

function similarIds(id: string): string[] {
  const ids = [...COMMANDS.keys()];
  const [group = '', name = ''] = id.toLowerCase().split('.');
  const groups = new Set([group, group.replace(/s$/, ''), `${group}s`]);
  const sameGroup = ids.filter((known) => groups.has(known.split('.')[0].toLowerCase()));
  if (sameGroup.length > 0) return sameGroup;
  const sameName = ids.filter((known) => known.split('.')[1].toLowerCase() === name);
  if (sameName.length > 0) return sameName;
  const words = id.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && word !== 'planner');
  return ids.filter((known) => words.some((word) => known.toLowerCase().includes(word.replace(/s$/, ''))));
}

export function unknownCommandMessage(id: string): string {
  const near = similarIds(id).slice(0, MAX_SUGGESTIONS);
  return near.length === 0
    ? `Unknown command ${id}. The list of commands has them all.`
    : `Unknown command ${id}. There are: ${near.join(', ')}.`;
}
