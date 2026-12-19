import { CSV_PLAN_COLUMNS, hasCsvPlanColumns } from '@/services/csv/csvSheet';
import { exactColumnKey } from '@/services/progressImport/sheetColumns';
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

function uniqueIndex(values: (string | undefined)[], value: string) {
  const index = values.indexOf(value);
  return index === values.lastIndexOf(value) ? index : -1;
}

function matchingFields(headers: string[], index: number, fields: CustomFieldDef[]) {
  const header = headers[index];
  const exact = fields.filter(field => field.name === header);
  if (exact.length) return exact;
  const name = header.toLowerCase();
  if (headers.some((h, i) => i !== index && h.toLowerCase() === name)) return [];
  return fields.filter(field => field.name.toLowerCase() === name);
}

export function weeklyFields(headers: string[], defs: CustomFieldDef[]) {
  const fields = defs.filter(def => def.type === 'text');
  const added = headers.filter((_, i) => !matchingFields(headers, i, defs).length)
    .map((name): CustomFieldDef => ({ id: generateId('cfd'), name, type: 'text' }));
  return { fields, added };
}

function matchingText(headers: string[], index: number, fields: CustomFieldDef[]) {
  const matches = matchingFields(headers, index, fields);
  return matches.length === 1 ? textRole(matches[0]) : '';
}

function weeklyRoles(headers: string[]) {
  const own = hasCsvPlanColumns(headers);
  return headers.map((header, i) => {
    if (/^(projectnummer|project number|projectnr\.?|project id)$/i.test(header)) return 'projectNumber';
    if (own && i >= CSV_PLAN_COLUMNS.length) return undefined;
    return exactColumnKey(header);
  });
}

export function suggestTarget(headers: string[], key: number, fields: CustomFieldDef[], added: CustomFieldDef[]) {
  if (key < 0) return '';
  if (key === uniqueIndex(weeklyRoles(headers), 'wbs')) return 'wbs';
  const name = headers[key].toLowerCase();
  const existing = fields.some(field => field.name.toLowerCase() === name);
  return matchingText(headers, key, existing ? fields : added);
}

const DATE_HINT = /\s*\((?:yyyy-mm-dd|jjjj-mm-dd|(?:dd[-/.]mm|mm[-/.]dd)[-/.](?:yyyy|jjjj|yy|jj))\)$/i;

export function suggestMapping(headers: string[], fields: CustomFieldDef[], added: CustomFieldDef[]): WeeklyMapping {
  const own = hasCsvPlanColumns(headers);
  const exact = weeklyRoles(headers);
  const columns = headers.map((_, i) => own && i < CSV_PLAN_COLUMNS.length ? '' : matchingText(headers, i, fields));
  const hinted = own ? exact : headers.map((header, i) => columns[i] ? undefined : exactColumnKey(header.replace(DATE_HINT, '')));
  const key = uniqueIndex(exact, exact.includes('projectNumber') ? 'projectNumber' : 'wbs');
  for (const role of ['name', 'start', 'finish']) {
    const index = uniqueIndex(role === 'name' || exact.includes(role) ? exact : hinted, role);
    if (index >= 0) columns[index] = role;
  }
  return { key, target: suggestTarget(headers, key, fields, added), columns };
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
