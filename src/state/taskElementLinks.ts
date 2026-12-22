import type { ElementLink } from '@/services/ifc/foreign/elementLinkTypes';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { linkedElements } from '@/services/ifc/ifcx/linkedElements';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';

interface ElementLinkState {
  readonly ifcSource: IfcSource | null;
  readonly ifcxReferences?: IfcxModelReferences | null;
}

interface ElementLinkCounts {
  readonly elements: number;
  readonly notFound: number;
}

export function taskElementLinks(state: ElementLinkState, taskId: string): readonly ElementLink[] | undefined {
  if (state.ifcxReferences) {
    return (ifcxModelSession(state.ifcxReferences)?.checkedLinks ?? linkedElements(state.ifcxReferences))?.get(taskId);
  }
  return state.ifcSource?.elementLinks.get(taskId) ?? state.ifcSource?.detached?.objects.get(`task:${taskId}`)?.links;
}

export function elementLinkCounts(links: readonly ElementLink[]): ElementLinkCounts {
  const found = new Set<string>(), notFound = new Set<string>();
  for (const link of links) (link.found ? found : notFound).add(link.target);
  return { elements: found.size + notFound.size, notFound: notFound.size };
}

export function uncheckedModelLinks(state: ElementLinkState): boolean {
  return !!state.ifcxReferences && !ifcxModelSession(state.ifcxReferences)?.elements;
}
