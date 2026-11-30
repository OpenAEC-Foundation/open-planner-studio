import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import type { BuiltinFieldKey } from '@/state/slices/types';
import type { FieldRef } from '@/types/view';

export const GROUP_BUILTIN_KEYS: BuiltinFieldKey[] = ['wbsCode', 'taskType'];

export function fieldKey(field: FieldRef): string {
  switch (field.src) {
    case 'builtin': return `builtin:${field.key}`;
    case 'activityCode': return `activityCode:${field.typeId}`;
    case 'customField': return `customField:${field.defId}`;
    case 'resource': return 'resource';
    case 'resourceType': return 'resourceType';
  }
}

export function fieldsEqual(a: FieldRef, b: FieldRef): boolean {
  return fieldKey(a) === fieldKey(b);
}

export function groupFieldList(
  ctx: {
    activityCodeTypes: ReadonlyArray<ActivityCodeType>;
    customFieldDefs: ReadonlyArray<CustomFieldDef>;
  },
): FieldRef[] {
  return [
    ...GROUP_BUILTIN_KEYS.map((key): FieldRef => ({ src: 'builtin', key })),
    ...ctx.activityCodeTypes.map((t): FieldRef => ({ src: 'activityCode', typeId: t.id })),
    ...ctx.customFieldDefs.map((d): FieldRef => ({ src: 'customField', defId: d.id })),
    { src: 'resource' },
    { src: 'resourceType' },
  ];
}
