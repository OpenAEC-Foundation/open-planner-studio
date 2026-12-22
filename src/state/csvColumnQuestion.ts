import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';

export interface CsvColumnQuestion {
  name: string;
  columns: { id: string; name: string; sample: string }[];
}

export type CsvColumnsAnswer = string[] | null;

let choose: ((question: CsvColumnQuestion) => Promise<CsvColumnsAnswer>) | undefined;

export function setCsvColumnAsker(ask: typeof choose) {
  choose = ask;
}

export async function selectCsvColumns(
  name: string, document: OpenedImport, wait: { blocked: () => boolean; pollMs: number },
): Promise<OpenedImport | null> {
  if (!choose || !/\.csv$/i.test(name) || isMultiDocumentImport(document) || !document.customFieldDefs?.length) return document;
  while (wait.blocked()) await new Promise(resolve => setTimeout(resolve, wait.pollMs));
  const samples = new Map<string, string>();
  for (const task of document.tasks) {
    for (const [id, value] of Object.entries(task.customFields ?? {})) {
      if (!samples.has(id)) samples.set(id, String(value).slice(0, 100));
    }
    if (samples.size === document.customFieldDefs.length) break;
  }
  const columns = document.customFieldDefs.map(({ id, name }) => ({ id, name, sample: samples.get(id) ?? '' }));
  const answer = await choose({ name, columns });
  if (!answer) return null;
  const selected = new Set(answer);
  if (selected.size === columns.length) return document;
  const tasks = document.tasks.map(task => {
    if (!task.customFields) return task;
    const customFields = Object.fromEntries(Object.entries(task.customFields).filter(([id]) => selected.has(id)));
    return { ...task, customFields: Object.keys(customFields).length ? customFields : undefined };
  });
  return { ...document, tasks, customFieldDefs: document.customFieldDefs.filter(def => selected.has(def.id)) };
}
