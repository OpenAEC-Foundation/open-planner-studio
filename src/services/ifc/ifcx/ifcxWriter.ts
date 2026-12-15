import { errorText } from '@/utils/errors';
import { hasOwn } from '@/utils/guards';
import { readIFC } from '../ifcReader';
import { resolveAcyclicParents } from '../acyclicParents';
import { ifcObjectSeed, plainWriteLiteralCalendarIds, writeIFCWithChoices, type WriteIFCInput } from '../ifcWriter';
import type { ImportResult } from '@/services/importTypes';
import { baselineStart } from '@/types/baseline';
import { buildWriteIFCInput, documentDataFromImport } from '@/services/documentData';
import { intendedGlobalIds, type PlanningModel } from './identity';
import { stepAssignmentIds } from '../assignmentKeys';
import { selfCheckDifferences } from './selfCheck';
import { unsupportedContent } from './unsupportedContent';
import { IfcxWriteRefusedError } from './ifcxErrors';
import { readIfcx } from './ifcxReader';
import { assertIdentity, ownFileFor, type CanonicalPlanning } from './ownFile';
import { serializeIfcx } from './projection';
import { savedModelReferences, type IfcxModelReferences } from './modelReferences';
import { canonicalContext, directPlanning, outsideDirectClass } from './directPlanning';
import { recordedFieldsOf, unrecordedOf } from './recordedFields';

export type { IfcxDocument, IfcxEntry, IfcxHeader } from './projection';

function assignmentIds(model: PlanningModel): string[] {
  const globalIds = intendedGlobalIds(model);
  return stepAssignmentIds(model.assignments ?? [], id => globalIds.get(ifcObjectSeed('res', id))!);
}

function stepReading(given: WriteIFCInput & IfcxModelReferences): { reading: ImportResult; literalCalendarIds: string[] } {
  const { createdAt, modifiedAt } = given.project;
  let read: ImportResult;
  let literalCalendarIds: string[];
  try {
    const written = writeIFCWithChoices(given);
    literalCalendarIds = written.literalCalendarIds;
    read = readIFC(written.content, {}, { projectTimestampFallback: { createdAt, modifiedAt } });
  } catch (error) {
    throw new IfcxWriteRefusedError('invalid', `Opslaan als IFC weigert deze planning: ${errorText(error)}`, ['planning']);
  }
  const ids = assignmentIds(read);
  const step = { ...read, assignments: read.assignments.map((a, i) => ({ ...a, id: ids[i] })) };
  const ifcGlobalIds: Record<string, string> = { ...step.ifcGlobalIds };
  if (given.modelSource && given.ifcGlobalIds) {
    const inputIds = given.ifcGlobalIds;
    assignmentIds(given).forEach((canonical, index) => {
      const guid = inputIds[ifcObjectSeed('asgn', given.assignments![index].id)];
      if (guid) ifcGlobalIds[ifcObjectSeed('asgn', canonical)] = guid;
    });
    for (const baseline of step.baselines ?? []) {
      const seed = ifcObjectSeed('bl', baseline.id);
      if (inputIds[seed]) ifcGlobalIds[seed] = inputIds[seed];
    }
  }
  for (const [seed, globalId] of intendedGlobalIds(step)) if (!ifcGlobalIds[seed]) ifcGlobalIds[seed] = globalId;
  const recordedFields = Object.fromEntries(step.tasks.map(task => {
    const kept = step.recordedFields?.[task.id] ?? [];
    const named = given.recordedFields && hasOwn(given.recordedFields, task.id) ? given.recordedFields[task.id] : undefined;
    return [task.id, recordedFieldsOf(task, unrecordedOf(task, named === undefined ? kept : kept.filter(key => named.includes(key))))];
  }));
  return { reading: { ...step, ifcGlobalIds, recordedFields }, literalCalendarIds };
}

function stepPlanningWithChoices(given: WriteIFCInput & IfcxModelReferences): { planning: CanonicalPlanning; literalCalendarIds: string[] } {
  const { reading, literalCalendarIds } = stepReading(given);
  delete reading.project.ifcSchemaUnconfirmed;
  const { writeMode, minuteModelPending, ...loaded } = buildWriteIFCInput(documentDataFromImport(structuredClone(reading)), 'planOnly');
  const { milestonesAtDayEnd, ...hintsLeft } = reading;
  return {
    planning: { ...hintsLeft, ...loaded, ...(minuteModelPending ? { minuteModelPending } : {}), recordedFields: reading.recordedFields },
    literalCalendarIds,
  };
}

const stepPlanning = (given: WriteIFCInput & IfcxModelReferences): CanonicalPlanning => stepPlanningWithChoices(given).planning;

function fileFrom(given: WriteIFCInput & IfcxModelReferences, planning: CanonicalPlanning): CanonicalPlanning & IfcxModelReferences {
  const unsupported = unsupportedContent(planning);
  if (unsupported.length > 0) {
    const named = unsupported.map(item => (item.objects.length > 0 ? `${item.field} (${item.objects.join(', ')})` : item.field));
    throw new IfcxWriteRefusedError('unsupported', `IFCX draagt deze gegevens nog niet: ${named.join(', ')}`, unsupported.map(item => item.field));
  }
  const paths = Object.fromEntries(Object.values(planning.ifcGlobalIds ?? {}).flatMap(guid =>
    given.sourcePaths?.[guid] === undefined ? [] : [[guid, given.sourcePaths[guid]]]));
  const baselineStarts = Object.fromEntries((planning.baselines ?? []).flatMap(baseline => {
    const start = given.baselineStarts?.[baseline.id];
    return start && !baselineStart(baseline) ? [[baseline.id, start]] : [];
  }));
  return { ...planning, ...savedModelReferences(given, given.tasks), ...(Object.keys(paths).length ? { sourcePaths: paths } : {}),
    ...(Object.keys(baselineStarts).length ? { baselineStarts } : {}) };
}

