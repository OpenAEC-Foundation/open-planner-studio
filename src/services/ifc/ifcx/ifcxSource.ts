import { hasOwn, isRecord } from '@/utils/guards';
import type { WriteIFCInput } from '../ifcWriter';
import { IfcxReadError, IfcxReleaseRefusedError, IfcxTargetChangedError, IfcxWriteRefusedError } from './ifcxErrors';
import { readOwnPartOfIfcx } from './ifcxReader';
import type { IfcxModelReferences } from './modelReferences';
import { ifcxPlanningParts, membershipToKeep } from './planningParts';
import { IfcxSaveRefusedError, loadIfcxSave, type IfcxSave } from './ifcxSave';
import { writeIfcx, writeIfcxWithChoices, type IfcxDocument } from './ifcxWriter';
import { ATTRIBUTE, OPENAEC_SCHEMA_VERSION, OWN_ATTRIBUTE } from './profile';
import { changedBetween, compareDefinition, releaseDefinitions } from './releaseDefinitions';
import { releaseImportOf, SCHEMA_IMPORT, schemaVersionOf } from './schemaImport';

export interface IfcxSource {
  readonly text: string;
  readonly utf8Bom?: true;
  readonly opened: WriteIFCInput;
  readonly written?: string;
  readonly mergedText?: string;
  readonly own?: true;
  readonly copy?: 'saveAs' | 'backup';
}

export type IfcxWriteSource = IfcxSource | (Omit<IfcxSource, 'opened'> & { readonly opened?: never });

interface OpenedText {
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly attributeNames: ReadonlySet<string>;
  readonly imports: ReadonlySet<unknown>;
  readonly schemas: ReadonlySet<string>;
  readonly release: string | undefined;
  readonly releaseImport: unknown;
}

const PINNED = new Date(0);
const SEPARATE_FIELDS = [ATTRIBUTE.activity, ATTRIBUTE.oneFactTask, ATTRIBUTE.resource, ATTRIBUTE.oneFactResource, ATTRIBUTE.metadata];
const KEPT_BASES = 4;
interface Bases {
  readonly text: string;
  readonly written: string;
  fitted?: { readonly file: OpenedText; readonly base: string };
}

const bases: Bases[] = [];

const placeOf = (path: unknown, attribute: string) => `${String(path)}\n${attribute}`;
const uriOf = (entry: unknown) => (isRecord(entry) ? entry.uri : undefined);
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function openedText(text: string): OpenedText {
  const file: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isRecord(file) || !isRecord(file.header)) throw new IfcxWriteRefusedError('invalid', 'Het geopende bestand is geen IFCX meer', ['header']);
  const attributes = new Map<string, unknown>();
  const attributeNames = new Set<string>();
  for (const entry of listOf(file.data)) {
    if (isRecord(entry) && isRecord(entry.attributes)) {
      for (const [name, value] of Object.entries(entry.attributes)) {
        attributes.set(placeOf(entry.path, name), value);
        attributeNames.add(name);
      }
    }
  }
  return {
    attributes,
    attributeNames,
    imports: new Set(listOf(file.imports).map(uriOf)),
    schemas: new Set(isRecord(file.schemas) ? Object.keys(file.schemas) : []),
    release: schemaVersionOf({ header: file.header, imports: file.imports }),
    releaseImport: releaseImportOf(file.imports),
  };
}

