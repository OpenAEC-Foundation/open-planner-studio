const requested = new Set<string>();
let committed: ReadonlyMap<string, string> = new Map();

export interface SourceReference {
  readonly documentId: string;
  readonly sha256: string;
}

export function requestSourceCopy(sha256: string): void {
  requested.add(sha256);
}

export function sourceCopyRequested(sha256: string): boolean {
  return requested.has(sha256);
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
