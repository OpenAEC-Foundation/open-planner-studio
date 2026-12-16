import type { FileRef } from '@/services/fileAccess/fileAccessTypes';
import type { FileIdentityFs, ProtectedPath } from '@/services/fileAccess/fileIdentity';
import { sameEntry, sameLocalFile } from '@/services/fileAccess/foreignSourceTarget';
import type { IfcxModelReferences } from './ifcx/modelReferences';
import type { ModelSource } from './ifcx/modelSource';
import type { TaskElementLinks } from './foreign/elementLinkTypes';
import { basename } from '@/utils/filePath';
import { precomputeSha256 } from '@/services/xerSourceArchive';

export type ModelElements = ModelSource['elements'];

interface ModelSession {
  ref: FileRef | null;
  readAt?: number;
  opened?: ProtectedPath['opened'];
  elements?: ModelElements;
  checkedLinks?: TaskElementLinks;
}

const sessions = new WeakMap<IfcxModelReferences, ModelSession>();
let browserWrite = 0;

export function recordIfcxModelWrite(): void {
  browserWrite++;
}

export function modelReadOutdated(references?: IfcxModelReferences | null): boolean {
  const session = ifcxModelSession(references);
  return session?.readAt !== undefined && session.readAt !== browserWrite;
}

export function finishModelRead(references?: IfcxModelReferences | null): void {
  if (!references || !modelReadOutdated(references)) return;
  bindIfcxModel(references, sessions.get(references)?.ref ?? null);
}

export async function currentModelHash(handle: FileSystemFileHandle): Promise<string | undefined> {
  try {
    const bytes = await (await handle.getFile()).arrayBuffer();
    return await precomputeSha256(new Uint8Array(bytes));
  } catch {
    return undefined;
  }
}

export async function recheckModelRead(references: IfcxModelReferences): Promise<void> {
  const session = sessions.get(references);
  if (session?.ref?.kind !== 'handle' || !session.elements) return;
  const readAt = browserWrite;
  const digest = await currentModelHash(session.ref.handle);
  if (sessions.get(references) !== session || readAt !== browserWrite || !digest) return;
  if (digest === references.modelSource?.sha256) session.readAt = readAt;
  else bindIfcxModel(references, session.ref);
}

export function ifcxModelSession(references?: IfcxModelReferences | null): ModelSession | undefined {
  return references ? sessions.get(references) : undefined;
}

export function bindIfcxModel(
  references: IfcxModelReferences, ref: FileRef | null, elements?: ModelElements, opened?: ProtectedPath['opened'],
  readAt = browserWrite,
): void {
  const checkedLinks = elements && references.elementLinks && new Map([...references.elementLinks].map(([id, links]) =>
    [id, links.map(link => ({ ...link, found: elements.has(link.target) }))]));
  sessions.set(references, { ref, elements, checkedLinks, opened: opened?.catch(() => undefined),
    readAt: ref?.kind === 'handle' && elements ? readAt : undefined });
}

export async function findIfcxModel(
  references: IfcxModelReferences, plan: FileRef | null, knownHandles: readonly FileSystemFileHandle[],
  readPath: (path: string) => Promise<Uint8Array | null>, identityFs: FileIdentityFs | undefined,
  previousModel?: Exclude<FileRef, { kind: 'handle' }>,
): Promise<void> {
  const source = references.modelSource;
  if (previousModel?.kind === 'site') bindIfcxModel(references, previousModel);
  if (!source || plan?.kind === 'site') return;
  let candidates: Exclude<FileRef, { kind: 'site' }>[];
  if (plan?.kind === 'path') {
    const path = plan.path.slice(0, plan.path.length - basename(plan.path).length) + source.fileName;
    if (await sameLocalFile(plan.path, path, { identityFs })) return;
    candidates = [{ kind: 'path', path }];
  } else if (!plan && previousModel?.kind === 'path' && basename(previousModel.path) === source.fileName) {
    candidates = [previousModel];
  } else {
    candidates = [...new Set(knownHandles)].filter(handle => handle.name === source.fileName)
      .map(handle => ({ kind: 'handle', handle }));
  }
  let firstCandidate: FileRef | undefined;
  let opened: ProtectedPath['opened'];
  for (const ref of candidates) {
    if (plan?.kind === 'handle' && ref.kind === 'handle' &&
        (plan.handle === ref.handle || await sameEntry(plan.handle, ref.handle))) continue;
    firstCandidate ??= ref;
    try {
      if (ref.kind === 'path') opened = identityFs?.stat(ref.path).catch(() => undefined);
      const readAt = browserWrite;
      const bytes = ref.kind === 'handle' ? new Uint8Array(await (await ref.handle.getFile()).arrayBuffer()) : await readPath(ref.path);
      if (!bytes) continue;
      const { readIfcxModelSource } = await import('./ifcx/modelSource');
      const model = await readIfcxModelSource(bytes, references.elementLinks);
      if (model.sha256 !== source.sha256) continue;
      bindIfcxModel(references, ref, model.elements, opened, readAt);
      return;
    } catch {
      continue;
    }
  }
  if (firstCandidate) bindIfcxModel(references, firstCandidate, undefined, opened);
}
