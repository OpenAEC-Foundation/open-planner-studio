import { isRecord } from '@/utils/guards';
import type { ImportResult } from '@/services/importTypes';
import type { WorkCalendar } from '@/types/calendar';
import type { Sequence } from '@/types/sequence';
import { baselineStart } from '@/types/baseline';
import { ifcObjectSeed } from '../ifcWriter';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import { hourTaskScheduleDuration } from '@/utils/taskDuration';
import { reconstructResourceIds } from '@/services/importNormalize';
import { checkValue, hasKey, readFields, VERSION_FORM, type IfcxField } from './fieldTable';
import { globalIdOfPath, isIdentityPath, pathOfGlobalId } from './identityPath';
import { availablePathGlobalId, isCompleteTaskContribution, ownPathGlobalId, repairDuplicateTaskPaths } from './pathUuid';
import type { IfcPlanningRepair } from '../planningRepairs';
import { resolveAcyclicParents } from '../acyclicParents';
import { decodeIfcx, parseIfcx } from './ifcxInput';
import { childrenInPlace } from './childOrder';
import { taskWindow } from './dateProjection';
import { hourDurationIsDerived, objectLabels, serializeIfcx, type IfcxAttributes, type IfcxDocument, type IfcxFileForm } from './projection';
import type { IfcxModelReferences, IfcxWork, IfcxWorkReference } from './modelReferences';
import { otherImports, schemaVersionOf } from './schemaImport';
import type { ElementLink } from '../foreign/elementLinkTypes';
import { ownFileFor, type CanonicalPlanning, type OwnFile } from './ownFile';
import { HEADER_VALUE } from './ownAttributes';
import { ownPartOf } from './ownPart';
import { nodeShapesOf, readBeforeOneFact, type NodeKind } from './nodes';
import { recordedFieldsOf } from './recordedFields';
import { DOCUMENT_FIELDS, emptyProject, WORKPLAN_LAYOUT, type DocumentReadTarget } from './fields/documentFields';
import { emptyStructure } from './fields/structureFields';
import { CALENDAR_FIELDS, CALENDAR_LAYOUT, emptyCalendar, type CalendarReadTarget } from './fields/calendarFields';
import { emptyTask, remainingIsDerived, TASK_FIELDS, type TaskReadTarget } from './fields/taskFields';
import { TASK_LAYOUT } from './fields/activityFields';
import { emptySequence, SEQUENCE_FIELDS, SEQUENCE_LAYOUT, type SequenceReadTarget } from './fields/sequenceFields';
import { emptyResource, RESOURCE_FIELDS, RESOURCE_LAYOUT, type ResourceReadTarget } from './fields/resourceFields';
import { ASSIGNMENT_FIELDS, ASSIGNMENT_LAYOUT, emptyAssignment, type AssignmentReadTarget } from './fields/assignmentFields';
import { BASELINE_FIELDS, BASELINE_LAYOUT, emptyBaseline, type BaselineReadTarget } from './fields/baselineFields';
import {
  attributeValueProblem, schemaChoiceOf, schemaDefinitionProblems, usesLegacyDocumentSchema, type IfcxCheckProblem,
} from './schemaCheck';
import { legacyDocumentProjection } from './legacyDocument';
import { IfcxReadError, IfcxWriteRefusedError, type IfcxErrorPlace } from './ifcxErrors';
import {
  ATTRIBUTE, LATEST_PROFILE_VERSION, layoutOf, MODEL_PROFILE_VERSION, OPS_NAMESPACE, OWN_ATTRIBUTE, PLANNING_NAMESPACE, profileAtLeast, OWN_HEADER_ID_PREFIX, PLANNING_MEMBERSHIP_PROFILE_VERSION, SCHEMA_IMPORT_PROFILE_VERSION,
  SOURCE_IDENTITY_PROFILE_VERSION, type IfcxAttributeName, type IfcxLayout,
} from './profile';

export type IfcxImportResult = CanonicalPlanning & IfcxModelReferences & { readonly startsMovedByOthers?: Readonly<Record<string, string>> };

export type IfcxClassification = 'own' | 'foreign' | 'not-ifcx' | 'unreadable';

interface Attributes extends ReadonlyMap<IfcxAttributeName, unknown> {
  get<K extends IfcxAttributeName>(name: K): IfcxAttributes[K];
}

interface IfcxNode {
  readonly path: string;
  readonly attributes: Attributes;
}

const TOP_LEVEL_KEYS = new Set(['header', 'imports', 'schemas', 'data']);
const COMPARED_HEADER_KEYS = ['id', 'ifcxVersion', 'dataVersion', 'author'] as const;
const HEADER_KEYS = new Set<string>([...COMPARED_HEADER_KEYS, 'timestamp']);
const ENTRY_KEYS = new Set(['path', 'attributes', 'children', 'inherits']);


function foreign(detail: string, place?: IfcxErrorPlace): IfcxReadError {
  return new IfcxReadError('foreign', detail, place);
}

function invalid(detail: string, place?: IfcxErrorPlace): IfcxReadError {
  return new IfcxReadError('invalid', detail, place);
}

function parseDocument(text: string): { document: ReturnType<typeof parseIfcx>; profileVersion?: string } {
  const document = parseIfcx(text);
  const profileVersion = typeof document.header.id === 'string' && document.header.id.startsWith(OWN_HEADER_ID_PREFIX)
    ? ownProfileVersion(document.data) : undefined;
  for (const key of Object.keys(document)) if (!TOP_LEVEL_KEYS.has(key)) throw foreign(`Onbekend veld ${key} bovenin het bestand`);
  for (const key of Object.keys(document.header)) if (!HEADER_KEYS.has(key)) throw foreign(`Onbekend kopveld ${key}`);
  return { document, profileVersion };
}

