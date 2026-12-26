import type { ImportLabels, MultiDocumentImport, ReadImportResult } from '@/services/importTypes';
import type { ExternalLink } from '@/types/task';
import { sourceAnchorDate } from '@/engine/externalLinks';
import { bindXerImportMetadataToArchive, precomputeSha256 } from '@/services/xerSourceArchive';
import { base64ToBytes } from '@/utils/houseStyle';
import { errorText } from '@/utils/errors';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultProject } from '@/state/defaults';
import { MINUTE_MODEL_TIME_MODEL } from '@/state/migrations/minuteModel';
import { basename } from '@/utils/filePath';
import { firstById } from '@/utils/firstById';
import { baselineStart } from '@/types/baseline';
import { IfcxReadError } from './ifcx/ifcxErrors';
import { readOwnIfcx, readOwnPartOfIfcx, type IfcxImportResult, type OwnIfcxFile } from './ifcx/ifcxReader';
import { decodeIfcx } from './ifcx/ifcxInput';
import { readForeignIfcxPlanning, type ForeignIfcxPlanning } from './ifcx/foreignPlanning';
import { objectKinds } from './ifcx/foreignPlanningObjects';
import { ifcObjectSeed } from './ifcWriter';
import type { NodeKind } from './ifcx/nodes';
import { pathOfGlobalId } from './ifcx/identityPath';
import { uuidOfSourcePath } from './ifcx/pathUuid';
import { readIfcxModelSource } from './ifcx/modelSource';
import { OWN_HEADER_ID_PREFIX } from './ifcx/profile';
import { ifcxPlanningParts, type IfcxPlanningPart } from './ifcx/planningParts';
import { parsedDuration } from './ifcx/isoValues';
import { isRecord } from '@/utils/guards';
import { SEQUENCE_TYPE_ABBREV } from '@/types/sequence';
import { taskIdsByPath } from './ifcx/projection';
import type { IfcxPlanningRelation } from './ifcx/modelReferences';
import { startsWithStepHeader, STEP_HEADER } from './stepDataSection';
import { utf8BomLength } from './foreign/stepScanner';

function importedPaths({ paths, planning }: ForeignIfcxPlanning): Record<string, string> {
  const sourcePaths = new Map<string, string>();
  for (const kind of Object.keys(objectKinds) as NodeKind[]) {
    for (const [id, path] of paths[kind]) {
      const guid = planning.ifcGlobalIds![ifcObjectSeed(objectKinds[kind], id)];
      if (path !== pathOfGlobalId(guid)) sourcePaths.set(guid, path);
    }
  }
  return Object.fromEntries(sourcePaths);
}

function ownPlanning(bytes: Uint8Array): OwnIfcxFile & { readonly tolerantText?: string } {
  try {
    return readOwnIfcx(bytes);
  } catch (strict) {
    if (!(strict instanceof IfcxReadError) || !(strict.code === 'foreign' || strict.code === 'invalid')) throw strict;
    const text = decodeIfcx(bytes);
    try {
      return { ...readOwnPartOfIfcx(text.slice(utf8BomLength(bytes) ? 1 : 0)), tolerantText: text };
    } catch (tolerant) {
      throw tolerant instanceof IfcxReadError && tolerant.code === 'foreign' ? strict : tolerant;
    }
  }
}

async function withP6Source({ p6Source, ...read }: IfcxImportResult): Promise<Omit<IfcxImportResult, 'p6Source'>> {
  if (!p6Source) return read;
  const bytes = base64ToBytes(p6Source.data);
  if (!bytes || bytes.byteLength !== p6Source.byteLength) {
    return { ...read, xerArchiveIssue: { code: 'truncated', detail: 'Het ingesloten P6-bronbestand heeft niet de opgegeven lengte' } };
  }
  try {
    const { reconstructXerSourceFromBytes } = await import('@/services/xer/xerReader');
    const { archive, recordedTimesByProject } = reconstructXerSourceFromBytes(bytes);
    if (archive.sha256 !== p6Source.sha256) {
      return { ...read, xerArchiveIssue: { code: 'hash-mismatch', detail: 'Het ingesloten P6-bronbestand past niet bij zijn sha256' } };
    }
    const recordedTimes = recordedTimesByProject[p6Source.project];
    return { ...read, xerSourceArchive: archive, xerSourceProjectId: p6Source.project,
      xer: bindXerImportMetadataToArchive(archive, p6Source.project), xerOrigin: 'xer-archive',
      ...(recordedTimes ? { recordedTimes, recordedTimesOrigin: 'xer-archive' as const } : {}) };
  } catch (error) {
    return { ...read, xerArchiveIssue: { code: 'metadata-invalid', detail: `Het ingesloten P6-bronbestand is onleesbaar: ${errorText(error)}`.slice(0, 500) } };
  }
}

