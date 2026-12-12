import type { CustomFieldDef } from '@/types/structure';
import { generateId } from '@/utils/id';

export function textColumnNames() {
  const used = new Set<string>();
  const numbers = new Map<string, number>();
  return (label: string): CustomFieldDef => {
    const base = label.trim();
    const key = base.toLowerCase();
    let name = base;
    let suffix = numbers.get(key) ?? 1;
    while (used.has(name.toLowerCase())) name = `${base} (${++suffix})`;
    numbers.set(key, suffix);
    used.add(name.toLowerCase());
    return { name, id: generateId('cfd'), type: 'text' };
  };
}
