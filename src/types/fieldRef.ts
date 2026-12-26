export const BUILTIN_FIELD_KEYS = [
  'name', 'wbsCode', 'duration', 'start', 'finish',
  'totalFloat', 'isCritical', 'completion', 'taskType', 'isMilestone',
  'freeFloat', 'interferingFloat', 'isNearCritical', 'floatPath',
  'activeDuring', 'status',
] as const;

export type BuiltinFieldKey = typeof BUILTIN_FIELD_KEYS[number];

export type FieldRef =
  | { src: 'builtin'; key: BuiltinFieldKey }
  | { src: 'activityCode'; typeId: string }
  | { src: 'customField'; defId: string }
  | { src: 'resource' }
  | { src: 'resourceType' };