function headerOf(document: Record<string, unknown>): { projectPath: string; projectGlobalId: string } {
  const header = document.header as Record<string, unknown>;
  if (typeof header.id !== 'string' || !header.id.startsWith(OWN_HEADER_ID_PREFIX)) {
    throw foreign(`Het bestand is niet door Open Planner Studio begonnen (${JSON.stringify(header.id)})`);
  }
  const problem = checkValue(HEADER_VALUE, header);
  if (problem) throw invalid(`Ongeldige kop: ${problem.kind === 'invalid' ? problem.detail : 'onbekend veld'}`, { field: `header.${problem.field}` });
  const projectPath = header.id.slice(OWN_HEADER_ID_PREFIX.length);
  if (!Array.isArray(document.imports)) throw invalid('Het bestand heeft geen lijst imports', { field: 'imports' });
  if (!isRecord(document.schemas)) throw invalid('Het bestand heeft geen schemas', { field: 'schemas' });
  return { projectPath, projectGlobalId: globalIdOfPath(projectPath)! };
}

function thrown(problem: IfcxCheckProblem): IfcxReadError {
  return new IfcxReadError(problem.code, problem.detail, problem.place);
}

function nodesOf(data: readonly unknown[], sourcePathsAllowed: boolean, detectRepair = true): IfcxNode[] | undefined {
  const nodes = new Map<string, Map<IfcxAttributeName, unknown>>();
  for (const entry of data) {
    if (!isRecord(entry) || typeof entry.path !== 'string') throw invalid('Een entry heeft geen pad');
    const path = entry.path;
    for (const key of Object.keys(entry)) if (!ENTRY_KEYS.has(key)) throw foreign(`Onbekend entryveld ${key}`, { path });
    if ('children' in entry) throw foreign('Het bestand gebruikt children', { path });
    if ('inherits' in entry) throw foreign('Het bestand gebruikt inherits', { path });
    if (!isRecord(entry.attributes)) throw foreign('Een entry zonder attributen', { path });
    const previous = nodes.get(path);
    if (previous && detectRepair && isCompleteTaskContribution(path, entry.attributes)) return;
    const attributes = previous ?? new Map<IfcxAttributeName, unknown>();
    if (!path || (!sourcePathsAllowed && !isIdentityPath(path))) throw foreign('Een pad dat geen identiteitspad van Open Planner Studio is', { path });
    for (const [name, value] of Object.entries(entry.attributes)) {
      if (attributes.has(name as IfcxAttributeName)) throw foreign('Twee bijdragen van hetzelfde attribuut op één pad', { path, attribute: name });
      attributes.set(name as IfcxAttributeName, value);
    }
    nodes.set(path, attributes);
  }
  return [...nodes].map(([path, attributes]) => ({ path, attributes: attributes as Attributes }));
}

function ownNodesAmongOthers(nodes: readonly IfcxNode[], documentName: IfcxAttributeName): IfcxNode[] {
  const ownWorkplan = nodes.find(({ attributes }) => attributes.has(ATTRIBUTE.workplan) && attributes.has(documentName))?.path;
  const schedules = nodes.filter(({ attributes }) => attributes.has(ATTRIBUTE.schedule));
  const ownSchedule = schedules.find(({ attributes }) => {
    const schedule: unknown = attributes.get(ATTRIBUTE.schedule);
    return isRecord(schedule) && schedule.workplan === ownWorkplan;
  });
  const otherSchedule = (node: IfcxNode) => schedules.length > 1 && node.attributes.has(ATTRIBUTE.schedule) && node !== ownSchedule;
  return nodes.filter(node => (!node.attributes.has(ATTRIBUTE.workplan) || node.attributes.has(documentName)) && !otherSchedule(node)).map(node => {
    const links: unknown = node.attributes.get(ATTRIBUTE.links);
    if (!Array.isArray(links)) return node;
    const schedules = links.filter(link => isRecord(link) && link.relation === 'schedules');
    if (schedules.length === links.length) return node;
    const attributes = new Map(node.attributes);
    if (schedules.length) attributes.set(ATTRIBUTE.links, schedules as never); else attributes.delete(ATTRIBUTE.links);
    return { path: node.path, attributes: attributes as Attributes };
  });
}

