import type { CustomFieldDef } from '@/types/structure';
import { generateId } from '@/utils/id';

export function textColumnNames() {
  const used = new Set<string>();
  const numbers = new Map<string, number>();
  return (label: string): CustomFieldDef => {
    const base = label.trim();
    let name = base;
    let suffix = numbers.get(base) ?? 1;
    while (used.has(name)) name = `${base} (${++suffix})`;
    numbers.set(base, suffix);
    used.add(name);
    return { name, id: generateId('cfd'), type: 'text' };
  };
}
