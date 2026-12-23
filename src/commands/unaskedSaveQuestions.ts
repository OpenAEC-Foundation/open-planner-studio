import { setPlanOnlyAsker, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import { setIfcSchemaAsker } from '@/services/ifc/ifcSchemaQuestion';
import { CANCEL_FOREIGN_CHANGES, setForeignChangesAsker } from '@/services/ifc/foreignChangesQuestion';

const IN_THE_APP = 'That needs your choice in the app.';

const PLAN_ONLY: Record<PlanOnlyReason, string> = {
  missingSourceSaveAs: 'The building model or the data from another program this plan came from cannot be found, so the new file would hold only the schedule.',
  export: 'The new file would hold only the schedule, without the building model and the other program\'s data.',
  exportWithPool: 'The new file would hold only the schedule, without the building model and the other program\'s data.',
  ifcxSaveAs: 'The IFCX file would hold only the schedule, without the building model and the data from other programs.',
  ifcxXerArchive: 'The IFCX file would not keep the P6 source archive this plan holds.',
  ifcxModelSaveAsIfc: 'The IFC file would hold only the schedule, without the model reference and the links to building elements.',
};

let heard: string[] | null = null;

function unasked(reason: string): void {
  heard?.push(`${reason} ${IN_THE_APP}`);
}

export async function hearingUnasked<T>(run: () => Promise<T>): Promise<{ value: T; unasked: string[] }> {
  const reasons: string[] = [];
  heard = reasons;
  try {
    return { value: await run(), unasked: reasons };
  } finally {
    if (heard === reasons) heard = null;
  }
}

export function installUnaskedSaveQuestions(): void {
  setPlanOnlyAsker(reason => {
    unasked(PLAN_ONLY[reason]);
    return Promise.resolve(false);
  });
  setIfcSchemaAsker(question => {
    if (question.keep === null) unasked(`This file uses IFC schema ${question.fileSchema}, which the app cannot write.`);
    return Promise.resolve(question.keep);
  });
  setForeignChangesAsker(question => {
    unasked(`Saving would adjust or remove ${question.count} IFC items outside the schedule that refer to something deleted from it.`);
    return Promise.resolve(CANCEL_FOREIGN_CHANGES);
  });
}
