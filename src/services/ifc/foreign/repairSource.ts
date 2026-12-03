import { asciiJson, ifcJson, ifcStr, PSET, PROP } from '../ifcPsets';
import { ifcGuid, ifcObjectSeed, writeTaskIdentityRepairLines } from '../ifcWriter';
import type { IfcTaskGuidMetadataReads } from '../planningRepairs';
import { baselineRowIds, baselineTaskIdForRepair, readTaskGuidMetadata } from '../taskGuidMetadata';
import { isStepSpaceChar } from '../stepCharClasses';
import { classify, type Classification } from './classify';
import type { IfcSource } from './ifcSource';
import { hasRemainingNestMembers, nestCarriesText, withoutNestMembers } from './foreignReferences';
import { scanForeignStep } from './oldOwnHeader';
import { MAX_STEP_ID, skipQuotedOrComment, type StepIndex } from './stepScanner';
import { hiddenStepId, memberListEnd, nominalTextSpan, sourceStepIds, standaloneComments } from './repairTokens';

interface ByteEdit {
  start: number;
  end: number;
  bytes: Uint8Array;
  slot?: { id: string; arg: number };
}

interface GuidReplacement {
  from: string;
  to: string;
}

export interface SourceRepairAudit {
  source: IfcSource;
  index: StepIndex;
  classification: Classification;
  nests: ReadonlyMap<number, Uint8Array | null>;
  recoveredPrefixes: ReadonlySet<number>;
  argsOf(index: StepIndex, chunk: number): string[] | undefined;
}

export class SourceRepairRefusal extends Error {
  constructor(readonly kind: 'bronherstel' | 'id-te-groot', detail: string, readonly sourceId?: number) {
    super(detail);
  }
}

function guidJson(index: StepIndex, chunk: number, data: unknown): string {
  return index.literalText(chunk) ? `'${asciiJson(JSON.stringify(data)).replace(/'/g, "''")}'` : ifcJson(data);
}

