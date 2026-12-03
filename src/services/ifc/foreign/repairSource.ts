import { ifcStr } from '../ifcPsets';
import { ifcObjectSeed, writeTaskIdentityRepairLines } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { hasRemainingNestMembers, withoutNestMembers } from './foreignReferences';
import { scanForeignStep } from './oldOwnHeader';
import { MAX_STEP_ID, skipQuotedOrComment } from './stepScanner';

export async function repairIfcSource(source: IfcSource, firstId: number): Promise<IfcSource> {
  const repairs = source.stepRepairs;
  if (!repairs) return source;
  const bytes = source.bytes;
  const index = scanForeignStep(bytes);
  const edits: { start: number; end: number; bytes: Uint8Array }[] = [];
  const encoder = new TextEncoder();
  for (const [stepId, guid] of repairs.globalIds ?? []) {
    const chunk = index.chunkOf(stepId);
    const start = index.firstQuotedArgumentStart(chunk);
    if (index.type(chunk) !== 'IFCTASK' || start < 0) throw new Error(`GlobalId-herstel: IFCTASK #${stepId} ontbreekt`);
    edits.push({ start, end: skipQuotedOrComment(bytes, start, index.entityLiteralQuotes(chunk)), bytes: encoder.encode(ifcStr(guid)) });
  }
  for (const [stepId, members] of repairs.nestMembers ?? []) {
    const chunk = index.chunkOf(stepId);
    if (index.type(chunk) !== 'IFCRELNESTS') throw new Error(`Ouderherstel: IFCRELNESTS #${stepId} ontbreekt`);
    const entityStart = index.entityStart(chunk), end = index.end(chunk);
    const lost = new Set(Array.from(members, Number));
    const hasMembers = hasRemainingNestMembers(index, chunk, lost);
    if (!hasMembers && index.inStart(chunk) !== index.inEnd(chunk)) {
      throw new Error(`Ouderherstel: een ander bronrecord verwijst naar de lege IFCRELNESTS #${stepId}`);
    }
    const updated = hasMembers ? withoutNestMembers(bytes, entityStart, end, lost, index.entityLiteralQuotes(chunk)) : new Uint8Array();
    edits.push({ start: entityStart, end, bytes: updated });
  }
  if (repairs.internalTaskIds?.size) {
    const reservedGuids = new Set(repairs.globalIds?.values());
    for (let chunk = 0; chunk < index.count; chunk++) {
      const guid = index.globalId(chunk);
      if (guid) reservedGuids.add(guid);
    }
    const lines = writeTaskIdentityRepairLines(repairs.internalTaskIds, firstId, reservedGuids);
    if (firstId + lines.length - 1 > MAX_STEP_ID) throw new Error('Geen vrije STEP-nummers voor taakidentiteitsherstel');
    const [task] = repairs.internalTaskIds.keys();
    let afterSection = index.chunkOf(task);
    if (afterSection < 0) throw new Error(`Taakidentiteitsherstel: taak #${task} ontbreekt`);
    while (index.isEntity(afterSection)) afterSection++;
    const endOfData = index.start(afterSection);
    edits.push({ start: endOfData, end: endOfData, bytes: encoder.encode(source.lineEnding + lines.join(source.lineEnding)) });
  }
  edits.sort((a, b) => a.start - b.start);
  const repaired = new Uint8Array(bytes.length + edits.reduce((delta, edit) => delta + edit.bytes.length - (edit.end - edit.start), 0));
  let at = 0, from = 0;
  for (const edit of edits) {
    repaired.set(bytes.subarray(from, edit.start), at);
    at += edit.start - from;
    repaired.set(edit.bytes, at);
    at += edit.bytes.length;
    from = edit.end;
  }
  repaired.set(bytes.subarray(from), at);
  const { readIfcBytes } = await import('./ifcBytesRoute');
  const next = (await readIfcBytes(repaired, {}, { createWorker: () => null, preserveTaskGlobalIds: source.preservedTaskGlobalIds })).ifcSource;
  if (!next || next.stepRepairs) throw new Error('Het herstel van de IFC-bron kon niet worden gecontroleerd');
  for (const [stepId, taskId] of repairs.internalTaskIds ?? []) {
    if (next.stepIds[ifcObjectSeed('task', taskId)] !== Number(stepId)) throw new Error(`Taakidentiteitsherstel: taak #${stepId} kon niet worden gecontroleerd`);
  }
  return { ...next, stepIds: source.stepIds, opened: source.opened, detached: source.detached };
}
