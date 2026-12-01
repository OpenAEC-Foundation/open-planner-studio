import { ifcStr } from '../ifcPsets';
import type { IfcSource } from './ifcSource';
import { hasRemainingNestMembers, withoutReferences } from './foreignReferences';
import { scanForeignStep } from './oldOwnHeader';
import { skipQuotedOrComment } from './stepScanner';

export async function repairIfcSource(source: IfcSource): Promise<IfcSource> {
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
    edits.push({ start, end: skipQuotedOrComment(bytes, start), bytes: encoder.encode(ifcStr(guid)) });
  }
  for (const [stepId, members] of repairs.nestMembers ?? []) {
    const chunk = index.chunkOf(stepId);
    if (index.type(chunk) !== 'IFCRELNESTS') throw new Error(`Ouderherstel: IFCRELNESTS #${stepId} ontbreekt`);
    const start = index.start(chunk), end = index.end(chunk);
    const lost = new Set(Array.from(members, Number));
    const hasMembers = hasRemainingNestMembers(index, chunk, lost);
    if (!hasMembers && index.inStart(chunk) !== index.inEnd(chunk)) {
      throw new Error(`Ouderherstel: een ander bronrecord verwijst naar de lege IFCRELNESTS #${stepId}`);
    }
    edits.push({ start, end, bytes: hasMembers ? withoutReferences(bytes, start, index.entityStart(chunk), end, lost) : new Uint8Array() });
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
  return { ...next, stepIds: source.stepIds, opened: source.opened, detached: source.detached };
}
