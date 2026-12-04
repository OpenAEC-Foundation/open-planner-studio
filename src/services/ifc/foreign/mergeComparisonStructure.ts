import type { ImportResult } from '@/services/importTypes';

let generatedFields: WeakSet<object> | undefined;

export function markStructureFromTemplates(fields: object): void {
  (generatedFields ??= new WeakSet()).add(fields);
}

export function comparisonStructure<T extends ImportResult>(input: T): T {
  if (!input.customFieldDefs || !generatedFields?.has(input.customFieldDefs)) return input;
  const fieldIds = new Map<string, string>();
  const typeIds = new Map<string, string>();
  const valueIds = new Map<string, string>();
  const customFieldDefs = input.customFieldDefs.map((field, ordinal) => {
    const id = 'cfd-comparison-' + ordinal;
    fieldIds.set(field.id, id);
    return { ...field, id };
  });
  const activityCodeTypes = input.activityCodeTypes?.map((type, ordinal) => {
    const id = 'act-comparison-' + ordinal;
    typeIds.set(type.id, id);
    const values = type.values.map((value, position) => {
      const valueId = id + '-value-' + position;
      valueIds.set(value.id, valueId);
      return { ...value, id: valueId };
    });
    return { ...type, id, values };
  });
  const tasks = input.tasks.map(task => ({
    ...task,
    ...(task.customFields ? { customFields: Object.fromEntries(Object.entries(task.customFields)
      .map(([id, value]) => [fieldIds.get(id) ?? id, value])) } : {}),
    ...(task.activityCodes ? { activityCodes: Object.fromEntries(Object.entries(task.activityCodes)
      .map(([id, value]) => [typeIds.get(id) ?? id, valueIds.get(value) ?? value])) } : {}),
  }));
  return { ...input, customFieldDefs, activityCodeTypes, tasks };
}
