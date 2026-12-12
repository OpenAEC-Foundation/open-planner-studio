import type { AppState } from './appStore';
import { saveQuestionOpen } from './blockingDialogs';
import { capturePayload, type DocumentPayload } from './documentContract';
import { markDocumentEdited } from './documentEdited';
import { hasChangedOnDisk, sameDocumentContent, type DocumentContentRef } from './documentSaveState';
import { sourceScanPending } from './documentSource';
import { unchangedDocument } from './documentVersion';
import { ifcFullWriteBlocked } from './ifcForeignGuard';
import { withFileIfcSchema } from './ifcSchemaChoice';
import { snapshotOfPayload } from './snapshot';
import { isProjectFileWriteBusy } from '@/services/fileAccess/writeCoordinator';

export interface VariantLink {
  readonly main: DocumentContentRef;
  readonly generatedName: string;
  readonly unchanged: (state: AppState) => boolean;
}

export interface VariantPromotion {
  mainId: string;
  variantId: string;
  changed: boolean;
  backup: () => Promise<{ name: string; viaDownload?: boolean; apply: () => boolean } | null>;
}

export function activeVariant(state: AppState): VariantLink | undefined {
  const entry = state.documents.find(d => d.id === state.activeDocumentId);
  return entry?.content ? undefined : entry?.variant;
}

export function preparePromotion(
  get: () => AppState,
  publish: (id: string, after: DocumentPayload) => void,
): VariantPromotion | null {
  const state = get(), link = activeVariant(state);
  if (!link || !sameDocumentContent(state, link.main)) return null;
  const mainId = link.main.id, variantId = state.activeDocumentId;
  const main = state.documents.find(d => d.id === mainId)?.payload;
  if (!main || sourceScanPending(state, mainId) || sourceScanPending(state) || hasChangedOnDisk(state, mainId)
    || state.xerArchiveIssue || state.ifcUnreadableJson?.length || main.xerSourceProjectId !== state.xerSourceProjectId
    || main.fileFormat !== state.fileFormat || main.ifcSource !== state.ifcSource
    || main.ifcxReferences?.modelSource?.fileName !== state.ifcxReferences?.modelSource?.fileName
    || main.ifcxReferences?.modelSource?.sha256 !== state.ifcxReferences?.modelSource?.sha256
    || main.xerSourceArchive !== state.xerSourceArchive || main.project.id !== state.project.id
    || ifcFullWriteBlocked(state) || ifcFullWriteBlocked({ ...main, ui: state.ui })) return null;

  const sameMain = unchangedDocument(state, mainId), sameVariant = unchangedDocument(state, variantId);
  const current = (live: AppState) => live.activeDocumentId === variantId && activeVariant(live) === link
    && sameMain(live) && sameVariant(live) && !ifcFullWriteBlocked(live)
    && !saveQuestionOpen(live.ui) && !live.documents.some(d => (d.id === mainId || d.id === variantId) && d.saveState?.saving)
    && !live.ui.appClosing && !live.ui.savingBeforeClose && !live.ui.pendingCloseDocId;
  return {
    mainId, variantId, changed: !link.unchanged(state),
    backup: async () => {
      if (!current(get())) return null;
      const saved = await get().saveDocumentBackup(mainId);
      if (!saved || !current(get())) return null;
      const apply = () => {
        const live = get();
        if (!current(live) || isProjectFileWriteBusy()) return false;
        const variant = capturePayload(live);
        const project = withFileIfcSchema(variant.project, main.project);
        const promoted: DocumentPayload = {
          ...main, ...snapshotOfPayload(variant),
          project: project.name === link.generatedName ? { ...project, name: main.project.name } : project,
          baselines: main.baselines, activeBaselineId: main.activeBaselineId, comparedBaselineIds: main.comparedBaselineIds,
          resourceLoadResult: null, selectedTaskIds: [], activeTaskId: null, autoSaveToFile: false,
        };
        markDocumentEdited(promoted);
        publish(mainId, promoted);
        return true;
      };
      return { ...saved, apply };
    },
  };
}
