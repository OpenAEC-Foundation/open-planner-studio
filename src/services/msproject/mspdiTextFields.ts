import { textColumnNames } from '@/services/textColumns';
import { childElements, directChildText } from '@/services/xmlDom';
import type { CustomFieldDef } from '@/types/structure';

const TASK_TEXT_IDS = [
  '188743731', '188743734', '188743737', '188743740', '188743743',
  '188743746', '188743747', '188743748', '188743749', '188743750',
  ...Array.from({ length: 20 }, (_, i) => String(188743997 + i)),
];

const writable = TASK_TEXT_IDS.slice(1, 23);
export const MSPDI_TEXT_LIMIT = writable.length;

export function mspdiTextColumns(defs: readonly CustomFieldDef[]) {
  return defs.filter(def => def.type === 'text').slice(0, MSPDI_TEXT_LIMIT)
    .map((def, i) => ({ def, fieldId: writable[i], fieldName: `Text${i + 2}` }));
}

export function readTaskTextFields(root: Element, internal: ReadonlySet<string>) {
  const column = textColumnNames();
  const byId = new Map<string, CustomFieldDef>();
  const aliased = new Set<string>();
  const consumed = new WeakSet<Element>();
  function define(fieldId: string, name?: string) {
    const index = TASK_TEXT_IDS.indexOf(fieldId);
    if (index < 0 || internal.has(fieldId)) return;
    if (!byId.has(fieldId)) byId.set(fieldId, column(name || `Text${index + 1}`));
    return byId.get(fieldId);
  }
  for (const header of childElements(root, 'ExtendedAttributes')) {
    for (const field of childElements(header, 'ExtendedAttribute')) {
      const fieldId = directChildText(field, 'FieldID');
      const alias = directChildText(field, 'Alias');
      if (alias) {
        aliased.add(fieldId);
        define(fieldId, alias);
      }
    }
  }

  return {
    aliased,
    consumed,
    definitions: () => [...byId.values()],
    read(task: Element, taskTypeField?: string) {
      const result: Record<string, string> = {};
      for (const attr of childElements(task, 'ExtendedAttribute')) {
        const fieldId = directChildText(attr, 'FieldID');
        if (fieldId === taskTypeField || directChildText(attr, 'ValueID') || directChildText(attr, 'ValueGUID')) continue;
        const value = childElements(attr, 'Value')[0]?.textContent;
        if (!value) continue;
        const def = define(fieldId);
        if (!def || result[def.id] !== undefined) continue;
        result[def.id] = value;
        consumed.add(attr);
      }
      return Object.keys(result).length ? { customFields: result } : {};
    },
  };
}
