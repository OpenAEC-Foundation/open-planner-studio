export interface CustomTaskType {
  id: string;
  name: string;
  color: string;
}

export type CustomTaskTypeDraft = Omit<CustomTaskType, 'color'> & { color?: string };

export const customTaskTypeValue = (id: string) => `custom:${id}`;

export function customTaskTypeOptions(types: readonly CustomTaskType[]) {
  return types.map(type => ({ value: customTaskTypeValue(type.id), label: type.name }));
}
