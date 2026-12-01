import { ifcGuid128, ifcObjectSeed, writeIFCWithChoices } from '../ifcWriter';
import { PSET } from '../ifcPsets';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { hasSharedGlobalIds } from '@/services/recovery/recoveryIdentity';
import type { IfcSource, RecoveryPlanRanges } from './ifcSource';
import { scanForeignStep } from './oldOwnHeader';
import { isKnownRootType, type StepIndex } from './stepScanner';
import { renameIndex, type RenameIndex } from './mergeTaskNameVerification';

const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const auxiliaryGuid = /^(#\d+=IFC(?:PROPERTYSET|RELDEFINESBYPROPERTIES)\(')[0-3][0-9A-Za-z_$]{21}(',)/;
const ifcGlobalId = /^[0-3][0-9A-Za-z_$]{21}$/;

function calendarOrResourcePset(index: StepIndex, part: number): boolean {
  const pset = index.type(part) === 'IFCPROPERTYSET' ? part : index.refAt(part, 5);
  if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET') return false;
  const name = index.name(pset);
  return name === PSET.Calendar || name === PSET.Resource;
}

function sameNativeLine(index: StepIndex, part: number, foreignAt: number, actual: string, written: string): boolean {
  if (actual === written) return true;
  if (!auxiliaryGuid.test(actual) || !auxiliaryGuid.test(written) || !calendarOrResourcePset(index, part)
    || actual.replace(auxiliaryGuid, '$1$2') !== written.replace(auxiliaryGuid, '$1$2')) return false;
  for (let ref = index.inStart(part); ref < index.inEnd(part); ref++) {
    if (index.inSource(ref) >= foreignAt) return false;
  }
  return true;
}

export function nativeRenameIndex(source: IfcSource): RenameIndex | undefined {
  const opened = source.opened;
  if (!opened?.project.startDate || opened.xerSourceArchive || opened.baselines?.length || opened.recordedSourceFormat
    || opened.withheldTaskTimeFields || source.lineEnding !== '\n' || source.sourceSlots?.size || source.unusedKeys?.length
    || source.foreignMembers.length || source.detached || source.buildingModel || hasSharedGlobalIds(opened.ifcGlobalIds)) return undefined;
  const index = scanForeignStep(source.bytes);
  const { classes } = source;
  if (classes.length !== index.count || source.chunkStarts.length !== index.count + 1) return undefined;
  let project: number | undefined, first = -1, part = 0, workPlan = -1, schedule = -1, taskCount = 0;
  const roots = new Set<string>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    if (first < 0) first = i;
    const root = isKnownRootType(index.type(i)) ? index.globalId(i) : '';
    if (root && roots.has(root)) return undefined;
    if (root) roots.add(root);
    const id = Number(index.id(i));
    if (!Number.isSafeInteger(id) || id !== source.chunkIds[i] || source.chunkStarts[i] !== index.start(i)) return undefined;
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
  if (workPlan < 0 || schedule < 0 || taskCount !== opened.tasks.length) return undefined;
  const owner = index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory);
  if (owner < 0 || index.type(owner) !== 'IFCOWNERHISTORY') return undefined;
  const seconds = Number(index.argTokens(owner)?.[7]);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 253402300800) return undefined;
  const written = writeIFCWithChoices(opened, new Date(seconds * 1000));
  const own = written.content.split('\n'), actual = decode.decode(source.bytes).split('\n');
  const data = own.indexOf('DATA;');
  const end = own.indexOf('ENDSEC;', data + 1);
  if (data < 0 || end < 0 || own.slice(0, data + 1).some((line, i) => line !== actual[i])) return undefined;
  const count = end - data - 1;
  const foreignAt = first + count;
  if (first < 0 || count < 1 || part <= count || actual.length !== own.length + part - count
    || own.slice(end).some((line, i) => line !== actual[data + 1 + part + i])) return undefined;
  for (let i = 0; i < count; i++) {
    const line = data + 1 + i;
    if (!sameNativeLine(index, first + i, foreignAt, actual[line], own[line])) return undefined;
  }
  for (let i = foreignAt; i < first + part; i++) {
    if (classes[i] === 1 || index.type(i) !== 'IFCRELASSIGNSTORESOURCE' || !ifcGlobalId.test(index.globalId(i))
      || index.argCount(i) !== 7 || index.argTokens(i)?.[1] !== '$'
      || index.refAt(i, 6) < first || index.refAt(i, 6) >= foreignAt) return undefined;
    for (let ref = index.outStart(i); ref < index.outEnd(i); ref++) {
      if (index.outTarget(ref) < first || index.outTarget(ref) >= foreignAt) return undefined;
    }
  }
  const inD = new Uint8Array(index.count);
  for (const { id } of opened.tasks) {
    const chunk = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', id)]));
    if (chunk < first || chunk >= foreignAt || classes[chunk] !== 1 || index.type(chunk) !== 'IFCTASK' || inD[chunk]) return undefined;
    inD[chunk] = 1;
  }
  const ownedEnd = index.entityStart(foreignAt);
  if (project === undefined || source.bytes[ownedEnd - 1] !== 10) return undefined;
  const markerGuid = ifcGuid128(`recovery_foreign:${source.sha256}`);
  const relationGuid = ifcGuid128(`recovery_foreign_rel:${source.sha256}`);
  if (roots.has(markerGuid) || roots.has(relationGuid) || markerGuid === relationGuid) return undefined;
  const ranges: RecoveryPlanRanges = { ownedEnd, owner: Number(index.id(owner)), project,
    nextId: Number(index.id(foreignAt - 1)) + 1, markerGuid, relationGuid };
  return { ...renameIndex(index, { classes, selection: { inD, workPlan, liveSchedules: [schedule] } }, written.literalCalendarIds),
    recoveryPlan: ranges };
}
