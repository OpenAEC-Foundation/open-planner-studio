import { castDraft, type Draft } from 'immer';
import type { ElementLink } from '@/services/ifc/foreign/elementLinkTypes';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { pathOfGlobalId } from '@/services/ifc/ifcx/identityPath';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';
import type { IFCSaveSource } from '@/services/documentData';
import type { AppState } from './appStore';
import { rewriteDocumentHistorySnapshots } from './sessionHistory';
import { linkedTaskIds, taskElementLinks } from './taskElementLinks';

const withoutGlobalId = /^#\d+$/;

function referencesFromIfc(ifcSource: IfcSource): IfcxModelReferences | null {
  const elementLinks = new Map<string, ElementLink[]>();
  for (const id of linkedTaskIds(ifcSource)) {
    const globalIds = new Set(taskElementLinks({ ifcSource }, id)?.map(link => link.target).filter(target => !withoutGlobalId.test(target)));
    if (globalIds.size) elementLinks.set(id, [...globalIds].map(globalId => ({ direction: 'output', target: pathOfGlobalId(globalId), found: false })));
  }
  return elementLinks.size ? { elementLinks } : null;
}

export function ifcxReferencesOf(state: Pick<IFCSaveSource, 'ifcSource' | 'ifcxReferences'>): IfcxModelReferences | null {
  return state.ifcxReferences ?? (state.ifcSource ? referencesFromIfc(state.ifcSource) : null);
}

export function keepWrittenReferencesOnUndo(
  state: Draft<Pick<AppState, 'historyEvents'>>, events: AppState['historyEvents'], documentId: string, written: IfcxModelReferences,
): void {
  state.historyEvents = castDraft(rewriteDocumentHistorySnapshots(events, documentId, snapshot =>
    snapshot.ifcxReferences ? snapshot : { ...snapshot, ifcxReferences: written }));
}
