import { detectCycleInEdges } from '@/engine/scheduler/graphWalk';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { hasOwn, isRecord } from '@/utils/guards';
import { IFC_BUILDING_MODEL_TYPES } from '../ifcBuildingModelTypes';
import type { TaskElementLinks } from '../foreign/elementLinkTypes';
import { IfcxReadError } from './ifcxErrors';
import { decodeIfcx, parseIfcx } from './ifcxInput';
import { schemaVersionOf } from './schemaImport';

interface ModelElement {
  readonly ifcClass: string;
  readonly name?: string;
}

export interface ModelSource {
  readonly sha256: string;
  readonly header: { readonly id?: string; readonly author?: string };
  readonly elements: ReadonlyMap<string, ModelElement>;
  readonly modelPaths: ReadonlySet<string>;
  readonly hasPlanning: boolean;
  readonly schemaVersion?: string;
}

const CLASS = 'bsi::ifc::class';
const NAME_FIELDS = ['bsi::ifc::prop::Name', 'bsi::ifc::prop::TypeName', 'openaec::label'];
const ELEMENT_FIELDS = [CLASS, ...NAME_FIELDS];

interface Contribution {
  values: Record<string, unknown>;
  inherits?: Map<string, string>;
  children?: Map<string, string | null>;
}

function localContributions(data: readonly unknown[], paths: Set<string>) {
  const local = new Map<string, Contribution>();
  for (const entry of data) {
    if (!isRecord(entry) || typeof entry.path !== 'string') {
      throw new IfcxReadError('invalid', 'Een IFCX-bijdrage heeft geen pad');
    }
    const { path, attributes, children, inherits } = entry;
    if (attributes !== undefined && !isRecord(attributes)) {
      throw new IfcxReadError('invalid', 'De IFCX-attributen zijn geen object', { path });
    }
    const targets = attributes?.['openaec::links'];
    if (Array.isArray(targets)) for (const link of targets) {
      if (isRecord(link) && link.relation === 'schedules' && typeof link.target === 'string') paths.add(link.target);
    }
    const work = attributes?.['openaec::work'], references = attributes?.['openaec::work::reference'];
    for (const part of [work, ...Array.isArray(references) ? references : []]) {
      if (isRecord(part) && Array.isArray(part.elements)) for (const target of part.elements) if (typeof target === 'string') paths.add(target);
    }
    if (!children && !inherits && !ELEMENT_FIELDS.some(field => attributes && hasOwn(attributes, field))) continue;
    const node: Contribution = local.get(path) ?? { values: {} };
    local.set(path, node);
    paths.add(path);
    if (isRecord(inherits)) for (const [key, ref] of Object.entries(inherits)) {
      if (ref === null) node.inherits?.delete(key);
      else if (typeof ref === 'string') (node.inherits ??= new Map()).set(key, ref);
    }
    if (isRecord(children)) for (const [key, ref] of Object.entries(children)) {
      if (ref === null || typeof ref === 'string') (node.children ??= new Map()).set(key, ref);
    }
    if (attributes) for (const field of ELEMENT_FIELDS) {
      if (hasOwn(attributes, field)) node.values[field] = attributes[field];
    }
  }
  const edges = [];
  for (const [path, { inherits, children }] of local) {
    for (const refs of [inherits, children]) {
      for (const ref of refs?.values() ?? []) {
        if (ref && local.has(ref)) edges.push({ predecessorId: path, successorId: ref });
      }
    }
  }
  const cycle = detectCycleInEdges(edges);
  if (cycle) throw new IfcxReadError('invalid', 'Kring in de lokale IFCX-verwijzingen', { path: cycle[0] });
  return local;
}

function resolve<T>(
  path: string, compute: (key: string) => Generator<string, T, T>, resolved: Map<string, T>, pending = new Set<string>(),
): T {
  function frame(key: string) {
    if (pending.has(key)) throw new IfcxReadError('invalid', 'Kring in de lokale IFCX-verwijzingen', { path: key });
    pending.add(key);
    const step = compute(key);
    return { key, step, result: step.next() };
  }
  if (resolved.has(path)) return resolved.get(path)!;
  const stack = [frame(path)];
  for (;;) {
    const current = stack[stack.length - 1];
    if (current.result.done) {
      resolved.set(current.key, current.result.value);
      pending.delete(current.key);
      stack.pop();
      if (!stack.length) return current.result.value;
    } else {
      const key = current.result.value;
      if (resolved.has(key)) current.result = current.step.next(resolved.get(key)!);
      else stack.push(frame(key));
    }
  }
}

