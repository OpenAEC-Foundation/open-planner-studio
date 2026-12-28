import { isRecord } from '@/utils/guards';
import { checkValue, hasKey } from './fieldTable';
import { attributeValuesOf, isOwnAttributeName, oneFactSchemas, OWN_ATTRIBUTE_VALUES, ownSchemas, type SchemaChoice } from './nodes';
import { baselineCarriesCosts } from './fields/baselineFields';
import { documentCarriesHouseStyle } from './fields/houseStyleFields';
import { carriesIfcTimePeriods } from './fields/calendarSourceFields';
import type { IfcxErrorPlace, IfcxReadErrorCode } from './ifcxErrors';
import { ATTRIBUTE, layoutOf, OPS_NAMESPACE, OWN_ATTRIBUTE, type IfcxLayout } from './profile';
import { LEGACY_DOCUMENT_SCHEMA, LEGACY_DOCUMENT_VALUE } from './legacyDocument';

export interface IfcxCheckProblem {
  readonly code: IfcxReadErrorCode;
  readonly detail: string;
  readonly place: IfcxErrorPlace;
}

export function sameFileValue(inFile: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) {
    if (!Array.isArray(inFile) || inFile.length !== wanted.length) return false;
    for (let i = 0; i < wanted.length; i++) if (!sameFileValue(inFile[i], wanted[i])) return false;
    return true;
  }
  if (isRecord(wanted)) {
    if (!isRecord(inFile)) return false;
    const keys = Object.keys(wanted);
    if (keys.length !== Object.keys(inFile).length) return false;
    for (const key of keys) if (!hasKey(inFile, key) || !sameFileValue(inFile[key], wanted[key])) return false;
    return true;
  }
  return inFile === wanted;
}

const ownNames = new Set(OWN_ATTRIBUTE_VALUES.keys());
const schemaDefinitions = new Map<string, Record<string, unknown>>();
function expectedSchemas(choice: SchemaChoice): Record<string, unknown> {
  const key = JSON.stringify(choice);
  let schemas = schemaDefinitions.get(key);
  if (!schemas) schemaDefinitions.set(key, schemas = ownSchemas(ownNames, choice));
  return schemas;
}
let oneFactDefinitions: Record<string, unknown> | undefined;
const oneFactExpected = () => (oneFactDefinitions ??= oneFactSchemas(new Set(attributeValuesOf('one-fact').keys())));

export function usesLegacyDocumentSchema(schemas: unknown): boolean {
  return isRecord(schemas) && sameFileValue(schemas[ATTRIBUTE.document], LEGACY_DOCUMENT_SCHEMA);
}

function hasGeneration(value: unknown, ruleSetId: string): boolean {
  return isRecord(value) && isRecord(value.generation) && value.generation.ruleSetId === ruleSetId;
}

export function schemaChoiceOf(attributes: Iterable<readonly [string, unknown]>): SchemaChoice {
  let canadianGeneration = false;
  let mexicanGeneration = false;
  let ifcTimePeriods = false;
  let baselineCosts = false;
  let houseStyle = false;
  let contractWeeks = false;
  let asapOption = false;
  for (const [name, value] of attributes) {
    if (name === ATTRIBUTE.document && documentCarriesHouseStyle(value)) houseStyle = true;
    if (name === ATTRIBUTE.document && isRecord(value) && isRecord(value.schedulingOptions)
      && hasKey(value.schedulingOptions, 'keepPlannedStartForAsap')) asapOption = true;
    if (name === ATTRIBUTE.document && isRecord(value) && (hasKey(value, 'showContractWeeks') || hasKey(value, 'contractStartDate'))) contractWeeks = true;
    if (name === ATTRIBUTE.opsCalendar && hasGeneration(value, 'CA')) canadianGeneration = true;
    if (name === ATTRIBUTE.opsCalendar && hasGeneration(value, 'MX')) mexicanGeneration = true;
    if (name === ATTRIBUTE.opsCalendar && isRecord(value) && carriesIfcTimePeriods(value)) ifcTimePeriods = true;
    if (name === ATTRIBUTE.opsBaseline && baselineCarriesCosts(value)) baselineCosts = true;
  }
  return { canadianGeneration, mexicanGeneration, ifcTimePeriods, baselineCosts, houseStyle, contractWeeks, asapOption };
}

