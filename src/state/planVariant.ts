import type { AppState } from './appStore';
import { saveQuestionOpen } from './blockingDialogs';
import { capturePayload, type DocumentPayload } from './documentContract';
import { markDocumentEdited } from './documentEdited';
import { hasChangedOnDisk, sameDocumentContent, type DocumentContentRef } from './documentSaveState';
import { sourceScanPending } from './documentSource';
import { unchangedDocument } from './documentVersion';
import { ifcFullWriteBlocked } from './ifcForeignGuard';
import { withFileIfcSchema } from './ifcSchemaChoice';
import { documentDataChanged, snapshotOfPayload, type Snapshot } from './snapshot';
import { buildWriteIFCInput } from './ifcSaveInput';
import { computeForDocument, prepareIfcOutput, type IfcOutputCompute } from './prepareIfcOutput';
import { writtenForeignChangeCount } from './foreignChangesWrittenNotice';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { isProjectFileWriteBusy, runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';

export interface VariantLink {
  readonly main: DocumentContentRef;
  readonly generatedName: string;
  readonly original: Snapshot;
  readonly modelOrigin: string | null;
}

type VariantDownloadAsker = (file: string) => Promise<boolean>;
let confirmDownload: VariantDownloadAsker = () => Promise.resolve(false);

export function setVariantDownloadAsker(ask: VariantDownloadAsker): void {
  confirmDownload = ask;
}

export function askVariantDownload(file: string): Promise<boolean> {
  return confirmDownload(file);
}

const savedOrigins = new WeakMap<IfcSource, string>();

export function modelOrigin(source: IfcSource | null): string | null {
  return source && (savedOrigins.get(source) ?? source.sha256);
}

export function rememberSavedOrigin(before: IfcSource | null, after: IfcSource): void {
  const origin = modelOrigin(before);
  if (origin && before !== after) savedOrigins.set(after, origin);
}

function keepMainFields(snapshot: Snapshot, main: DocumentPayload, keepName: boolean) {
  const project = withFileIfcSchema(snapshot.project, main.project);
  return {
    ...snapshot, project: keepName ? { ...project, name: main.project.name } : project,
    baselines: main.baselines, activeBaselineId: main.activeBaselineId, comparedBaselineIds: main.comparedBaselineIds,
  };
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
  compute?: IfcOutputCompute,
): VariantPromotion | null {
  const state = get(), link = activeVariant(state);
  if (!link || !sameDocumentContent(state, link.main)) return null;
  const mainId = link.main.id, variantId = state.activeDocumentId;
  const main = state.documents.find(d => d.id === mainId)?.payload;
  if (!main || sourceScanPending(state, mainId) || sourceScanPending(state) || hasChangedOnDisk(state, mainId)
    || state.xerArchiveIssue || state.ifcUnreadableJson?.length || main.xerSourceProjectId !== state.xerSourceProjectId
    || main.fileFormat !== state.fileFormat || modelOrigin(main.ifcSource) !== modelOrigin(state.ifcSource)
    || (link.modelOrigin !== null && link.modelOrigin !== modelOrigin(main.ifcSource))
    || main.ifcxReferences?.modelSource?.fileName !== state.ifcxReferences?.modelSource?.fileName
    || main.ifcxReferences?.modelSource?.sha256 !== state.ifcxReferences?.modelSource?.sha256
    || main.xerSourceArchive !== state.xerSourceArchive || main.project.id !== state.project.id
    || ifcFullWriteBlocked(state) || ifcFullWriteBlocked(main)) return null;

  const keepName = state.project.name === link.generatedName || state.project.name === main.project.name;
  const unchangedMain = unchangedDocument(state, mainId), unchangedVariant = unchangedDocument(state, variantId);
  return {
    mainId, variantId, changed: documentDataChanged(keepMainFields(link.original, main, keepName), snapshotOfPayload(main)),
    backup: async () => {
      let sameMain = unchangedMain, sameVariant = unchangedVariant;
      const current = (live: AppState) => live.activeDocumentId === variantId && activeVariant(live) === link
        && sameMain(live) && sameVariant(live) && !ifcFullWriteBlocked(live)
        && !saveQuestionOpen(live.ui) && !live.documents.some(d => (d.id === mainId || d.id === variantId) && d.saveState?.saving)
        && !live.ui.appClosing && !live.ui.savingBeforeClose && !live.ui.pendingCloseDocId;
      for (const id of [variantId, mainId]) {
        if (!current(get())) return null;
        const calculation = get().settleScheduleForSave(id);
        if (!calculation) continue;
        const commit = await calculation;
        if (!commit || !current(commit.before)) return null;
        if (id === mainId) sameMain = unchangedDocument(commit.after, mainId);
        else sameVariant = unchangedDocument(commit.after, variantId);
      }
      const live = get();
      const plan = live.documents.find(d => d.id === mainId)?.payload;
      if (!plan || !current(live)) return null;
      const variant = keepMainFields(snapshotOfPayload(capturePayload(live)), plan, keepName);
      const promoted: DocumentPayload = {
        ...plan, ...variant,
        taskTypesVisible: plan.taskTypesVisible || live.taskTypesVisible,
        resourceLoadResult: null, selectedTaskIds: [], activeTaskId: null, autoSaveToFile: false,
      };
      markDocumentEdited(promoted);
      if (plan.ifcSource) {
        const compatible = await runProjectFileWrite(async () => {
          if (!current(get())) return false;
          const output = await prepareIfcOutput(promoted, buildWriteIFCInput(promoted, 'merge'),
            undefined, computeForDocument(compute, mainId));
          return !!output.prepared && !writtenForeignChangeCount(output.prepared);
        }, () => false).catch(() => false);
        if (!compatible || !current(get())) return null;
      }
      const saved = await get().saveDocumentBackup(mainId);
      if (!saved || !current(get())) return null;
      const apply = () => {
        if (!current(get()) || isProjectFileWriteBusy()) return false;
        publish(mainId, promoted);
        return true;
      };
      return { ...saved, apply };
    },
  };
}
