import { precomputeSha256 } from '@/services/xerSourceArchive';
import { ifcStr, PROP } from '../ifcPsets';
import { indexedIfcSlotText } from '../ifcReader';
import { ifcRequiredStr, type ifcTaskSpan, type WriteIFCInput } from '../ifcWriter';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import type { IfcSource } from './ifcSource';
import { applyProjectSettings, describeIfcEdits, type ProjectSettingsEdit } from './mergeEditIntent';
import { addWrittenSlot, clockRewrites, matchesWrittenSlots, writeCheckedStepRewrites, writtenClockSlots, type RenameIndex,
  type VerifiedPiece, type WrittenStepArgs } from './mergeTaskNameVerification';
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

function writtenText(token: string, literalQuotes: boolean, typed?: 'IFCTEXT'): string | undefined {
  let text = token;
  if (typed) {
    if (!text.startsWith(`${typed}(`) || !text.endsWith(')')) return undefined;
    text = text.slice(typed.length + 1, -1);
  }
  if (text === '$') return typed ? undefined : '';
  return text.length >= 2 && text.startsWith("'") && text.endsWith("'") ? indexedIfcSlotText(text, literalQuotes) : undefined;
}

export function matchesWrittenProjectText(index: StepIndex, cached: RenameIndex, before: WriteIFCInput, after: WriteIFCInput,
  writtenAt: Date, read: WrittenStepArgs): boolean {
  const { recoveryPlan, taskStructure } = cached;
  const slots = recoveryPlan && taskStructure && writtenClockSlots(index, cached, writtenAt);
  if (!slots) return false;
  const previous = before.project, current = after.project;
  const project = index.chunkOf(recoveryPlan.project), plan = cached.selection.workPlan;
  const emitted = (key: string) => index.chunkOf(taskStructure.emitted.get(key) as number | undefined);
  const expect = (part: number, position: number, changed: boolean, text: string, typed?: 'IFCTEXT') => {
    if (!changed) return true;
    const token = read(part)?.[position];
    if (token === undefined || writtenText(token, index.entityLiteralQuotes(part), typed) !== text) return false;
    addWrittenSlot(slots, part, position, token);
    return true;
  };
  return expect(project, 2, previous.name !== current.name, current.name)
    && expect(plan, WORK_CONTROL_SLOT.name, previous.name !== current.name, current.name)
    && expect(project, 3, previous.description !== current.description, current.description)
    && expect(plan, WORK_CONTROL_SLOT.description, previous.description !== current.description, current.description)
    && expect(emitted('_person'), 1, previous.author !== current.author, current.author)
    && expect(emitted('_org'), 1, previous.company !== current.company, current.company)
    && expect(emitted('_ps_modifiedat'), 2, previous.modifiedAt !== current.modifiedAt, current.modifiedAt, 'IFCTEXT')
    && matchesWrittenSlots(index, read, slots);
}

export async function writeVerifiedProjectSettings(source: IfcSource, cached: RenameIndex, edit: ProjectSettingsEdit, writtenAt = new Date()):
  Promise<Awaited<ReturnType<typeof placeVerifiedOwnedRows>>> {
  const before = source.opened, layout = cached.taskStructure;
  if (!before || !layout || !cached.recoveryPlan || !cached.taskProperties || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256) return undefined;
  const after = applyProjectSettings(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const text = edit.project && !edit.tasks.length && Object.keys(edit.metadata).length === 0
    ? projectTextRows(source, index, cached, before, after, writtenAt) : undefined;
  if (text) return writeCheckedStepRewrites(source, index, cached, after, text, 'project-settings',
    read => matchesWrittenProjectText(index, cached, before, after, writtenAt, read));
  if (await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const changedTasks = new Set(edit.tasks.map(({ task }) => task.id));
  if (before.customTaskTypes !== after.customTaskTypes) for (const task of after.tasks) {
    if (task.customTaskTypeId) changedTasks.add(task.id);
  }
  const taskIds = new Set(after.tasks.filter(task => !changedTasks.has(task.id)).map(task => task.id));
  const keepTimes = before.project.statusDate === after.project.statusDate;
  const properties = keepTimes ? new Map(cached.taskProperties) : new Map();
  for (const id of changedTasks) properties.delete(id);
  const fixedCalendars = new Set([after.calendar, ...(after.resourceCalendars ?? [])].filter(calendar => calendar.workTime).map(calendar => calendar.id));
  for (const id of after.ifcLiteralCalendarIds ?? []) fixedCalendars.add(id);
  const spans = keepTimes && cached.taskSpans && cached.literalCalendarIds.every(id => fixedCalendars.has(id))
    ? new Map<string, ReturnType<typeof ifcTaskSpan>>(after.tasks.map((task, position) => [task.id, cached.taskSpans![position]])) : undefined;
  const projection = projectOwnedInput(source, cached, layout, index, after, { properties, taskIds, spans }, writtenAt);
  const changedTaskSteps = new Set(Array.from(changedTasks, id => source.stepIds[`task:${id}`]));
  if (projection?.rows.some(row => typeof row !== 'number' && (
    /^#\d+=IFC(?:TASKTIME|LAGTIME|RELSEQUENCE)\(/.test(row.line)
    || /^#\d+=IFCTASK\(/.test(row.line) && !changedTaskSteps.has(row.id)))) return undefined;
  return projection && placeVerifiedOwnedRows(source, cached, index, after, projection, 'project-settings', false);
}
