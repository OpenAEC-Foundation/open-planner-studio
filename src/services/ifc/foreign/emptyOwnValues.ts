import type { StepIndex } from './stepScanner';
import { psetOwners } from './mergeValidation';
import { PROP, PSET } from '../ifcPsets';

const LIST = /^IFC[A-Z]+\s*\(\s*'\s*(?:\[\s*\])?\s*'\s*\)$/;
const OBJECT = /^IFC[A-Z]+\s*\(\s*'\s*(?:\{\s*\})?\s*'\s*\)$/;
const TEXT = /^IFC[A-Z]+\s*\(\s*''\s*\)$/;

const READS_ABSENT: ReadonlyMap<string, ReadonlyMap<string, RegExp>> = new Map(Object.entries({
  [PSET.SchedulingOptions]: { [PROP.SchedulingOptions.SchedulingOptions]: OBJECT },
  [PSET.SchedulingProfile]: { [PROP.SchedulingProfile.SchedulingProfile]: OBJECT },
  [PSET.Baselines]: {
    [PROP.Baselines.Baselines]: LIST, [PROP.Baselines.TaskGuids]: OBJECT, [PROP.Baselines.ComparedBaselineIds]: LIST,
    [PROP.Baselines.ActiveBaselineId]: TEXT,
  },
  [PSET.Sequences]: {
    [PROP.Sequences.DayMeasureLags]: OBJECT, [PROP.Sequences.ExactMinuteLags]: OBJECT,
    [PROP.Sequences.P6StartAtPredecessorFinishBoundarySequenceGuids]: LIST,
  },
  [PSET.StructureMeta]: { [PROP.StructureMeta.structure]: OBJECT, [PROP.StructureMeta.structureUpdate]: OBJECT },
  [PSET.TaskTypes]: { [PROP.TaskTypes.TaskTypes]: OBJECT },
  [PSET.Timephased]: { [PROP.Timephased.Windows]: OBJECT },
  [PSET.DurationWalks]: { [PROP.DurationWalks.DurationWalks]: LIST },
  [PSET.ExternalLink]: { [PROP.ExternalLink.Links]: LIST },
  [PSET.TaskNotes]: { [PROP.TaskNotes.Notes]: LIST },
  [PSET.Splits]: { [PROP.Splits.Splits]: LIST },
  [PSET.Contours]: { [PROP.Contours.Contours]: LIST },
  [PSET.WorkRule]: { [PROP.WorkRule.DayMeasureDurations]: OBJECT, [PROP.WorkRule.ExactMinutes]: OBJECT },
  [PSET.Library]: { [PROP.Library.pool]: OBJECT },
  [PSET.TaskAppearance]: { [PROP.TaskAppearance.Color]: TEXT },
  [PSET.ProjectSettings]: {
    [PROP.ProjectSettings.StatusDate]: TEXT, [PROP.ProjectSettings.CompanyName]: TEXT, [PROP.ProjectSettings.CompanyId]: TEXT,
    [PROP.ProjectSettings.P6ProjectCode]: TEXT, [PROP.ProjectSettings.DependentProjectsFolder]: TEXT, [PROP.ProjectSettings.IfcSchemaUnconfirmed]: TEXT,
  },
  [PSET.Calendar]: { [PROP.Calendar.WorkingExceptionIds]: LIST, [PROP.Calendar.Region]: TEXT, [PROP.Calendar.LibraryOrigin]: OBJECT },
  [PSET.Resource]: {
    [PROP.Resource.LibraryOrigin]: OBJECT, [PROP.Resource.UnitOfMeasure]: TEXT, [PROP.Resource.AvailabilitySteps]: TEXT,
    [PROP.Resource.ParentGuid]: TEXT,
  },
}).map(([pset, props]) => [pset, new Map(Object.entries(props))]));

export function isEmptyOwnValue(pset: string, prop: string, token: string | undefined): boolean {
  const empty = READS_ABSENT.get(pset)?.get(prop);
  const t = (token ?? '').trim();
  return empty !== undefined && (t === '$' || empty.test(t));
}

function emptyMember(index: StepIndex, pset: string, prop: number): boolean {
  return index.type(prop) === 'IFCPROPERTYSINGLEVALUE' && isEmptyOwnValue(pset, index.name(prop) ?? '', index.argTokens(prop)?.[2]);
}

export function holdsOnlyEmptyValues(index: StepIndex, pset: number, member: (prop: number) => boolean): boolean {
  const name = index.name(pset) ?? '';
  const props = index.refsAt(pset, 4).filter(p => p >= 0 && member(p));
  return READS_ABSENT.has(name) && props.length > 0 && props.every(p => emptyMember(index, name, p));
}

export interface EmptyOwnPset {
  readonly pset: number;
  readonly rel: number;
  readonly owners: readonly number[];
  readonly props: readonly number[];
  readonly onlyEmpty: boolean;
}

export function emptyOwnPsets(index: StepIndex, classes: Uint8Array): EmptyOwnPset[] {
  const out: EmptyOwnPset[] = [];
  for (let pset = 0; pset < index.count; pset++) {
    if (classes[pset] !== 1 || index.type(pset) !== 'IFCPROPERTYSET') continue;
    const name = index.name(pset) ?? '';
    if (!READS_ABSENT.has(name)) continue;
    const members = [...new Set(index.refsAt(pset, 4).filter(p => p >= 0 && classes[p] === 1))];
    const props = members.filter(p => emptyMember(index, name, p));
    if (props.length === 0) continue;
    let rel = -1, rels = 0;
    for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
      const from = index.inSource(k);
      if (from >= 0 && index.inArg(k) === 5 && index.type(from) === 'IFCRELDEFINESBYPROPERTIES') { rel = from; rels++; }
    }
    out.push({ pset, rel: rels === 1 && classes[rel] === 1 ? rel : -1, owners: psetOwners(index, pset).filter(o => o >= 0), props,
      onlyEmpty: props.length === members.length });
  }
  return out;
}
