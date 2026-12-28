import { isRecord } from '@/utils/guards';
import { OPENAEC_SCHEMA_VERSION } from './profile';

const RELEASES = 'https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v';
const RELEASE_FILE = '/openaec.ifcx';

export const SCHEMA_IMPORT = { uri: `${RELEASES}${OPENAEC_SCHEMA_VERSION}${RELEASE_FILE}` };

function importedVersion(entry: unknown): string | undefined {
  const uri = isRecord(entry) ? entry.uri : undefined;
  if (typeof uri !== 'string' || !uri.startsWith(RELEASES) || !uri.endsWith(RELEASE_FILE)) return undefined;
  const version = uri.slice(RELEASES.length, -RELEASE_FILE.length);
  return /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
}

export function releaseImportOf(imports: unknown): unknown {
  return Array.isArray(imports) ? imports.find(entry => importedVersion(entry) !== undefined) : undefined;
}

export interface SchemaVersions {
  readonly imported?: string;
  readonly inHeader?: string;
}

export function schemaVersionsOf(document: { readonly header: Record<string, unknown>; readonly imports?: unknown }): SchemaVersions {
  const imported = Array.isArray(document.imports) ? document.imports.map(importedVersion).find(version => version !== undefined) : undefined;
  const inHeader = document.header.openaecSchema;
  return { ...(imported !== undefined ? { imported } : {}), ...(typeof inHeader === 'string' ? { inHeader } : {}) };
}

export function schemaVersionOf(document: Parameters<typeof schemaVersionsOf>[0]): string | undefined {
  const { imported, inHeader } = schemaVersionsOf(document);
  return imported ?? inHeader;
}

const RELEASE_URI = /"uri"\s*:\s*"https:\/\/github\.com\/OpenAEC-Foundation\/ifcx-schema\/releases\/download\/v(\d+\.\d+\.\d+)\/openaec\.ifcx"/;

const HEADER_RELEASE = /"openaecSchema"\s*:\s*"(\d+\.\d+\.\d+)"/;

export function schemaVersionInText(text: string): string | undefined {
  return RELEASE_URI.exec(text)?.[1] ?? HEADER_RELEASE.exec(text)?.[1];
}

export function otherImports(imports: unknown): readonly unknown[] {
  return Array.isArray(imports) ? imports.filter(entry => importedVersion(entry) === undefined) : [];
}
