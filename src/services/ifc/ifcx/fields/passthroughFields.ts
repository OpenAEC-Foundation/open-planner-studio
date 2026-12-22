import { carriesValue, enumOf, hasKey, type IfcxField, type IfcxMember, type IfcxValue } from '../fieldTable';
import { IfcxWriteRefusedError } from '../ifcxErrors';
import { isRecord } from '@/utils/guards';

export function enumOfTable<T extends string>(table: Readonly<Record<T, true>>): IfcxValue {
  return enumOf(Object.keys(table));
}

export function required(value: IfcxValue): IfcxMember {
  return { value };
}

export function optional(value: IfcxValue): IfcxMember {
  return { value, optional: true };
}

function fitsContainer(spec: IfcxValue, value: unknown): boolean {
  if (spec.dataType === 'Array') return Array.isArray(value);
  return spec.dataType !== 'Object' || isRecord(value);
}

export function copyAs(spec: IfcxValue, value: unknown, written?: string): unknown {
  if (written !== undefined && !fitsContainer(spec, value)) return value;
  if (spec.dataType === 'Array') return (value as readonly unknown[]).map(item => copyAs(spec.item, item, written));
  if (spec.dataType !== 'Object') return value;
  const source = value as Readonly<Record<string, unknown>>;
  if (written !== undefined) {
    for (const key of Object.keys(source)) {
      if (hasKey(spec.members, key) || !carriesValue(source[key])) continue;
      throw new IfcxWriteRefusedError('unsupported', `IFCX draagt ${written}.${key} niet`, [`${written}.${key}`]);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(spec.members)) {
    if (source[key] !== undefined) out[key] = copyAs(member.value, source[key], written === undefined ? undefined : `${written}.${key}`);
  }
  return out;
}

export function passthroughField<W, R, V>(
  key: string, value: IfcxValue, get: (source: W) => V | undefined, set: (target: R, value: V) => void,
): IfcxField<W, R> {
  return {
    key, value, optional: true,
    write: source => {
      const current = get(source);
      return current === undefined ? undefined : copyAs(value, current, key);
    },
    read: (stored, target) => { if (stored !== undefined) set(target, copyAs(value, stored) as V); },
  };
}
