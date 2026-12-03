export const OPS_LEGACY_LITERAL_APP_VERSION = '0.1';
export const OPS_PSET_PREFIX = 'OPS_';

export type ApplicationKind = 'ops-legacy' | 'ops' | 'other';

export interface TextCodingEvidence {
  readonly application: boolean;
  readonly opsPset: boolean;
  readonly owners: ReadonlySet<ApplicationKind>;
}

export function applicationKind(identifier: string, version: string): ApplicationKind {
  if (identifier !== 'OPS') return 'other';
  return version === OPS_LEGACY_LITERAL_APP_VERSION ? 'ops-legacy' : 'ops';
}

export function writtenLiterally(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  return owner === undefined ? !file.application && file.opsPset : owner === 'ops-legacy';
}

export function readsLiteral(owner: ApplicationKind | undefined, file: TextCodingEvidence): boolean {
  if (owner === 'ops-legacy' || owner === 'ops') return owner === 'ops-legacy';
  return file.owners.has('ops-legacy') || writtenLiterally(undefined, file);
}

export function fileHasLiteralText(file: TextCodingEvidence): boolean {
  return readsLiteral(undefined, file);
}

export function uniformTextCoding(file: TextCodingEvidence): boolean | undefined {
  const ownerless = readsLiteral(undefined, file);
  for (const owner of file.owners) if (readsLiteral(owner, file) !== ownerless) return undefined;
  return ownerless;
}
