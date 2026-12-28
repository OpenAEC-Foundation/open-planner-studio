import { checkValue, sameJson, type IfcxField, type IfcxValue } from '../fieldTable';
import { IfcxWriteRefusedError } from '../ifcxErrors';

export interface NodeLayout<W, R> {
  readonly shared: readonly IfcxField<W, R>[];
  readonly own: readonly IfcxField<W, R>[];
}

export interface SharedForm {
  readonly key: string;
  readonly value: IfcxValue;
  readonly encode?: (precise: unknown) => unknown;
  readonly decode?: (shared: unknown) => unknown;
  readonly absent?: string | number | boolean;
}

const same = (value: unknown) => value;

export function renamed<W, R>(field: IfcxField<W, R>, key: string, value: IfcxValue = field.value): IfcxField<W, R> {
  return { ...field, key, value };
}

export function unwritten<W, R>(key: string, value: IfcxValue): IfcxField<W, R> {
  return { key, value, optional: true, write: () => undefined, read: () => {} };
}

export function optionalForOthers<W, R>(field: IfcxField<W, R>): IfcxField<W, R> {
  return { ...field, optionalForOthers: true };
}

export function fieldOf<W, R>(fields: readonly IfcxField<W, R>[], key: string): IfcxField<W, R> {
  const field = fields.find(candidate => candidate.key === key);
  if (!field) throw new Error(`Onbekend IFCX-veld ${key}`);
  return field;
}

function presentValue<W, R>(precise: IfcxField<W, R>, form: SharedForm, source: W): unknown {
  const value = precise.write(source);
  if (value === undefined && !precise.optional) throw new IfcxWriteRefusedError('invalid', `${precise.key} ontbreekt`, [precise.key]);
  return form.absent !== undefined && value === form.absent ? undefined : value;
}

export function encoded<W, R>(precise: IfcxField<W, R>, form: SharedForm): IfcxField<W, R> {
  const encode = form.encode ?? same;
  const decode = form.decode ?? same;
  return {
    key: form.key, value: form.value, optional: true,
    write: source => {
      const value = presentValue(precise, form, source);
      return value === undefined ? undefined : encode(value) ?? value;
    },
    read: (stored, target) => precise.read(stored !== undefined ? decode(stored) : precise.optional ? undefined : form.absent, target),
  };
}

export function placed<W, R>(precise: IfcxField<W, R>, form: SharedForm): readonly [shared: IfcxField<W, R>, own: IfcxField<W, R>] {
  const shared = encoded(precise, form);
  const decode = form.decode ?? same;
  const fits = (source: W): boolean => {
    const value = presentValue(precise, form, source);
    if (value === undefined) return true;
    const written = shared.write(source);
    return written !== undefined && checkValue(form.value, written) === undefined && sameJson(decode(written), value);
  };
  return [
    { ...shared, write: source => (fits(source) ? shared.write(source) : undefined) },
    {
      key: precise.key, value: precise.value, optional: true,
      write: source => (fits(source) ? undefined : precise.write(source)),
      read: (stored, target) => { if (stored !== undefined) precise.read(stored, target); },
    },
  ];
}