interface PlanningParts {
  ifcxText: string;
  document: Record<string, unknown>;
  parts: IfcxPlanningPart[];
}

function planningPartsIn(bytes: Uint8Array): PlanningParts | null {
  try {
    const ifcxText = decodeIfcx(bytes);
    const document: unknown = JSON.parse(ifcxText.slice(utf8BomLength(bytes) ? 1 : 0));
    if (!isRecord(document) || !Array.isArray(document.data)) return null;
    const parts = ifcxPlanningParts(document.data);
    return parts && { ifcxText, document, parts };
  } catch {
    return null;
  }
}

function lagOf(timeLag: unknown): Pick<ExternalLink, 'lagDays' | 'lagMinutes'> {
  if (typeof timeLag !== 'string') return {};
  try {
    const { amount, unit } = parsedDuration(timeLag);
    return unit === 'days' ? { lagDays: amount } : { lagMinutes: amount };
  } catch {
    return {};
  }
}

function planningTaskIndex(result: ReadImportResult) {
  const idsByPath = taskIdsByPath({ ...result, ...result.ifcxReferences });
  const byId = firstById(result.tasks);
  return (path: string) => {
    const id = idsByPath.get(path);
    return id === undefined ? undefined : byId.get(id);
  };
}

function withPlanningRelations(results: ReadImportResult[], parts: readonly IfcxPlanningPart[]): ReadImportResult[] {
  const indexes: ReturnType<typeof planningTaskIndex>[] = [];
  const taskAt = (index: number, path: string) => (indexes[index] ??= planningTaskIndex(results[index]))(path);
  const indexOf = new Map(parts.map((part, index) => [part.planning.workplan, index]));
  return results.map((result, index) => {
    const linksOf = new Map<string, ExternalLink[]>();
    const planningRelations: Record<string, IfcxPlanningRelation> = {};
    for (const relation of parts[index].crossRelations) {
      const ownTask = taskAt(index, relation.ownTask);
      const otherIndex = indexOf.get(relation.otherWorkplan);
      if (!ownTask || otherIndex === undefined) continue;
      const other = taskAt(otherIndex, relation.otherTask);
      const relType = SEQUENCE_TYPE_ABBREV[relation.relation.sequenceType as keyof typeof SEQUENCE_TYPE_ABBREV];
      if (!other || !relType) continue;
      const shape = { direction: relation.otherIs, relType };
      const link: ExternalLink = { id: relation.sequence, ...shape, ...lagOf(relation.relation.timeLag),
        anchorDate: sourceAnchorDate(shape, other),
        sourceRef: { projectId: results[otherIndex].project.id, projectName: parts[otherIndex].planning.name, taskId: other.id, taskName: other.name },
        sourceMissing: false };
      const links = linksOf.get(ownTask.id);
      if (links) links.push(link);
      else linksOf.set(ownTask.id, [link]);
      planningRelations[link.id] = { sequence: relation.sequence, task: relation.otherTask, projectId: link.sourceRef.projectId, taskId: other.id };
    }
    const tasks = linksOf.size === 0 ? result.tasks : result.tasks.map(task => {
      const links = linksOf.get(task.id);
      return links ? { ...task, externalLinks: [...task.externalLinks ?? [], ...links] } : task;
    });
    return { ...result, tasks, ifcxReferences: { ...result.ifcxReferences, planning: parts[index].planning.workplan,
      ...(Object.keys(planningRelations).length ? { planningRelations } : {}) } };
  });
}

async function openPlannings(bytes: Uint8Array, name: string, labels: ImportLabels | undefined,
  { ifcxText, document, parts }: PlanningParts): Promise<MultiDocumentImport> {
  const ifcxRead = { sha256: await precomputeSha256(bytes), byteLength: bytes.byteLength };
  const results: ReadImportResult[] = [];
  for (const part of parts) {
    const partBytes = new TextEncoder().encode(JSON.stringify({ ...document, data: part.data }));
    const { ifcxOwn: _own, ownIfcxPlanBytes: _plan, ...read } = await openOnePlanning(partBytes, name, labels, true);
    results.push({ ...read, ifcxText, ifcxRead });
  }
  const [first, ...rest] = withPlanningRelations(results, parts);
  const withoutPlanning = parts[0].withoutPlanning;
  return { kind: 'multi-document', results: [withoutPlanning.length ? { ...first, ifcxWithoutPlanning: withoutPlanning } : first, ...rest], activeDocumentIndex: 0 };
}

