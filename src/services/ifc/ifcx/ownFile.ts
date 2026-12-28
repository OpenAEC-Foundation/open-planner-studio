import { errorText } from '@/utils/errors';
import type { WriteIFCInput } from '../ifcWriter';
import type { ImportResult } from '@/services/importTypes';
import { checkValue } from './fieldTable';
import { identityProblems, type GlobalIdOfObject, type PlanningModel } from './identity';
import { HEADER_VALUE } from './ownAttributes';
import { attributeValueProblem } from './schemaCheck';
import { IfcxWriteRefusedError, type IfcxErrorPlace } from './ifcxErrors';
import { PLANNING_NAMESPACE, type IfcxLayout } from './profile';
import type { IfcxModelReferences } from './modelReferences';
import { composeIfcxDocument, globalIdsOf, objectLabels, type IfcxDocument, type IfcxEntry, type IfcxFileForm } from './projection';

export type CanonicalPlanning = ImportResult & Pick<WriteIFCInput, 'minuteModelPending'>;

export interface OwnFile {
  readonly document: IfcxDocument;
  readonly assertAttributeValues: () => void;
}

function refused(details: readonly string[], fields: readonly string[], place?: IfcxErrorPlace): IfcxWriteRefusedError {
  return new IfcxWriteRefusedError('invalid', details.join('; '), [...new Set(fields)], place);
}

export function assertIdentity(planning: PlanningModel, globalIdOf: GlobalIdOfObject = globalIdsOf(planning)): void {
  const identity = identityProblems(planning, globalIdOf);
  if (identity.length > 0) {
    throw new IfcxWriteRefusedError('inconsistent', identity.map(item => item.detail).join('; '), [...new Set(identity.map(item => item.field))]);
  }
}

const isSharedAttribute = (name: string) => name.startsWith(PLANNING_NAMESPACE);

function invalidAttributesIn(document: IfcxDocument, objectAt: () => Map<string, string>, layout: IfcxLayout,
  outside: readonly string[]): IfcxWriteRefusedError | undefined {
  const paths = new Set<string>();
  for (const entry of document.data) {
    if (!entry.path || paths.has(entry.path)) return refused([`Leeg of dubbel IFCX-pad: ${entry.path}`], ['path'], { path: entry.path });
    paths.add(entry.path);
  }
  for (const path of outside) paths.add(path);
  const problemIn = (entry: IfcxEntry, shared: boolean): IfcxWriteRefusedError | undefined => {
    const attributes: Readonly<Record<string, unknown>> = entry.attributes;
    for (const name of Object.keys(attributes)) {
      if (isSharedAttribute(name) !== shared) continue;
      const problem = attributeValueProblem(entry.path, name, attributes[name], false, paths, layout);
      if (problem) {
        const object = objectAt().get(entry.path) ?? entry.path;
        return refused([`${object}: ${name}: ${problem.detail}`], [`${name}.${problem.place.field ?? ''}`], problem.place);
      }
    }
    return undefined;
  };
  for (const entry of document.data) {
    const refusal = problemIn(entry, false) ?? problemIn(entry, true);
    if (refusal) return refusal;
  }
  return undefined;
}

export function ownFileFor(planning: PlanningModel & IfcxModelReferences, writtenAt: Date, attributeValues: 'checked' | 'deferred' = 'checked',
  globalIdOf: GlobalIdOfObject = globalIdsOf(planning), identity: 'check' | 'proven' = 'check', form?: IfcxFileForm): OwnFile {
  if (Number.isNaN(writtenAt.getTime())) throw refused(['Het moment van schrijven is geen geldige datum'], ['header.timestamp']);
  if (identity === 'check') assertIdentity(planning, globalIdOf);
  let document: IfcxDocument;
  try {
    document = composeIfcxDocument(planning, writtenAt, globalIdOf, form);
  } catch (error) {
    if (error instanceof IfcxWriteRefusedError) throw error;
    throw refused([`De planning heeft een vorm die de writer niet kan schrijven: ${errorText(error)}`], ['planning']);
  }
  const header = checkValue(HEADER_VALUE, document.header);
  if (header) throw refused([`Ongeldige kop: ${header.kind === 'invalid' ? header.detail : 'onbekend veld'}`], [`header.${header.field}`]);
  let labels: Map<string, string> | undefined;
  const assertAttributeValues = () => {
    const invalid = invalidAttributesIn(document, () => (labels ??= objectLabels(planning, globalIdOf)), form?.layout ?? 'one-fact',
      Object.values(planning.planningRelations ?? {}).map(relation => relation.task));
    if (invalid) throw invalid;
  };
  if (attributeValues === 'checked') assertAttributeValues();
  return { document, assertAttributeValues };
}
