import { asciiJson, ifcJson, ifcStr, PSET, PROP } from '../ifcPsets';
import { ifcGuid, ifcObjectSeed, writeTaskIdentityRepairLines } from '../ifcWriter';
import { baselineRowIds, baselineTaskIdForRepair, readTaskGuidMetadata, taskGuidMetadataProperties } from '../taskGuidMetadata';
import type { IfcSource } from './ifcSource';
import { hasRemainingNestMembers, withoutNestMembers } from './foreignReferences';
import { scanForeignStep } from './oldOwnHeader';
import { skipQuotedOrComment, type StepIndex } from './stepScanner';
import { freeRepairId, memberListEnd, nominalTextSpan, originalRepairComments, standaloneComments, type RepairComments } from './repairTokens';

interface ByteEdit {
  start: number;
  end: number;
  bytes: Uint8Array;
  chunk: number;
}

interface GuidReplacement {
  from: string;
  to: string;
}

interface GuidMetadataEdits {
  edits: ByteEdit[];
  addedBaselineGuids?: { pset: number; guids: Record<string, unknown> };
}

function guidJson(index: StepIndex, chunk: number, data: unknown): string {
  return index.literalText(chunk) ? `'${asciiJson(JSON.stringify(data)).replace(/'/g, "''")}'` : ifcJson(data);
}

function guidMetadataEdits(source: IfcSource, index: StepIndex, replacements: ReadonlyMap<string, GuidReplacement>): GuidMetadataEdits {
  if (!replacements.size) return { edits: [] };
  const bytes = source.bytes;
  const taskByStepId = new Map<number, string>();
  for (const [seed, stepId] of Object.entries(source.stepIds)) if (seed.startsWith('task:')) taskByStepId.set(stepId, seed.slice(5));
  const guidByTask = new Map<string, string>(), taskByGuid = new Map<string, string>(), newGuidByTask = new Map<string, string>();
  const shared = new Set(Array.from(replacements.values(), replacement => replacement.from));
  const edits = new Map<number, ByteEdit>();
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  for (let chunk = 0; chunk < index.count; chunk++) {
    if (index.type(chunk) !== 'IFCTASK') continue;
    const stepId = index.id(chunk), taskId = taskByStepId.get(Number(stepId));
    if (taskId === undefined) continue;
    const guid = index.decodedGlobalId(chunk);
    if (guid) {
      guidByTask.set(taskId, guid);
      taskByGuid.set(guid, taskId);
    }
    const replacement = replacements.get(stepId);
    if (replacement) newGuidByTask.set(taskId, replacement.to);
  }
  const seen = new Set<number>();
  const [firstTask] = replacements.keys();
  let from = index.chunkOf(firstTask), to = from;
  while (index.isEntity(from - 1)) from--;
  while (index.isEntity(to)) to++;
  let baselines: { pset: number; ids: string[] } | undefined;
  let baselineGuids: { chunk: number; start: number; end: number; guids: Record<string, unknown> } | undefined;
  const repairedGuid = (rowId: string, guid: string, explicit: boolean) => {
    const taskId = baselineTaskIdForRepair(rowId, guid, taskByGuid.get(guid), guidByTask.get(rowId),
      explicit && newGuidByTask.has(rowId), shared.has(guid));
    return taskId === undefined ? undefined : newGuidByTask.get(taskId);
  };
  for (let chunk = from; chunk < to; chunk++) {
    if (index.type(chunk) !== 'IFCPROPERTYSET') continue;
    const name = index.name(chunk);
    const spec = taskGuidMetadataProperties.find(({ pset }) => name === pset);
    if (!spec) continue;
    for (const prop of index.refsAt(chunk, 4)) {
      if (seen.has(prop) || index.type(prop) !== 'IFCPROPERTYSINGLEVALUE') continue;
      const property = index.name(prop);
      const rows = spec.pset === PSET.Baselines && property === PROP.Baselines.Baselines;
      if (!rows && property !== spec.property) continue;
      seen.add(prop);
      const span = nominalTextSpan(bytes, index, prop);
      if (!span) continue;
      const [start, end] = span;
      const raw = index.tokenText(prop, decoder.decode(bytes.subarray(start, end)));
      if (rows) {
        const ids = baselineRowIds(raw);
        if (ids) baselines = { pset: chunk, ids };
        continue;
      }
      const record = readTaskGuidMetadata(raw, spec.kind);
      if (!record) continue;
      let changed = false;
      if (spec.kind === 'taskTypes') {
        for (const { from, to } of replacements.values()) {
          if (!Object.prototype.hasOwnProperty.call(record.guids, from)) continue;
          record.guids[to] = record.guids[from];
          changed = true;
        }
      } else {
        baselineGuids = { chunk: prop, start, end, guids: record.guids };
        for (const [rowId, guid] of Object.entries(record.guids)) {
          if (typeof guid !== 'string') continue;
          const newGuid = repairedGuid(rowId, guid, true);
          if (newGuid === undefined || newGuid === guid) continue;
          record.guids[rowId] = newGuid;
          changed = true;
        }
      }
      if (changed) edits.set(prop, { start, end, bytes: encoder.encode(guidJson(index, prop, record.data)), chunk: prop });
    }
  }
  let addedBaselineGuids: GuidMetadataEdits['addedBaselineGuids'];
  if (baselines) {
    const guids = baselineGuids?.guids ?? Object.create(null) as Record<string, unknown>;
    let changed = false;
    for (const rowId of baselines.ids) {
      if (Object.prototype.hasOwnProperty.call(guids, rowId)) continue;
      const guid = repairedGuid(rowId, ifcGuid(rowId), false);
      if (guid === undefined) continue;
      guids[rowId] = guid;
      changed = true;
    }
    if (changed && baselineGuids) {
      const { chunk, start, end } = baselineGuids;
      edits.set(chunk, { start, end, bytes: encoder.encode(guidJson(index, chunk, guids)), chunk });
    } else if (changed) addedBaselineGuids = { pset: baselines.pset, guids };
  }
  return { edits: [...edits.values()], addedBaselineGuids };
}

