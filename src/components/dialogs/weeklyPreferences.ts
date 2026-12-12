import { suggestMapping, textRole, validMapping, type WeeklyMapping } from '@/services/weekly/mapping';
import type { CustomFieldDef } from '@/types/structure';

function storageKey(projectId: string) {
  return 'ops-weekly-' + projectId;
}

export function rememberWeeklyMapping(projectId: string, headers: string[], mapping: WeeklyMapping, fields: CustomFieldDef[]) {
  try {
    const saved = new Set(fields.map(textRole));
    localStorage.setItem(storageKey(projectId), JSON.stringify({
      key: headers[mapping.key], target: mapping.target,
      columns: headers.map((header, i) => {
        const role = mapping.columns[i];
        return [header, role.startsWith('text:') && !saved.has(role) ? 'new' : role];
      }),
    }));
  } catch {
    return;
  }
}

export function initialWeeklyMapping(projectId: string, headers: string[], fields: CustomFieldDef[], added: CustomFieldDef[]) {
  const suggested = suggestMapping(headers, fields, added);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? 'null');
    if (!saved) return suggested;
    const columns = new Map<string, string>(saved.columns);
    const mapping = {
      key: headers.indexOf(saved.key), target: saved.target,
      columns: headers.map((name, i) => {
        const role = columns.get(name);
        if (role !== 'new') return role ?? suggested.columns[i];
        const field = [...fields, ...added].find(field => field.name === name);
        return field ? textRole(field) : '';
      }),
    };
    if (validMapping(mapping, [...fields, ...added])) return mapping;
  } catch {
    return suggested;
  }
  return suggested;
}
