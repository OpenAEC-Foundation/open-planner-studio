import { detectCycleInEdges } from '@/engine/scheduler/graphWalk';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { hasOwn, isRecord } from '@/utils/guards';
import { IFC_BUILDING_MODEL_TYPES } from '../ifcBuildingModelTypes';
import type { TaskElementLinks } from '../foreign/elementLinkTypes';
import { IfcxReadError } from './ifcxErrors';
import { decodeIfcx, parseIfcx } from './ifcxInput';

interface ModelElement {
  readonly ifcClass: string;
  readonly name?: string;
}

export interface ModelSource {
  readonly sha256: string;
  readonly header: { readonly id?: string; readonly author?: string };
  readonly elements: ReadonlyMap<string, ModelElement>;
  readonly hasPlanning: boolean;
}

const CLASS = 'bsi::ifc::class';
const NAME_FIELDS = ['bsi::ifc::prop::Name', 'bsi::ifc::prop::TypeName', 'openaec::label'];
const ELEMENT_FIELDS = [CLASS, ...NAME_FIELDS];

interface Contribution {
  values: Record<string, unknown>;
  inherits?: Map<string, string>;
  children?: Map<string, string | null>;
}

interface Composed {
  values: Record<string, unknown>;
  children: Map<string, string>;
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

function modelElements(data: readonly unknown[], links?: TaskElementLinks): ReadonlyMap<string, ModelElement> {
  const paths = new Set<string>();
  const local = localContributions(data, paths);
  for (const targets of links?.values() ?? []) for (const { target } of targets) paths.add(target);

  const resolved = new Map<string, Composed>();
  const resolving = new Set<string>();
  function* compose(path: string): Generator<string, Composed, Composed> {
    const node = local.get(path);
    const values: Record<string, unknown> = {};
    const children = new Map<string, string>();
    const bases: string[] = [];
    const slash = path.lastIndexOf('/');
    if (slash > 0) {
      const parent = yield path.slice(0, slash);
      const child = parent.children.get(path.slice(slash + 1));
      if (child && child !== path) bases.push(child);
    }
    for (const ref of node?.inherits?.values() ?? []) bases.push(ref);
    for (const base of bases) {
      const inherited = yield base;
      Object.assign(values, inherited.values);
      for (const name of inherited.children.keys()) children.set(name, base + '/' + name);
    }
    for (const [name, ref] of node?.children ?? []) {
      if (ref === null) children.delete(name);
      else children.set(name, ref);
    }
    if (node) Object.assign(values, node.values);
    return { values, children };
  }

  function resolve(path: string): Composed {
    const stack: ReturnType<typeof frame>[] = [];
    function frame(path: string) {
      if (resolving.has(path)) throw new IfcxReadError('invalid', 'Kring in de lokale IFCX-verwijzingen', { path });
      resolving.add(path);
      const step = compose(path);
      return { path, step, result: step.next() };
    }
    const cached = resolved.get(path);
    if (cached) return cached;
    stack.push(frame(path));
    for (;;) {
      const current = stack[stack.length - 1];
      if (current.result.done) {
        resolved.set(current.path, current.result.value);
        resolving.delete(current.path);
        stack.pop();
        if (!stack.length) return current.result.value;
      } else {
        const dependency = resolved.get(current.result.value);
        if (dependency) current.result = current.step.next(dependency);
        else stack.push(frame(current.result.value));
      }
    }
  }

  const elements = new Map<string, ModelElement>();
  for (const path of paths) {
    const { values } = resolve(path);
    const classification = values[CLASS];
    const code = isRecord(classification) ? classification.code : undefined;
    if (typeof code !== 'string' || !IFC_BUILDING_MODEL_TYPES.has(code.toUpperCase())) continue;
    const name = NAME_FIELDS.map(field => values[field]).find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    );
    elements.set(path, name === undefined ? { ifcClass: code } : { ifcClass: code, name });
  }
  return elements;
}

export async function readIfcxModelSource(bytes: Uint8Array, links?: TaskElementLinks): Promise<ModelSource> {
  const digest = precomputeSha256(bytes.subarray());
  const text = decodeIfcx(bytes);
  const sha256 = await digest;
  const { header: { id, author }, data } = parseIfcx(text);
  return {
    sha256,
    header: { ...(typeof id === 'string' && { id }), ...(typeof author === 'string' && { author }) },
    elements: modelElements(data, links),
    hasPlanning: data.some(entry => isRecord(entry) && isRecord(entry.attributes)
      && Object.keys(entry.attributes).some(key => key.startsWith('openaec::planning::'))),
  };
}
