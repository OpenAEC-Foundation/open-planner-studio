import { setPlanOnlyAsker, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import { setIfcSchemaAsker } from '@/services/ifc/ifcSchemaQuestion';

const IN_THE_APP = 'That needs your choice in the app.';

const PLAN_ONLY: Partial<Record<PlanOnlyReason, string>> = {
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
    const text = PLAN_ONLY[reason];
    if (text) unasked(text);
    return Promise.resolve(false);
  });
  setIfcSchemaAsker(question => {
    if (question.keep === null) unasked(`This file uses IFC schema ${question.fileSchema}, which the app cannot write.`);
    return Promise.resolve(question.keep);
  });
}