function unknownName(fromNewerApp: boolean, place: IfcxErrorPlace, what: string): IfcxCheckProblem {
  return fromNewerApp
    ? { code: 'newer-profile', detail: `${what} van een nieuwere Open Planner Studio`, place }
    : { code: 'foreign', detail: `${what} dat Open Planner Studio niet schrijft`, place };
}

const LAYOUTS = Object.keys(OWN_ATTRIBUTE) as IfcxLayout[];

function unknownAttribute(name: string, place: IfcxErrorPlace, what: string): IfcxCheckProblem {
  return unknownName(name.startsWith(OPS_NAMESPACE) && !LAYOUTS.some(layout => isOwnAttributeName(name, layout)), place, what);
}

export function schemaDefinitionProblems(
  schemas: unknown, used: ReadonlySet<string>, choice: SchemaChoice, legacyDocument = false, layout: IfcxLayout = 'legacy',
): IfcxCheckProblem[] {
  if (!isRecord(schemas)) return [{ code: 'invalid', detail: 'Het bestand heeft geen schemas', place: { field: 'schemas' } }];
  const expected = layout === 'one-fact' ? oneFactExpected() : expectedSchemas(choice);
  const problems: IfcxCheckProblem[] = [];
  for (const name of Object.keys(schemas)) {
    const place = { attribute: name, field: 'schemas' };
    if (!isOwnAttributeName(name, layout)) problems.push(unknownAttribute(name, place, 'Een schema'));
    else if (!sameFileValue(schemas[name], legacyDocument && name === ATTRIBUTE.document ? LEGACY_DOCUMENT_SCHEMA : expected[name])) {
      problems.push({ code: 'invalid', detail: 'Het schema wijkt af van het profiel', place });
    }
  }
  for (const name of used) {
    if (!hasKey(schemas, name)) problems.push({ code: 'invalid', detail: 'Het schema ontbreekt', place: { attribute: name, field: 'schemas' } });
  }
  return problems;
}

export function attributeValueProblem(path: string, name: string, value: unknown, legacyDocument = false, paths?: ReadonlySet<string>,
  layout: IfcxLayout = 'legacy'): IfcxCheckProblem | undefined {
  if (!isOwnAttributeName(name, layout)) return unknownAttribute(name, { path, attribute: name }, 'Een attribuut');
  const spec = legacyDocument && name === ATTRIBUTE.document ? LEGACY_DOCUMENT_VALUE : attributeValuesOf(layout).get(name)!;
  const problem = checkValue(spec, value, paths);
  if (!problem) return undefined;
  const place = { path, attribute: name, field: problem.field };
  return problem.kind === 'invalid'
    ? { code: 'invalid', detail: `Ongeldige waarde: ${problem.detail}`, place }
    : unknownName(name.startsWith(OPS_NAMESPACE), place, 'Een veld');
}

function formatVersionIn(data: readonly unknown[]): string | undefined {
  for (const entry of data) {
    const attributes = isRecord(entry) && isRecord(entry.attributes) ? entry.attributes : undefined;
    const document = attributes?.[OWN_ATTRIBUTE.legacy.document] ?? attributes?.[OWN_ATTRIBUTE['one-fact'].document];
    if (isRecord(document) && typeof document.formatVersion === 'string') return document.formatVersion;
  }
  return undefined;
}

export function ifcxSchemaProblems(document: unknown): string[] {
  if (!isRecord(document) || !Array.isArray(document.data)) return ['geen IFCX-document met data'];
  const used = new Set<string>();
  const paths = new Set<string>(document.data.flatMap(entry => isRecord(entry) && typeof entry.path === 'string' ? [entry.path] : []));
  const legacyDocument = usesLegacyDocumentSchema(document.schemas);
  const layout = layoutOf(formatVersionIn(document.data));
  const problems: IfcxCheckProblem[] = [];
  const attributes: [string, unknown][] = [];
  for (const entry of document.data) {
    if (!isRecord(entry) || !isRecord(entry.attributes)) continue;
    for (const [name, value] of Object.entries(entry.attributes)) {
      used.add(name);
      attributes.push([name, value]);
      const problem = attributeValueProblem(String(entry.path), name, value, legacyDocument, paths, layout);
      if (problem) problems.push(problem);
    }
  }
  problems.push(...schemaDefinitionProblems(document.schemas, used, schemaChoiceOf(attributes), legacyDocument, layout));
  return problems.map(problem => `${[problem.place.path, problem.place.attribute, problem.place.field].filter(Boolean).join(' ')}: ${problem.detail}`);
}