function withoutUnreadableSharedFields(nodes: readonly IfcxNode[], legacyDocument: boolean, layout: IfcxLayout): IfcxNode[] {
  const paths = new Set(nodes.map(node => node.path));
  return nodes.map(node => {
    let attributes: Map<IfcxAttributeName, unknown> | undefined;
    for (const [name, value] of node.attributes) {
      if (!name.startsWith(PLANNING_NAMESPACE) && name !== ATTRIBUTE.metadata) continue;
      let kept = value;
      let problem = attributeValueProblem(node.path, name, kept, legacyDocument, paths, layout);
      while (problem?.code === 'invalid' && isRecord(kept)) {
        const field = problem.place.field?.split(/[.[]/)[0];
        if (!field || !hasKey(kept, field) || readBeforeOneFact(name, field)) break;
        const { [field]: _unreadable, ...rest } = kept;
        kept = rest;
        problem = attributeValueProblem(node.path, name, kept, legacyDocument, paths, layout);
      }
      if (kept !== value) (attributes ??= new Map(node.attributes)).set(name, kept);
    }
    return attributes ? { path: node.path, attributes: attributes as Attributes } : node;
  });
}

const DOCUMENT_NAMES = [OWN_ATTRIBUTE.legacy.document, OWN_ATTRIBUTE['one-fact'].document] as const;

function ownProfileVersion(data: readonly unknown[]): string | undefined {
  let workplan: { path: string; version: string; attribute: IfcxAttributeName } | undefined;
  for (const entry of data) {
    if (!isRecord(entry) || !isRecord(entry.attributes)) continue;
    const attributes = entry.attributes;
    const attribute = DOCUMENT_NAMES.find(name => hasKey(attributes, name));
    if (attribute === undefined) continue;
    if (workplan || !isRecord(attributes[ATTRIBUTE.workplan]) || typeof entry.path !== 'string' || !entry.path) return;
    const document = attributes[attribute];
    const version = isRecord(document) ? document.formatVersion : undefined;
    if (version === undefined) return;
    if (typeof version !== 'string' || !VERSION_FORM.pattern.test(version)) {
      throw invalid(`Profielversie ${JSON.stringify(version)} is geen ${VERSION_FORM.name}`, { path: entry.path, attribute, field: 'formatVersion' });
    }
    workplan = { path: entry.path, version, attribute };
  }
  if (!workplan) return;
  const place = { path: workplan.path, attribute: workplan.attribute, field: 'formatVersion' };
  const [knownMajor, knownMinor] = LATEST_PROFILE_VERSION.split('.').map(Number);
  const [major, minor] = workplan.version.split('.').map(Number);
  if (major > knownMajor || (major === knownMajor && minor > knownMinor)) {
    throw new IfcxReadError('newer-profile', `Profielversie ${workplan.version} is nieuwer dan deze app kent`, place);
  }
  if (OWN_ATTRIBUTE[layoutOf(workplan.version)].document !== workplan.attribute) {
    throw invalid(`Profielversie ${workplan.version} hoort niet in ${workplan.attribute}`, place);
  }
  return workplan.version;
}

function assertValues(nodes: readonly IfcxNode[], legacyDocument: boolean, layout: IfcxLayout): void {
  const paths = new Set(nodes.map(node => node.path));
  for (const node of nodes) {
    for (const [name, value] of node.attributes) {
      const problem = attributeValueProblem(node.path, name, value, legacyDocument, paths, layout);
      if (problem) throw thrown(problem);
    }
  }
}

function assertSchemas(schemas: unknown, nodes: readonly IfcxNode[], legacyDocument: boolean, layout: IfcxLayout): void {
  const used = new Set<string>(nodes.flatMap(node => [...node.attributes.keys()]));
  const choice = schemaChoiceOf(nodes.flatMap(node => [...node.attributes]));
  const documentName = OWN_ATTRIBUTE[layout].document;
  const documentPath = nodes.find(node => node.attributes.has(documentName))?.path;
  const problem = schemaDefinitionProblems(schemas, used, choice, legacyDocument, layout)
    .flatMap(found => (found.place.attribute !== documentName || found.place.path !== undefined ? [found]
      : documentPath === undefined ? [] : [{ ...found, place: { ...found.place, path: documentPath } }]))[0];
  if (problem) throw thrown(problem);
}

function kindOf(node: IfcxNode, layout: IfcxLayout): NodeKind {
  for (const shape of nodeShapesOf(layout)) {
    if (shape.required.every(name => node.attributes.has(name)) && [...node.attributes.keys()].every(name => shape.allowed.has(name))) return shape.kind;
  }
  throw foreign(`Een pad met attributen die samen geen planningsobject vormen: ${[...node.attributes.keys()].join(', ')}`, { path: node.path });
}

const shown = (value: unknown) => (value === undefined ? 'afwezig' : JSON.stringify(value));

interface FieldDifference {
  readonly field: string;
  readonly inFile: unknown;
  readonly wanted: unknown;
}

type Kind = 'extra' | 'changed' | 'missing';

const differenceKind = (inFile: unknown, wanted: unknown): Kind => (wanted === undefined ? 'extra' : inFile === undefined ? 'missing' : 'changed');

function fieldDifference(inFile: unknown, wanted: unknown, field: string, kind: Kind): FieldDifference | undefined {
  const at = (key: string) => (field ? `${field}.${key}` : key);
  if (isRecord(inFile) && isRecord(wanted)) {
    for (const key of new Set([...Object.keys(wanted), ...Object.keys(inFile)])) {
      const difference = fieldDifference(inFile[key], wanted[key], at(key), kind);
      if (difference) return difference;
    }
    return undefined;
  }
  if (Array.isArray(inFile) && Array.isArray(wanted)) {
    for (let i = 0; i < Math.max(inFile.length, wanted.length); i++) {
      const difference = fieldDifference(inFile[i], wanted[i], `${field}[${i}]`, kind);
      if (difference) return difference;
    }
    return undefined;
  }
  return inFile === wanted || differenceKind(inFile, wanted) !== kind ? undefined : { field, inFile, wanted };
}

type Entry = { readonly path: string; readonly attributes: Readonly<Record<string, unknown>> };

function sameValue(inFile: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) {
    if (!Array.isArray(inFile) || inFile.length !== wanted.length) return false;
    for (let i = 0; i < wanted.length; i++) if (!sameValue(inFile[i], wanted[i])) return false;
    return true;
  }
  if (isRecord(wanted)) {
    if (!isRecord(inFile)) return false;
    const keys = Object.keys(wanted);
    if (keys.length !== Object.keys(inFile).length) return false;
    for (const key of keys) if (!hasKey(inFile, key) || !sameValue(inFile[key], wanted[key])) return false;
    return true;
  }
  return inFile === wanted;
}

function sameFile(document: Record<string, unknown>, own: IfcxDocument): boolean {
  const header = document.header as Record<string, unknown>;
  return COMPARED_HEADER_KEYS.every(key => header[key] === own.header[key])
    && sameValue(document.schemas, own.schemas) && sameValue(document.data, own.data);
}

const preciseFirst = (names: readonly string[]) => [...names.filter(name => name.startsWith(OPS_NAMESPACE)), ...names.filter(name => !name.startsWith(OPS_NAMESPACE))];

interface Located {
  readonly place: IfcxErrorPlace;
  readonly detail: (objectAt: (path: string) => string) => string;
}

