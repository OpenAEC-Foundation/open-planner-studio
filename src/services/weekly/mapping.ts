import { mapColumnIndex } from '@/services/progressImport/sheetColumns';
import type { CustomFieldDef } from '@/types/structure';
import { generateId } from '@/utils/id';

export function textRole(field: CustomFieldDef) {
  return 'text:' + field.id;
}

export function textFieldId(role: string) {
  return role.slice('text:'.length);
}

export interface WeeklyMapping {
  key: number;
  target: string;
  columns: string[];
}

export function weeklyFields(headers: string[], defs: CustomFieldDef[]) {
  const fields = defs.filter(def => def.type === 'text');
  const existing = new Set(defs.map(def => def.name.toLowerCase()));
  const added = headers.filter(name => !existing.has(name.toLowerCase()))
    .map((name): CustomFieldDef => ({ id: generateId('cfd'), name, type: 'text' }));
  return { fields, added };
}

export function suggestMapping(headers: string[], fields: CustomFieldDef[], added: CustomFieldDef[]): WeeklyMapping {
  const detected = mapColumnIndex(headers, 'exact');
  const number = headers.findIndex(h => /^(projectnummer|project number|projectnr\.?|project id)$/i.test(h));
  const key = number >= 0 ? number : detected.wbs ?? -1;
  const matching = (header: string) => {
    const name = header.toLowerCase();
    const matches = fields.filter(field => field.name.toLowerCase() === name);
    const exact = matches.filter(field => field.name === header);
    const candidates = exact.length ? exact : matches;
    return candidates.length === 1 ? textRole(candidates[0]) : undefined;
  };
  const columns = headers.map((header, i) => {
    for (const role of ['name', 'start', 'finish']) if (detected[role] === i) return role;
    return matching(header) ?? '';
  });
  const fresh = added.find(field => field.name === headers[key]);
  const target = key === detected.wbs ? 'wbs' : matching(headers[key] ?? '') ?? (fresh ? textRole(fresh) : '');
  return { key, target, columns };
}

export function validMapping(mapping: WeeklyMapping, fields: CustomFieldDef[]): boolean {
  const { key, target, columns } = mapping;
  if (!Number.isInteger(key) || key < 0 || key >= columns.length) return false;
  const ids = new Set(fields.map(textRole));
  if (target !== 'wbs' && !ids.has(target)) return false;
  const used = columns.filter((role, i) => i !== key && role);
  return used.every(role => ['name', 'start', 'finish'].includes(role) || ids.has(role))
    && new Set([...used, target]).size === used.length + 1;
}
