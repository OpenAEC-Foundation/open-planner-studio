import { isRecord } from '@/utils/guards';
import { hasKey, type IfcxValue } from './fieldTable';
import { isIdentityPath } from './identityPath';
import { attributeValuesOf } from './nodes';
import { OWN_ATTRIBUTE, OWN_HEADER_ID_PREFIX, type IfcxLayout } from './profile';

type IfcxContent = Record<string, unknown> & { header: Record<string, unknown>; data: unknown[] };

const HEADER_KEYS = ['id', 'ifcxVersion', 'dataVersion', 'author', 'timestamp'] as const;

function knownPart(spec: IfcxValue, raw: unknown): unknown {
  if (spec.dataType === 'Array' && Array.isArray(raw)) return raw.map(item => knownPart(spec.item, item));
  if (spec.dataType !== 'Object' || !isRecord(raw)) return raw;
  const known: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (hasKey(spec.members, key)) known[key] = knownPart(spec.members[key].value, value);
  }
  return known;
}

function projectPathOf(data: readonly unknown[], layout: IfcxLayout): string | undefined {
  for (const entry of data) {
    const document = isRecord(entry) && isRecord(entry.attributes) ? entry.attributes[OWN_ATTRIBUTE[layout].document] : undefined;
    if (isRecord(document) && typeof document.project === 'string' && isIdentityPath(document.project)) return document.project;
  }
  return undefined;
}

export function ownPartOf(document: IfcxContent, layout: IfcxLayout): IfcxContent {
  const values = attributeValuesOf(layout);
  const header: Record<string, unknown> = {};
  for (const key of HEADER_KEYS) if (hasKey(document.header, key)) header[key] = document.header[key];
  if (typeof header.id !== 'string' || !header.id.startsWith(OWN_HEADER_ID_PREFIX)) {
    const projectPath = projectPathOf(document.data, layout);
    if (projectPath !== undefined) header.id = OWN_HEADER_ID_PREFIX + projectPath;
  }
  const data: unknown[] = [];
  for (const entry of document.data) {
    if (!isRecord(entry) || !isRecord(entry.attributes)) continue;
    const attributes: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(entry.attributes)) {
      const spec = values.get(name as never);
      if (spec) attributes[name] = knownPart(spec, value);
    }
    if (Object.keys(attributes).length) data.push({ path: entry.path, attributes });
  }
  const schemas: Record<string, unknown> = {};
  if (isRecord(document.schemas)) {
    for (const [name, definition] of Object.entries(document.schemas)) if (values.has(name as never)) schemas[name] = definition;
  }
  return { header, imports: document.imports, schemas, data };
}