export async function openIfcx(bytes: Uint8Array, name: string, labels?: ImportLabels): Promise<ReadImportResult | MultiDocumentImport> {
  const plannings = planningPartsIn(bytes);
  return plannings ? openPlannings(bytes, name, labels, plannings) : openOnePlanning(bytes, name, labels, false);
}

async function openOnePlanning(bytes: Uint8Array, name: string, labels: ImportLabels | undefined, part: boolean): Promise<ReadImportResult> {
  try {
    const { planning: own, schemaVersion, tolerantText } = ownPlanning(bytes);
    const read = await withP6Source(own);
    const { modelSource, elementLinks, sourcePaths, baselineStarts, work, workReferences, otherImports } = read;
    const elements = tolerantText === undefined ? undefined : (await readIfcxModelSource(bytes)).elements;
    const referenced = modelSource || elementLinks || work || workReferences || otherImports || sourcePaths || elements?.size;
    return { ...read, ...(referenced ? { ifcxReferences: { modelSource, elementLinks,
      ...(sourcePaths && { sourcePaths }), ...(baselineStarts && { baselineStarts }),
      ...(work && { work }), ...(workReferences && { workReferences }), ...(otherImports && { otherImports }) } } : {}),
      ...(modelSource && !read.ifcPlanningRepairs && tolerantText === undefined && { ownIfcxPlanBytes: Uint8Array.from(bytes) }),
      ...(tolerantText !== undefined || read.libraryPool ? { ifcxText: tolerantText ?? decodeIfcx(bytes) } : { ifcxText: decodeIfcx(bytes), ifcxOwn: true as const }),
      ...(elements?.size ? { ifcxModel: elements } : {}),
      ...(schemaVersion !== undefined && { ifcxSchema: schemaVersion }),
      ifcxRead: { sha256: await precomputeSha256(bytes), byteLength: bytes.byteLength } };
  } catch (error) {
    if (error instanceof IfcxReadError && error.code === 'not-ifcx') {
      let at = utf8BomLength(bytes);
      while (bytes[at] === 32 || bytes[at] === 9 || bytes[at] === 10 || bytes[at] === 13) at++;
      if (startsWithStepHeader(new TextDecoder().decode(bytes.subarray(at, at + STEP_HEADER.length)), 0)) {
        throw new IfcxReadError('step', 'IFC/STEP-bestand met een IFCX-naam');
      }
    }
    if (!(error instanceof IfcxReadError) || !(error.code === 'foreign' || (error.code === 'invalid' && utf8BomLength(bytes)))) throw error;
    const model = await readIfcxModelSource(bytes);
    if (!part && model.header.id?.startsWith(OWN_HEADER_ID_PREFIX)) throw error;
    const fileName = basename(name);
    const inFile = {
      ...(model.schemaVersion !== undefined ? { ifcxSchema: model.schemaVersion } : {}),
      ...(model.elements.size ? { ifcxModel: model.elements } : {}),
      ifcxFile: fileName, ifcxText: decodeIfcx(bytes), ifcxRead: { sha256: model.sha256, byteLength: bytes.byteLength },
    };
    let ifcxImport: ReadImportResult['ifcxImport'];
    if (model.hasPlanning) {
      const imported = readForeignIfcxPlanning(bytes);
      const { planning, references, planningContent, leftBehind, convertedToManual, origin } = imported;
      ifcxImport = { planningContent, leftBehind, convertedToManual, origin };
      if (planningContent === 'known') {
        const sourcePaths = importedPaths(imported);
        const baselineStarts = Object.fromEntries((planning.baselines ?? []).flatMap(baseline => {
          const start = imported.baselineStarts.get(baseline.id);
          return start && !baselineStart(baseline) ? [[baseline.id, start]] : [];
        }));
        return { ...planning, ...inFile, ifcxImport, ifcxReferences: {
          ...references, ...(Object.keys(sourcePaths).length ? { sourcePaths } : {}),
          ...(Object.keys(baselineStarts).length ? { baselineStarts } : {}),
        } };
      }
    }
    const project = createDefaultProject();
    project.id = uuidOfSourcePath(model.header.id ?? model.sha256);
    project.name = `${fileName.slice(0, -5)} - ${labels?.ifcxPlanSuffix ?? 'planning'}`;
    return { project, calendar: createDefaultCalendar(), timeModel: MINUTE_MODEL_TIME_MODEL,
      tasks: [], sequences: [], resources: [], assignments: [], ifcxReferences: {}, ...inFile, ...(ifcxImport ? { ifcxImport } : {}) };
  }
}
