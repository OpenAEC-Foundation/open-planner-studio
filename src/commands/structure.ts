import type { Command, CommandContext } from './command';
import { runEdit, runRead, type ItemRejection, type MutationOutcome } from './runtime';
import { keyReason, labelOf, tempIdReason, type Item } from './helpers';
import type { AppState } from '@/state/appStore';
import type { CustomFieldDef, CustomFieldType, CustomFieldValue } from '@/types/structure';
import type { Task } from '@/types/task';
import { ownValue } from '@/utils/collections';

const FIELD_TYPES: readonly CustomFieldType[] = ['text', 'number', 'integer', 'cost', 'date', 'boolean'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;

export function structureView(s: Pick<AppState, 'activityCodeTypes' | 'customFieldDefs'>) {
  return {
    activityCodes: s.activityCodeTypes.map((type) => ({
      id: type.id,
      name: type.name,
      values: type.values.map((v) => ({ id: v.id, code: v.code, ...(v.description ? { description: v.description } : {}), ...(v.color ? { color: v.color } : {}) })),
    })),
    customFields: s.customFieldDefs.map((def) => ({ id: def.id, name: def.name, type: def.type })),
  };
}

export function taskStructureView(task: Pick<Task, 'activityCodes' | 'customFields'>) {
  const codes = Object.entries(task.activityCodes ?? {}).map(([typeId, valueId]) => ({ typeId, valueId }));
  const fields = Object.entries(task.customFields ?? {}).map(([defId, value]) => ({ defId, value }));
  return { ...(codes.length > 0 ? { codes } : {}), ...(fields.length > 0 ? { fields } : {}) };
}

const ACTION_KEYS: Record<string, readonly string[]> = {
  createCodeType: ['action', 'tempId', 'name'],
  renameCodeType: ['action', 'id', 'name'],
  deleteCodeType: ['action', 'id'],
  createCodeValue: ['action', 'tempId', 'typeId', 'code', 'description', 'color'],
  updateCodeValue: ['action', 'id', 'code', 'description', 'color'],
  moveCodeValue: ['action', 'id', 'direction'],
  deleteCodeValue: ['action', 'id'],
  createField: ['action', 'tempId', 'name', 'type'],
  renameField: ['action', 'id', 'name'],
  deleteField: ['action', 'id'],
};

const nameReason = (name: unknown, what: string): string | null =>
  typeof name === 'string' && name.trim() ? null : `\`${what}\` must not be empty`;

const colorReason = (color: unknown): string | null =>
  color === undefined || (typeof color === 'string' && COLOR.test(color)) ? null : '`color` must be a hex colour like #94A3B8';

function editStructureCore(ctx: CommandContext, actions: Item[]): MutationOutcome {
  const rejections: ItemRejection[] = [];
  const temps = new Map<string, string>();
  const createdIds: string[] = [];
  const resolve = (id: unknown) => (typeof id === 'string' ? temps.get(id) ?? id : '');
  const typeOfValue = (valueId: string) => ctx.app.store.getState().activityCodeTypes.find((t) => t.values.some((v) => v.id === valueId));
  const hasType = (id: string) => ctx.app.store.getState().activityCodeTypes.some((t) => t.id === id);
  const hasField = (id: string) => ctx.app.store.getState().customFieldDefs.some((d) => d.id === id);

  actions.forEach((item, index) => {
    const at = labelOf(item, index);
    const allowed = ACTION_KEYS[String(item.action)];
    const reject = (reason: string) => { rejections.push({ id: at, reason }); };
    if (!allowed) { reject(`unknown \`action\` (${Object.keys(ACTION_KEYS).join(' | ')})`); return; }
    const keys = keyReason(item, allowed) ?? tempIdReason(item, new Set(temps.keys()));
    if (keys) { reject(keys); return; }
    const s = ctx.app.store.getState();
    const id = resolve(item.id);
    const remember = (newId: string) => {
      if (typeof item.tempId === 'string') temps.set(item.tempId, newId);
      createdIds.push(newId);
    };
    switch (item.action) {
      case 'createCodeType': {
        const reason = nameReason(item.name, 'name');
        if (reason) { reject(reason); return; }
        remember(s.addActivityCodeType((item.name as string).trim()));
        return;
      }
      case 'renameCodeType': {
        const reason = (hasType(id) ? null : `unknown activity code '${String(item.id)}'`) ?? nameReason(item.name, 'name');
        if (reason) { reject(reason); return; }
        s.renameActivityCodeType(id, (item.name as string).trim());
        return;
      }
      case 'deleteCodeType': {
        if (!hasType(id)) { reject(`unknown activity code '${String(item.id)}'`); return; }
        s.removeActivityCodeType(id);
        return;
      }
      case 'createCodeValue': {
        const typeId = resolve(item.typeId);
        const reason = (hasType(typeId) ? null : `unknown activity code '${String(item.typeId)}'`)
          ?? nameReason(item.code, 'code') ?? colorReason(item.color);
        if (reason) { reject(reason); return; }
        remember(s.addActivityCodeValue(typeId, {
          code: (item.code as string).trim(),
          ...(typeof item.description === 'string' && item.description ? { description: item.description } : {}),
          ...(typeof item.color === 'string' ? { color: item.color } : {}),
        }));
        return;
      }
      case 'updateCodeValue': {
        const type = typeOfValue(id);
        const reason = (type ? null : `unknown activity code value '${String(item.id)}'`)
          ?? (item.code !== undefined ? nameReason(item.code, 'code') : null) ?? colorReason(item.color)
          ?? (item.code === undefined && item.description === undefined && item.color === undefined ? 'no changes given; pass `code`, `description` or `color`' : null);
        if (reason || !type) { reject(reason ?? ''); return; }
        s.updateActivityCodeValue(type.id, id, {
          ...(typeof item.code === 'string' ? { code: item.code.trim() } : {}),
          ...(typeof item.description === 'string' ? { description: item.description || undefined } : {}),
          ...(typeof item.color === 'string' ? { color: item.color } : {}),
        });
        return;
      }
      case 'moveCodeValue': {
        const type = typeOfValue(id);
        if (!type) { reject(`unknown activity code value '${String(item.id)}'`); return; }
        const index = type.values.findIndex((v) => v.id === id);
        const delta = item.direction === 'up' ? -1 : 1;
        if (index + delta < 0 || index + delta >= type.values.length) { reject(`the value is already ${item.direction === 'up' ? 'first' : 'last'}`); return; }
        s.moveActivityCodeValue(type.id, id, delta);
        return;
      }
      case 'deleteCodeValue': {
        const type = typeOfValue(id);
        if (!type) { reject(`unknown activity code value '${String(item.id)}'`); return; }
        s.removeActivityCodeValue(type.id, id);
        return;
      }
      case 'createField': {
        const reason = nameReason(item.name, 'name');
        if (reason) { reject(reason); return; }
        remember(s.addCustomField((item.name as string).trim(), item.type as CustomFieldType));
        return;
      }
      case 'renameField': {
        const reason = (hasField(id) ? null : `unknown custom field '${String(item.id)}'`) ?? nameReason(item.name, 'name');
        if (reason) { reject(reason); return; }
        s.renameCustomField(id, (item.name as string).trim());
        return;
      }
      case 'deleteField': {
        if (!hasField(id)) { reject(`unknown custom field '${String(item.id)}'`); return; }
        s.removeCustomField(id);
      }
    }
  });
  return {
    data: { created: Object.fromEntries(temps), createdIds, ...structureView(ctx.app.store.getState()) },
    itemRejections: rejections,
  };
}

const listStructure: Command = {
  id: 'structure.list',
  keywords: ['activity codes', 'codes', 'custom fields', 'user fields', 'udf', 'categories'],
  description: 'The activity codes (each with its values) and custom fields of the project, as structure.edit and task.setCodes take them.',
  policy: 'read',
  params: { type: 'object', properties: {}, additionalProperties: false },
  run: (_params, ctx) => runRead(ctx, (s) => structureView(s)),
};

const editStructure: Command = {
  id: 'structure.edit',
  keywords: ['activity code', 'code value', 'custom field', 'user field', 'udf', 'category', 'codes and fields'],
  description:
    'Change the activity codes and custom fields of the project, as Codes & fields does. Actions in order: ' +
    'createCodeType (`name`), renameCodeType (`id`, `name`), deleteCodeType (`id`), createCodeValue (`typeId`, ' +
    '`code`, `description`, `color`), updateCodeValue (`id`, `code`/`description`/`color`), moveCodeValue (`id`, ' +
    '`direction`), deleteCodeValue (`id`), createField (`name`, `type`), renameField (`id`, `name`), deleteField ' +
    '(`id`). A `tempId` of a create can be used as `id` or `typeId` later in the same call. Deleting a code, ' +
    'value or field also clears it on every task and from grouping and sorting. One refused action changes nothing.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: Object.keys(ACTION_KEYS) },
            id: { type: 'string', minLength: 1 },
            tempId: { type: 'string', description: 'create actions only; must start with `tmp-` or `tmp_`.' },
            name: { type: 'string' },
            typeId: { type: 'string', minLength: 1, description: 'createCodeValue: the activity code it belongs to.' },
            code: { type: 'string' },
            description: { type: 'string', description: '"" clears.' },
            color: { type: 'string', pattern: COLOR.source },
            direction: { type: 'string', enum: ['up', 'down'] },
            type: { type: 'string', enum: [...FIELD_TYPES] },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['actions'],
    additionalProperties: false,
  },
  run: (params, ctx) => runEdit(ctx, () => editStructureCore(ctx, (params as { actions: Item[] }).actions)),
};

