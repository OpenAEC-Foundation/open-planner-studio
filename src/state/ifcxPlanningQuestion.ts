import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';

export interface IfcxPlanningQuestion {
  name: string;
  plannings: { workplan: string; name: string; tasks: number }[];
}

export type IfcxPlanningsAnswer = string[] | null;

let choose: ((question: IfcxPlanningQuestion) => Promise<IfcxPlanningsAnswer>) | undefined;

export function setIfcxPlanningAsker(ask: typeof choose) {
  choose = ask;
}

export function ifcxPlanningsOf(document: OpenedImport): string[] {
  if (!isMultiDocumentImport(document)) return [];
  return document.results.flatMap(result => result.ifcxReferences?.planning ?? []);
}

export async function selectIfcxPlannings(
  name: string, document: OpenedImport, wait: { blocked: () => boolean; pollMs: number }, remembered?: readonly string[] | 'all',
): Promise<OpenedImport | null> {
  if (!isMultiDocumentImport(document) || ifcxPlanningsOf(document).length < 2 || remembered === 'all') return document;
  const chosen = (wanted: ReadonlySet<string>) => {
    const results = document.results.filter(result => wanted.has(result.ifcxReferences?.planning ?? ''));
    return results.length ? { ...document, results, activeDocumentIndex: 0 } : null;
  };
  const known = remembered && chosen(new Set(remembered));
  if (known) return known;
  if (!choose) return document;
  while (wait.blocked()) await new Promise(resolve => setTimeout(resolve, wait.pollMs));
  const answer = await choose({ name, plannings: document.results.map(result => ({
    workplan: result.ifcxReferences!.planning!, name: result.project.name, tasks: result.tasks.length })) });
  return answer ? chosen(new Set(answer)) : null;
}
