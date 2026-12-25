import { hasOwn, isRecord } from '@/utils/guards';
import definitions from './releaseDefinitions.json';

type Definition = Record<string, unknown>;
export type DefinitionDifference = 'gelijk' | 'ouder' | 'aangevuld' | 'gewijzigd';

interface Release {
  readonly definitions: Readonly<Record<string, Definition>>;
  readonly changedIn: Readonly<Record<string, readonly string[]>>;
}

const RELEASES: Readonly<Record<string, Release>> = definitions;
const LOOSE = new Set(['optional', 'enumRestrictions', 'arrayRestrictions', 'objectRestrictions']);

export function releaseDefinitions(release: string): Readonly<Record<string, Definition>> | undefined {
  return hasOwn(RELEASES, release) ? RELEASES[release].definitions : undefined;
}

export function changedBetween(older: string, newer: string): readonly string[] | undefined {
  const changedIn = hasOwn(RELEASES, older) ? RELEASES[older].changedIn : undefined;
  return changedIn && hasOwn(changedIn, newer) ? changedIn[newer] : undefined;
}

const record = (value: unknown): Definition => (isRecord(value) ? value : {});
const optionsOf = (definition: Definition) => new Set(Array.isArray(record(definition.enumRestrictions).options)
  ? record(definition.enumRestrictions).options as unknown[] : []);

function child(parent: Definition, key: string): Definition {
  if (!isRecord(parent[key])) parent[key] = {};
  return parent[key] as Definition;
}

function canonical(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, item: unknown) => (isRecord(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item));
}

const fixedPart = (definition: Definition) => canonical(Object.fromEntries(Object.entries(definition).filter(([key]) => !LOOSE.has(key))));

function differences(base: Definition, other: Definition, valid: Definition): Set<DefinitionDifference> {
  if (fixedPart(base) !== fixedPart(other) || !!base.optional !== !!other.optional) return new Set(['gewijzigd']);
  const found = new Set<DefinitionDifference>();
  const [options, otherOptions] = [optionsOf(base), optionsOf(other)];
  if ([...otherOptions].some(option => !options.has(option))) found.add('gewijzigd');
  else if ([...options].some(option => !otherOptions.has(option))) found.add('ouder');
  const [rows, otherRows] = [base.arrayRestrictions, other.arrayRestrictions];
  if (isRecord(rows) && isRecord(otherRows) && rows.min === otherRows.min && rows.max === otherRows.max) {
    for (const kind of differences(record(rows.value), record(otherRows.value), child(child(valid, 'arrayRestrictions'), 'value'))) found.add(kind);
  } else if (canonical(rows) !== canonical(otherRows)) found.add('gewijzigd');
  const [fields, otherFields] = [record(record(base.objectRestrictions).values), record(record(other.objectRestrictions).values)];
  for (const name of new Set([...Object.keys(fields), ...Object.keys(otherFields)])) {
    if (hasOwn(fields, name) && hasOwn(otherFields, name)) {
      const validFields = child(child(valid, 'objectRestrictions'), 'values');
      for (const kind of differences(record(fields[name]), record(otherFields[name]), child(validFields, name))) found.add(kind);
    } else if (!record(isRecord(fields[name]) ? fields[name] : otherFields[name]).optional) found.add('gewijzigd');
    else if (hasOwn(fields, name)) found.add('ouder');
    else {
      found.add('aangevuld');
      child(child(valid, 'objectRestrictions'), 'values')[name] = structuredClone(otherFields[name]);
    }
  }
  return found;
}

export function compareDefinition(release: Definition, local: Definition): { valid: Definition; difference: DefinitionDifference } {
  const valid = structuredClone(release);
  const found = differences(record(release.value), record(local.value), child(valid, 'value'));
  if (found.has('gewijzigd')) return { valid: structuredClone(release), difference: 'gewijzigd' };
  for (const difference of ['aangevuld', 'ouder'] as const) if (found.has(difference)) return { valid, difference };
  return { valid, difference: 'gelijk' };
}