function fieldValueReason(def: CustomFieldDef, value: unknown): string | null {
  if (value === null) return null;
  switch (def.type) {
    case 'boolean': return value === true ? null : `field '${def.name}' takes true, or null to clear it`;
    case 'text': return typeof value === 'string' && value !== '' ? null : `field '${def.name}' takes text, or null to clear it`;
    case 'date': return typeof value === 'string' && DATE_VALUE.test(value) && !Number.isNaN(Date.parse(value.length === 10 ? `${value}T00:00:00Z` : `${value}Z`))
      ? null : `field '${def.name}' takes a date (YYYY-MM-DD), or null to clear it`;
    case 'integer': return Number.isInteger(value) ? null : `field '${def.name}' takes a whole number, or null to clear it`;
    default: return typeof value === 'number' && Number.isFinite(value) ? null : `field '${def.name}' takes a number, or null to clear it`;
  }
}

interface CodesItem { id: string; codes?: { typeId: string; valueId: string | null }[]; fields?: { defId: string; value: CustomFieldValue | null }[] }

function setCodesCore(ctx: CommandContext, items: CodesItem[]): MutationOutcome {
  const rejections: ItemRejection[] = [];
  const updated: string[] = [];
  for (const item of items) {
    const s = ctx.app.store.getState();
    const task = s.tasks.find((t) => t.id === item.id);
    if (!task) { rejections.push({ id: item.id, reason: `unknown task '${item.id}'` }); continue; }
    if (!item.codes?.length && !item.fields?.length) { rejections.push({ id: item.id, reason: 'no `codes` or `fields` given' }); continue; }
    const reason = (item.codes ?? []).map(({ typeId, valueId }) => {
      const type = s.activityCodeTypes.find((t) => t.id === typeId);
      if (!type) return `unknown activity code '${typeId}'`;
      return valueId === null || type.values.some((v) => v.id === valueId) ? null : `activity code '${type.name}' has no value '${valueId}'`;
    }).find(Boolean) ?? (item.fields ?? []).map(({ defId, value }) => {
      const def = s.customFieldDefs.find((d) => d.id === defId);
      return def ? fieldValueReason(def, value) : `unknown custom field '${defId}'`;
    }).find(Boolean);
    if (reason) { rejections.push({ id: item.id, reason }); continue; }
    for (const { typeId, valueId } of item.codes ?? []) {
      if (ownValue(task.activityCodes, typeId) !== (valueId ?? undefined)) ctx.app.store.getState().setTaskActivityCode(task.id, typeId, valueId);
    }
    for (const { defId, value } of item.fields ?? []) ctx.app.store.getState().setTaskCustomField(task.id, defId, value);
    updated.push(task.id);
  }
  return { data: { updated }, itemRejections: rejections };
}

