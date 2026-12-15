export type BuiltinFieldKey =
  | 'name' | 'wbsCode' | 'duration' | 'start' | 'finish'
  | 'totalFloat' | 'isCritical' | 'completion' | 'taskType' | 'isMilestone'
  | 'freeFloat' | 'interferingFloat' | 'isNearCritical' | 'floatPath'
  | 'activeDuring' | 'status';

export type FieldRef =
  | { src: 'builtin'; key: BuiltinFieldKey }
  | { src: 'activityCode'; typeId: string }
  | { src: 'customField'; defId: string }
  | { src: 'resource' }
  | { src: 'resourceType' };
