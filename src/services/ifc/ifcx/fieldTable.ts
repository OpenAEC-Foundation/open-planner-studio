import { isRecord } from '@/utils/guards';
import { isExistingYmd, isStrictIsoDateTime } from '@/utils/dateUtils';
import { isIdentityPath } from './identityPath';

export type IfcxValue =
  | { readonly dataType: 'String'; readonly form: IfcxForm }
  | { readonly dataType: 'DateTime'; readonly form: IfcxForm }
  | { readonly dataType: 'Integer'; readonly min?: number; readonly max?: number }
  | { readonly dataType: 'Real'; readonly min?: number; readonly max?: number }
  | { readonly dataType: 'Boolean' }
  | { readonly dataType: 'Enum'; readonly options: readonly string[] }
  | { readonly dataType: 'Reference'; readonly accepts?: (path: string) => boolean }
  | { readonly dataType: 'Array'; readonly item: IfcxValue }
  | { readonly dataType: 'Object'; readonly members: Readonly<Record<string, IfcxMember>>; readonly whole?: IfcxWholeRule };

interface IfcxForm {
  readonly name: string;
  readonly pattern: RegExp;
  readonly accepts?: (value: string) => boolean;
}

interface IfcxWholeRule {
  readonly name: string;
  readonly accepts: (value: Readonly<Record<string, unknown>>) => boolean;
}

export interface IfcxMember {
  readonly value: IfcxValue;
  readonly optional?: boolean;
  readonly optionalForOthers?: boolean;
}

export interface SharedField<W> extends IfcxMember {
  readonly key: string;
  readonly write: (source: W) => unknown;
}

export interface IfcxField<W, R> extends SharedField<W> {
  readonly read: (value: unknown, target: R) => void;
}

export function isExistingCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && isExistingYmd(Number(value.slice(0, 4)), Number(value.slice(5, 7)), Number(value.slice(8, 10)));
}

export const FREE_TEXT_FORM: IfcxForm = { name: 'tekst', pattern: /^[\s\S]*$/ };
export const NON_EMPTY_TEXT_FORM: IfcxForm = { name: 'niet-lege tekst', pattern: /^[\s\S]+$/ };
export const CALENDAR_DATE_FORM: IfcxForm = { name: 'een bestaande dag YYYY-MM-DD', pattern: /^\d{4}-\d{2}-\d{2}$/, accepts: isExistingCalendarDate };
export const LOCAL_MOMENT_OR_EMPTY_FORM: IfcxForm = {
  name: 'een bestaand moment YYYY-MM-DD[THH:MM[:SS[.sss]]] zonder tijdzone, of leeg',
  pattern: /^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?)?)?$/,
  accepts: value => value === '' || isStrictIsoDateTime(value, { maxFractionDigits: 3 }),
};
export const LOCAL_MOMENT_FORM: IfcxForm = {
  name: 'een bestaand moment YYYY-MM-DD[THH:MM[:SS[.sss]]] zonder tijdzone',
  pattern: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?)?$/,
  accepts: value => isStrictIsoDateTime(value, { maxFractionDigits: 3 }),
};
export const MINUTE_MOMENT_FORM: IfcxForm = {
  name: 'een bestaand moment YYYY-MM-DDTHH:MM zonder tijdzone',
  pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
  accepts: value => isStrictIsoDateTime(value, { maxFractionDigits: 0 }),
};
export const ISO_DATE_OR_MOMENT_OR_EMPTY_FORM: IfcxForm = {
  name: 'een bestaande dag of een bestaand moment in ISO 8601, met of zonder tijdzone, of leeg',
  pattern: /^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?)?$/,
  accepts: value => value === '' || isStrictIsoDateTime(value, { maxFractionDigits: 9 }),
};
export const ISO_MOMENT_FORM: IfcxForm = {
  name: 'een bestaande dag of een bestaand moment in ISO 8601, met of zonder tijdzone',
  pattern: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/,
  accepts: value => isStrictIsoDateTime(value, { maxFractionDigits: 9 }),
};
export const VERSION_FORM: IfcxForm = { name: 'MAJOR.MINOR.PATCH', pattern: /^\d+\.\d+\.\d+$/ };
export const IDENTITY_PATH_FORM: IfcxForm = { name: 'het pad van een GlobalId', pattern: /^[0-9a-ft-]+$/, accepts: isIdentityPath };

