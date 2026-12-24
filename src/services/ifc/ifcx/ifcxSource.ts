import { isRecord } from '@/utils/guards';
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
  readonly attributes: ReadonlySet<string>;
  readonly imports: ReadonlySet<unknown>;
  readonly schemas: ReadonlySet<string>;
  readonly release: string | undefined;
}

const PINNED = new Date(0);
const KEPT_BASES = 4;
const bases: { text: string; base: string }[] = [];

const placeOf = (path: unknown, attribute: string) => `${String(path)}\n${attribute}`;
const uriOf = (entry: unknown) => (isRecord(entry) ? entry.uri : undefined);
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function openedText(text: string): OpenedText {
  const file: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isRecord(file) || !isRecord(file.header)) throw new IfcxWriteRefusedError('invalid', 'Het geopende bestand is geen IFCX meer', ['header']);
  const attributes = new Set<string>();
  for (const entry of listOf(file.data)) {
    if (isRecord(entry) && isRecord(entry.attributes)) for (const name of Object.keys(entry.attributes)) attributes.add(placeOf(entry.path, name));
  }
  return {
    attributes,
    imports: new Set(listOf(file.imports).map(uriOf)),
    schemas: new Set(isRecord(file.schemas) ? Object.keys(file.schemas) : []),
    release: schemaVersionOf({ header: file.header, imports: file.imports }),
  };
}

function onlyWhatTheFileHas(written: string, file: OpenedText): string {
  const document = JSON.parse(written) as IfcxDocument;
  return JSON.stringify({
    ...document,
    imports: document.imports.filter(entry => file.imports.has(uriOf(entry))),
    schemas: Object.fromEntries(Object.entries(document.schemas).filter(([name]) => file.schemas.has(name))),
    data: document.data.flatMap(entry => {
      const attributes = Object.entries(entry.attributes).filter(([name]) => file.attributes.has(placeOf(entry.path, name)));
      return attributes.length ? [{ ...entry, attributes: Object.fromEntries(attributes) }] : [];
    }),
  });
}

function baseOf(source: IfcxSource): string {
  const known = bases.find(entry => entry.text === source.text);
  if (known) return known.base;
  const file = openedText(source.text);
  if (file.release !== undefined && file.release !== OPENAEC_SCHEMA_VERSION) {
    throw new IfcxWriteRefusedError('unsupported',
      `Dit bestand is geschreven met schemarelease ${file.release}; Open Planner Studio schrijft ${OPENAEC_SCHEMA_VERSION}`, ['imports']);
  }
  const base = onlyWhatTheFileHas(writeIfcx(source.opened, PINNED), file);
  bases.unshift({ text: source.text, base });
  bases.length = Math.min(bases.length, KEPT_BASES);
  return base;
}

const stamped = (timestamp: string) => JSON.stringify({ header: { timestamp } });

export async function writeIntoIfcxSource(
  input: WriteIFCInput, source: IfcxSource, writtenAt: Date = new Date(),
): Promise<{ content: string; literalCalendarIds: string[] }> {
  const ifcxSave = await loadIfcxSave();
  const base = baseOf(source);
  const ours = writeIfcxWithChoices(input, PINNED);
  const merged = ifcxSave.save(source.text, base, ours.content);
  const content = merged === source.text ? merged
    : ifcxSave.save(merged, stamped(PINNED.toISOString()), stamped(writtenAt.toISOString()));
  return { content, literalCalendarIds: ours.literalCalendarIds };
}
