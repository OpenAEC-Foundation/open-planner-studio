import type { ElementLink, TaskElementLinks } from '../foreign/elementLinkTypes';
import { arrayOf, checkValue, objectOf, TEXT, type IfcxValue } from './fieldTable';
import { IfcxWriteRefusedError } from './ifcxErrors';
import { ATTRIBUTE } from './profile';
import type { EmbeddedP6Source } from './fields/documentTargets';
import type { ExternalLink } from '@/types/task';
import { hasOwn } from '@/utils/guards';

export type IfcxModelSource = { readonly fileName: string; readonly sha256: string };

export interface IfcxWork {
  readonly name: string;
  readonly description?: string;
  readonly elements: readonly string[];
}

export interface IfcxWorkReference {
  readonly work: string;
  readonly elements?: readonly string[];
}

export interface IfcxModelReferences {
  readonly modelSource?: IfcxModelSource;
  readonly elementLinks?: TaskElementLinks;
  readonly sourcePaths?: Readonly<Record<string, string>>;
  readonly baselineStarts?: Readonly<Record<string, string>>;
  readonly work?: ReadonlyMap<string, IfcxWork>;
  readonly workReferences?: ReadonlyMap<string, readonly IfcxWorkReference[]>;
  readonly otherImports?: readonly unknown[];
  readonly p6Source?: EmbeddedP6Source;
  readonly libraryItemIds?: Readonly<Record<string, string>>;
  readonly planning?: string;
  readonly planningRelations?: Readonly<Record<string, IfcxPlanningRelation>>;
}

export interface IfcxPlanningRelation {
  readonly sequence: string;
  readonly task: string;
  readonly projectId: string;
  readonly taskId: string;
}

function relationTargets(relations: NonNullable<IfcxModelReferences['planningRelations']>) {
  const projects = new Map<string, Map<string, string>>();
  for (const { projectId, taskId, task } of Object.values(relations)) {
    let tasks = projects.get(projectId);
    if (!tasks) {
      tasks = new Map();
      projects.set(projectId, tasks);
    }
    if (!tasks.has(taskId)) tasks.set(taskId, task);
  }
  return projects;
}

export function planningRelationLookup(relations: IfcxModelReferences['planningRelations']) {
  let targets: ReturnType<typeof relationTargets> | undefined;
  return (link: Pick<ExternalLink, 'id' | 'sourceRef'>): { task: string; sequence?: string } | undefined => {
    const { projectId, taskId, filePath, siteFileId } = link.sourceRef;
    if (!relations || filePath !== undefined || siteFileId !== undefined) return undefined;
    targets ??= relationTargets(relations);
    const target = targets.get(projectId)?.get(taskId);
    if (target === undefined) return undefined;
    const own = hasOwn(relations, link.id) ? relations[link.id] : undefined;
    return own?.task === target ? { task: target, sequence: own.sequence } : { task: target };
  };
}

export type IfcxSchedulesLink = { readonly relation: 'schedules'; readonly target: string };

const localFileName = { name: 'een lokale IFCX-bestandsnaam', pattern: /^[^\\/:\p{Cc}]+\.ifcx$/iu };
const sha256 = { name: '64 kleine hextekens', pattern: /^[0-9a-f]{64}$/ };
const schedules = { name: 'schedules', pattern: /^schedules$/ };

export const MODEL_SOURCE_VALUE = objectOf({
  fileName: { value: { dataType: 'String', form: localFileName } },
  sha256: { value: { dataType: 'String', form: sha256 } },
});

export function isModelPath(path: string): boolean {
  const segments = (path.startsWith('/') ? path.slice(1) : path).split('/');
  return !/[\\\p{Cc}]/u.test(path) && !/^[a-z][a-z0-9+.-]*:/i.test(path)
    && segments.every(segment => segment.trim() !== '' && segment !== '.' && segment !== '..');
}

const MODEL_REFERENCE: IfcxValue = { dataType: 'Reference', accepts: isModelPath };

export const LINKS_VALUE: IfcxValue = arrayOf(objectOf({
  relation: { value: { dataType: 'String', form: schedules } },
  target: { value: MODEL_REFERENCE },
}));

export const WORK_VALUE: IfcxValue = objectOf({
  name: { value: TEXT },
  description: { value: TEXT, optional: true },
  elements: { value: arrayOf(MODEL_REFERENCE) },
});

export const WORK_REFERENCES_VALUE: IfcxValue = arrayOf(objectOf({
  work: { value: MODEL_REFERENCE },
  elements: { value: arrayOf(MODEL_REFERENCE), optional: true },
}));

export function savedModelReferences(input: IfcxModelReferences, tasks: readonly { id: string }[]): IfcxModelReferences {
  const { modelSource } = input;
  if (modelSource !== undefined) {
    const problem = checkValue(MODEL_SOURCE_VALUE, modelSource);
    if (problem) {
      const field = problem.field;
      throw new IfcxWriteRefusedError('invalid', 'Ongeldige bronverwijzing', [`${ATTRIBUTE.modelSource}.${field}`], { attribute: ATTRIBUTE.modelSource, field });
    }
  }
  const elementLinks = new Map<string, ElementLink[]>();
  if (input.elementLinks?.size) {
    for (const { id } of tasks) {
      const links = input.elementLinks.get(id);
      if (!links?.length) continue;
      elementLinks.set(id, links.map(({ direction, target }) => {
        if (direction !== 'output') throw new IfcxWriteRefusedError('unsupported', `Taak ${id} heeft een koppeling die geen uitvoerkoppeling is`, [ATTRIBUTE.links]);
        return { direction, target, found: false };
      }));
    }
  }
  const workReferences = new Map(tasks.flatMap(({ id }) => {
    const references = input.workReferences?.get(id);
    return references?.length ? [[id, references] as const] : [];
  }));
  return {
    ...(modelSource !== undefined ? { modelSource } : {}),
    ...(elementLinks.size ? { elementLinks } : {}),
    ...(input.work?.size ? { work: input.work } : {}),
    ...(workReferences.size ? { workReferences } : {}),
    ...(input.otherImports?.length ? { otherImports: input.otherImports } : {}),
    ...(input.planning !== undefined ? { planning: input.planning } : {}),
    ...(input.planningRelations ? { planningRelations: input.planningRelations } : {}),
  };
}
