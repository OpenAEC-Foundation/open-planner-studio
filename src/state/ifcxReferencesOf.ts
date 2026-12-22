import { castDraft, type Draft } from 'immer';
import type { ElementLink } from '@/services/ifc/foreign/elementLinkTypes';
import { pathOfGlobalId } from '@/services/ifc/ifcx/identityPath';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';
import type { IFCSaveSource } from '@/services/documentData';
import type { AppState } from './appStore';
import { rewriteDocumentHistorySnapshots } from './sessionHistory';
import { taskElementLinks } from './taskElementLinks';

const withoutGlobalId = /^#\d+$/;

export function ifcxReferencesOf(state: Pick<IFCSaveSource, 'tasks' | 'ifcSource' | 'ifcxReferences'>): IfcxModelReferences | null {
  if (state.ifcxReferences || !state.ifcSource) return state.ifcxReferences ?? null;
  const elementLinks = new Map<string, ElementLink[]>();
  for (const { id } of state.tasks) {
    const globalIds = new Set(taskElementLinks(state, id)?.map(link => link.target).filter(target => !withoutGlobalId.test(target)));
    if (globalIds.size) elementLinks.set(id, [...globalIds].map(globalId => ({ direction: 'output', target: pathOfGlobalId(globalId), found: false })));
  }
  return elementLinks.size ? { elementLinks } : null;
}

export function keepWrittenReferencesOnUndo(
  state: Draft<Pick<AppState, 'historyEvents'>>, events: AppState['historyEvents'], documentId: string, ifcSource: IFCSaveSource['ifcSource'],
): void {
  state.historyEvents = castDraft(rewriteDocumentHistorySnapshots(events, documentId, snapshot =>
    snapshot.ifcxReferences ? snapshot : { ...snapshot, ifcxReferences: ifcxReferencesOf({ ...snapshot, ifcSource }) }));
}
