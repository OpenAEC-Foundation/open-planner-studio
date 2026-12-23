import type { Command, CommandInfo } from './command';
import { openObjects, unsupportedKeywords } from './check';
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
import { dialogCommands } from './dialogs';
import { selectionCommands } from './selection';
import { appCommands } from './app';
import { layoutCommands } from './layouts';
import { reportCommands } from './report';
import { COMMAND_IDS } from './ids';

const COMMAND_ID = /^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/;

function register(lists: readonly Command[][]): ReadonlyMap<string, Command> {
  const byId = new Map<string, Command>();
  for (const list of lists) {
    for (const command of list) {
      if (!COMMAND_ID.test(command.id)) throw new Error(`Command id '${command.id}' is not group.name`);
      if (byId.has(command.id)) throw new Error(`Command '${command.id}' is registered twice`);
      if (command.description.trim() === '') throw new Error(`Command '${command.id}' has no description`);
      const open = openObjects(command.params);
      if ((command.params as { type?: unknown }).type !== 'object' || open.length > 0) {
        throw new Error(`Command '${command.id}' must list every parameter it takes (additionalProperties: false): ${open.join(', ')}`);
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
  dialogCommands,
  selectionCommands,
  appCommands,
  layoutCommands,
  reportCommands,
]);

const unregistered = COMMAND_IDS.filter((id) => !COMMANDS.has(id));
if (unregistered.length > 0) throw new Error(`Commands named but not registered: ${unregistered.join(', ')}`);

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
    changes: command.policy !== 'none' && command.policy !== 'read' && command.policy !== 'look',
  };
}

export function assistantCommands(): Command[] {
  return allCommands().filter((command) => !command.onlyPerson);
}

export function listCommands(search = ''): CommandInfo[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const inId = (command: Command) => words.filter((word) => command.id.toLowerCase().includes(word)).length;
  return assistantCommands()
    .filter((command) => {
      const text = `${command.id} ${command.description}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .map((command) => ({ command, score: inId(command) }))
    .sort((a, b) => b.score - a.score)
    .map(({ command }) => commandInfo(command));
}

const MAX_SUGGESTIONS = 12;

function similarIds(id: string): string[] {
  const ids = assistantCommands().map((command) => command.id);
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
