import type { ImportLabels, ReadImportResult } from '@/services/importTypes';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultProject } from '@/state/defaults';
import { MINUTE_MODEL_TIME_MODEL } from '@/state/migrations/minuteModel';
import { basename } from '@/utils/filePath';
import { baselineStart } from '@/types/baseline';
import { IfcxReadError } from './ifcx/ifcxErrors';
import { readOwnIfcx, readOwnPartOfIfcx, type OwnIfcxFile } from './ifcx/ifcxReader';
import { decodeIfcx } from './ifcx/ifcxInput';
import { readForeignIfcxPlanning, type ForeignIfcxPlanning } from './ifcx/foreignPlanning';
import { objectKinds } from './ifcx/foreignPlanningObjects';
import { ifcObjectSeed } from './ifcWriter';
import type { NodeKind } from './ifcx/nodes';
import { pathOfGlobalId } from './ifcx/identityPath';
import { uuidOfSourcePath } from './ifcx/pathUuid';
import { readIfcxModelSource } from './ifcx/modelSource';
import { OWN_HEADER_ID_PREFIX } from './ifcx/profile';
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

export async function openIfcx(bytes: Uint8Array, name: string, labels?: ImportLabels): Promise<ReadImportResult> {
  try {
    const { planning: read, schemaVersion, tolerantText } = ownPlanning(bytes);
    const { modelSource, elementLinks, sourcePaths, baselineStarts, work, workReferences, otherImports } = read;
    const elements = tolerantText === undefined ? undefined : (await readIfcxModelSource(bytes)).elements;
    const referenced = modelSource || elementLinks || work || workReferences || otherImports || sourcePaths || elements?.size;
    return { ...read, ...(referenced ? { ifcxReferences: { modelSource, elementLinks,
      ...(sourcePaths && { sourcePaths }), ...(baselineStarts && { baselineStarts }),
      ...(work && { work }), ...(workReferences && { workReferences }), ...(otherImports && { otherImports }) } } : {}),
      ...(modelSource && !read.ifcPlanningRepairs && tolerantText === undefined && { ownIfcxPlanBytes: Uint8Array.from(bytes) }),
      ...(tolerantText !== undefined ? { ifcxText: tolerantText } : { ifcxText: decodeIfcx(bytes), ifcxOwn: true as const }),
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
    if (model.header.id?.startsWith(OWN_HEADER_ID_PREFIX)) throw error;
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
    if (!model.elements.size) throw new IfcxReadError('no-planning', ifcxImport?.leftBehind.attributes.map(item => item.attribute).join(', ') ?? '');
    const project = createDefaultProject();
    project.id = uuidOfSourcePath(model.header.id ?? model.sha256);
    project.name = `${fileName.slice(0, -5)} - ${labels?.ifcxPlanSuffix ?? 'planning'}`;
    return { project, calendar: createDefaultCalendar(), timeModel: MINUTE_MODEL_TIME_MODEL,
      tasks: [], sequences: [], resources: [], assignments: [], ifcxReferences: {}, ...inFile, ...(ifcxImport ? { ifcxImport } : {}) };
  }
}
