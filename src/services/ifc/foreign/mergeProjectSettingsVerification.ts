import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { Project } from '@/types/project';
import { ifcStr, PROP } from '../ifcPsets';
import { ifcRequiredStr, type ifcTaskSpan, type WriteIFCInput } from '../ifcWriter';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import type { IfcSource } from './ifcSource';
import { applyProjectSettings, describeIfcEdits } from './mergeEditIntent';
import { clockRewrites, writeCheckedStepRewrites, type RenameIndex, type VerifiedPiece } from './mergeTaskNameVerification';
import { stepSlotRewrite } from './mergeTaskNameSlots';
import { placeVerifiedOwnedRows, projectOwnedInput } from './mergeTaskStructureVerification';
import { StepIndex } from './stepScanner';

const projectTextFields = new Set(['name', 'description', 'author', 'company', 'modifiedAt']);

function projectTextRows(source: IfcSource, index: StepIndex, cached: RenameIndex, before: WriteIFCInput, after: WriteIFCInput,
  writtenAt: Date): VerifiedPiece[] | undefined {
  const { taskStructure: layout, recoveryPlan } = cached;
  if (!layout || !recoveryPlan || !cached.taskProperties
    || describeIfcEdits(before, after).some(edit => edit.path[0] !== 'project' || typeof edit.path[1] !== 'string'
      || !projectTextFields.has(edit.path[1]))) return undefined;
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;
  const pieces: VerifiedPiece[] = [...clock];
  const project = index.chunkOf(recoveryPlan.project);
  const plan = cached.selection.workPlan;
  const person = index.chunkOf(layout.emitted.get('_person') as number | undefined);
  const organisation = index.chunkOf(layout.emitted.get('_org') as number | undefined);
  if (index.type(project) !== 'IFCPROJECT' || index.type(plan) !== 'IFCWORKPLAN'
    || index.type(person) !== 'IFCPERSON' || index.type(organisation) !== 'IFCORGANIZATION') return undefined;
  const write = (chunk: number, position: number, previous: string, next: string) => {
    if (previous === next) return true;
    if (chunk < layout.first || chunk >= layout.foreignAt || source.classes[chunk] !== 1) return false;
    const piece = stepSlotRewrite(source.bytes, index, chunk, position, previous, next);
    if (!piece) return false;
    pieces.push(piece);
    return true;
  };
  const old = before.project, next = after.project;
  if (old.modifiedAt !== next.modifiedAt) {
    const modified = index.chunkOf(layout.emitted.get('_ps_modifiedat') as number | undefined);
    if (!old.modifiedAt || !next.modifiedAt || index.type(modified) !== 'IFCPROPERTYSINGLEVALUE'
      || index.name(modified) !== PROP.ProjectSettings.ModifiedAt
      || !write(modified, 2, `IFCTEXT(${ifcStr(old.modifiedAt)})`, `IFCTEXT(${ifcStr(next.modifiedAt)})`)) return undefined;
  }
  if (!write(project, 2, ifcRequiredStr(old.name), ifcRequiredStr(next.name))
    || !write(project, 3, ifcStr(old.description), ifcStr(next.description))
    || !write(plan, WORK_CONTROL_SLOT.name, ifcStr(old.name), ifcStr(next.name))
    || !write(plan, WORK_CONTROL_SLOT.description, ifcStr(old.description), ifcStr(next.description))
    || !write(person, 1, ifcRequiredStr(old.author), ifcRequiredStr(next.author))
    || !write(organisation, 1, ifcRequiredStr(old.company), ifcRequiredStr(next.company))) return undefined;
  return pieces.sort((a, b) => a.start - b.start);
}

export async function writeVerifiedProjectSettings(source: IfcSource, cached: RenameIndex, edit: Project, writtenAt = new Date()):
  Promise<Awaited<ReturnType<typeof placeVerifiedOwnedRows>>> {
  const before = source.opened, layout = cached.taskStructure;
  if (!before || !layout || !cached.recoveryPlan || !cached.taskProperties || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256) return undefined;
  const after = applyProjectSettings(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const text = projectTextRows(source, index, cached, before, after, writtenAt);
  if (text) return writeCheckedStepRewrites(source, index, cached, after, text, 'project-settings');
  if (await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const taskIds = new Set(after.tasks.map(task => task.id));
  const keepTimes = before.project.statusDate === after.project.statusDate;
  const fixedCalendars = new Set([after.calendar, ...(after.resourceCalendars ?? [])].filter(calendar => calendar.workTime).map(calendar => calendar.id));
  for (const id of after.ifcLiteralCalendarIds ?? []) fixedCalendars.add(id);
  const spans = keepTimes && cached.taskSpans && cached.literalCalendarIds.every(id => fixedCalendars.has(id))
    ? new Map<string, ReturnType<typeof ifcTaskSpan>>(after.tasks.map((task, position) => [task.id, cached.taskSpans![position]])) : undefined;
  const projection = projectOwnedInput(source, cached, layout, index, after, {
    properties: keepTimes ? cached.taskProperties : new Map(), taskIds, spans,
  }, writtenAt);
  if (projection?.rows.some(row => typeof row !== 'number'
    && /^#\d+=IFC(?:TASK(?:TIME)?|LAGTIME|RELSEQUENCE)\(/.test(row.line))) return undefined;
  return projection && placeVerifiedOwnedRows(source, cached, index, after, projection, 'project-settings', false);
}
