import { errorText } from '@/utils/errors';
import { hasOwn } from '@/utils/guards';
import { ifcObjectSeed, plainWriteLiteralCalendarIds, survivingUnreadableJson, type IfcObjectKind, type WriteIFCInput } from '../ifcWriter';
import { baselineStart } from '@/types/baseline';
import { intendedGlobalIds } from './identity';
import { ATTRIBUTE } from './profile';
import { unsupportedContent } from './unsupportedContent';
import { STEP_WRITER_INPUT_NOT_CARRIED } from './nodes';
import { IfcxWriteRefusedError } from './ifcxErrors';
import { assertIdentity, ownFileFor, type CanonicalPlanning } from './ownFile';
import { serializeIfcx } from './projection';
import { savedModelReferences, type IfcxModelReferences } from './modelReferences';
import { filePlanning as planningOf } from './filePlanning';
import { linksAsWork } from './linksAsWork';
import type { EmbeddedP6Source } from './fields/documentTargets';

export type { IfcxDocument, IfcxEntry, IfcxHeader } from './projection';

type Given = WriteIFCInput & IfcxModelReferences;

const CONSUMED: ReadonlySet<string> = new Set(['withheldTaskTimeFields', 'xer']);

function assertCarried(given: Given, planning: CanonicalPlanning): void {
  const uncarried = STEP_WRITER_INPUT_NOT_CARRIED.filter(key => !CONSUMED.has(key))
    .map(key => [key, key === 'ifcUnreadableJson' ? survivingUnreadableJson(given) : given[key]]);
  const unsupported = unsupportedContent({ ...planning, ...Object.fromEntries(uncarried) });
  if (unsupported.length > 0) {
    const named = unsupported.map(item => (item.objects.length > 0 ? `${item.field} (${item.objects.join(', ')})` : item.field));
    throw new IfcxWriteRefusedError('unsupported', `IFCX draagt deze gegevens nog niet: ${named.join(', ')}`, unsupported.map(item => item.field));
  }
}

function fileFrom(given: Given, planning: CanonicalPlanning): CanonicalPlanning & IfcxModelReferences {
  const { sourcePaths } = given;
  const paths = sourcePaths ? Object.values(planning.ifcGlobalIds ?? {}).flatMap(guid =>
    hasOwn(sourcePaths, guid) ? [[guid, sourcePaths[guid]] as const] : []) : [];
  if (paths.some(([, path]) => typeof path !== 'string' || path.length === 0)) {
    throw new IfcxWriteRefusedError('invalid', 'Een bronpad moet niet-lege tekst zijn', [`${ATTRIBUTE.sourceIdentity}.sourcePath`]);
  }
  const baselineStarts = Object.fromEntries((planning.baselines ?? []).flatMap(baseline => {
    const start = given.baselineStarts?.[baseline.id];
    return start && !baselineStart(baseline) ? [[baseline.id, start]] : [];
  }));
  const p6Source = p6SourceOf(given);
  return { ...planning, ...savedModelReferences(given, given.tasks), ...(paths.length ? { sourcePaths: Object.fromEntries(paths) } : {}),
    ...(Object.keys(baselineStarts).length ? { baselineStarts } : {}), ...(p6Source ? { p6Source } : {}) };
}

function p6SourceOf(given: Given): EmbeddedP6Source | undefined {
  const archive = given.xerSourceArchive;
  if (!archive) return given.p6Source;
  const project = given.xer?.sourceProjectId ?? given.xerSourceProjectId;
  if (!project || !hasOwn(archive.diagnostics.documentViews, project)) {
    throw new IfcxWriteRefusedError('inconsistent', 'Het P6-bronbestand heeft geen geldig project voor deze planning', ['xerSourceProjectId']);
  }
  return { data: archive.byteChunks.join(''), byteLength: archive.byteLength, sha256: archive.sha256, project };
}

function checkedGiven(given: Given): ReadonlyMap<string, string> {
  const intended = intendedGlobalIds(given);
  assertIdentity(given, (kind, id) => intended.get(ifcObjectSeed(kind, id))!);
  return intended;
}

function literalCalendarIdsOf(given: Given): string[] {
  try {
    return plainWriteLiteralCalendarIds(given);
  } catch (error) {
    throw new IfcxWriteRefusedError('invalid', `De planning heeft een vorm die de writer niet kan schrijven: ${errorText(error)}`, ['planning']);
  }
}

function written(given: Given): { file: CanonicalPlanning & IfcxModelReferences; literalCalendarIds: string[] } {
  const intended = checkedGiven(given);
  const literalCalendarIds = literalCalendarIdsOf(given);
  const planning = planningOf(given, intended, literalCalendarIds);
  assertCarried(given, planning);
  return { file: fileFrom(given, planning), literalCalendarIds };
}

export function filePlanning(given: Given): CanonicalPlanning & IfcxModelReferences {
  return written(given).file;
}

export function writeIfcxWithChoices(given: Given, writtenAt: Date = new Date()): { content: string; literalCalendarIds: string[] } {
  const { file, literalCalendarIds } = written(given);
  const globalIds = file.ifcGlobalIds ?? {};
  const globalIdOf = (kind: IfcObjectKind, id: string) => globalIds[ifcObjectSeed(kind, id)];
  const document = ownFileFor(linksAsWork(file, file.tasks, id => globalIdOf('task', id)), writtenAt, 'checked', globalIdOf, 'proven').document;
  return { content: serializeIfcx(document), literalCalendarIds };
}

export function writeIfcx(given: Given, writtenAt: Date = new Date()): string {
  return writeIfcxWithChoices(given, writtenAt).content;
}

const PRIME_TASKS = 2_000;

function primeSample(given: Given): Given {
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

export function primeIfcxWrite(given: Given): void {
  try {
    writeIfcx(primeSample(given));
  } catch {
    return;
  }
}
