export const OPS_LEGACY_LITERAL_APP_VERSION = '0.1';
export const OPS_PSET_PREFIX = 'OPS_';
export const OPS_SERIALIZER = 'Open Planner Studio';

export type ApplicationKind = 'ops-legacy' | 'ops' | 'other';
export type SerializerKind = 'ops' | 'other';
export type TextCoding = 'literal' | 'standard' | 'undecided';

export interface TextCodingEvidence {
  readonly serializer: SerializerKind | undefined;
  readonly application: boolean;
  readonly legacyApplication: boolean;
  readonly opsPset: boolean;
  readonly owners: ReadonlySet<ApplicationKind>;
}

export function applicationKind(identifier: string, version: string): ApplicationKind {
  if (identifier !== 'OPS') return 'other';
  return version === OPS_LEGACY_LITERAL_APP_VERSION ? 'ops-legacy' : 'ops';
}

export function serializerKind(preprocessor: string, originatingSystem: string): SerializerKind | undefined {
  const name = preprocessor.trim() || originatingSystem.trim();
  if (name === '') return undefined;
  return name.startsWith(OPS_SERIALIZER) ? 'ops' : 'other';
}

export function legacyOpsRecord(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  return owner === undefined ? !file.application && file.opsPset : owner === 'ops-legacy';
}

export function textCoding(owner: ApplicationKind | undefined, file: TextCodingEvidence): TextCoding {
  if (file.serializer === 'other' || owner === 'ops' || owner === 'other') return 'standard';
  if (owner === 'ops-legacy' || file.owners.has('ops-legacy') || legacyOpsRecord(undefined, file)) return 'literal';
  return file.legacyApplication ? 'undecided' : 'standard';
}

export function readsLiteral(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  return textCoding(owner, file) === 'literal';
}

export function fileHasLiteralText(file: TextCodingEvidence): boolean {
  return readsLiteral(undefined, file);
}

export function uniformTextCoding(file: TextCodingEvidence): boolean | undefined {
  const ownerless = textCoding(undefined, file);
  if (ownerless === 'undecided') return undefined;
  for (const owner of file.owners) if (textCoding(owner, file) !== ownerless) return undefined;
  return ownerless === 'literal';
}