function childLookup(local: ReadonlyMap<string, Contribution>, targets: ReadonlySet<string>) {
  const names = new Set<string>(), prefixes = new Set<string>();
  for (const [path, node] of local) {
    for (const key of node.children?.keys() ?? []) names.add(key);
    let at = path;
    while (!prefixes.has(at)) {
      prefixes.add(at);
      const slash = at.lastIndexOf('/');
      if (slash < 1) break;
      at = at.slice(0, slash);
    }
  }
  const pending = new Set<string>();
  const resolved = new Map<string, string | null>();
  function* lookup(path: string): Generator<string, string | null, string | null> {
    const slash = path.lastIndexOf('/');
    if (slash < 1) return null;
    const name = path.slice(slash + 1);
    if (!names.has(name)) return null;
    const parent = path.slice(0, slash);
    const node = local.get(parent);
    const direct = node?.children?.get(name);
    if (direct !== undefined) return direct;
    const sources = [...node?.inherits?.values() ?? []].reverse();
    for (let i = 0; i <= sources.length; i++) {
      const base = i < sources.length ? sources[i] : pending.has(parent) ? null : yield parent;
      if (!base || base === parent) continue;
      const child = base + '/' + name;
      const inherited = yield child;
      if (inherited === path) throw new IfcxReadError('invalid', 'Kring in de lokale IFCX-verwijzingen', { path });
      if (inherited) return prefixes.has(child) ? child : inherited;
    }
    return null;
  }

  return (path: string) => {
    if (!path.includes('/')) return null;
    if (resolved.size > prefixes.size + 2 * targets.size) {
      for (const key of resolved.keys()) if (!targets.has(key)) resolved.delete(key);
    }
    return resolve(path, lookup, resolved, pending);
  };
}

function modelElements(data: readonly unknown[], links?: TaskElementLinks) {
  const paths = new Set<string>();
  const local = localContributions(data, paths);
  const implicitTargets: string[] = [];
  for (const targets of links?.values() ?? []) for (const { target } of targets) {
    if (paths.has(target)) continue;
    paths.add(target);
    implicitTargets.push(target);
  }

  const childOf = childLookup(local, paths);
  type Values = Contribution['values'];
  const resolved = new Map<string, Values>();
  function* compose(path: string): Generator<string, Values, Values> {
    const node = local.get(path);
    const values: Values = {};
    const child = childOf(path);
    if (child && child !== path) Object.assign(values, yield child);
    for (const ref of node?.inherits?.values() ?? []) Object.assign(values, yield ref);
    return Object.assign(values, node?.values);
  }

  const elements = new Map<string, ModelElement>();
  for (const path of paths) {
    const values = resolve(path, compose, resolved);
    const classification = values[CLASS];
    const code = isRecord(classification) ? classification.code : undefined;
    if (typeof code !== 'string' || !IFC_BUILDING_MODEL_TYPES.has(code.toUpperCase())) continue;
    const name = NAME_FIELDS.map(field => values[field]).find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    );
    elements.set(path, name === undefined ? { ifcClass: code } : { ifcClass: code, name });
  }
  for (const target of implicitTargets) paths.delete(target);
  return { elements, modelPaths: paths };
}

export async function readIfcxModelSource(bytes: Uint8Array, links?: TaskElementLinks): Promise<ModelSource> {
  const digest = precomputeSha256(bytes.subarray());
  const text = decodeIfcx(bytes);
  const sha256 = await digest;
  const document = parseIfcx(text);
  const { header: { id, author }, data } = document;
  const schemaVersion = schemaVersionOf(document);
  return {
    sha256,
    header: { ...(typeof id === 'string' && { id }), ...(typeof author === 'string' && { author }) },
    ...modelElements(data, links),
    hasPlanning: data.some(entry => isRecord(entry) && isRecord(entry.attributes)
      && Object.keys(entry.attributes).some(key => key.startsWith('openaec::planning::'))),
    ...(schemaVersion !== undefined && { schemaVersion }),
  };
}
