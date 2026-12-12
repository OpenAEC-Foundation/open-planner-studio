import { suggestMapping, textRole, validMapping, type WeeklyMapping } from '@/services/weekly/mapping';
import { readLocal, writeLocal } from '@/utils/settingsStore';
import type { CustomFieldDef } from '@/types/structure';

const STORAGE_KEY = 'ops-weeklyMappings';

interface SavedMapping {
  key: string;
  target: string;
  columns: [string, string][];
}

function mappings() {
  try {
    return new Map<string, SavedMapping>(JSON.parse(readLocal(STORAGE_KEY) ?? '[]'));
  } catch {
    return new Map<string, SavedMapping>();
  }
}

export function rememberWeeklyMapping(projectId: string, headers: string[], mapping: WeeklyMapping, fields: CustomFieldDef[]) {
  const saved = new Set(fields.map(textRole));
  const projects = mappings();
  projects.set(projectId, {
    key: headers[mapping.key], target: mapping.target,
    columns: headers.map((header, i) => {
      const role = mapping.columns[i];
      return [header, role.startsWith('text:') && !saved.has(role) ? 'new' : role];
    }),
  });
  writeLocal(STORAGE_KEY, JSON.stringify([...projects]));
}

export function initialWeeklyMapping(projectId: string, headers: string[], fields: CustomFieldDef[], added: CustomFieldDef[]) {
  const suggested = suggestMapping(headers, fields, added);
  try {
    const saved = mappings().get(projectId);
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
