import { ifcGuid128, ifcObjectSeed, writeIfcProjection } from '../ifcWriter';
import { PSET } from '../ifcPsets';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { stepStringEnd } from '../stepLexical';
import { hasSharedGlobalIds } from '@/services/recovery/recoveryIdentity';
import type { IfcSource, RecoveryPlanRanges } from './ifcSource';
import { scanForeignStep } from './oldOwnHeader';
import { isKnownRootType, type StepIndex } from './stepScanner';
import { renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';

const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const auxiliaryGuid = /^(#\d+=IFC(?:PROPERTYSET|RELDEFINESBYPROPERTIES)\(')[0-3][0-9A-Za-z_$]{21}(',)/;
const ifcGlobalId = /^[0-3][0-9A-Za-z_$]{21}$/;
const fileNameHeader = 'FILE_NAME(';
const nativeFileTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

function sameNativeHeaderLine(actual: string, written: string): boolean {
  if (actual === written) return true;
  if (!written.startsWith(fileNameHeader)) return false;
  const nameEnd = stepStringEnd(written, fileNameHeader.length);
  const timeStart = nameEnd + 3;
  const timeEnd = stepStringEnd(written, timeStart - 1);
  if (nameEnd < 0 || timeEnd < timeStart || actual.slice(0, timeStart) !== written.slice(0, timeStart)
    || actual.slice(timeEnd) !== written.slice(timeEnd)) return false;
  const time = actual.slice(timeStart, timeEnd);
  if (!nativeFileTime.test(time)) return false;
  const date = new Date(time + 'Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === time;
}

export interface NativeRenameScope {
  readonly index: StepIndex;
  readonly actual: readonly string[];
  readonly first: number;
  readonly foreignAt: number;
  readonly entityCount: number;
  readonly taskCount: number;
  readonly workPlan: number;
  readonly schedule: number;
  readonly seconds: number;
  readonly recoveryPlan: RecoveryPlanRanges;
  readonly renameSource: ReturnType<typeof renameSourceIndex>;
  readonly rootGuids: ReadonlySet<string>;
}

type NativeSource = Pick<IfcSource, 'bytes' | 'sha256' | 'lineEnding' | 'sourceSlots' | 'buildingModel' | 'classes'>
  & Partial<Pick<IfcSource, 'chunkIds' | 'chunkStarts'>> & { readonly foreignMembers: { readonly length: number } };

function calendarOrResourcePset(index: StepIndex, part: number): boolean {
  const pset = index.type(part) === 'IFCPROPERTYSET' ? part : index.refAt(part, 5);
  if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET') return false;
  const name = index.name(pset);
  return name === PSET.Calendar || name === PSET.Resource;
}

export function sameNativeLine(index: StepIndex, part: number, foreignAt: number, actual: string, written: string): boolean {
  if (actual === written) return true;
  if (!auxiliaryGuid.test(actual) || !auxiliaryGuid.test(written) || !calendarOrResourcePset(index, part)
    || actual.replace(auxiliaryGuid, '$1$2') !== written.replace(auxiliaryGuid, '$1$2')) return false;
  for (let ref = index.inStart(part); ref < index.inEnd(part); ref++) {
    if (index.inSource(ref) >= foreignAt) return false;
  }
  return true;
}

export function withNativeAuxiliaryGuid(index: StepIndex, part: number, line: string): string {
  if (!auxiliaryGuid.test(line) || !calendarOrResourcePset(index, part)) return line;
  const guid = index.globalId(part);
  return ifcGlobalId.test(guid) ? line.replace(auxiliaryGuid, (_match, before: string, after: string) => before + guid + after) : line;
}

export function inspectNativeRenameSource(source: NativeSource, scanned?: StepIndex): NativeRenameScope | undefined {
  if (source.lineEnding !== '\n' || source.sourceSlots?.size || source.foreignMembers.length || source.buildingModel) return undefined;
  const index = scanned ?? scanForeignStep(source.bytes);
  const { classes } = source;
  if (classes.length !== index.count || (source.chunkStarts && source.chunkStarts.length !== index.count + 1)) return undefined;
  let project: number | undefined, first = -1, part = 0, workPlan = -1, schedule = -1, taskCount = 0;
  const roots = new Set<string>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    if (first < 0) first = i;
    const root = isKnownRootType(index.type(i)) ? index.globalId(i) : '';
    if (root && roots.has(root)) return undefined;
    if (root) roots.add(root);
    const id = Number(index.id(i));
    if (!Number.isSafeInteger(id) || (source.chunkIds && id !== source.chunkIds[i])
      || (source.chunkStarts && source.chunkStarts[i] !== index.start(i))) return undefined;
    if (index.type(i) === 'IFCPROJECT') {
      if (project !== undefined) return undefined;
      project = id;
    }
    if (index.type(i) === 'IFCWORKPLAN') {
      if (workPlan >= 0 || classes[i] !== 1) return undefined;
      workPlan = i;
    }
    if (index.type(i) === 'IFCWORKSCHEDULE') {
      if (schedule >= 0 || classes[i] !== 1) return undefined;
      schedule = i;
    }
    if (index.type(i) === 'IFCTASK') taskCount++;
    part++;
  }
  if (project === undefined || workPlan < 0 || schedule < 0 || taskCount === 0) return undefined;
  const owner = index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory);
  if (owner < 0 || index.type(owner) !== 'IFCOWNERHISTORY') return undefined;
  const seconds = Number(index.argTokens(owner)?.[7]);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 253402300800) return undefined;
  const after = first + part;
  let foreignAt = after;
  while (foreignAt > first && classes[foreignAt - 1] !== 1 && index.type(foreignAt - 1) === 'IFCRELASSIGNSTORESOURCE') foreignAt--;
  if (foreignAt === after || foreignAt <= first) return undefined;
  for (let i = foreignAt; i < after; i++) {
    const args = index.argTokens(i);
    const resource = index.refAt(i, 6);
    if (!ifcGlobalId.test(index.globalId(i)) || args?.length !== 7 || args[1] !== '$' || resource < first || resource >= foreignAt) return undefined;
    for (let ref = index.outStart(i); ref < index.outEnd(i); ref++) {
      if (index.outTarget(ref) < first || index.outTarget(ref) >= foreignAt) return undefined;
    }
  }
  const ownedEnd = index.entityStart(foreignAt);
  if (source.bytes[ownedEnd - 1] !== 10) return undefined;
  const markerGuid = ifcGuid128(`recovery_foreign:${source.sha256}`);
  const relationGuid = ifcGuid128(`recovery_foreign_rel:${source.sha256}`);
  if (roots.has(markerGuid) || roots.has(relationGuid) || markerGuid === relationGuid) return undefined;
  const recoveryPlan = { ownedEnd, owner: Number(index.id(owner)), project,
    nextId: Number(index.id(foreignAt - 1)) + 1, markerGuid, relationGuid };
  return { index, first, foreignAt, entityCount: part, taskCount, workPlan, schedule, seconds, recoveryPlan, rootGuids: roots,
    actual: decode.decode(source.bytes).split('\n'), renameSource: renameSourceIndex(index, classes, schedule) };
}

