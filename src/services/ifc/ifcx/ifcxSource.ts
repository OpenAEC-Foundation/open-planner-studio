import { hasOwn, isRecord } from '@/utils/guards';
import type { WriteIFCInput } from '../ifcWriter';
import { IfcxWriteRefusedError } from './ifcxErrors';
import { loadIfcxSave } from './ifcxSave';
import { writeIfcx, writeIfcxWithChoices, type IfcxDocument } from './ifcxWriter';
import { OPENAEC_SCHEMA_VERSION } from './profile';
import { schemaVersionOf } from './schemaImport';

export interface IfcxSource {
  readonly text: string;
  readonly opened: WriteIFCInput;
}

interface OpenedText {
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly imports: ReadonlySet<unknown>;
  readonly schemas: ReadonlySet<string>;
  readonly release: string | undefined;
}

const PINNED = new Date(0);
const KEPT_BASES = 4;
const bases: { text: string; written: string; base: string }[] = [];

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
  };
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

function basesOf(source: IfcxSource): { written: string; base: string } {
  const known = bases.find(entry => entry.text === source.text);
  if (known) return known;
  const file = openedText(source.text);
  if (file.release !== undefined && file.release !== OPENAEC_SCHEMA_VERSION) {
    throw new IfcxWriteRefusedError('unsupported',
      `Dit bestand is geschreven met schemarelease ${file.release}; Open Planner Studio schrijft ${OPENAEC_SCHEMA_VERSION}`, ['imports']);
  }
  const written = writeIfcx(source.opened, PINNED);
  const entry = { text: source.text, written, base: onlyWhatTheFileHas(written, file) };
  bases.unshift(entry);
  bases.length = Math.min(bases.length, KEPT_BASES);
  return entry;
}

const stamped = (timestamp: string) => JSON.stringify({ header: { timestamp } });

export async function writeIntoIfcxSource(
  input: WriteIFCInput, source: IfcxSource, writtenAt: Date = new Date(),
): Promise<{ content: string; literalCalendarIds: string[] }> {
  const ifcxSave = await loadIfcxSave();
  const { written, base } = basesOf(source);
  const ours = writeIfcxWithChoices(input, PINNED);
  const merged = ours.content === written ? source.text : ifcxSave.save(source.text, base, ours.content);
  const content = merged === source.text ? merged
    : ifcxSave.save(merged, stamped(PINNED.toISOString()), stamped(writtenAt.toISOString()));
  return { content, literalCalendarIds: ours.literalCalendarIds };
}
