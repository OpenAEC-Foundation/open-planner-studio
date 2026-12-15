import { errorText } from '@/utils/errors';
import { hasOwn } from '@/utils/guards';
import { readIFC } from '../ifcReader';
import { resolveAcyclicParents } from '../acyclicParents';
import { ifcObjectSeed, plainWriteLiteralCalendarIds, plainWriteView, writeIFCWithChoices, type PlainWriteView, type WriteIFCInput } from '../ifcWriter';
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

function stepReading(given: WriteIFCInput & IfcxModelReferences, view?: PlainWriteView): { reading: ImportResult; literalCalendarIds: string[] } {
  const { createdAt, modifiedAt } = given.project;
  let read: ImportResult;
  let literalCalendarIds: string[];
  try {
    const written = writeIFCWithChoices(given, undefined, view);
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

function stepPlanningWithChoices(given: WriteIFCInput & IfcxModelReferences, view?: PlainWriteView): { planning: CanonicalPlanning; literalCalendarIds: string[] } {
  const { reading, literalCalendarIds } = stepReading(given, view);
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
  const attempt = directAttempt(given, intended);
  return fileFrom(given, attempt.direct?.planning ?? stepPlanningWithChoices(given, attempt.view).planning);
}

function viewOf(given: WriteIFCInput): PlainWriteView | undefined {
  try {
    return plainWriteView(given);
  } catch {
    return undefined;
  }
}

type Direct = { readonly planning: CanonicalPlanning; readonly literalCalendarIds: string[] };
type Attempt = { readonly direct?: Direct; readonly view?: PlainWriteView };

function directAttempt(given: WriteIFCInput & IfcxModelReferences, intended: ReadonlyMap<string, string>): Attempt {
  const view = viewOf(given);
  if (!view) return {};
  try {
    const literalCalendarIds = plainWriteLiteralCalendarIds(given, view);
    if (!canonicalContext(given, stepPlanning, literalCalendarIds) || outsideDirectClass(given) !== undefined) return { view };
    const planning = directPlanning(given, stepPlanning, intended, literalCalendarIds);
    return planning ? { direct: { planning, literalCalendarIds }, view } : { view };
  } catch {
    return { view };
  }
}

function directFileText(file: CanonicalPlanning & IfcxModelReferences, writtenAt: Date): string {
  const globalIds = file.ifcGlobalIds ?? {};
  return serializeIfcx(ownFileFor(file, writtenAt, 'checked', (kind, id) => globalIds[ifcObjectSeed(kind, id)], 'proven').document);
}

function directText(direct: Direct | undefined, given: WriteIFCInput & IfcxModelReferences, writtenAt: Date):
  { content: string; literalCalendarIds: string[] } | undefined {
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

function stepText(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date, view?: PlainWriteView): { content: string; literalCalendarIds: string[] } {
  const { planning, literalCalendarIds } = stepPlanningWithChoices(given, view);
  return { content: selfCheckedText(fileFrom(given, planning), writtenAt), literalCalendarIds };
}

export function writeIfcxWithChoices(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date = new Date()): {
  content: string; literalCalendarIds: string[];
} {
  const attempt = directAttempt(given, checkedGiven(given));
  return directText(attempt.direct, given, writtenAt) ?? stepText(given, writtenAt, attempt.view);
}

const PRIME_TASKS = 2_000;

function primeSample(given: WriteIFCInput & IfcxModelReferences): WriteIFCInput & IfcxModelReferences {
  if (given.tasks.length <= PRIME_TASKS) return given;
  const tasks = given.tasks.slice(0, PRIME_TASKS);
  const kept = new Set(tasks.map(task => task.id));
  return {
    ...given,
    tasks: tasks.map(task => ({
      ...task,
      parentId: task.parentId !== null && kept.has(task.parentId) ? task.parentId : null,
      childIds: Array.isArray(task.childIds) ? task.childIds.filter(id => kept.has(id)) : task.childIds,
    })),
    sequences: given.sequences.filter(sequence => kept.has(sequence.predecessorId) && kept.has(sequence.successorId)),
    assignments: given.assignments.filter(assignment => kept.has(assignment.taskId)),
    ...(given.baselines ? { baselines: given.baselines.map(baseline => ({ ...baseline, tasks: baseline.tasks.filter(row => kept.has(row.taskId)) })) } : {}),
  };
}

export function primeIfcxWrite(given: WriteIFCInput & IfcxModelReferences): void {
  try {
    const sample = primeSample(given);
    directText(directAttempt(sample, checkedGiven(sample)).direct, sample, new Date());
    if (sample !== given) canonicalContext(given, stepPlanning, plainWriteLiteralCalendarIds(given));
  } catch {
    return;
  }
}

export function writeIfcx(given: WriteIFCInput & IfcxModelReferences, writtenAt: Date = new Date()): string {
  return writeIfcxWithChoices(given, writtenAt).content;
}

export function writeIfcxRoute(route: 'direct' | 'step', given: WriteIFCInput & IfcxModelReferences, writtenAt: Date, selfCheck: boolean): string | undefined {
  const intended = checkedGiven(given);
  const planning = route === 'step' ? stepPlanning(given) : directAttempt(given, intended).direct?.planning;
  if (!planning) return undefined;
  const file = fileFrom(given, planning);
  if (selfCheck) return selfCheckedText(file, writtenAt);
  return route === 'direct' ? directFileText(file, writtenAt) : serializeIfcx(ownFileFor(file, writtenAt).document);
}