function inReleaseOf(file: OpenedText, content: string, refusing = true): string {
  if (file.release === undefined || file.release === OPENAEC_SCHEMA_VERSION) return content;
  const theirs = releaseDefinitions(file.release);
  const ours = releaseDefinitions(OPENAEC_SCHEMA_VERSION)!;
  if (!theirs) {
    throw new IfcxReleaseRefusedError(file.release, 'unknown');
  }
  const document = JSON.parse(content) as IfcxDocument;
  const schemas: Record<string, unknown> = { ...document.schemas };
  const unfit: string[] = [];
  for (const name of new Set(document.data.flatMap(entry => Object.keys(entry.attributes)))) {
    const local = (hasOwn(schemas, name) ? schemas[name] : ours[name]) as Record<string, unknown> | undefined;
    if (local === undefined) continue;
    const inline = hasOwn(schemas, name) && file.releaseImport === undefined;
    const theirDataInRelease = file.attributeNames.has(name) && !file.schemas.has(name);
    if (!hasOwn(theirs, name) || (inline && !theirDataInRelease)) {
      schemas[name] = local;
      continue;
    }
    const { valid, difference } = compareDefinition(theirs[name], local);
    if (difference === 'gewijzigd') unfit.push(name);
    else if (inline) schemas[name] = local;
    else if (difference === 'aangevuld') schemas[name] = valid;
    else delete schemas[name];
  }
  if (unfit.length && refusing) throw new IfcxReleaseRefusedError(file.release, 'unfit', unfit);
  const imports = document.imports.flatMap(entry => uriOf(entry) !== SCHEMA_IMPORT.uri ? [entry]
    : file.releaseImport === undefined ? [] : [file.releaseImport]);
  return JSON.stringify({ ...document, imports, schemas });
}

const fieldsOf = (definition: unknown): Record<string, unknown> | undefined => {
  const value = isRecord(definition) && isRecord(definition.value) ? definition.value : undefined;
  const values = value && isRecord(value.objectRestrictions) ? value.objectRestrictions.values : undefined;
  return isRecord(values) ? values : undefined;
};

function textInCurrentRelease(ifcxSave: IfcxSave, text: string): string {
  const file: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isRecord(file) || !isRecord(file.header)) return text;
  const release = schemaVersionOf({ header: file.header, imports: file.imports });
  if (release === undefined || release === OPENAEC_SCHEMA_VERSION) return text;
  const changed = changedBetween(release, OPENAEC_SCHEMA_VERSION);
  if (!changed) throw new IfcxReleaseRefusedError(release, 'unknown');
  const theirs = releaseDefinitions(release)!, ours = releaseDefinitions(OPENAEC_SCHEMA_VERSION)!;
  const inline = isRecord(file.schemas) ? file.schemas : {};
  const unconvertible = new Set<string>();
  const inOurs = (name: string, value: unknown): unknown => {
    if (hasOwn(inline, name) || !changed.includes(name)) return value;
    const fields = hasOwn(theirs, name) && hasOwn(ours, name) ? fieldsOf(ours[name]) : undefined;
    if (!fields || !isRecord(value)) {
      unconvertible.add(name);
      return value;
    }
    return Object.fromEntries(Object.entries(value).filter(([key]) => hasOwn(fields, key)));
  };
  const data = listOf(file.data).map(entry => (isRecord(entry) && isRecord(entry.attributes)
    ? { ...entry, attributes: Object.fromEntries(Object.entries(entry.attributes).map(([name, value]) => [name, inOurs(name, value)])) }
    : entry));
  if (unconvertible.size) throw new IfcxReleaseRefusedError(release, 'notConvertible', [...unconvertible]);
  const releaseImport = releaseImportOf(file.imports);
  const imports = listOf(file.imports).map(entry => (entry === releaseImport ? SCHEMA_IMPORT : entry));
  const header = hasOwn(file.header, 'openaecSchema') ? { ...file.header, openaecSchema: OPENAEC_SCHEMA_VERSION } : file.header;
  const converted = { ...file, header, ...(Array.isArray(file.imports) ? { imports } : {}), data };
  return ifcxSave.save(text, JSON.stringify(file), JSON.stringify(converted));
}

function fieldsTheFileHas(written: unknown, there: unknown): unknown {
  if (!isRecord(written) || !isRecord(there)) return written;
  return Object.fromEntries(Object.entries(written).filter(([key]) => hasOwn(there, key))
    .map(([key, value]) => [key, fieldsTheFileHas(value, there[key])]));
}

function onlyWhatTheFileHas(written: string, file: OpenedText): string {
  const document = JSON.parse(written) as IfcxDocument;
  return JSON.stringify({
    ...document,
    imports: document.imports.filter(entry => file.imports.has(uriOf(entry))),
    schemas: Object.fromEntries(Object.entries(document.schemas).filter(([name]) => file.schemas.has(name))),
    data: document.data.flatMap(entry => {
      const attributes = Object.entries(entry.attributes).flatMap(([name, value]) => {
        const place = placeOf(entry.path, name);
        return file.attributes.has(place) ? [[name, fieldsTheFileHas(value, file.attributes.get(place))] as const] : [];
      });
      return attributes.length ? [{ ...entry, attributes: Object.fromEntries(attributes) }] : [];
    }),
  });
}

