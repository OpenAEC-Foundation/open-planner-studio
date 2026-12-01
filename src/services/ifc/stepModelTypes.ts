import { IFC_BUILDING_MODEL_TYPES } from './ifcBuildingModelTypes';

export const MODEL_TYPE_FNV_OFFSET = 0x811c9dc5;
export const MODEL_TYPE_FNV_PRIME = 0x01000193;
export const MODEL_TYPE_MAX_LENGTH = Math.max(...[...IFC_BUILDING_MODEL_TYPES].map(type => type.length));

const MODEL_TYPE_HASH = new Uint8Array(1 << 16);
for (const type of IFC_BUILDING_MODEL_TYPES) {
  let h = MODEL_TYPE_FNV_OFFSET;
  for (let k = 0; k < type.length; k++) h = Math.imul(h ^ type.charCodeAt(k), MODEL_TYPE_FNV_PRIME);
  MODEL_TYPE_HASH[h & 0xffff] = 1;
}

export function isModelTypeHash(hash: number): boolean {
  return MODEL_TYPE_HASH[hash & 0xffff] === 1;
}
