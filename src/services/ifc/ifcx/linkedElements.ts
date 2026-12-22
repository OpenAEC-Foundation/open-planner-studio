import type { TaskElementLinks } from '../foreign/elementLinkTypes';
import type { IfcxModelReferences } from './modelReferences';

const linkedElementsOf = new WeakMap<IfcxModelReferences, TaskElementLinks>();

export function linkedElements(references: IfcxModelReferences): TaskElementLinks | undefined {
  const { elementLinks, work, workReferences } = references;
  if (!workReferences?.size) return elementLinks;
  const known = linkedElementsOf.get(references);
  if (known) return known;
  const linked = new Map(elementLinks);
  for (const [taskId, workOfTask] of workReferences) {
    const targets = new Map((linked.get(taskId) ?? []).map(link => [link.target, link]));
    for (const reference of workOfTask) {
      for (const target of reference.elements ?? work?.get(reference.work)?.elements ?? []) {
        if (!targets.has(target)) targets.set(target, { direction: 'output', target, found: false });
      }
    }
    if (targets.size) linked.set(taskId, [...targets.values()]);
  }
  linkedElementsOf.set(references, linked);
  return linked;
}
