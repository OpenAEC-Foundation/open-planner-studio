import { setCsvColumnAsker, type CsvColumnQuestion, type CsvColumnsAnswer } from './csvColumnQuestion';
import { setIfcxPlanningAsker, type IfcxPlanningQuestion, type IfcxPlanningsAnswer } from './ifcxPlanningQuestion';
import { useAppStore, type AppState } from '@/state/appStore';
import { documentContentOf, sameDocumentContent } from './documentSaveState';
import { holdAutoCalc } from './editHold';
import type { ActualStartQuestionItem, ActualStartQuestionRequest } from './slices/types';
import type { TightAnchor } from '@/engine/dependentProjects';
import { setVariantDownloadAsker } from './planVariant';
import { setDependentAnchorAsker } from '@/state/dependentAnchorQuestion';
import {
  setIfcSchemaAsker, type IfcSchemaAnswer, type IfcSchemaQuestion,
} from '@/services/ifc/ifcSchemaQuestion';
import {
  CANCEL_FOREIGN_CHANGES, setForeignChangesAsker, type ForeignChangesAnswer, type ForeignChangesQuestion,
} from '@/services/ifc/foreignChangesQuestion';
import { setPlanOnlyAsker, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import {
  setSiteOpenAsker, setSiteSaveAsker, type SiteOpenChoice, type SiteOpenRequest, type SiteSaveChoice, type SiteSaveRequest,
} from '@/services/fileAccess/siteDialogs';

export type ActualStartAnswers = Record<string, string>;

type Resolver = (answer: unknown) => void;

interface QuestionKindBinding {
  show: (payload: unknown) => void;
  hide: () => void;
  cancel: unknown;
  clearOnReplace?: boolean;
}

const bindings = new Map<string, QuestionKindBinding>();
const resolvers = new Map<string, Resolver>();

function defineQuestionKind<P>(kind: string, binding: { show: (payload: P) => void; hide: () => void; cancel: unknown; clearOnReplace?: boolean }): void {
  bindings.set(kind, binding as QuestionKindBinding);
}

function askQuestion<A>(kind: string, payload: unknown): Promise<A> {
  return new Promise<A>((resolve) => {
    const binding = bindings.get(kind);
    if (!binding) {
      resolve(undefined as A);
      return;
    }
    const previous = resolvers.get(kind);
    if (previous) {
      resolvers.delete(kind);
      if (binding.clearOnReplace) binding.hide();
      previous(binding.cancel);
    }
    resolvers.set(kind, (answer) => resolve(answer as A));
    binding.show(payload);
  });
}

function answerQuestion(kind: string, answer: unknown): void {
  const resolve = resolvers.get(kind);
  if (!resolve) return;
  resolvers.delete(kind);
  bindings.get(kind)?.hide();
  resolve(answer);
}

defineQuestionKind<ActualStartQuestionRequest>('actualStart', {
  show: (payload) => useAppStore.getState().setUI({ pendingActualStartQuestion: payload }),
  hide: () => useAppStore.getState().setUI({ pendingActualStartQuestion: null }),
  cancel: null,
  clearOnReplace: true,
});

defineQuestionKind<IfcSchemaQuestion>('ifcSchema', {
  show: (payload) => useAppStore.getState().setUI({ pendingIfcSchemaQuestion: payload }),
  hide: () => useAppStore.getState().setUI({ pendingIfcSchemaQuestion: null }),
  cancel: null,
});

defineQuestionKind<ForeignChangesQuestion>('foreignChanges', {
  show: (payload) => useAppStore.getState().setUI({ pendingForeignChangesQuestion: payload }),
  hide: () => useAppStore.getState().setUI({ pendingForeignChangesQuestion: null }),
  cancel: CANCEL_FOREIGN_CHANGES,
});

defineQuestionKind<CsvColumnQuestion>('csvColumns', {
  show: (payload) => useAppStore.getState().setUI({ pendingCsvColumns: payload }),
  hide: () => useAppStore.getState().setUI({ pendingCsvColumns: null }),
  cancel: null,
});

export function installCsvColumnAsker(): void {
  setCsvColumnAsker(request => askQuestion<CsvColumnsAnswer>('csvColumns', request));
}

export function answerCsvColumns(choice: CsvColumnsAnswer): void {
  answerQuestion('csvColumns', choice);
}

defineQuestionKind<IfcxPlanningQuestion>('ifcxPlannings', {
  show: (payload) => useAppStore.getState().setUI({ pendingIfcxPlannings: payload }),
  hide: () => useAppStore.getState().setUI({ pendingIfcxPlannings: null }),
  cancel: null,
});

export function installIfcxPlanningAsker(): void {
  setIfcxPlanningAsker(request => askQuestion<IfcxPlanningsAnswer>('ifcxPlannings', request));
}

export function answerIfcxPlannings(choice: IfcxPlanningsAnswer): void {
  answerQuestion('ifcxPlannings', choice);
}

defineQuestionKind<SiteOpenRequest>('siteOpen', {
  show: (payload) => useAppStore.getState().setUI({ pendingSiteOpen: payload }),
  hide: () => useAppStore.getState().setUI({ pendingSiteOpen: null }),
  cancel: null,
});

defineQuestionKind<SiteSaveRequest>('siteSave', {
  show: (payload) => useAppStore.getState().setUI({ pendingSiteSave: payload }),
  hide: () => useAppStore.getState().setUI({ pendingSiteSave: null }),
  cancel: null,
});

defineQuestionKind<TightAnchor[]>('dependentAnchor', {
  show: (payload) => useAppStore.getState().setUI({ pendingDependentAnchorWarning: payload }),
  hide: () => useAppStore.getState().setUI({ pendingDependentAnchorWarning: null }),
  cancel: false,
});

defineQuestionKind<string>('variantDownload', {
  show: file => useAppStore.getState().setUI({ pendingVariantDownload: file }),
  hide: () => useAppStore.getState().setUI({ pendingVariantDownload: null }),
  cancel: false,
});

export function installVariantDownloadAsker(): void {
  setVariantDownloadAsker(file => askQuestion<boolean>('variantDownload', file));
}

export function answerVariantDownload(confirmed: boolean): void {
  answerQuestion('variantDownload', confirmed);
}

defineQuestionKind<PlanOnlyReason>('planOnly', {
  show: (payload) => useAppStore.getState().setUI({ pendingPlanOnlyQuestion: payload }),
  hide: () => useAppStore.getState().setUI({ pendingPlanOnlyQuestion: null }),
  cancel: false,
});

export async function askActualStart(items: readonly ActualStartQuestionItem[]): Promise<ActualStartAnswers | null> {
  const state = useAppStore.getState();
  const document = documentContentOf(state, state.activeDocumentId);
  if (!document) return null;
  const current = (live: AppState) => live.activeDocumentId === document.id
    && sameDocumentContent(live, document) && live.tasks === state.tasks;
  const request = { items: [...items] };
  const release = holdAutoCalc();
  const unsubscribe = useAppStore.subscribe(live => {
    if (live.ui.pendingActualStartQuestion === request && !current(live)) answerActualStartQuestion(null);
  });
  try {
    const answers = await askQuestion<ActualStartAnswers | null>('actualStart', request);
    return answers && current(useAppStore.getState()) ? answers : null;
  } finally {
    unsubscribe();
    release();
  }
}

export function answerActualStartQuestion(answers: ActualStartAnswers | null): void {
  answerQuestion('actualStart', answers);
}

export function answerIfcSchemaQuestion(answer: IfcSchemaAnswer): void {
  answerQuestion('ifcSchema', answer);
}

export function answerForeignChangesQuestion(answer: ForeignChangesAnswer): void {
  answerQuestion('foreignChanges', answer);
}

export function answerSiteOpen(choice: SiteOpenChoice): void {
  answerQuestion('siteOpen', choice);
}

export function answerSiteSave(choice: SiteSaveChoice): void {
  answerQuestion('siteSave', choice);
}

export function answerDependentAnchorWarning(saveAnyway: boolean): void {
  answerQuestion('dependentAnchor', saveAnyway);
}

export function answerPlanOnlyQuestion(answer: boolean): void {
  answerQuestion('planOnly', answer);
}

export function installSiteDialogAskers(): void {
  setSiteOpenAsker((request) => askQuestion<SiteOpenChoice>('siteOpen', request));
  setSiteSaveAsker((request) => askQuestion<SiteSaveChoice>('siteSave', request));
}

export function installIfcSchemaAsker(): void {
  setIfcSchemaAsker((question) => askQuestion<IfcSchemaAnswer>('ifcSchema', question));
}

export function installPlanOnlyAsker(): void {
  setPlanOnlyAsker((reason) => askQuestion<boolean>('planOnly', reason));
}

export function installForeignChangesAsker(): void {
  setForeignChangesAsker((question) => askQuestion<ForeignChangesAnswer>('foreignChanges', question));
}

export function installDependentAnchorAsker(): void {
  setDependentAnchorAsker((anchors) => askQuestion<boolean>('dependentAnchor', anchors));
}