function checkedGiven(given: WriteIFCInput & IfcxModelReferences): ReadonlyMap<string, string> {
  const intended = intendedGlobalIds(given);
  assertIdentity(given, (kind, id) => intended.get(ifcObjectSeed(kind, id))!);
  if (!resolveAcyclicParents(new Map(given.tasks.map(task => [task.id, task])))) {
    throw new IfcxWriteRefusedError('inconsistent', 'De IFCX-taakboom bevat een cyclus', ['parent']);
  }
  return intended;
}

export function filePlanning(given: WriteIFCInput & IfcxModelReferences): CanonicalPlanning & IfcxModelReferences {
  const intended = checkedGiven(given);
  return fileFrom(given, directOrNothing(given, intended)?.planning ?? stepPlanning(given));
}

function literalOf(given: WriteIFCInput): string[] | undefined {
  try {
    return plainWriteLiteralCalendarIds(given);
  } catch {
    return undefined;
  }
}

type Direct = { readonly planning: CanonicalPlanning; readonly literalCalendarIds: string[] };

function directOrNothing(given: WriteIFCInput & IfcxModelReferences, intended: ReadonlyMap<string, string>): Direct | undefined {
  try {
    if (outsideDirectClass(given) !== undefined) return undefined;
    const literalCalendarIds = literalOf(given);
    if (!literalCalendarIds) return undefined;
    const planning = directPlanning(given, stepPlanning, intended, literalCalendarIds);
    return planning && { planning, literalCalendarIds };
  } catch {
    return undefined;
  }
}

function directFileText(file: CanonicalPlanning & IfcxModelReferences, writtenAt: Date): string {
  const globalIds = file.ifcGlobalIds ?? {};
  return serializeIfcx(ownFileFor(file, writtenAt, 'checked', (kind, id) => globalIds[ifcObjectSeed(kind, id)], 'proven').document);
}

function directText(given: WriteIFCInput & IfcxModelReferences, intended: ReadonlyMap<string, string>, writtenAt: Date):
  { content: string; literalCalendarIds: string[] } | undefined {
  const direct = directOrNothing(given, intended);
  if (!direct) return undefined;
  try {
    return { content: directFileText(fileFrom(given, direct.planning), writtenAt), literalCalendarIds: direct.literalCalendarIds };
  } catch {
    return undefined;
  }
}

function selfCheckedText(planning: CanonicalPlanning & IfcxModelReferences, writtenAt: Date): string {
  const text = serializeIfcx(ownFileFor(planning, writtenAt).document);
  let reread;
  try {
    reread = readIfcx(new TextEncoder().encode(text));
  } catch (error) {
    throw new IfcxWriteRefusedError('self-check', `De eigen lezer opent de IFCX-uitvoer niet: ${errorText(error)}`);
  }
  if (reread.ifcPlanningRepairs?.length) {
    throw new IfcxWriteRefusedError('self-check', 'De eigen lezer moest de taakidentiteiten of ouders in de IFCX-uitvoer herstellen');
  }
  const differences = selfCheckDifferences(planning, reread);
  if (differences.length > 0) {
    throw new IfcxWriteRefusedError('self-check', `De IFCX-uitvoer geeft een andere planning: ${differences.join('; ')}`,
      differences.map(difference => difference.slice(0, difference.indexOf(': '))));
  }
  return text;
}

function stepText(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date): { content: string; literalCalendarIds: string[] } {
  const { planning, literalCalendarIds } = stepPlanningWithChoices(given);
  return { content: selfCheckedText(fileFrom(given, planning), writtenAt), literalCalendarIds };
}

export function writeIfcxWithChoices(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date = new Date()): {
  content: string; literalCalendarIds: string[];
} {
  const intended = checkedGiven(given);
  return directText(given, intended, writtenAt) ?? stepText(given, writtenAt);
}

const WHOLE_PRIME_TASKS = 2_000;

export function primeIfcxWrite(given: WriteIFCInput & IfcxModelReferences): void {
  try {
    if (given.tasks.length <= WHOLE_PRIME_TASKS) {
      directText(given, checkedGiven(given), new Date());
      return;
    }
    const literal = literalOf(given);
    if (literal) canonicalContext(given, stepPlanning, literal);
  } catch {
    return;
  }
}

export function writeIfcx(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date = new Date()): string {
  return writeIfcxWithChoices(given, writtenAt).content;
}

export function writeIfcxRoute(route: 'direct' | 'step', given: WriteIFCInput & IfcxModelReferences, writtenAt: Date, selfCheck: boolean): string | undefined {
  const intended = checkedGiven(given);
  const planning = route === 'step' ? stepPlanning(given) : directOrNothing(given, intended)?.planning;
  if (!planning) return undefined;
  const file = fileFrom(given, planning);
  if (selfCheck) return selfCheckedText(file, writtenAt);
  return route === 'direct' ? directFileText(file, writtenAt) : serializeIfcx(ownFileFor(file, writtenAt).document);
}