function basesOf(source: IfcxWriteSource): Bases {
  const written = source.written ?? (source.opened ? writeIfcx(source.opened, PINNED) : source.text);
  const known = bases.find(entry => entry.text === source.text && entry.written === written);
  if (known) return known;
  const entry: Bases = { text: source.text, written };
  bases.unshift(entry);
  bases.length = Math.min(bases.length, KEPT_BASES);
  return entry;
}

const LEGACY_OWN = new Set<string>(Object.values(OWN_ATTRIBUTE.legacy));

function withLegacyOwnAttributes(base: string, file: OpenedText): string {
  const document = JSON.parse(base) as IfcxDocument;
  const legacy = new Map<string, Record<string, unknown>>();
  for (const [place, value] of file.attributes) {
    const at = place.lastIndexOf('\n');
    const path = place.slice(0, at), name = place.slice(at + 1);
    if (LEGACY_OWN.has(name)) legacy.set(path, { ...legacy.get(path), [name]: value });
  }
  if (!legacy.size) return base;
  return JSON.stringify({ ...document, data: document.data.map(entry => (legacy.has(entry.path)
    ? { ...entry, attributes: { ...entry.attributes, ...legacy.get(entry.path) } } : entry)) });
}

function fittedOf(entry: Bases): { readonly file: OpenedText; readonly base: string } {
  if (entry.fitted) return entry.fitted;
  const file = openedText(entry.text);
  return entry.fitted = { file, base: withLegacyOwnAttributes(onlyWhatTheFileHas(inReleaseOf(file, entry.written, false), file), file) };
}

function sameApartFromTime(content: string, text: string, writtenAt: Date): boolean {
  const then = /"timestamp"\s*:\s*"([^"]*)"/.exec(text)?.[1];
  return then !== undefined && content.replace(writtenAt.toISOString(), then) === text;
}

const stamped = (timestamp: string) => JSON.stringify({ header: { timestamp } });

function stampedSave(ifcxSave: IfcxSave, merged: string, onto: string, writtenAt: Date): string {
  return merged === onto ? merged : ifcxSave.save(merged, stamped(PINNED.toISOString()), stamped(writtenAt.toISOString()));
}

function documentOf(text: string): { readonly id: unknown; readonly release: string | undefined } {
  let file: unknown;
  try { file = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new IfcxTargetChangedError('Het bestand op schijf is geen IFCX meer'); }
  if (!isRecord(file) || !isRecord(file.header)) throw new IfcxTargetChangedError('Het bestand op schijf is geen IFCX meer');
  return { id: file.header.id, release: schemaVersionOf({ header: file.header, imports: file.imports }) };
}

function planningText(text: string, planning: string | undefined): string {
  if (planning === undefined) return text;
  const document = JSON.parse(text) as { data?: unknown };
  const part = Array.isArray(document.data) ? ifcxPlanningParts(document.data)?.find(candidate => candidate.planning.workplan === planning) : undefined;
  return part ? JSON.stringify({ ...document, data: part.data }) : text;
}

function checkDocument(current: string, opened: string): void {
  const there = documentOf(current), known = documentOf(opened);
  if (there.id !== known.id) throw new IfcxTargetChangedError('Op de plek van het bestand staat nu een ander document');
  if (there.release !== known.release) throw new IfcxTargetChangedError(`Het bestand gebruikt nu schemarelease ${there.release ?? 'onbekend'}`);
}

function savedOnto(ifcxSave: IfcxSave, current: string, opened: string, base: string, ours: string): string {
  try {
    return ifcxSave.saveOnto(current, opened, base, ours, SEPARATE_FIELDS);
  } catch (error) {
    if (error instanceof IfcxSaveRefusedError) throw new IfcxTargetChangedError(error.message, true);
    throw error;
  }
}