export function nativeRenameIndex(source: IfcSource, scanned?: StepIndex, known?: NativeRenameScope | null): RenameIndex | undefined {
  const opened = source.opened;
  if (!opened?.project.startDate || opened.xerSourceArchive || opened.baselines?.length || opened.recordedSourceFormat
    || opened.withheldTaskTimeFields || source.unusedKeys?.length || source.detached || hasSharedGlobalIds(opened.ifcGlobalIds)) return undefined;
  const scope = known === undefined ? inspectNativeRenameSource(source, scanned) : known;
  if (!scope || scope.taskCount !== opened.tasks.length) return undefined;
  const { index, actual, first, foreignAt, entityCount, workPlan, schedule, seconds, recoveryPlan } = scope;
  const { classes } = source;
  const written = writeIfcProjection(opened, new Date(seconds * 1000));
  const header = written.header.slice(0, -1).split('\n'), footer = written.footer.slice(1).split('\n');
  if (actual.length !== header.length + entityCount + footer.length || written.lines.length !== foreignAt - first
    || header.some((line, i) => !sameNativeHeaderLine(actual[i], line))
    || footer.some((line, i) => line !== actual[header.length + entityCount + i])) return undefined;
  for (let i = 0; i < written.lines.length; i++) {
    if (!sameNativeLine(index, first + i, foreignAt, actual[header.length + i], written.lines[i])) return undefined;
  }
  const inD = new Uint8Array(index.count);
  for (const { id } of opened.tasks) {
    const chunk = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', id)]));
    if (chunk < first || chunk >= foreignAt || classes[chunk] !== 1 || index.type(chunk) !== 'IFCTASK' || inD[chunk]) return undefined;
    inD[chunk] = 1;
  }
  return { ...scope.renameSource, selection: { inD, workPlan, liveSchedules: [schedule], project: index.chunkOf(String(recoveryPlan.project)) },
    literalCalendarIds: written.literalCalendarIds, recoveryPlan,
    taskSpans: written.taskSpans, taskProperties: written.taskProperties,
    taskStructure: { first, foreignAt, lineOffset: header.length - first, emitted: written.emitted, rootGuids: scope.rootGuids } };
}