const setCodes: Command = {
  id: 'task.setCodes',
  keywords: ['activity code', 'code value', 'custom field', 'user field', 'udf', 'category', 'tag'],
  description:
    'Give tasks an activity code value (`codes`, valueId null clears it) or a custom field value (`fields`, ' +
    'value null clears it), as the task dialog does. Codes, values and fields come from structure.list; ' +
    'task.get shows what a task has. A value must fit the field type: text, a number, a whole number, ' +
    'a date (YYYY-MM-DD) or true. One refused item changes nothing.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', minLength: 1 },
            codes: {
              type: 'array',
              items: {
                type: 'object',
                properties: { typeId: { type: 'string', minLength: 1 }, valueId: { type: ['string', 'null'], minLength: 1 } },
                required: ['typeId', 'valueId'],
                additionalProperties: false,
              },
            },
            fields: {
              type: 'array',
              items: {
                type: 'object',
                properties: { defId: { type: 'string', minLength: 1 }, value: { type: ['string', 'number', 'boolean', 'null'] } },
                required: ['defId', 'value'],
                additionalProperties: false,
              },
            },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
  run: (params, ctx) => runEdit(ctx, () => setCodesCore(ctx, (params as { items: CodesItem[] }).items)),
};

export const structureCommands: Command[] = [listStructure, editStructure, setCodes];
