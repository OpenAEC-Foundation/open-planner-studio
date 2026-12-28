import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import type { FileRef } from '@/services/fileAccess/fileAccessTypes';
import type { FileIdentityFs, ProtectedPath } from '@/services/fileAccess/fileIdentity';
import { sameEntry, sameLocalFile } from '@/services/fileAccess/foreignSourceTarget';
import { linkedElements } from './ifcx/linkedElements';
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
  refused?: true;
}

const sessions = new WeakMap<IfcxModelReferences, ModelSession>();
const modelWrites = new Map<string, number>();

function beginModelRead(ref: FileRef | null): number | undefined {
  if (ref?.kind !== 'handle') return undefined;
  const name = ref.handle.name;
  if (!modelWrites.has(name)) modelWrites.set(name, 0);
  return modelWrites.get(name);
}

export function recordIfcxModelWrite(name: string): void {
  const revision = modelWrites.get(name);
  if (revision !== undefined) modelWrites.set(name, revision + 1);
}

export function modelReadOutdated(references?: IfcxModelReferences | null): boolean {
  const session = ifcxModelSession(references);
  return session?.readAt !== undefined && session.ref?.kind === 'handle'
    && session.readAt !== modelWrites.get(session.ref.handle.name);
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
  const ref = session.ref;
  for (let attempt = 0; attempt < 2; attempt++) {
    const readAt = beginModelRead(ref);
    const digest = await currentModelHash(ref.handle);
    if (sessions.get(references) !== session) return;
    if (readAt !== modelWrites.get(ref.handle.name)) continue;
    if (!digest) return;
    if (digest === references.modelSource?.sha256) session.readAt = readAt;
    else bindIfcxModel(references, ref);
    return;
  }
}

export function ifcxModelSession(references?: IfcxModelReferences | null): ModelSession | undefined {
  return references ? sessions.get(references) : undefined;
}

function checkedLinksOf(references: IfcxModelReferences, elements: ModelElements | undefined): TaskElementLinks | undefined {
  const linked = linkedElements(references);
  return elements && linked && new Map([...linked].map(([id, links]) =>
    [id, links.map(link => ({ ...link, found: elements.has(link.target) }))]));
}

export function continueIfcxModel(from: IfcxModelReferences, to: IfcxModelReferences): void {
  const session = sessions.get(from);
  if (session) sessions.set(to, { ...session, checkedLinks: checkedLinksOf(to, session.elements) });
}

export function ifcxModelPathNextTo(planPath: string, fileName: string): string {
  return planPath.slice(0, planPath.length - basename(planPath).length) + fileName;
}

export function refuseIfcxModel(references: IfcxModelReferences): void {
  sessions.set(references, { ref: null, refused: true });
}

export function bindIfcxModel(
  references: IfcxModelReferences, ref: FileRef | null, elements?: ModelElements, opened?: ProtectedPath['opened'],
  readAt = beginModelRead(ref),
): void {
  sessions.set(references, { ref, elements, checkedLinks: checkedLinksOf(references, elements), opened: opened?.catch(() => undefined),
    readAt: ref?.kind === 'handle' && elements ? readAt : undefined });
}

interface ModelIndexes {
  paths: ReadonlySet<string>;
  variants: Map<string, ModelElements>;
}

function variantKey(paths: ReadonlySet<string>, links?: TaskElementLinks): string {
  const extra = new Set<string>();
  for (const targets of links?.values() ?? []) for (const { target } of targets) {
    if (!paths.has(target)) extra.add(target);
  }
  return JSON.stringify([...extra]);
}

export function ifcxModelsIn(parsed: OpenedImport) {
  return (isMultiDocumentImport(parsed) ? parsed.results : [parsed])
    .flatMap(result => result.ifcxRead && result.ifcxReferences?.modelSource ? [result.ifcxReferences] : []);
}

export async function findIfcxModels(
  sources: readonly IfcxModelReferences[], plan: FileRef | null, knownHandles: readonly FileSystemFileHandle[],
  readPath: (path: string) => Promise<Uint8Array | null>, identityFs: FileIdentityFs | undefined,
): Promise<void> {
  const indexes = plan?.kind === 'path' && sources.length > 1 ? new Map<string, ModelIndexes>() : undefined;
  for (const references of sources) await findIfcxModel(references, plan, knownHandles, readPath, identityFs, undefined, indexes);
}

export async function findIfcxModel(
  references: IfcxModelReferences, plan: FileRef | null, knownHandles: readonly FileSystemFileHandle[],
  readPath: (path: string) => Promise<Uint8Array | null>, identityFs: FileIdentityFs | undefined,
  previousModel?: Exclude<FileRef, { kind: 'handle' }>, indexes?: Map<string, ModelIndexes>,
): Promise<void> {
  const source = references.modelSource;
  if (previousModel?.kind === 'site') bindIfcxModel(references, previousModel);
  if (!source || plan?.kind === 'site') return;
  let candidates: Exclude<FileRef, { kind: 'site' }>[];
  if (plan?.kind === 'path') {
    const path = ifcxModelPathNextTo(plan.path, source.fileName);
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
      const readAt = beginModelRead(ref);
      const bytes = ref.kind === 'handle' ? new Uint8Array(await (await ref.handle.getFile()).arrayBuffer()) : await readPath(ref.path);
      if (!bytes) continue;
      const { readIfcxModelSource } = await import('./ifcx/modelSource');
      const links = linkedElements(references);
      const key = `${source.sha256}:${source.fileName}`;
      const existing = indexes?.get(key);
      const variant = existing && variantKey(existing.paths, links);
      let elements = variant ? existing?.variants.get(variant) : undefined;
      if (elements) {
        if (await precomputeSha256(bytes.subarray()) !== source.sha256) continue;
      } else {
        const model = await readIfcxModelSource(bytes, links);
        if (model.sha256 !== source.sha256) continue;
        elements = model.elements;
        if (indexes) {
          const index = existing ?? { paths: model.modelPaths, variants: new Map<string, ModelElements>() };
          index.variants.set(variant ?? variantKey(index.paths, links), elements);
          indexes.set(key, index);
        }
      }
      bindIfcxModel(references, ref, elements, opened, readAt);
      return;
    } catch {
      continue;
    }
  }
  if (firstCandidate) bindIfcxModel(references, firstCandidate, undefined, opened);
}
