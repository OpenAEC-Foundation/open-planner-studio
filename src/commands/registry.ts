import { rank } from './rank';
import type { Command, CommandInfo } from './command';
import { openObjects, unsupportedKeywords } from './check';
import { readCommands } from './reads';
import { xerProvenanceCommands } from './xerProvenance';
import { taskCommands } from './tasks';
import { dependencyCommands } from './dependencies';
import { externalLinkCommands } from './externalLinks';
import { externalLinkEditCommands } from './externalLinkEdit';
import { calendarAndProjectCommands } from './calendarsAndProject';
import { resourceCommands } from './resources';
import { libraryCommands } from './library';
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
import { pictureCommands } from './picture';
import { columnCommands } from './columns';
import { structureCommands } from './structure';
import { taskTypeCommands } from './taskTypes';
import { progressImportCommands } from './progressImport';
import { weeklyImportCommands } from './weeklyImport';
import { siteCommands } from './site';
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
  externalLinkEditCommands,
  calendarAndProjectCommands,
  resourceCommands,
  libraryCommands,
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
  pictureCommands,
  columnCommands,
  structureCommands,
  taskTypeCommands,
  progressImportCommands,
  weeklyImportCommands,
  siteCommands,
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

export function rankedCommands(search = ''): Command[] {
  const commands = assistantCommands();
  const asked = search.trim().toLowerCase();
  if (asked === '') return commands;
  const named = commands.find((command) => command.id.toLowerCase() === asked);
  if (named) return [named];
  const joined = asked.replace(/[^\p{L}\p{N}]+/gu, '');
  const isName = (command: Command) => command.id.split('.')[1].toLowerCase() === joined;
  const ranked = rank(commands, search).map((i) => commands[i]);
  return [...ranked.filter(isName), ...ranked.filter((command) => !isName(command))];
}

export function nothingMatches(search: string, ids: readonly string[]): { groups: string[]; note: string } {
  return {
    groups: [...new Set(ids.map((id) => id.split('.')[0]))].sort(),
    note: `Nothing matches "${search.trim()}". Search again with other words, or with the name of a group.`,
  };
}

export function listCommands(search = ''): CommandInfo[] {
  return rankedCommands(search).map(commandInfo);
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
