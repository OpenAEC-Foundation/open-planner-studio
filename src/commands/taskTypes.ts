import type { CustomTaskType } from '@/types/taskType';
import {
  addPersonalTaskType, getPersonalTaskTypes, removePersonalTaskType, renamePersonalTaskType, type PersonalTaskTypeRefusal,
} from '@/services/taskTypes/personalTaskTypes';
import { customTaskTypeInUse } from '@/services/taskTypes/customTaskTypeRules';
import type { Command, CommandContext, CommandResult } from './command';
import { commandError, runRead } from './runtime';
import { done, NO_PARAMS } from './helpers';

const TYPE_ID = { type: 'string', minLength: 1 } as const;
const TYPE_NAME = { type: 'string', pattern: '\\S' } as const;

function refused(ctx: CommandContext, outcome: PersonalTaskTypeRefusal, id?: string): CommandResult {
  switch (outcome.status) {
    case 'empty': return commandError(ctx, 'VALIDATION', 'give a name that is not empty');
    case 'missing': return commandError(ctx, 'NOT_FOUND', `the user's own work categories have no '${id}' (see taskType.list)`);
    case 'nameTaken': return {
      ...commandError(ctx, 'VALIDATION', `the user's own work category '${outcome.taken.id}' is already called '${outcome.taken.name}'`),
      data: { refusals: [{ refusal: 'nameTaken', notices: [{ severity: 'info', messageKey: 'notifications.taskTypeNameTaken', params: { takenName: outcome.taken.name } }] }] },
    };
    case 'idTaken': return commandError(ctx, 'VALIDATION', `the user's own work category '${outcome.taken.id}' is called '${outcome.taken.name}'`);
  }
}

type ProjectFollow = { usedInProjectAs?: string; projectKeptName?: string; projectNameTakenBy?: string };

function followInProject(ctx: CommandContext, type: CustomTaskType): ProjectFollow {
  const s = ctx.app.store.getState();
  const inProject = s.customTaskTypes.find(candidate => candidate.id === type.id);
  if (!inProject || inProject.name === type.name) return {};
  if (customTaskTypeInUse(s.tasks, type.id)) return { usedInProjectAs: inProject.name };
  const outcome = s.renameUnusedProjectTaskType(s.activeDocumentId, type.id, type.name);
  return outcome.status === 'nameTaken' ? { projectKeptName: inProject.name, projectNameTakenBy: outcome.takenName } : {};
}

export const taskTypeCommands: Command[] = [
  {
    id: 'taskType.list',
    keywords: ['work category', 'category', 'my categories', 'own types', 'type names'],
    description:
      'The user\'s own work categories (`personal`, kept in the app for every project) and those of the open project ' +
      '(`project`, `inUse` when a task has it). Give a task one with task.update `customTaskType`.',
    policy: 'read',
    needsApp: true,
    params: NO_PARAMS,
    run: (_params, ctx) => runRead(ctx, (s) => ({
      personal: getPersonalTaskTypes(),
      project: s.customTaskTypes.map(type => ({ ...type, inUse: customTaskTypeInUse(s.tasks, type.id) })),
    })),
  },
  {
    id: 'taskType.add',
    keywords: ['work category', 'category', 'new category', 'my categories', 'add to mine'],
    description:
      'Add a work category to the user\'s own ones, kept in the app for every project. With `id` (and `color`) it ' +
      'keeps a project category\'s id. A name the user already has gives that category back (`added: false`).',
    policy: 'write',
    needsApp: true,
    params: {
      type: 'object',
      properties: { name: TYPE_NAME, id: TYPE_ID, color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' } },
      required: ['name'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const { name, id, color } = params as { name: string; id?: string; color?: string };
      const outcome = addPersonalTaskType(name, id, color, ctx.app.store.getState().customTaskTypes);
      if (!('type' in outcome)) return refused(ctx, outcome, id);
      return done(ctx, { type: outcome.type, added: outcome.status === 'added' });
    },
  },
  {
    id: 'taskType.rename',
    keywords: ['work category', 'category', 'my categories', 'rename'],
    description:
      'Rename one of the user\'s own work categories. The open project follows when no task there has it, unless another ' +
      'category there has the name (`projectKeptName`, `projectNameTakenBy`). When tasks have it, `usedInProjectAs` ' +
      'gives its name there: ask the user, then rename it with project.renameTaskType.',
    policy: 'write',
    needsApp: true,
    params: { type: 'object', properties: { id: TYPE_ID, name: TYPE_NAME }, required: ['id', 'name'], additionalProperties: false },
    run: (params, ctx) => {
      const { id, name } = params as { id: string; name: string };
      const outcome = renamePersonalTaskType(id, name);
      if (!('type' in outcome)) return refused(ctx, outcome, id);
      return done(ctx, { type: outcome.type, ...followInProject(ctx, outcome.type) });
    },
  },
  {
    id: 'taskType.remove',
    keywords: ['work category', 'category', 'my categories', 'delete', 'remove'],
    description: 'Remove one of the user\'s own work categories. Projects that have it keep their own copy.',
    policy: 'write',
    needsApp: true,
    params: { type: 'object', properties: { id: TYPE_ID }, required: ['id'], additionalProperties: false },
    run: (params, ctx) => {
      const { id } = params as { id: string };
      if (!removePersonalTaskType(id)) return refused(ctx, { status: 'missing' }, id);
      return done(ctx, { removed: id });
    },
  },
];
