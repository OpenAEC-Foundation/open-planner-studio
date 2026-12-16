export interface CustomTaskType {
  id: string;
  name: string;
  color: string;
}

export type CustomTaskTypeDraft = Omit<CustomTaskType, 'color'> & { color?: string };

export const OTHER_CATEGORY = 'other';

export const customTaskTypeValue = (id: string) => `custom:${id}`;

export function customTaskTypeOptions(types: readonly CustomTaskType[]) {
  return types.map(type => ({ value: customTaskTypeValue(type.id), label: type.name }));
}

export function distinguishTaskCategories(options: { value: string; label: string }[]) {
  const labels = new Set<string>();
  const repeated = new Set<string>();
  for (const { label } of options) {
    if (labels.has(label)) repeated.add(label);
    labels.add(label);
  }
  return options.map(option => {
    if (!option.value.startsWith('custom:') || !repeated.has(option.label)) return option;
    const base = `${option.label} (${option.value.slice('custom:'.length)})`;
    let label = base;
    for (let index = 2; labels.has(label); index++) label = `${base} · ${index}`;
    labels.add(label);
    return { ...option, label };
  });
}