function firstDifference(document: Record<string, unknown>, own: IfcxDocument, kind: Kind): Located | undefined {
  const differs = (inFile: unknown, wanted: unknown) => inFile !== wanted && differenceKind(inFile, wanted) === kind;
  const header = document.header as Record<string, unknown>;
  for (const key of COMPARED_HEADER_KEYS) {
    if (!differs(header[key], own.header[key])) continue;
    return { place: { field: `header.${key}` }, detail: () => `Het project: de kop heeft ${key} ${shown(header[key])}, de eigen schrijver schrijft ${shown(own.header[key])}` };
  }
  const schemas = fieldDifference(document.schemas, own.schemas, '', kind);
  if (schemas) {
    return { place: { field: `schemas.${schemas.field}` }, detail: () => `De schema's: ${schemas.field} is ${shown(schemas.inFile)}, de eigen schrijver schrijft ${shown(schemas.wanted)}` };
  }
  const data = document.data as Entry[];
  for (let index = 0; index < Math.max(data.length, own.data.length); index++) {
    const inFile = data[index], wanted = own.data[index] as Entry | undefined;
    if (wanted === undefined) {
      if (kind !== 'extra') continue;
      return { place: { path: inFile.path }, detail: objectAt => `${objectAt(inFile.path)} schrijft de eigen schrijver niet` };
    }
    if (inFile === undefined) {
      if (kind !== 'missing') continue;
      return { place: { path: wanted.path }, detail: objectAt => `Het bestand mist ${objectAt(wanted.path)}` };
    }
    if (inFile.path !== wanted.path) {
      if (kind !== 'changed') continue;
      return { place: { path: inFile.path, field: 'path' }, detail: objectAt => `${objectAt(inFile.path)} staat op plaats ${index}, waar de eigen schrijver ${objectAt(wanted.path)} schrijft` };
    }
    for (const name of preciseFirst([...new Set([...Object.keys(wanted.attributes), ...Object.keys(inFile.attributes)])])) {
      const difference = fieldDifference(inFile.attributes[name], wanted.attributes[name], '', kind);
      if (!difference) continue;
      return {
        place: { path: inFile.path, attribute: name, ...(difference.field ? { field: difference.field } : {}) },
        detail: objectAt => `${objectAt(inFile.path)}: ${difference.field || name} is ${shown(difference.inFile)}, de eigen schrijver schrijft ${shown(difference.wanted)}`,
      };
    }
  }
  return undefined;
}

function writerRefusal<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (!(error instanceof IfcxWriteRefusedError)) throw error;
    throw invalid(`De eigen schrijver schrijft deze planning niet: ${error.message}`, error.place.path || error.place.field ? error.place : { field: error.fields[0] });
  }
}

function firstTextDifference(text: string, own: string): Located {
  let offset = 0;
  while (offset < text.length && text[offset] === own[offset]) offset++;
  const line = text.slice(text.lastIndexOf('\n', offset - 1) + 1, text.indexOf('\n', offset) === -1 ? text.length : text.indexOf('\n', offset));
  let path: string | undefined;
  try {
    const entry: unknown = JSON.parse(line.trim().replace(/,$/, ''));
    if (isRecord(entry) && typeof entry.path === 'string') path = entry.path;
  } catch { path = undefined; }
  return {
    place: { ...(path !== undefined ? { path } : {}), offset },
    detail: objectAt => `${path === undefined ? 'Het bestand' : objectAt(path)} is anders geschreven dan de eigen schrijver het schrijft, vanaf teken ${offset}`,
  };
}

function differenceFrom(text: string, document: Record<string, unknown>, own: OwnFile): Located | undefined {
  const ownText = serializeIfcx({ ...own.document, header: { ...own.document.header, timestamp: (document.header as Record<string, unknown>).timestamp as string } });
  if (sameFile(document, own.document) && ownText === text) return undefined;
  writerRefusal(own.assertAttributeValues);
  return firstDifference(document, own.document, 'extra') ?? firstDifference(document, own.document, 'changed')
    ?? firstDifference(document, own.document, 'missing') ?? (ownText === text ? undefined : firstTextDifference(text, ownText));
}

function readNode<W, R>(node: IfcxNode, attributes: readonly (readonly [IfcxAttributeName, readonly IfcxField<W, R>[]])[], target: R): void {
  for (const [name, fields] of attributes) readFields(fields, (node.attributes.get(name) as Record<string, unknown> | undefined) ?? {}, target);
}

interface OriginalTaskHierarchy {
  readonly parents: ReadonlyMap<string, { ops: string; shared: string }>;
  readonly places: ReadonlyMap<string, number | undefined>;
}

function restoreTaskPlace(ops: Record<string, unknown>, place: number | undefined): void {
  if (place === undefined) { delete ops.place; return; }
  if (hasKey(ops, 'place')) { ops.place = place; return; }
  const withPlace: Record<string, unknown> = { ...ops, place };
  for (const key of Object.keys(ops)) delete ops[key];
  for (const { key } of TASK_FIELDS) if (hasKey(withPlace, key)) ops[key] = withPlace[key];
}

function assertOwnProjection(text: string, document: Record<string, unknown>, read: IfcxImportResult, legacyDocument: boolean, question: unknown, form: IfcxFileForm,
  originalHierarchy?: OriginalTaskHierarchy, originalPaths?: ReadonlyMap<string, string>): void {
  const own = writerRefusal(() => ownFileFor(read, new Date(0), 'deferred', undefined, undefined, form));
  const expected = legacyDocument ? { ...own, document: legacyDocumentProjection(own.document, question) } : own;
  if (originalHierarchy) {
    for (const entry of expected.document.data) {
      const parents = originalHierarchy.parents.get(entry.path);
      const ops = entry.attributes[ATTRIBUTE.opsTask];
      if (!ops) continue;
      if (parents) {
        ops.parent = parents.ops;
        entry.attributes[ATTRIBUTE.activity]!.parent = parents.shared;
      }
      if (originalHierarchy.places.has(entry.path)) restoreTaskPlace(ops, originalHierarchy.places.get(entry.path));
    }
  }
  const original = originalPaths ? { ...expected, document: { ...expected.document,
    data: expected.document.data.map(entry => ({ ...entry, path: originalPaths.get(entry.path) ?? entry.path })),
  } } : expected;
  const difference = differenceFrom(text, document, original);
  if (!difference) return;
  const labels = objectLabels(read, (kind, id) => read.ifcGlobalIds![ifcObjectSeed(kind, id)]);
  throw invalid(difference.detail(path => labels.get(path) ?? path), difference.place);
}