async function checkMergedPlanning(merged: string, planning: string | undefined): Promise<void> {
  try {
    readOwnPartOfIfcx(planningText(merged.replace(/^\uFEFF/, ''), planning));
  } catch (error) {
    if (!(error instanceof IfcxReadError)) throw error;
    const { openIfcx } = await import('../ifcxOpen');
    const opened = await openIfcx(new TextEncoder().encode(merged), 'planning.ifcx').catch(() => null);
    const results = opened && ('results' in opened ? opened.results : [opened]);
    if (results?.some(result => (!planning || result.ifcxReferences?.planning === planning)
      && (!result.ifcxFile || result.ifcxImport?.planningContent === 'known'))) return;
    throw new IfcxTargetChangedError(`Samen met de versie op schijf is het bestand niet te openen: ${error.message}`);
  }
}

function withMembershipKept(ifcxSave: IfcxSave, before: string, after: string): string {
  const dataOf = (text: string) => {
    const data = (JSON.parse(text.replace(/^\uFEFF/, '')) as { data?: unknown }).data;
    return Array.isArray(data) ? data : [];
  };
  const membership = membershipToKeep(dataOf(before), dataOf(after));
  return membership ? ifcxSave.save(after, JSON.stringify({ data: membership.base }), JSON.stringify({ data: membership.ours })) : after;
}

export interface IntoIfcxSource {
  readonly content: string;
  readonly literalCalendarIds: string[];
  readonly written?: string;
  readonly sourceText?: string;
}

export async function writeIntoIfcxSource(
  input: WriteIFCInput & IfcxModelReferences, given: IfcxWriteSource, current?: string, writtenAt: Date = new Date(),
): Promise<IntoIfcxSource> {
  if (given.own && (current === undefined || current === given.text)) {
    const whole = writeIfcxWithChoices(input, writtenAt);
    return sameApartFromTime(whole.content, given.text, writtenAt) ? { ...whole, content: given.text } : whole;
  }
  const ifcxSave = await loadIfcxSave();
  try {
    return await mergedIntoSource(ifcxSave, input, given, current, writtenAt);
  } catch (error) {
    const convertible = given.copy === 'saveAs' && !given.own && error instanceof IfcxReleaseRefusedError && error.refusal === 'unfit';
    if (!convertible) throw error;
    const inOurs = (text: string) => textInCurrentRelease(ifcxSave, text);
    return mergedIntoSource(ifcxSave, input, { ...given, text: inOurs(given.text) }, current === undefined ? undefined : inOurs(current), writtenAt);
  }
}

async function mergedIntoSource(
  ifcxSave: IfcxSave, input: WriteIFCInput & IfcxModelReferences, source: IfcxWriteSource, onto: string | undefined, writtenAt: Date,
): Promise<IntoIfcxSource> {
  const changed = onto !== undefined && onto !== source.text;
  if (changed) checkDocument(onto, source.text);
  const entry = basesOf(source);
  const ours = writeIfcxWithChoices(input, PINNED);
  const kept = { literalCalendarIds: ours.literalCalendarIds, written: ours.content };
  const inTheFile = input.planning === undefined || source.text.includes(JSON.stringify(input.planning));
  if (ours.content === entry.written && inTheFile) {
    if (!changed) return { content: source.text, ...kept };
    await checkMergedPlanning(onto, input.planning);
    return { content: onto, sourceText: source.text, ...kept };
  }
  const { file, base } = fittedOf(entry);
  const fitted = inReleaseOf(file, ours.content);
  const own = stampedSave(ifcxSave, ifcxSave.save(source.text, base, fitted), source.text, writtenAt);
  if (!changed) return { content: withMembershipKept(ifcxSave, source.text, own), ...kept };
  const applied = source.copy
    ? ifcxSave.saveCopy(onto, base, fitted)
    : savedOnto(ifcxSave, onto, source.text, base, fitted);
  const content = withMembershipKept(ifcxSave, onto, stampedSave(ifcxSave, applied, onto, writtenAt));
  await checkMergedPlanning(content, input.planning);
  return { content, sourceText: own, ...kept };
}
