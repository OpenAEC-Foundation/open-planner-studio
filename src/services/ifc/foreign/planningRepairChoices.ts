import type { IfcReadOptions } from '../ifcReader';
import type { IfcNestConflict } from '../planningRepairs';
import { hasRemainingNestMembers, nestCarriesText } from './foreignReferences';
import { scanForeignStep } from './oldOwnHeader';
import { StepScanError, type StepIndex } from './stepScanner';

export function planningRepairChoices(source: () => Uint8Array, strict = true): Pick<IfcReadOptions, 'reserveSourceGlobalIds' | 'chooseIfcNests'> {
  let scanned: { bytes: Uint8Array; index: StepIndex } | null | undefined;
  const scan = () => {
    if (scanned === undefined) {
      const bytes = source();
      try {
        scanned = { bytes, index: scanForeignStep(bytes) };
      } catch (error) {
        if (strict || !(error instanceof StepScanError)) throw error;
        scanned = null;
      }
    }
    return scanned;
  };
  return {
    reserveSourceGlobalIds: () => {
      const scannedSource = scan();
      return scannedSource ? sourceGlobalIds(scannedSource.index) : [];
    },
    chooseIfcNests: conflicts => {
      const scannedSource = scan();
      return scannedSource ? chooseIfcNests(scannedSource.bytes, scannedSource.index, conflicts) : undefined;
    },
  };
}

function chooseIfcNests(bytes: Uint8Array, index: StepIndex, conflicts: Iterable<IfcNestConflict>): ReadonlyMap<string, string> | undefined {
  const candidates = new Map<string, { before: string[]; others: string[] }>();
  for (const { childRef, current, nests } of conflicts) {
    for (const { relation } of nests) {
      const chunk = index.chunkOf(relation);
      if (index.inStart(chunk) === index.inEnd(chunk) && !nestCarriesText(index, chunk)) continue;
      let members = candidates.get(relation);
      if (!members) candidates.set(relation, members = { before: [], others: [] });
      (relation === current ? members.before : members.others).push(childRef);
    }
  }
  const protectedNests = new Map<string, string[]>();
  for (const [relation, { before, others }] of candidates) {
    const movable = [...before, ...others];
    if (!hasRemainingNestMembers(bytes, index, index.chunkOf(relation), new Set(movable.map(Number)))) protectedNests.set(relation, movable);
  }
  if (protectedNests.size === 0) return;
  const assigned = new Map<string, string>();
  for (const relation of protectedNests.keys()) {
    const child = candidates.get(relation)!.before[0];
    if (child) assigned.set(child, relation);
  }
  for (const relation of protectedNests.keys()) {
    if (candidates.get(relation)!.before.length === 0) keepReferencedNest(relation, protectedNests, assigned);
  }
  return assigned;
}

function keepReferencedNest(relation: string, choices: ReadonlyMap<string, string[]>, assigned: Map<string, string>): void {
  const queue = [relation];
  const cameFrom = new Map<string, { nest: string; member: string }>();
  for (let i = 0; i < queue.length; i++) {
    let nest = queue[i];
    for (const member of choices.get(nest)!) {
      const other = assigned.get(member);
      if (other === undefined) {
        assigned.set(member, nest);
        for (let edge = cameFrom.get(nest); edge; edge = cameFrom.get(nest)) {
          assigned.set(edge.member, edge.nest);
          nest = edge.nest;
        }
        return;
      }
      if (other !== relation && !cameFrom.has(other)) {
        cameFrom.set(other, { nest, member });
        queue.push(other);
      }
    }
  }
}

function sourceGlobalIds(index: StepIndex): Set<string> {
  const used = new Set<string>();
  for (let i = 0; i < index.count; i++) {
    const guid = index.decodedGlobalId(i);
    if (guid) used.add(guid);
  }
  return used;
}