export const TEXT: IfcxValue = { dataType: 'String', form: FREE_TEXT_FORM };
export const NON_EMPTY_TEXT: IfcxValue = { dataType: 'String', form: NON_EMPTY_TEXT_FORM };
export const REAL: IfcxValue = { dataType: 'Real' };
export const FRACTION: IfcxValue = { dataType: 'Real', min: 0, max: 1 };
export const BOOLEAN: IfcxValue = { dataType: 'Boolean' };
export const REFERENCE: IfcxValue = { dataType: 'Reference' };
export const CALENDAR_DATE: IfcxValue = { dataType: 'DateTime', form: CALENDAR_DATE_FORM };
export const LOCAL_MOMENT_OR_EMPTY: IfcxValue = { dataType: 'String', form: LOCAL_MOMENT_OR_EMPTY_FORM };
export const LOCAL_MOMENT: IfcxValue = { dataType: 'DateTime', form: LOCAL_MOMENT_FORM };
export const MINUTE_MOMENT: IfcxValue = { dataType: 'DateTime', form: MINUTE_MOMENT_FORM };
export const ISO_DATE_OR_MOMENT_OR_EMPTY: IfcxValue = { dataType: 'String', form: ISO_DATE_OR_MOMENT_OR_EMPTY_FORM };
export const ISO_MOMENT: IfcxValue = { dataType: 'DateTime', form: ISO_MOMENT_FORM };
export const VERSION_TEXT: IfcxValue = { dataType: 'String', form: VERSION_FORM };
export const IDENTITY_PATH: IfcxValue = { dataType: 'String', form: IDENTITY_PATH_FORM };

export function integer(min?: number, max?: number): IfcxValue {
  return { dataType: 'Integer', ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}

export function enumOf(options: readonly string[]): IfcxValue {
  return { dataType: 'Enum', options };
}

export function arrayOf(item: IfcxValue): IfcxValue {
  return { dataType: 'Array', item };
}

export function objectOf(members: Readonly<Record<string, IfcxMember>>, whole?: IfcxWholeRule): IfcxValue {
  return { dataType: 'Object', members, ...(whole ? { whole } : {}) };
}

export function membersOf(fields: readonly (IfcxMember & { readonly key: string })[]): Record<string, IfcxMember> {
  const members: Record<string, IfcxMember> = {};
  for (const field of fields) {
    if (field.key in members) throw new Error(`Dubbel IFCX-veld: ${field.key}`);
    members[field.key] = field.optional ? { value: field.value, optional: true }
      : field.optionalForOthers ? { value: field.value, optionalForOthers: true } : { value: field.value };
  }
  return members;
}

export function writeFields<W>(fields: readonly SharedField<W>[], source: W): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = field.write(source);
    if (value !== undefined) out[field.key] = value;
  }
  return out;
}

export function readFields<W, R>(fields: readonly IfcxField<W, R>[], value: Readonly<Record<string, unknown>>, target: R): void {
  for (const field of fields) field.read(value[field.key], target);
}

export function ifc5ValueDescription(value: IfcxValue, optional = false): Record<string, unknown> {
  const base: Record<string, unknown> = { dataType: value.dataType };
  if (optional) base.optional = true;
  if (value.dataType === 'Enum') base.enumRestrictions = { options: [...value.options] };
  if (value.dataType === 'Array') base.arrayRestrictions = { value: ifc5ValueDescription(value.item) };
  if (value.dataType === 'Object') {
    const values: Record<string, unknown> = {};
    for (const [key, member] of Object.entries(value.members)) values[key] = ifc5ValueDescription(member.value, member.optional || member.optionalForOthers);
    base.objectRestrictions = { values };
  }
  return base;
}

export type IfcxValueProblem =
  | { readonly kind: 'unknown-field'; readonly field: string }
  | { readonly kind: 'invalid'; readonly field: string; readonly detail: string };

export function carriesValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.some(carriesValue);
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  if (!isRecord(a) || !isRecord(b) || Array.isArray(b)) return false;
  const keys = Object.keys(a).filter(key => a[key] !== undefined);
  return keys.length === Object.keys(b).filter(key => b[key] !== undefined).length && keys.every(key => sameJson(a[key], b[key]));
}

export function hasKey(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}


type Problem = { kind: 'unknown-field' | 'invalid'; path: string[]; detail: string };

function invalidValue(detail: string): Problem {
  return { kind: 'invalid', path: [], detail };
}

function within(problem: Problem | undefined, step: string): Problem | undefined {
  if (problem) problem.path.unshift(step);
  return problem;
}

const FORM_VERDICT_LIMIT = 4096;
const formVerdicts = new Map<IfcxForm, Map<string, boolean>>();

function formAccepts(form: IfcxForm, value: string): boolean {
  if (!form.accepts) return form.pattern.test(value);
  let verdicts = formVerdicts.get(form);
  if (!verdicts) formVerdicts.set(form, verdicts = new Map());
  let verdict = verdicts.get(value);
  if (verdict === undefined) {
    verdict = form.pattern.test(value) && form.accepts(value);
    if (verdicts.size >= FORM_VERDICT_LIMIT) verdicts.clear();
    verdicts.set(value, verdict);
  }
  return verdict;
}