export async function repairIfcSource(source: IfcSource): Promise<{ source: IfcSource; comments?: RepairComments }> {
  const repairs = source.stepRepairs;
  if (!repairs) return { source };
  const bytes = source.bytes;
  const index = scanForeignStep(bytes);
  const edits: ByteEdit[] = [];
  const encoder = new TextEncoder();
  const replacements = new Map<string, GuidReplacement>();
  for (const [stepId, guid] of repairs.globalIds ?? []) {
    const chunk = index.chunkOf(stepId);
    const start = index.firstQuotedArgumentStart(chunk);
    if (index.type(chunk) !== 'IFCTASK' || start < 0) throw new Error(`GlobalId-herstel: IFCTASK #${stepId} ontbreekt`);
    edits.push({ start, end: skipQuotedOrComment(bytes, start, index.entityLiteralQuotes(chunk)), bytes: encoder.encode(ifcStr(guid)), chunk });
    replacements.set(stepId, { from: index.decodedGlobalId(chunk), to: guid });
  }
  const metadata = guidMetadataEdits(source, index, replacements);
  edits.push(...metadata.edits);
  for (const [stepId, members] of repairs.nestMembers ?? []) {
    const chunk = index.chunkOf(stepId);
    if (index.type(chunk) !== 'IFCRELNESTS') throw new Error(`Ouderherstel: IFCRELNESTS #${stepId} ontbreekt`);
    const entityStart = index.entityStart(chunk), end = index.end(chunk);
    const lost = new Set(Array.from(members, Number));
    const hasMembers = hasRemainingNestMembers(index, chunk, lost);
    if (!hasMembers && index.inStart(chunk) !== index.inEnd(chunk)) {
      throw new Error(`Ouderherstel: een ander bronrecord verwijst naar de lege IFCRELNESTS #${stepId}`);
    }
    const literalQuotes = index.entityLiteralQuotes(chunk);
    const updated = hasMembers ? withoutNestMembers(bytes, entityStart, end, lost, literalQuotes)
      : standaloneComments(bytes, entityStart, end, literalQuotes);
    edits.push({ start: entityStart, end, bytes: updated, chunk });
  }
  const touched = new Set(edits.map(edit => edit.chunk));
  if (metadata.addedBaselineGuids) touched.add(metadata.addedBaselineGuids.pset);
  const comments = originalRepairComments(bytes, index, touched);
  if (repairs.internalTaskIds?.size || metadata.addedBaselineGuids) {
    const reservedGuids = new Set(repairs.globalIds?.values());
    for (let chunk = 0; chunk < index.count; chunk++) {
      const guid = index.globalId(chunk);
      if (guid) reservedGuids.add(guid);
    }
    const identities = repairs.internalTaskIds ?? new Map<string, string>();
    let lines = writeTaskIdentityRepairLines(identities, 1, reservedGuids);
    const firstId = freeRepairId(bytes, index, lines.length + (metadata.addedBaselineGuids ? 1 : 0));
    if (firstId !== 1) lines = writeTaskIdentityRepairLines(identities, firstId, reservedGuids);
    if (metadata.addedBaselineGuids) {
      const { pset, guids } = metadata.addedBaselineGuids;
      const id = firstId + lines.length;
      const start = memberListEnd(bytes, index, pset);
      edits.push({ start, end: start, bytes: encoder.encode(`,#${id}`), chunk: pset });
      lines.push(`#${id}=IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.TaskGuids)},$,IFCTEXT(${guidJson(index, pset, guids)}),$);`);
    }
    const [task] = (identities.size ? identities : replacements).keys();
    let afterSection = index.chunkOf(task);
    if (afterSection < 0) throw new Error(`Taakidentiteitsherstel: taak #${task} ontbreekt`);
    while (index.isEntity(afterSection)) afterSection++;
    const endOfData = index.start(afterSection);
    edits.push({ start: endOfData, end: endOfData, bytes: encoder.encode(source.lineEnding + lines.join(source.lineEnding)), chunk: afterSection });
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
  return { source: { ...next, stepIds: source.stepIds, opened: source.opened, detached: source.detached }, comments };
}
