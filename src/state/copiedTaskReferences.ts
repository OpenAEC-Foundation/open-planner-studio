import type { ElementLink } from '@/services/ifc/foreign/elementLinkTypes';
import type { IfcxModelReferences, IfcxModelSource, IfcxWork, IfcxWorkReference } from '@/services/ifc/ifcx/modelReferences';
import { continueIfcxModel } from '@/services/ifc/ifcxModelSession';
import { sameValue } from '@/utils/sameValue';

export interface CopiedTaskReferences {
  readonly modelSource?: IfcxModelSource;
  readonly elementLinks: readonly (readonly [string, readonly ElementLink[]])[];
  readonly work: readonly (readonly [string, IfcxWork])[];
  readonly workReferences: readonly (readonly [string, readonly IfcxWorkReference[]])[];
}

export function copiedTaskReferences(references: IfcxModelReferences | null, taskIds: ReadonlySet<string>): CopiedTaskReferences | undefined {
  const elementLinks = [...references?.elementLinks ?? []].filter(([id]) => taskIds.has(id));
  const workReferences = [...references?.workReferences ?? []].filter(([id]) => taskIds.has(id));
  if (!references || !(elementLinks.length || workReferences.length)) return undefined;
  const used = new Set(workReferences.flatMap(([, list]) => list.map(reference => reference.work)));
  return { modelSource: references.modelSource, elementLinks, workReferences, work: [...references.work ?? []].filter(([path]) => used.has(path)) };
}

export function pasteTaskReferences(
  target: { ifcxReferences: IfcxModelReferences | null }, references: IfcxModelReferences | null, copied: CopiedTaskReferences, idMap: ReadonlyMap<string, string>,
): void {
  if (!references || !sameValue(references.modelSource, copied.modelSource)) return;
  const renamed = <T,>(entries: readonly (readonly [string, T])[]) => entries.map(([id, value]) => [idMap.get(id)!, value] as const);
  const pasted: IfcxModelReferences = {
    ...references,
    elementLinks: new Map([...references.elementLinks ?? [], ...renamed(copied.elementLinks)]),
    work: new Map([...references.work ?? [], ...copied.work.filter(([path]) => !references.work?.has(path))]),
    workReferences: new Map([...references.workReferences ?? [], ...renamed(copied.workReferences)]),
  };
  continueIfcxModel(references, pasted);
  target.ifcxReferences = pasted;
}