export interface OwnIfcxFile {
  readonly planning: IfcxImportResult;
  readonly schemaVersion?: string;
}

function tolerantDocument(text: string): ReturnType<typeof parseDocument> & { original: ReturnType<typeof parseIfcx> } {
  const original = parseIfcx(text);
  const profileVersion = ownProfileVersion(original.data);
  if (profileVersion === undefined) throw foreign('Het bestand bevat geen planning van Open Planner Studio');
  return { document: ownPartOf(original, layoutOf(profileVersion)), profileVersion, original };
}

function readOwnText(text: string, checked: boolean, tolerant = false): OwnIfcxFile {
  const parsed = tolerant ? tolerantDocument(text) : { ...parseDocument(text), original: undefined };
  const { document, profileVersion } = parsed;
  const header = headerOf(document);
  const data = document.data as unknown[];
  const sourcePathsAllowed = tolerant || (profileAtLeast(profileVersion, MODEL_PROFILE_VERSION) && data.some(entry =>
    isRecord(entry) && isRecord(entry.attributes) && hasKey(entry.attributes, ATTRIBUTE.modelSource)));
  let pathRepairs: ReturnType<typeof repairDuplicateTaskPaths>;
  let nodes = nodesOf(data, sourcePathsAllowed);
  if (!nodes) {
    pathRepairs = repairDuplicateTaskPaths(data, ownPathGlobalId, header.projectGlobalId);
    nodes = nodesOf(pathRepairs?.data ?? data, sourcePathsAllowed, false)!;
  }
  const legacyDocument = !profileAtLeast(profileVersion, MODEL_PROFILE_VERSION) && usesLegacyDocumentSchema(document.schemas);
  const layout = layoutOf(profileVersion);
  const oneFact = layout === 'one-fact';
  const ownName = OWN_ATTRIBUTE[layout];
  if (tolerant) nodes = withoutUnreadableSharedFields(ownNodesAmongOthers(nodes, ownName.document), legacyDocument, layout);
  if (checked) assertValues(nodes, legacyDocument, layout);
  if (!tolerant) assertSchemas(document.schemas, nodes, legacyDocument, layout);
  const work = new Map<string, IfcxWork>();
  for (const { path, attributes } of nodes) {
    const value = attributes.get(ATTRIBUTE.work);
    if (value) work.set(path, value);
  }
  if (work.size) nodes = nodes.filter(({ attributes }) => attributes.size > 1 || !attributes.has(ATTRIBUTE.work));
  const byKind = new Map<NodeKind, IfcxNode[]>();
  const kindAt = new Map<string, NodeKind>();
  for (const node of nodes) {
    const kind = kindOf(node, layout);
    if (!profileAtLeast(profileVersion, MODEL_PROFILE_VERSION) && (node.attributes.has(ATTRIBUTE.modelSource) || node.attributes.has(ATTRIBUTE.links))) {
      throw invalid(`De bronverwijzing en bouwdeelkoppelingen vereisen profiel ${MODEL_PROFILE_VERSION} of hoger`, { path: node.path, attribute: ownName.document, field: 'formatVersion' });
    }
    kindAt.set(node.path, kind);
    const list = byKind.get(kind);
    if (list) list.push(node); else byKind.set(kind, [node]);
  }
  const of = (kind: NodeKind) => byKind.get(kind) ?? [];
  const single = (kind: NodeKind) => (of(kind).length > 1 ? { path: of(kind)[1].path } : { field: 'data' });
  if (of('workplan').length !== 1) throw foreign(`Het bestand heeft ${of('workplan').length} werkplannen van Open Planner Studio`, single('workplan'));
  if (of('schedule').length !== 1) throw invalid(`Het bestand heeft ${of('schedule').length} werkschema's`, single('schedule'));
  const reference = (path: string | undefined, kind: NodeKind, place: IfcxErrorPlace): string | undefined => {
    if (path === undefined) return undefined;
    if (kindAt.get(path) !== kind) throw invalid(`Verwijzing naar ${path} is geen ${kind}`, place);
    return path;
  };

  const workplan = of('workplan')[0];
  const schedule = of('schedule')[0];
  const project = emptyProject();
  const documentTarget: DocumentReadTarget = {
    project, projectPath: header.projectPath, calendarPath: '', minuteModelPending: false, importPristine: false, literalCalendarPaths: [],
    structure: emptyStructure(),
    comparedBaselinePaths: [undefined, undefined], removedTasks: {}, p6Source: {},
  };
  const documentFields = workplan.attributes.get(ownName.document)!;
  const modelSource = workplan.attributes.get(ATTRIBUTE.modelSource);
  readNode(workplan, oneFact ? [
    [ATTRIBUTE.workplan, WORKPLAN_LAYOUT.workplan], [ATTRIBUTE.metadata, WORKPLAN_LAYOUT.metadata],
    [ATTRIBUTE.embeddedFile, WORKPLAN_LAYOUT.source], [ATTRIBUTE.oneFactP6Source, WORKPLAN_LAYOUT.p6Source], [ownName.document, WORKPLAN_LAYOUT.own],
  ] : [[ATTRIBUTE.document, DOCUMENT_FIELDS]], documentTarget);
  const documentPlace = { path: workplan.path, attribute: oneFact ? ATTRIBUTE.workplan : ATTRIBUTE.document };

  const projectCalendarPath = reference(documentTarget.calendarPath, 'calendar', { ...documentPlace, field: 'calendar' })!;
  const calendarTargets: CalendarReadTarget[] = of('calendar').map(node => {
    const target: CalendarReadTarget = { calendar: emptyCalendar(), isProjectCalendar: node.path === projectCalendarPath, path: node.path };
    readNode(node, oneFact ? [[ATTRIBUTE.calendar, CALENDAR_LAYOUT.shared], [ownName.calendar, CALENDAR_LAYOUT.own]]
      : [[ATTRIBUTE.opsCalendar, CALENDAR_FIELDS]], target);
    return target;
  });
  const calendarIdAt = new Map(calendarTargets.map(target => [target.path, target.calendar.id]));
  const projectCalendar = calendarTargets.find(target => target.isProjectCalendar)!.calendar;
  project.calendarId = projectCalendar.id;
  const resourceCalendars: WorkCalendar[] = calendarTargets.filter(target => !target.isProjectCalendar).map(target => target.calendar);
  const ifcLiteralCalendarIds = documentTarget.literalCalendarPaths.map((path, index) => calendarIdAt.get(
    reference(path, 'calendar', { ...documentPlace, field: `literalCalendars[${index}]` })!)!);

  const elementLinks = new Map<string, ElementLink[]>();
  const workReferences = new Map<string, readonly IfcxWorkReference[]>();
  const taskNodes = of('task');
  const taskTargets: TaskReadTarget[] = taskNodes.map(node => {
    const target: TaskReadTarget = { task: emptyTask(), path: node.path, unrecorded: [] };
    readNode(node, oneFact ? [[ATTRIBUTE.activity, TASK_LAYOUT.shared], [ownName.task, TASK_LAYOUT.own]] : [[ATTRIBUTE.opsTask, TASK_FIELDS]], target);
    if (oneFact) TASK_LAYOUT.complete(target);
    const links = node.attributes.get(ATTRIBUTE.links);
    if (links?.length) elementLinks.set(target.task.id, links.map(({ target }) => ({ direction: 'output', found: false, target })));
    const references = node.attributes.get(ATTRIBUTE.workReference);
    if (references?.length) workReferences.set(target.task.id, references);
    return target;
  });
  const taskIdAt = new Map(taskTargets.map(target => [target.path, target.task.id]));
  const taskById = new Map(taskTargets.map(target => [target.task.id, target.task]));
  let originalParents: Map<string, { ops: string; shared: string }> | undefined;
  let affectedParents: Set<string> | undefined;
  let alternateParents: Map<string, string[]> | undefined;
  let repairs: IfcPlanningRepair[] | undefined = pathRepairs?.repairs;
  const childrenOf = new Map<string, TaskReadTarget[]>();
  for (let i = 0; i < taskTargets.length; i++) {
    const target = taskTargets[i];
    const place = { path: target.path, attribute: oneFact ? ATTRIBUTE.activity : ATTRIBUTE.opsTask };
    const parentPath = reference(target.parentPath, 'task', { ...place, field: 'parent' });
    const sharedParent = taskNodes[i].attributes.get(ATTRIBUTE.activity)?.parent;
    if (!oneFact && parentPath && typeof sharedParent === 'string' && sharedParent !== parentPath && taskIdAt.has(sharedParent)) {
      (originalParents ??= new Map()).set(target.path, { ops: parentPath, shared: sharedParent });
      const alternate = taskIdAt.get(sharedParent)!;
      (alternateParents ??= new Map()).set(target.task.id, [alternate]);
      (affectedParents ??= new Set()).add(alternate).add(taskIdAt.get(parentPath)!);
    }
    target.task.parentId = parentPath === undefined ? null : taskIdAt.get(parentPath)!;
    const calendarPath = reference(target.calendarPath, 'calendar', { ...place, field: 'calendar' });
    if (calendarPath !== undefined) target.task.calendarId = calendarIdAt.get(calendarPath)!;
  }
  const resolvedParents = resolveAcyclicParents(taskById, alternateParents);
  if (!resolvedParents) {
    throw invalid('De IFCX-taakboom bevat een cyclus zonder bruikbare andere ouder', { attribute: oneFact ? ATTRIBUTE.activity : ATTRIBUTE.opsTask, field: 'parent' });
  }
  const originalPlaces = affectedParents && new Map<string, number | undefined>();
  for (const target of taskTargets) {
    const { task } = target;
    if (resolvedParents.has(task.id)) task.parentId = resolvedParents.get(task.id)!;
    if (task.parentId === null) continue;
    if (affectedParents?.has(task.parentId)) originalPlaces!.set(target.path, target.place);
    const siblings = childrenOf.get(task.parentId);
    if (siblings) siblings.push(target); else childrenOf.set(task.parentId, [target]);
    if (originalParents?.has(target.path)) {
      const parent = taskById.get(task.parentId)!;
      (repairs ??= []).push({ kind: 'parent', task: task.name || task.id, parent: parent.name || parent.id });
    }
  }
  for (const target of taskTargets) {
    const { task } = target;
    task.childIds = childrenInPlace(childrenOf.get(task.id) ?? [], child => child.place).map(child => child.task.id);
    const calendar = resolveCalendar(task.calendarId, resourceCalendars, projectCalendar);
    if (!target.timeInFile?.has('scheduleDuration') && hourDurationIsDerived(task, calendar)) {
      task.time.scheduleDuration = hourTaskScheduleDuration(task.time.durationMinutes!, calendar);
    }
    if (!target.timeInFile?.has('remainingTime') && remainingIsDerived(task.time)) task.time.remainingTime = hourRemainingDays(task.time, task.time.remainingMinutes!);
  }

  const startsMovedByOthers: Record<string, string> = {};
  taskTargets.forEach(({ task }, i) => {
    const start = taskNodes[i].attributes.get(ATTRIBUTE.activity)?.start;
    if (typeof start === 'string' && task.childIds.length === 0 && taskWindow(task).start !== start) startsMovedByOthers[task.id] = start;
  });

  const sequenceTargets: SequenceReadTarget[] = of('sequence').map(node => {
    const target: SequenceReadTarget = { sequence: emptySequence(), path: node.path, predecessorPath: '', successorPath: '' };
    readNode(node, oneFact ? [[ATTRIBUTE.sequence, SEQUENCE_LAYOUT.shared], [ownName.sequence, SEQUENCE_LAYOUT.own]]
      : [[ATTRIBUTE.opsSequence, SEQUENCE_FIELDS]], target);
    const place = { path: node.path, attribute: oneFact ? ATTRIBUTE.sequence : ATTRIBUTE.opsSequence };
    target.sequence.predecessorId = taskIdAt.get(reference(target.predecessorPath, 'task', { ...place, field: oneFact ? 'relatingProcess' : 'predecessor' })!)!;
    target.sequence.successorId = taskIdAt.get(reference(target.successorPath, 'task', { ...place, field: oneFact ? 'relatedProcess' : 'successor' })!)!;
    return target;
  });

  const resourceTargets: ResourceReadTarget[] = of('resource').map(node => {
    const target: ResourceReadTarget = { resource: emptyResource(), path: node.path };
    readNode(node, oneFact ? [[ATTRIBUTE.resource, RESOURCE_LAYOUT.shared], [ownName.resource, RESOURCE_LAYOUT.own]]
      : [[ATTRIBUTE.opsResource, RESOURCE_FIELDS]], target);
    return target;
  });
  const resourceIdAt = new Map(resourceTargets.map(target => [target.path, target.resource.id]));
  for (const target of resourceTargets) {
    const place = { path: target.path, attribute: oneFact ? ATTRIBUTE.resource : ATTRIBUTE.opsResource };
    const parentPath = reference(target.parentPath, 'resource', { ...place, field: 'parent' });
    if (parentPath !== undefined) target.resource.parentId = resourceIdAt.get(parentPath)!;
    const calendarPath = reference(target.calendarPath, 'calendar', { ...place, field: 'calendar' });
    if (calendarPath !== undefined) target.resource.calendarId = calendarIdAt.get(calendarPath)!;
  }

  const assignmentTargets: AssignmentReadTarget[] = of('assignment').map(node => {
    const target: AssignmentReadTarget = { assignment: emptyAssignment(), path: node.path, taskPath: '', resourcePath: '' };
    readNode(node, oneFact ? [[ATTRIBUTE.assignment, ASSIGNMENT_LAYOUT.shared], [ownName.assignment, ASSIGNMENT_LAYOUT.own]]
      : [[ATTRIBUTE.opsAssignment, ASSIGNMENT_FIELDS]], target);
    const place = { path: node.path, attribute: oneFact ? ATTRIBUTE.assignment : ATTRIBUTE.opsAssignment };
    target.assignment.taskId = taskIdAt.get(reference(target.taskPath, 'task', { ...place, field: oneFact ? 'relatingProcess' : 'task' })!)!;
    target.assignment.resourceId = resourceIdAt.get(reference(target.resourcePath, 'resource', { ...place, field: oneFact ? 'relatedResource' : 'resource' })!)!;
    return target;
  });

  const baselineStarts: Record<string, string> = Object.create(null);
  const baselineTargets: BaselineReadTarget[] = of('baseline').map(node => {
    const target: BaselineReadTarget = { baseline: emptyBaseline(), path: node.path, rowTaskPaths: [] };
    readNode(node, oneFact ? [[ATTRIBUTE.baseline, BASELINE_LAYOUT.shared], [ownName.baseline, BASELINE_LAYOUT.own]]
      : [[ATTRIBUTE.opsBaseline, BASELINE_FIELDS]], target);
    const start = node.attributes.get(ATTRIBUTE.baseline)?.start;
    if ((modelSource || tolerant) && typeof start === 'string' && !baselineStart(target.baseline)) baselineStarts[target.baseline.id] = start;
    target.rowTaskPaths.forEach((path, index) => {
      const taskPath = reference(path, 'task', { path: node.path, attribute: oneFact ? ATTRIBUTE.baseline : ATTRIBUTE.opsBaseline, field: `tasks[${index}].task` });
      if (taskPath !== undefined) target.baseline.tasks[index].taskId = taskIdAt.get(taskPath)!;
    });
    return target;
  });
  const baselineIdAt = new Map(baselineTargets.map(target => [target.path, target.baseline.id]));
  const baselineIdOf = (path: string | undefined, field: string): string | null => {
    const at = reference(path, 'baseline', { ...documentPlace, field });
    return at === undefined ? null : baselineIdAt.get(at)!;
  };
  const activeBaselineId = baselineIdOf(documentTarget.activeBaselinePath, 'activeBaseline');
  const [comparedFirst, comparedSecond] = documentTarget.comparedBaselinePaths;
  const comparedBaselineIds: [string | null, string | null] = [
    baselineIdOf(comparedFirst, 'comparedBaselines.1'), baselineIdOf(comparedSecond, 'comparedBaselines.2'),
  ];

  const tasks = taskTargets.map(target => target.task);
  const sequences: Sequence[] = sequenceTargets.map(target => target.sequence);
  const resources = resourceTargets.map(target => target.resource);
  const assignments = assignmentTargets.map(target => target.assignment);
  reconstructResourceIds(tasks, assignments);
  const usedGlobalIds = new Set([header.projectGlobalId]);
  const globalIdAt = new Map<string, string>();
  const sourcePaths = new Map<string, string>();
  for (const { path, attributes } of nodes) {
    const identity = attributes.get(ATTRIBUTE.sourceIdentity);
    if (identity && ((!modelSource && !tolerant) || !profileAtLeast(profileVersion, SOURCE_IDENTITY_PROFILE_VERSION))) {
      throw invalid('Een bronidentiteit vereist een bronverwijzing en profiel 1.10.0 of hoger', { path, attribute: ATTRIBUTE.sourceIdentity });
    }
    const guid = identity?.globalId ?? (modelSource || tolerant
      ? availablePathGlobalId(path, kindAt.get(path)!, usedGlobalIds)
      : globalIdOfPath(path)!);
    usedGlobalIds.add(guid);
    globalIdAt.set(path, guid);
    const sourcePath = identity?.sourcePath ?? path;
    if (sourcePath !== pathOfGlobalId(guid)) sourcePaths.set(guid, sourcePath);
  }
  const ifcGlobalIds: Record<string, string> = {
    [ifcObjectSeed('proj', project.id)]: header.projectGlobalId,
    [ifcObjectSeed('wp', project.id)]: globalIdAt.get(workplan.path)!,
    [ifcObjectSeed('ws', project.id)]: globalIdAt.get(schedule.path)!,
  };
  for (const target of calendarTargets) ifcGlobalIds[ifcObjectSeed('cal', target.calendar.id)] = globalIdAt.get(target.path)!;
  for (const target of taskTargets) ifcGlobalIds[ifcObjectSeed('task', target.task.id)] = globalIdAt.get(target.path)!;
  for (const target of sequenceTargets) ifcGlobalIds[ifcObjectSeed('seq', target.sequence.id)] = globalIdAt.get(target.path)!;
  for (const target of resourceTargets) ifcGlobalIds[ifcObjectSeed('res', target.resource.id)] = globalIdAt.get(target.path)!;
  for (const target of assignmentTargets) ifcGlobalIds[ifcObjectSeed('asgn', target.assignment.id)] = globalIdAt.get(target.path)!;
  for (const target of baselineTargets) ifcGlobalIds[ifcObjectSeed('bl', target.baseline.id)] = globalIdAt.get(target.path)!;

  const recordedFields: NonNullable<ImportResult['recordedFields']> = Object.create(null);
  for (const target of taskTargets) recordedFields[target.task.id] = recordedFieldsOf(target.task, target.unrecorded);

  const imports = document.imports as unknown[];
  const others = otherImports(imports);
  const p6 = documentTarget.p6Source;
  const p6Source = p6.data !== undefined && p6.byteLength !== undefined && p6.sha256 !== undefined && p6.project !== undefined
    ? { data: p6.data, byteLength: p6.byteLength, sha256: p6.sha256, project: p6.project } : undefined;
  const library = documentTarget.library && (() => {
    const { items, ...head } = documentTarget.library!;
    const idAt = new Map([...calendarTargets.map(target => [target.path, target.calendar.id] as const), ...resourceIdAt]);
    return { pool: { ...head, calendars: resourceCalendars, resources },
      itemIds: Object.fromEntries(items.flatMap(({ node, id }) => (idAt.has(node) ? [[idAt.get(node)!, id]] : []))) };
  })();
  const read: IfcxImportResult = {
    project, calendar: projectCalendar, tasks, sequences, resources, assignments,
    ...(repairs ? { ifcPlanningRepairs: repairs } : {}),
    ...(modelSource !== undefined ? { modelSource } : {}),
    ...(sourcePaths.size ? { sourcePaths: Object.fromEntries(sourcePaths) } : {}),
    ...(Object.keys(baselineStarts).length ? { baselineStarts } : {}),
    ...(elementLinks.size ? { elementLinks } : {}),
    ...(work.size ? { work } : {}),
    ...(workReferences.size ? { workReferences } : {}),
    ...(others.length ? { otherImports: others } : {}),
    ...(p6Source ? { p6Source } : {}),
    ...(library ? { libraryPool: library.pool, libraryItemIds: library.itemIds } : {}),
    ...(documentTarget.timeModel !== undefined ? { timeModel: documentTarget.timeModel } : {}),
    ...(documentTarget.minuteModelPending ? { minuteModelPending: true } : {}),
    ...documentTarget.structure, resourceCalendars,
    baselines: baselineTargets.map(target => target.baseline), activeBaselineId, comparedBaselineIds,
    recordedFields, recordedTimesOrigin: 'ifc-own', importPristine: documentTarget.importPristine,
    ...(documentTarget.recordedSourceFormat !== undefined ? { recordedSourceFormat: documentTarget.recordedSourceFormat } : {}),
    ifcGlobalIds,
    ...(Object.keys(documentTarget.removedTasks).length > 0 ? { baselineOrphanGuids: documentTarget.removedTasks } : {}),
    ...(ifcLiteralCalendarIds.length > 0 ? { ifcLiteralCalendarIds } : {}),
    ...(Object.keys(startsMovedByOthers).length > 0 ? { startsMovedByOthers } : {}),
  };
  if (checked && !tolerant) assertOwnProjection(text, document, read, legacyDocument, documentFields.ifcSchemaUnconfirmed,
    { imports, beforeSchemaImport: !profileAtLeast(profileVersion, SCHEMA_IMPORT_PROFILE_VERSION),
      beforePlanningMembership: !profileAtLeast(profileVersion, PLANNING_MEMBERSHIP_PROFILE_VERSION), layout },
    originalParents && { parents: originalParents, places: originalPlaces! }, pathRepairs?.originalPaths);
  const schemaVersion = schemaVersionOf(parsed.original ?? document);
  return { planning: read, ...(schemaVersion !== undefined && { schemaVersion }) };
}

export function readIfcxText(text: string, checked = true): IfcxImportResult {
  return readOwnText(text, checked).planning;
}

export function readOwnIfcx(bytes: Uint8Array): OwnIfcxFile {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw invalid('Het bestand begint met een UTF-8-BOM, die de eigen schrijver niet schrijft', { offset: 0 });
  }
  return readOwnText(decodeIfcx(bytes), true);
}

export function readOwnPartOfIfcx(text: string): OwnIfcxFile {
  return readOwnText(text, true, true);
}

export function readIfcx(bytes: Uint8Array): IfcxImportResult {
  return readOwnIfcx(bytes).planning;
}

export function classifyIfcx(bytes: Uint8Array): IfcxClassification {
  return classifyIfcxRead(() => readIfcx(bytes));
}

export function classifyIfcxRead(read: () => IfcxImportResult): IfcxClassification {
  try {
    read();
    return 'own';
  } catch (error) {
    if (!(error instanceof IfcxReadError)) return 'unreadable';
    if (error.code === 'foreign') return 'foreign';
    if (error.code === 'not-ifcx') return 'not-ifcx';
    return 'unreadable';
  }
}
