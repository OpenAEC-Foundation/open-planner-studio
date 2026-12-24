import { hasOwn, isRecord } from '@/utils/guards';
import type { WriteIFCInput } from '../ifcWriter';
import { IfcxWriteRefusedError } from './ifcxErrors';
import { loadIfcxSave } from './ifcxSave';
import { writeIfcx, writeIfcxWithChoices, type IfcxDocument } from './ifcxWriter';
import { OPENAEC_SCHEMA_VERSION } from './profile';
import { compareDefinition, releaseDefinitions } from './releaseDefinitions';
import { releaseImportOf, SCHEMA_IMPORT, schemaVersionOf } from './schemaImport';

export interface IfcxSource {
  readonly text: string;
  readonly opened: WriteIFCInput;
  readonly written?: string;
}

interface OpenedText {
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly imports: ReadonlySet<unknown>;
  readonly schemas: ReadonlySet<string>;
  readonly release: string | undefined;
  readonly releaseImport: unknown;
}

const PINNED = new Date(0);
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
  for (const entry of listOf(file.data)) {
    if (isRecord(entry) && isRecord(entry.attributes)) {
      for (const [name, value] of Object.entries(entry.attributes)) attributes.set(placeOf(entry.path, name), value);
    }
  }
  return {
    attributes,
    imports: new Set(listOf(file.imports).map(uriOf)),
    schemas: new Set(isRecord(file.schemas) ? Object.keys(file.schemas) : []),
    release: schemaVersionOf({ header: file.header, imports: file.imports }),
    releaseImport: releaseImportOf(file.imports),
  };
}

function inReleaseOf(file: OpenedText, content: string): string {
  if (file.release === undefined || file.release === OPENAEC_SCHEMA_VERSION) return content;
  const theirs = releaseDefinitions(file.release);
  const ours = releaseDefinitions(OPENAEC_SCHEMA_VERSION)!;
  if (!theirs) {
    throw new IfcxWriteRefusedError('unsupported', `Open Planner Studio kent schemarelease ${file.release} van dit bestand niet`, ['imports']);
  }
  const document = JSON.parse(content) as IfcxDocument;
  const schemas: Record<string, unknown> = { ...document.schemas };
  const unfit: string[] = [];
  for (const name of new Set(document.data.flatMap(entry => Object.keys(entry.attributes)))) {
    if (hasOwn(schemas, name) || !hasOwn(ours, name)) continue;
    if (!hasOwn(theirs, name)) {
      schemas[name] = ours[name];
      continue;
    }
    const { valid, difference } = compareDefinition(theirs[name], ours[name]);
    if (difference === 'gewijzigd') unfit.push(name);
    else if (difference === 'aangevuld') schemas[name] = valid;
  }
  if (unfit.length) {
    throw new IfcxWriteRefusedError('unsupported',
      `Dit bestand gebruikt schemarelease ${file.release}; daarin past ${unfit.join(', ')} van Open Planner Studio niet zonder omzetting`, unfit);
  }
  const imports = document.imports.flatMap(entry => uriOf(entry) !== SCHEMA_IMPORT.uri ? [entry]
    : file.releaseImport === undefined ? [] : [file.releaseImport]);
  return JSON.stringify({ ...document, imports, schemas });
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

function basesOf(source: IfcxSource): Bases {
  const written = source.written ?? writeIfcx(source.opened, PINNED);
  const known = bases.find(entry => entry.text === source.text && entry.written === written);
  if (known) return known;
  const entry: Bases = { text: source.text, written };
  bases.unshift(entry);
  bases.length = Math.min(bases.length, KEPT_BASES);
  return entry;
}

function fittedOf(entry: Bases): { readonly file: OpenedText; readonly base: string } {
  if (entry.fitted) return entry.fitted;
  const file = openedText(entry.text);
  return entry.fitted = { file, base: onlyWhatTheFileHas(inReleaseOf(file, entry.written), file) };
}

const stamped = (timestamp: string) => JSON.stringify({ header: { timestamp } });

export async function writeIntoIfcxSource(
  input: WriteIFCInput, source: IfcxSource, writtenAt: Date = new Date(),
): Promise<{ content: string; literalCalendarIds: string[]; written: string }> {
  const ifcxSave = await loadIfcxSave();
  const entry = basesOf(source);
  const ours = writeIfcxWithChoices(input, PINNED);
  const kept = { literalCalendarIds: ours.literalCalendarIds, written: ours.content };
  if (ours.content === entry.written) return { content: source.text, ...kept };
  const { file, base } = fittedOf(entry);
  const merged = ifcxSave.save(source.text, base, inReleaseOf(file, ours.content));
  if (merged === source.text) return { content: merged, ...kept };
  return { content: ifcxSave.save(merged, stamped(PINNED.toISOString()), stamped(writtenAt.toISOString())), ...kept };
}