type Validator = (value: unknown, paths: ReadonlySet<string> | undefined) => Problem | undefined;

const validators = new WeakMap<IfcxValue, Validator>();

function formValidator(form: IfcxForm): (value: string) => boolean {
  if (form === FREE_TEXT_FORM) return () => true;
  if (form === NON_EMPTY_TEXT_FORM) return value => value.length > 0;
  return value => formAccepts(form, value);
}

function bounded(spec: { readonly min?: number; readonly max?: number }, value: number): Problem | undefined {
  if (spec.min !== undefined && value < spec.min) return invalidValue(`kleiner dan ${spec.min}`);
  if (spec.max !== undefined && value > spec.max) return invalidValue(`groter dan ${spec.max}`);
  return undefined;
}

function compiled(spec: IfcxValue): Validator {
  const found = JSON.stringify;
  switch (spec.dataType) {
    case 'String':
    case 'DateTime': {
      const accepts = formValidator(spec.form);
      return value => {
        if (typeof value !== 'string') return invalidValue(`verwacht tekst, gevonden ${found(value)}`);
        return accepts(value) ? undefined : invalidValue(`verwacht de vorm ${spec.form.name}, gevonden ${found(value)}`);
      };
    }
    case 'Reference':
      return (value, paths) => (typeof value === 'string' && (spec.accepts ? spec.accepts(value) : paths?.has(value) || isIdentityPath(value))
        ? undefined : invalidValue(`verwacht een pad, gevonden ${found(value)}`));
    case 'Boolean':
      return value => (typeof value === 'boolean' ? undefined : invalidValue(`verwacht waar of onwaar, gevonden ${found(value)}`));
    case 'Real':
      return value => (typeof value !== 'number' || !Number.isFinite(value)
        ? invalidValue(`verwacht een eindig getal, gevonden ${found(value)}`) : bounded(spec, value));
    case 'Integer':
      return value => (typeof value !== 'number' || !Number.isSafeInteger(value)
        ? invalidValue(`verwacht een geheel getal, gevonden ${found(value)}`) : bounded(spec, value));
    case 'Enum': {
      const options = new Set(spec.options);
      return value => (typeof value === 'string' && options.has(value) ? undefined
        : invalidValue(`verwacht een van ${spec.options.join(', ')}, gevonden ${found(value)}`));
    }
    case 'Array': {
      const item = validatorOf(spec.item);
      return (value, paths) => {
        if (!Array.isArray(value)) return invalidValue(`verwacht een lijst, gevonden ${found(value)}`);
        for (let i = 0; i < value.length; i++) {
          const problem = within(item(value[i], paths), `[${i}]`);
          if (problem) return problem;
        }
        return undefined;
      };
    }
    case 'Object': {
      const members = Object.keys(spec.members).map(key => ({ key, optional: spec.members[key].optional, check: validatorOf(spec.members[key].value) }));
      return (value, paths) => {
        if (!isRecord(value)) return invalidValue(`verwacht een object, gevonden ${found(value)}`);
        for (const key in value) {
          if (!hasKey(spec.members, key)) return { kind: 'unknown-field', path: [key], detail: 'onbekend veld' };
        }
        for (const member of members) {
          if (!hasKey(value, member.key)) {
            if (member.optional) continue;
            return { kind: 'invalid', path: [member.key], detail: 'ontbreekt' };
          }
          const problem = within(member.check(value[member.key], paths), member.key);
          if (problem) return problem;
        }
        return spec.whole && !spec.whole.accepts(value) ? invalidValue(`verwacht ${spec.whole.name}, gevonden ${found(value)}`) : undefined;
      };
    }
  }
}

function validatorOf(spec: IfcxValue): Validator {
  let validator = validators.get(spec);
  if (!validator) validators.set(spec, validator = compiled(spec));
  return validator;
}

function problemOf(spec: IfcxValue, value: unknown, paths?: ReadonlySet<string>): Problem | undefined {
  return validatorOf(spec)(value, paths);
}

export function checkValue(spec: IfcxValue, value: unknown, paths?: ReadonlySet<string>): IfcxValueProblem | undefined {
  const problem = problemOf(spec, value, paths);
  if (!problem) return undefined;
  const field = problem.path.map((step, index) => (index === 0 || step.startsWith('[') ? step : `.${step}`)).join('');
  return problem.kind === 'invalid' ? { kind: 'invalid', field, detail: problem.detail } : { kind: 'unknown-field', field };
}