function guidMetadataEdits({ source, index, classification }: SourceRepairAudit, replacements: ReadonlyMap<string, GuidReplacement>,
  edits: ByteEdit[], encoder: TextEncoder): { pset: number; guids: Record<string, unknown> } | undefined {
  const reads = source.stepRepairs?.guidMetadata;
  if (!reads || !replacements.size) return;
  const bytes = source.bytes;
  const read = (key: keyof IfcTaskGuidMetadataReads, expectedSet: string, expectedProperty: string) => {
    const picked = reads[key];
    if (!picked) return;
    const pset = index.chunkOf(picked.pset), property = index.chunkOf(picked.property);
    const span = property >= 0 && nominalTextSpan(bytes, index, property);
    if (index.type(pset) !== 'IFCPROPERTYSET' || index.name(pset) !== expectedSet
      || !index.refsAt(pset, 4).includes(property) || index.type(property) !== 'IFCPROPERTYSINGLEVALUE'
      || index.name(property) !== expectedProperty || !span) {
      throw new SourceRepairRefusal('bronherstel', `De lezer gebruikte een eigenschap van ${expectedSet} die niet veilig kan worden herleid.`, Number(picked.property));
    }
    const [start, end] = span;
    const raw = index.tokenText(property, new TextDecoder().decode(bytes.subarray(start, end)));
    return { pset, property, start, end, raw };
  };
  const requireOwn = (chunk: number) => {
    if (classification.classes[chunk] !== 1) {
      throw new SourceRepairRefusal('bronherstel', `GUID-herstel vereist een wijziging in vreemd bronrecord #${index.id(chunk)}.`, Number(index.id(chunk)));
    }
  };
  const patch = (record: NonNullable<ReturnType<typeof read>>, data: unknown) => {
    requireOwn(record.pset);
    requireOwn(record.property);
    edits.push({ start: record.start, end: record.end, bytes: encoder.encode(guidJson(index, record.property, data)),
      slot: { id: index.id(record.property), arg: 2 } });
  };
  const types = read('taskTypes', PSET.TaskTypes, PROP.TaskTypes.TaskTypes);
  const typeData = types && readTaskGuidMetadata(types.raw, 'taskTypes');
  if (types && typeData) {
    let changed = false;
    for (const { from, to } of replacements.values()) {
      const typeId = typeData.guids[from];
      if (typeof typeId !== 'string' || !typeId.trim()) continue;
      typeData.guids[to] = typeId;
      changed = true;
    }
    if (changed) patch(types, typeData.data);
  }

  const rows = read('baselineRows', PSET.Baselines, PROP.Baselines.Baselines);
  const baseline = read('baselineGuids', PSET.Baselines, PROP.Baselines.TaskGuids);
  const rowIds = rows && baselineRowIds(rows.raw);
  if (!rowIds?.length) return;
  const guidByTask = new Map<string, string>(), taskByGuid = new Map<string, string>(), newGuidByTask = new Map<string, string>();
  const taskByStepId = new Map(Object.entries(source.stepIds).flatMap(([seed, id]) =>
    seed.startsWith('task:') ? [[id, seed.slice(5)] as const] : []));
  for (const chunk of classification.selection.tasks) {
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
  const shared = new Set(Array.from(replacements.values(), replacement => replacement.from));
  const repairedGuid = (rowId: string, guid: string, explicit: boolean) => {
    const taskId = baselineTaskIdForRepair(rowId, guid, taskByGuid.get(guid), guidByTask.get(rowId),
      explicit && newGuidByTask.has(rowId), shared.has(guid));
    return taskId === undefined ? undefined : newGuidByTask.get(taskId);
  };
  const guids = (baseline && readTaskGuidMetadata(baseline.raw, 'baselineGuids')?.guids) ?? Object.create(null) as Record<string, unknown>;
  let changed = false;
  for (const rowId of rowIds) {
    const explicit = Object.prototype.hasOwnProperty.call(guids, rowId);
    const guid = explicit ? guids[rowId] : ifcGuid(rowId);
    if (typeof guid !== 'string') continue;
    const replacement = repairedGuid(rowId, guid, explicit);
    if (replacement === undefined || replacement === guid) continue;
    guids[rowId] = replacement;
    changed = true;
  }
  if (!changed) return;
  if (baseline) patch(baseline, guids);
  else if (rows) {
    requireOwn(rows.pset);
    requireOwn(rows.property);
    return { pset: rows.pset, guids };
  }
}

export async function repairIfcSource(source: IfcSource): Promise<{ source: IfcSource; audit: SourceRepairAudit }> {
  const repairs = source.stepRepairs!;
  const bytes = source.bytes;
  const index = scanForeignStep(bytes), classification = classify(index);
  const nests = new Map<number, Uint8Array | null>();
  const removedNests = new Map<number, boolean>();
  const recoveredPrefixes = new Set<number>();
  const changedArgs = new Map<string, number>();
  const audit: SourceRepairAudit = {
    source, index, classification, nests, recoveredPrefixes,
    argsOf(view, chunk) {
      const id = view.id(chunk), original = index.chunkOf(id);
      if (original < 0) return view.argTokens(chunk);
      const args = index.argTokens(original), changed = changedArgs.get(id);
      if (!args || changed === undefined) return args;
      const repaired = view.argTokens(chunk)?.[changed];
      return args.map((token, arg) => arg === changed && repaired !== undefined ? repaired : token);
    },
  };
  const edits: ByteEdit[] = [];
  const encoder = new TextEncoder();
  const replacements = new Map<string, GuidReplacement>();
  const taskChunks = new Set(classification.selection.tasks);
  const taskChunk = (stepId: string) => {
    const chunk = index.chunkOf(stepId);
    if (!taskChunks.has(chunk)) {
      throw new SourceRepairRefusal('bronherstel', `Taakherstel vereist het bronrecord van een gelezen taak (#${stepId}).`, Number(stepId));
    }
    return chunk;
  };
  for (const [stepId, guid] of repairs.globalIds ?? []) {
    const chunk = taskChunk(stepId);
    const start = index.firstQuotedArgumentStart(chunk);
    if (start < 0) throw new SourceRepairRefusal('bronherstel', `De GlobalId van taak #${stepId} kan niet veilig worden gewijzigd.`, Number(stepId));
    edits.push({ start, end: skipQuotedOrComment(bytes, start, index.entityLiteralQuotes(chunk)), bytes: encoder.encode(ifcStr(guid)),
      slot: { id: stepId, arg: 0 } });
    replacements.set(stepId, { from: index.decodedGlobalId(chunk), to: guid });
  }
  const addedBaselineGuids = guidMetadataEdits(audit, replacements, edits, encoder);
  let inventory: ReturnType<typeof sourceStepIds> | undefined;
  const stepIds = () => inventory ??= sourceStepIds(bytes, index, new Set(Array.from(repairs.nestMembers?.keys() ?? [], Number)));
  for (const [stepId, members] of repairs.nestMembers ?? []) {
    const chunk = index.chunkOf(stepId), cls = classification.classes[chunk];
    const entityStart = index.entityStart(chunk), end = index.end(chunk);
    if (index.type(chunk) !== 'IFCRELNESTS' || (cls !== 1 && cls !== 3) || !taskChunks.has(index.refAt(chunk, 4))
      || [...members].some(id => !index.refsAt(chunk, 5).includes(taskChunk(id)))) {
      throw new SourceRepairRefusal('bronherstel', `Ouderherstel vereist een wijziging buiten de gelezen taakleden van #${stepId}.`, Number(stepId));
    }
    const literalQuotes = index.entityLiteralQuotes(chunk);
    const lost = new Set(Array.from(members, Number));
    const hasMembers = hasRemainingNestMembers(bytes, index, chunk, lost);
    if (hiddenStepId(bytes, entityStart, end, literalQuotes)) {
      throw new SourceRepairRefusal('bronherstel', `IFCRELNESTS #${stepId} bevat een verborgen STEP-nummer.`, Number(stepId));
    }
    if (!hasMembers && nestCarriesText(index, chunk)) {
      throw new SourceRepairRefusal('bronherstel', `De lege IFCRELNESTS #${stepId} heeft een naam of beschrijving die bij weghalen verloren gaat.`, Number(stepId));
    }
    if (!hasMembers && (index.inStart(chunk) !== index.inEnd(chunk) || (stepIds().occurrences.get(Number(stepId)) ?? 0) > 1)) {
      throw new SourceRepairRefusal('bronherstel', `Een ander bronrecord verwijst naar de lege IFCRELNESTS #${stepId}.`, Number(stepId));
    }
    const updated = hasMembers ? withoutNestMembers(bytes, entityStart, end, lost, literalQuotes)
      : standaloneComments(bytes, entityStart, end, literalQuotes);
    const prefix = bytes.subarray(index.start(chunk), entityStart);
    const keepsPrefix = !!updated.length || !prefix.every(isStepSpaceChar);
    if (!hasMembers) removedNests.set(chunk, keepsPrefix);
    const start = !hasMembers && !keepsPrefix ? index.start(chunk) : entityStart;
    edits.push({ start, end, bytes: updated, ...(hasMembers ? { slot: { id: stepId, arg: 5 } } : {}) });
    if (cls !== 1) {
      if (!hasMembers) nests.set(chunk, null);
      else {
        const expected = new Uint8Array(prefix.length + updated.length);
        expected.set(prefix);
        expected.set(updated, prefix.length);
        nests.set(chunk, expected);
      }
    }
  }
  for (const [chunk, keepsPrefix] of removedNests) {
    if (!keepsPrefix) continue;
    let next = chunk + 1;
    while (removedNests.has(next)) next++;
    recoveredPrefixes.add(next);
  }

  const identities = repairs.internalTaskIds ?? new Map<string, string>();
  if (identities.size || addedBaselineGuids) {
    const reservedGuids = new Set(repairs.globalIds?.values());
    for (let chunk = 0; chunk < index.count; chunk++) {
      const guid = index.decodedGlobalId(chunk);
      if (guid) reservedGuids.add(guid);
    }
    for (const [stepId, taskId] of identities) {
      taskChunk(stepId);
      if (!replacements.has(stepId) || source.stepIds[ifcObjectSeed('task', taskId)] !== Number(stepId)) {
        throw new SourceRepairRefusal('bronherstel', `De interne identiteit van taak #${stepId} is niet uit de bron herleid.`, Number(stepId));
      }
    }
    const count = writeTaskIdentityRepairLines(identities, 1, reservedGuids).length + (addedBaselineGuids ? 1 : 0);
    const firstId = stepIds().max + 1;
    if (firstId + count - 1 > MAX_STEP_ID) throw new SourceRepairRefusal('id-te-groot', 'Geen vrije STEP-nummers boven de nummers van de bron voor taakidentiteitsherstel.');
    const append = (anchor: number, records: readonly string[]) => {
      let afterSection = anchor;
      while (index.isEntity(afterSection)) afterSection++;
      const start = index.start(afterSection);
      edits.push({ start, end: start, bytes: encoder.encode(source.lineEnding + records.join(source.lineEnding)) });
    };
    const lines = writeTaskIdentityRepairLines(identities, firstId, reservedGuids);
    if (identities.size) append(taskChunk(identities.keys().next().value!), lines);
    if (addedBaselineGuids) {
      const { pset, guids } = addedBaselineGuids;
      const id = firstId + lines.length;
      const start = memberListEnd(bytes, index, pset);
      edits.push({ start, end: start, bytes: encoder.encode(`,#${id}`), slot: { id: index.id(pset), arg: 4 } });
      append(pset, [`#${id}=IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.Baselines.TaskGuids)},$,IFCTEXT(${guidJson(index, pset, guids)}),$);`]);
    }
  }

  edits.sort((a, b) => a.start - b.start);
  const repaired = new Uint8Array(bytes.length + edits.reduce((delta, edit) => delta + edit.bytes.length - (edit.end - edit.start), 0));
  let at = 0, from = 0;
  for (const edit of edits) {
    if (edit.start < from) throw new SourceRepairRefusal('bronherstel', 'De wijzigingen voor IFC-bronherstel overlappen.');
    if (edit.slot) changedArgs.set(edit.slot.id, edit.slot.arg);
    repaired.set(bytes.subarray(from, edit.start), at);
    at += edit.start - from;
    repaired.set(edit.bytes, at);
    at += edit.bytes.length;
    from = edit.end;
  }
  repaired.set(bytes.subarray(from), at);
  const { readIfcBytes } = await import('./ifcBytesRoute');
  const next = (await readIfcBytes(repaired, {}, { createWorker: () => null, preserveTaskGlobalIds: source.preservedTaskGlobalIds })).ifcSource;
  if (!next || next.stepRepairs) throw new SourceRepairRefusal('bronherstel', 'Het herstel van de IFC-bron kon niet worden gecontroleerd.');
  for (const [stepId, taskId] of identities) {
    if (next.stepIds[ifcObjectSeed('task', taskId)] !== Number(stepId)) {
      throw new SourceRepairRefusal('bronherstel', `De identiteit van taak #${stepId} kon niet worden gecontroleerd.`, Number(stepId));
    }
  }
  return { source: { ...next, stepIds: source.stepIds, opened: source.opened, detached: source.detached }, audit };
}
