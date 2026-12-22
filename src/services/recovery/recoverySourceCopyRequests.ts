const requested = new Map<string, string>();
let committed: ReadonlyMap<string, string> = new Map();

export interface SourceReference {
  readonly documentId: string;
  readonly sha256: string;
}

export function requestSourceCopy({ documentId, sha256 }: SourceReference): void {
  requested.set(documentId, sha256);
}

export function inheritSourceCopy(from: string, to: string): void {
  const sha256 = requested.get(from);
  if (sha256) requested.set(to, sha256);
}

export function dropSourceCopyRequest(documentId: string): void {
  requested.delete(documentId);
}

export function sourceCopyRequested({ documentId, sha256 }: SourceReference): boolean {
  return requested.get(documentId) === sha256;
}

export function hasCommittedSourceCopy({ documentId, sha256 }: SourceReference): boolean {
  return committed.get(documentId) === sha256;
}

export function commitSourceCopies(copies: ReadonlyMap<string, string>): void {
  committed = copies;
}

export function forgetSourceCopies(): void {
  requested.clear();
  committed = new Map();
}
