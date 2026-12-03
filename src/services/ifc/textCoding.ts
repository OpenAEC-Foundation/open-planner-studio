export const OPS_LEGACY_LITERAL_APP_VERSION = '0.1';
export const OPS_PSET_PREFIX = 'OPS_';
export const OPS_SERIALIZER = 'Open Planner Studio';

export type ApplicationKind = 'ops-legacy' | 'ops' | 'other';
export type SerializerKind = 'ops' | 'other';

export interface TextCodingEvidence {
  readonly serializer: SerializerKind | undefined;
  readonly application: boolean;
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

export function writtenLiterally(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  if (file.serializer === 'other') return false;
  return owner === undefined ? !file.application && file.opsPset : owner === 'ops-legacy';
}

export function readsLiteral(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  if (file.serializer === 'other' || owner === 'ops') return false;
  return owner === 'ops-legacy' || file.owners.has('ops-legacy') || writtenLiterally(undefined, file);
}

export function fileHasLiteralText(file: TextCodingEvidence): boolean {
  return readsLiteral(undefined, file);
}

export function uniformTextCoding(file: TextCodingEvidence): boolean | undefined {
  const ownerless = readsLiteral(undefined, file);
  for (const owner of file.owners) if (readsLiteral(owner, file) !== ownerless) return undefined;
  return ownerless;
}
