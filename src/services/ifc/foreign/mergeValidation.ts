import { classOf, classify, hasOwnOrigin, isOwnPsetMember, isUnreadableTaskJson, pinnedPsetOwner, structureNames, type Classification } from './classify';
import { releaseOfSets } from './registerRelease';
import { isRootLine, refsOutsideText, replaceRefsOutsideText } from './lossCheck';
import { departuresOf, type PlanningChange } from './departures';
import { ACTIVITY_CODE_ID_SUFFIX, PSET, PROP } from '../ifcPsets';
import { isKnownRootType, stepCommentStar, type StepIndex } from './stepScanner';
import { scanForeignStep } from './oldOwnHeader';
import type { ForeignChange, RestoredForeignPiece } from './changeList';
import type { Detached } from './detachedTypes';
import { entityValue, losesItsPlace, placeTriggers, serializeStepValue, withoutRemovedMembers } from './stepValue';

export function psetOwners(index: StepIndex, pset: number, returned?: ReadonlyMap<string, Uint8Array>): number[] {
  const owners: number[] = [];
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (returned?.has(index.id(rel))) continue;
    if (rel >= 0 && index.type(rel) === 'IFCRELDEFINESBYPROPERTIES' && index.inArg(k) === 5) {
      owners.push(...index.refsAt(rel, 4));
    }
  }
  return owners;
}

function equalChunks(source: StepIndex, a: Uint8Array, i: number, index: StepIndex, b: Uint8Array, j: number): boolean {
  const from = source.start(i), at = index.start(j), length = source.end(i) - from;
  if (index.end(j) - at !== length) return false;
  for (let k = 0; k < length; k++) if (a[from + k] !== b[at + k]) return false;
  return true;
}
const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

function equalBytes(a: Uint8Array, b: Uint8Array, from: number, to: number): boolean {
  if (a.length !== to - from) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[from + k]) return false;
  return true;
}

interface ListedPieces {
  readonly listed: ReadonlyMap<number, Exclude<ForeignChange, RestoredForeignPiece>>;
  readonly restored: ReadonlyMap<number, Uint8Array>;
  readonly added: ReadonlyMap<string, Uint8Array>;
  readonly rewritten: Uint8Array;
}

function listedPieces(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array, changes: readonly ForeignChange[],
  problems: string[]): ListedPieces {
  const listed = new Map<number, Exclude<ForeignChange, RestoredForeignPiece>>(), rewritten = new Uint8Array(source.count);
  const restored = new Map<number, Uint8Array>(), added = new Map<string, Uint8Array>();
  for (const change of changes) {
    if (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined) continue;
    const chunk = source.chunkOf(String(change.id));
    if (change.kind === 'teruggezet') {
      if (restored.has(chunk) || added.has(String(change.id))) problems.push(`wijzigingslijst: teruggezet #${change.id} staat er twee keer op`);
      else if (chunk >= 0 && sourceClasses.classes[chunk] !== 1) { restored.set(chunk, change.newBytes); rewritten[chunk] = 1; }
      else added.set(String(change.id), change.newBytes);
      continue;
    }
    if (chunk < 0 || sourceClasses.classes[chunk] === 1 || listed.has(chunk)) {
      problems.push(`wijzigingslijst: #${change.id} is geen niet-P-stuk van de bron, of staat er twee keer op`);
    } else if (!equalBytes(change.oldBytes, sourceBytes, source.start(chunk), source.end(chunk))) {
      problems.push(`wijzigingslijst: de oude bytes van #${change.id} zijn niet die van de bron`);
    } else {
      listed.set(chunk, change);
      rewritten[chunk] = 1;
    }
  }
  return { listed, restored, added, rewritten };
}

function goneFromOutput(source: StepIndex, sourceClasses: Classification, index: StepIndex): Set<number> {
  const gone = new Set<number>(), inD = sourceClasses.selection.inD;
  for (let i = 0; i < source.count; i++) if (inD[i] === 1 && index.chunkOf(source.id(i)) < 0) gone.add(Number(source.id(i)));
  return gone;
}

interface Checks {
  readonly leaving: (relation: number) => ReadonlySet<number>;
  readonly leavingAt: (relation: number) => ReadonlyMap<number, ReadonlySet<number>> | undefined;
  readonly isNewName: (setName: string, name: string) => boolean;
}

function checksFor(source: StepIndex, sourceClasses: Classification, planning: PlanningChange | undefined, index: StepIndex,
  classification: Classification): Checks {
  const departure = departuresOf(source, sourceClasses, planning);
  const cache = new Map<number, ReturnType<typeof departure>>();
  const of = (relation: number) => {
    let d = cache.get(relation);
    if (!d) cache.set(relation, d = departure(relation));
    return d;
  };
  const leaving = (relation: number): ReadonlySet<number> => { const d = of(relation); return 'leave' in d ? d.leave : new Set(); };
  const leavingAt = (relation: number) => { const d = of(relation); return 'leave' in d ? d.leaveAt : undefined; };
  if (!planning) return { leaving, leavingAt, isNewName: () => false };
  let names: { before: ReturnType<typeof structureNames>; after: ReturnType<typeof structureNames> } | undefined;
  const isNewName = (setName: string, name: string) => {
    if (setName !== PSET.CustomFields && setName !== PSET.ActivityCodes) return false;
    names ??= {
      before: structureNames(source, sourceClasses.selection.registerPsets),
      after: structureNames(index, classification.selection.registerPsets),
    };
    const { before, after } = names;
    if (setName === PSET.CustomFields) return after.fields.has(name) && !before.fields.has(name);
    const code = name.endsWith(ACTIVITY_CODE_ID_SUFFIX) ? name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length) : name;
    return [name, code].some(n => after.codes.has(n) && !before.codes.has(n));
  };
  return { leaving, leavingAt, isNewName };
}

function structureSets(index: StepIndex, onlyDuplicates: boolean): { key: string; names: Map<string, number> }[] {
  const out: { key: string; names: Map<string, number> }[] = [];
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const template = index.type(i) === 'IFCPROPERTYSETTEMPLATE';
    if (!template && index.type(i) !== 'IFCPROPERTYSET') continue;
    const members = index.refsAt(i, template ? 6 : 4);
    if (onlyDuplicates && members.length < 2) continue;
    const setName = index.name(i) ?? '';
    if (setName !== PSET.CustomFields) continue;
    const names = new Map<string, number>();
    let duplicate = false;
    for (const m of members) {
      if (m < 0) continue;
      const name = index.name(m) ?? `#${index.id(m)}`;
      duplicate ||= names.has(name);
      add(names, name);
    }
    if (onlyDuplicates && !duplicate) continue;
    out.push({ key: JSON.stringify(template ? ['template', setName] : [psetOwners(index, i).map(o => index.id(o)).sort(), setName]), names });
  }
  return out;
}

function duplicateSetNameProblems(source: StepIndex, index: StepIndex): string[] {
  const duplicated = structureSets(index, true);
  if (duplicated.length === 0) return [];
  const before = new Map<string, Map<string, number>>();
  for (const { key, names } of structureSets(source, false)) {
    let most = before.get(key);
    if (!most) before.set(key, most = new Map());
    for (const [name, count] of names) most.set(name, Math.max(count, most.get(name) ?? 0));
  }
  const problems: string[] = [];
  for (const { key, names } of duplicated) {
    for (const [name, count] of names) {
      const was = before.get(key)?.get(name) ?? 0;
      if (count > 1 && count > was) problems.push(`dubbele naam ${name} in ${key}: ${count} keer, in de bron ${was} keer; een set met twee leden met dezelfde naam is ongeldige IFC`);
    }
  }
  return problems;
}

function replacements(index: StepIndex, classes: Classification, name: string): Map<string, number> {
  const out = new Map<string, number>();
  const named = (container: number, arg: number) => index.refsAt(container, arg).some(p => index.name(p) === name && classes.classes[p] === 1);
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const type = index.type(i);
    if (type === 'IFCRELDEFINESBYPROPERTIES') {
      const pset = index.refAt(i, 5);
      if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET' || !named(pset, 4)) continue;
      for (const owner of index.refsAt(i, 4)) add(out, JSON.stringify([index.id(owner), index.name(pset)]));
    } else if (type === 'IFCPROPERTYSETTEMPLATE' && named(i, 6)) add(out, JSON.stringify(['template', index.name(i)]));
  }
  return out;
}

function ownNameInOutput(source: StepIndex, sourceClasses: Classification, index: StepIndex, classes: Classification, chunk: number,
  checks: Checks): boolean {
  if (!sourceClasses.foreignMembers.includes(chunk)) return false;
  const name = source.name(chunk) ?? '';
  let parents = 0;
  for (let k = source.inStart(chunk); k < source.inEnd(chunk); k++) {
    const parent = source.inSource(k);
    if (parent < 0) continue;
    const type = source.type(parent);
    if (type !== 'IFCPROPERTYSET' && type !== 'IFCPROPERTYSETTEMPLATE') continue;
    if (type === 'IFCPROPERTYSET' && source.inArg(k) === 4 && psetOwners(source, parent).length !== 1) return false;
    if (!checks.isNewName(source.name(parent) ?? '', name) && !isUnreadableTaskJson(source, parent, chunk)) return false;
    parents++;
  }
  if (parents === 0) return false;
  const expected = bindings(source, source.id(chunk));
  if (expected.size === 0) return false;
  const shown = replacements(index, classes, name);
  return [...expected].every(([key, count]) => (shown.get(key) ?? 0) >= count);
}

interface Releases {
  readonly owner: ReadonlyMap<number, number>;
  readonly leave: ReadonlyMap<number, ReadonlySet<number>>;
}

function boundInOutput(index: StepIndex, setId: string, ownerId: string): boolean {
  const set = index.chunkOf(setId), owner = index.chunkOf(ownerId);
  if (set < 0 || owner < 0) return false;
  for (let k = index.inStart(set); k < index.inEnd(set); k++) {
    const rel = index.inSource(k);
    if (rel >= 0 && index.type(rel) === 'IFCRELDEFINESBYPROPERTIES' && index.inArg(k) === 5 && index.refsAt(rel, 4).includes(owner)) return true;
  }
  return false;
}

function releasesOf(source: StepIndex, sourceClasses: Classification, index: StepIndex, gone: ReadonlySet<number>): Releases {
  const owner = new Map<number, number>(), leave = new Map<number, Set<number>>(), released = new Map<number, number>();
  const id = (chunk: number) => Number(source.id(chunk));
  const isP = (chunk: number) => sourceClasses.classes[chunk] === 1;
  for (const s of sourceClasses.pinnedPsets) {
    const by = pinnedPsetOwner(source, isP, s, sourceClasses.selection.project, sourceClasses.selection.liveSchedules[0] ?? -1);
    if (by < 0 || boundInOutput(index, source.id(s), source.id(by))) continue;
    owner.set(id(s), id(by));
    released.set(s, by);
  }
  const release = releaseOfSets(source, released, isP, relation => {
    const related = source.refsAt(relation, 4).filter(x => x >= 0 && !gone.has(id(x)));
    return related.length > 0 ? related : undefined;
  });
  for (const [relation, away] of release.leave) leave.set(id(relation), new Set(away.map(id)));
  return { owner, leave };
}

function changeListProblems(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array, index: StepIndex, classes: Classification,
  bytes: Uint8Array, listed: ReadonlyMap<number, Exclude<ForeignChange, RestoredForeignPiece>>, gone: ReadonlySet<number>,
  restored: ReadonlyMap<number, Uint8Array>, checks: Checks, releases: Releases): string[] {
  const problems: string[] = [];
  const removed = new Set(gone);
  for (const set of releases.owner.keys()) if (index.chunkOf(String(set)) < 0) removed.add(set);
  const releaseLeaving = (id: number): ReadonlySet<number> => releases.leave.get(id) ?? new Set();
  const valueOf = (ix: StepIndex, b: Uint8Array, chunk: number) =>
    chunk < 0 ? undefined : entityValue(b, ix.entityStart(chunk), ix.end(chunk));
  const pending = [...listed].filter(([, change]) => change.kind === 'vervallen')
    .map(([chunk, change]) => ({ id: change.id, value: valueOf(source, sourceBytes, chunk) }));
  const watchers = new Map<number, { readonly id: number; readonly list?: { left: number } }[]>();
  const watch = (ref: number, watcher: { readonly id: number; readonly list?: { left: number } }) => {
    const list = watchers.get(ref);
    if (list) list.push(watcher); else watchers.set(ref, [watcher]);
  };
  for (const piece of pending) {
    if (!piece.value) continue;
    const { direct, lists } = placeTriggers(piece.value);
    for (const ref of direct) watch(ref, { id: piece.id });
    for (const members of lists) {
      const list = { left: members.length };
      for (const ref of members) watch(ref, { id: piece.id, list });
    }
  }
  const chunkOfId = new Map([...listed].map(([chunk, change]) => [change.id, chunk]));
  const byReleased = (id: number): boolean => {
    const value = pending.find(piece => piece.id === id)?.value, away = releaseLeaving(id);
    return value !== undefined && placeTriggers(value).lists.every(list => list.every(ref => away.has(ref) || removed.has(ref)));
  };
  const justified = new Set<number>(), queue = [...removed];
  for (let i = 0; i < queue.length; i++) {
    for (const { id, list } of watchers.get(queue[i]!) ?? []) {
      if (!list && releases.owner.has(queue[i]!) && !byReleased(id)) continue;
      if ((list && --list.left > 0) || justified.has(id)) continue;
      justified.add(id);
      if (!removed.has(id)) { removed.add(id); queue.push(id); }
    }
  }
  for (const piece of pending) {
    if (justified.has(piece.id)) continue;
    const leaving = new Set([...checks.leaving(chunkOfId.get(piece.id)!), ...releaseLeaving(piece.id)]);
    const lists = piece.value ? placeTriggers(piece.value).lists : [];
    if (leaving.size > 0 && lists.some(list => list.every(id => removed.has(id) || leaving.has(id)))) continue;
    if (ownNameInOutput(source, sourceClasses, index, classes, chunkOfId.get(piece.id)!, checks)) continue;
    problems.push(`wijzigingslijst: #${piece.id} vervalt, maar geen verwijderd stuk laat het vervallen`);
  }
  for (const [chunk, change] of listed) {
    if (change.kind !== 'gewijzigd') continue;
    const out = index.chunkOf(String(change.id));
    const adopted = out >= 0 && adoptedHistory(index, classes, out) && (source.argTokens(chunk) ?? [])[1]?.trim() !== index.argTokens(out)?.[1]?.trim();
    const before = adopted ? valueWithHistory(source, chunk, index.argTokens(out)![1]) : valueOf(source, sourceBytes, chunk);
    const after = valueOf(index, bytes, out);
    if (!before || !after) {
      problems.push(`wijzigingslijst: gewijzigd stuk #${change.id} is niet te lezen`);
      continue;
    }
    const lost = new Set([...removed, ...checks.leaving(chunk), ...releaseLeaving(change.id)]);
    const want = serializeStepValue(withoutRemovedMembers(before, lost, checks.leavingAt(chunk)));
    if (losesItsPlace(before, lost)) problems.push(`wijzigingslijst: #${change.id} staat als gewijzigd op de lijst, maar vervalt volgens §4.7`);
    else if (!adopted && want === serializeStepValue(before)) problems.push(`wijzigingslijst: #${change.id} staat als gewijzigd op de lijst, maar verliest geen lid`);
    else if (!restored.has(chunk) && want !== serializeStepValue(after)) {
      problems.push(`gewijzigd niet-P-stuk #${change.id}: in de uitvoer niet hetzelfde stuk met precies de leden naar verwijderde stukken en de vertrekkende planningsleden eruit`);
    }
  }
  const inD = sourceClasses.selection.inD, candidates = new Set<number>();
  for (let d = 0; d < source.count; d++) {
    if (inD[d] !== 1) continue;
    for (let k = source.inStart(d); k < source.inEnd(d); k++) {
      const from = source.inSource(k);
      if (from >= 0 && sourceClasses.classes[from] !== 1 && !listed.has(from) && !restored.has(from)) candidates.add(from);
    }
  }
  for (const chunk of [...candidates].sort((a, b) => a - b)) {
    const missing = [...checks.leaving(chunk), ...checks.leavingAt(chunk)?.keys() ?? []].filter(id => !removed.has(id));
    if (missing.length > 0) problems.push(`#${source.id(chunk)} staat niet op de wijzigingslijst, maar ${missing.map(id => `#${id}`).join(', ')} hoort er volgens de planning uit`);
  }
  return problems;
}

function adoptedHistory(index: StepIndex, classes: Classification, chunk: number): boolean {
  const history = index.refAt(chunk, 1);
  return classes.classes[chunk] === 1 && history >= 0 && index.type(history) === 'IFCOWNERHISTORY' && classes.classes[history] === 1
    && hasOwnOrigin(index, chunk);
}

function valueWithHistory(source: StepIndex, chunk: number, history: string) {
  const args = source.argTokens(chunk);
  if (!args || args.length < 2) return undefined;
  const swapped = new TextEncoder().encode(`#${source.id(chunk)}=${source.type(chunk)}(${[args[0], history.trim(), ...args.slice(2)].join(',')});`);
  return entityValue(swapped, 0, swapped.length);
}

interface TaskRestoration {
  readonly pieces: Detached['pieces'];
  readonly before: Readonly<Record<string, number>>;
  readonly after: Readonly<Record<string, number>>;
}

function restoredTaskOwners(source: StepIndex, restored: ReadonlyMap<number, Uint8Array>, tasks?: TaskRestoration): Map<number, Set<string>> {
  const owners = new Map<number, Set<string>>();
  if (!tasks || !restored.size) return owners;
  for (const [key, piece] of tasks.pieces) {
    const rel = source.chunkOf(String(piece.at ?? key));
    if (!restored.has(rel) || source.type(rel) !== 'IFCRELDEFINESBYPROPERTIES') continue;
    const set = source.refAt(rel, 5);
    if (set < 0 || source.type(set) !== 'IFCPROPERTYSET') continue;
    for (const seed of piece.objects.values()) {
      if (!seed.startsWith('task:') || tasks.before[seed] !== undefined || tasks.after[seed] === undefined) continue;
      let ids = owners.get(set);
      if (!ids) owners.set(set, ids = new Set());
      ids.add(String(tasks.after[seed]));
    }
  }
  return owners;
}

function bindings(index: StepIndex, memberId: string, returned: ReadonlyMap<string, Uint8Array> = new Map()): Map<string, number> {
  const result = new Map<string, number>(), member = index.chunkOf(memberId);
  if (member < 0) return result;
  for (let k = index.inStart(member); k < index.inEnd(member); k++) {
    const parent = index.inSource(k), type = index.type(parent), name = index.name(parent);
    if (returned.has(index.id(parent))) continue;
    if (type === 'IFCPROPERTYSET' && index.inArg(k) === 4) {
      for (const owner of new Set(psetOwners(index, parent, returned))) add(result, JSON.stringify([index.id(owner), name]));
    } else if (type === 'IFCPROPERTYSETTEMPLATE' && index.inArg(k) === 6) {
      add(result, JSON.stringify(['template', name]));
    }
  }
  return result;
}

export interface StructuralCounts {
  readonly dangling: Map<string, number>;
  readonly guids: Map<string, number>;
  readonly members: Map<string, number>;
}

function countEntity(index: StepIndex, i: number, dangling?: Map<string, number>): string | undefined {
  const args = index.argTokens(i);
  if (!args) return undefined;
  if (dangling) {
    for (let arg = 0; arg < args.length; arg++) for (const id of refsOutsideText(args[arg])) {
      if (index.chunkOf(String(id)) < 0) add(dangling, `${index.id(i)}|${arg}|${id}`);
    }
  }
  return args.length >= 5 && isRootLine({ args }) ? args[0].trim() : undefined;
}

type ReferenceTargetIndex = Pick<StepIndex, 'id' | 'type' | 'chunkOf' | 'globalId' |
  'entityStart' | 'end' | 'outStart' | 'outEnd' | 'outTarget'>;

function canonicalEntity(index: ReferenceTargetIndex, bytes: Uint8Array, chunk: number): string | undefined {
  const value = entityValue(bytes, index.entityStart(chunk), index.end(chunk));
  return value && replaceRefsOutsideText(serializeStepValue(value), () => '#');
}

function rootWithGuid(index: StepIndex, chunk: number, guid: string, classes: ArrayLike<number>): boolean {
  if (isKnownRootType(index.type(chunk))) return true;
  if (classes[chunk] === 1) return false;
  const args = index.argTokens(chunk);
  return args !== undefined && args.length >= 5 && isRootLine({ args: [`'${guid}'`, args[1]] });
}

interface TargetPair {
  readonly row: number;
  readonly before: number;
  readonly after: number;
}

interface GuidTargetGroup {
  readonly guid: string;
  readonly pairs: TargetPair[];
}

const guidTargetKey = (type: string, guid: string) => `${type}:${guid}`;

function guidOccurrences(index: StepIndex, classes: ArrayLike<number>, wanted: ReadonlySet<string>,
  targets: ReadonlyMap<string, GuidTargetGroup>): Map<string, number[]> {
  const occurrences = new Map<string, number[]>();
  for (const [chunk, guid] of index.matchingGlobalIds(wanted)) {
    const key = guidTargetKey(index.type(chunk), guid);
    if (!targets.has(key) || !rootWithGuid(index, chunk, guid, classes)) continue;
    const group = occurrences.get(key);
    if (group) group.push(chunk);
    else occurrences.set(key, [chunk]);
  }
  return occurrences;
}

function persistedTaskIds(index: StepIndex): Map<number, string | undefined> {
  const ids = new Map<number, string | undefined>();
  for (let pset = 0; pset < index.count; pset++) {
    if (index.type(pset) !== 'IFCPROPERTYSET' || index.name(pset) !== PSET.TaskIdentity) continue;
    let identity: string | undefined;
    for (const prop of index.refsAt(pset, 4)) {
      if (index.type(prop) !== 'IFCPROPERTYSINGLEVALUE' || index.name(prop) !== PROP.TaskIdentity.InternalTaskId) continue;
      const id = index.propertyText(prop);
      if (!id) continue;
      if (identity !== undefined) { identity = undefined; break; }
      identity = id;
    }
    for (const owner of psetOwners(index, pset)) if (index.type(owner) === 'IFCTASK') {
      ids.set(owner, ids.has(owner) ? undefined : identity);
    }
  }
  return ids;
}

function chunksByTaskId(chunks: readonly number[], identity: (chunk: number) => string | undefined): Map<string, number> {
  const found = new Map<string, number>();
  for (const chunk of chunks) {
    const id = identity(chunk);
    if (id !== undefined) found.set(id, found.has(id) ? -1 : chunk);
  }
  return found;
}

function referenceTargetRows(source: StepIndex, sourceBytes: Uint8Array, index: ReferenceTargetIndex, bytes: Uint8Array,
  classes: ArrayLike<number>, rewritten: ArrayLike<number> | undefined,
  matchRoot: (row: number, before: number, after: number) => boolean | undefined) {
  const matched = new Map<number, number>(), matchedCanonical = new Set<number>();
  const needsCheck = (chunk: number) => classes[chunk] === 1 || rewritten?.[chunk] === 1;
  const sameTarget = (row: number, before: number, after: number): boolean => {
    if (matched.get(before) === after) return true;
    const pending: [number, number][] = [[before, after]];
    for (let pair = 0; pair < pending.length; pair++) {
      const [s, t] = pending[pair];
      if (s < 0 && t < 0) continue;
      if (s < 0 || t < 0 || source.type(s) !== index.type(t)) return false;
      if (!needsCheck(s)) {
        if (source.id(s) !== index.id(t)) return false;
        continue;
      }
      const previous = matched.get(s);
      if (previous !== undefined) {
        if (previous !== t) return false;
        continue;
      }
      matched.set(s, t);
      const matchedRoot = matchRoot(row, s, t);
      if (matchedRoot !== undefined) {
        if (!matchedRoot) return false;
        continue;
      }
      if (rewritten?.[s] === 1) {
        if (source.id(s) !== index.id(t)) return false;
        continue;
      }
      const shape = canonicalEntity(source, sourceBytes, s);
      if (shape === undefined || shape !== canonicalEntity(index, bytes, t) || matchedCanonical.has(t)) return false;
      matchedCanonical.add(t);
      const from = source.outStart(s), at = index.outStart(t), length = source.outEnd(s) - from;
      if (length !== index.outEnd(t) - at) return false;
      for (let k = 0; k < length; k++) pending.push([source.outTarget(from + k), index.outTarget(at + k)]);
    }
    return true;
  };
  const problem = (row: number, target: number) =>
    `vreemd stuk #${source.id(row)} verwijst via #${source.id(target)} niet meer naar hetzelfde ${source.type(target)}-object`;
  const checkRow = (before: number, after: number): string | undefined => {
    if (rewritten?.[before] === 1) {
      for (let k = index.outStart(after); k < index.outEnd(after); k++) {
        const target = index.outTarget(k);
        const original = target < 0 ? -1 : source.chunkOf(index.id(target));
        if (target >= 0 && k === index.outStart(after) && index.type(target) === 'IFCOWNERHISTORY'
          && (source.type(before) === 'IFCPROPERTYSET' || source.type(before) === 'IFCRELDEFINESBYPROPERTIES')
          && original !== source.refAt(before, 1)) continue;
        if (original >= 0 && needsCheck(original) && !sameTarget(before, original, target)) return problem(before, original);
      }
    } else {
      const from = source.outStart(before), at = index.outStart(after);
      for (let k = 0; k < source.outEnd(before) - from; k++) {
        const original = source.outTarget(from + k);
        if (original >= 0 && needsCheck(original) && !sameTarget(before, original, index.outTarget(at + k))) return problem(before, original);
      }
    }
  };
  return { checkRow, problem };
}

export function referenceTargetCheck(source: StepIndex, sourceBytes: Uint8Array, index: ReferenceTargetIndex, bytes: Uint8Array,
  classes: ArrayLike<number>, rewritten?: ArrayLike<number>) {
  return referenceTargetRows(source, sourceBytes, index, bytes, classes, rewritten, (_row, before, after) => {
    const guid = rewritten?.[before] === 1 ? countEntity(source, before)?.slice(1, -1)
      : isKnownRootType(source.type(before)) ? source.globalId(before) : '';
    return guid ? guid === index.globalId(after) : undefined;
  }).checkRow;
}

function guardedReferenceTargetCheck(source: StepIndex, sourceBytes: Uint8Array, index: StepIndex, bytes: Uint8Array,
  classes: ArrayLike<number>, outputClasses: ArrayLike<number>, rewritten: ArrayLike<number>) {
  const guidTargets = new Map<string, GuidTargetGroup>();
  const { checkRow, problem } = referenceTargetRows(source, sourceBytes, index, bytes, classes, rewritten, (row, s, t) => {
    const guid = source.decodedGlobalId(s);
    if (!guid || !rootWithGuid(source, s, guid, classes)) return undefined;
    if (guid !== index.decodedGlobalId(t)) return false;
    const key = guidTargetKey(source.type(s), guid);
    const group = guidTargets.get(key), target = { row, before: s, after: t };
    if (group) group.pairs.push(target);
    else guidTargets.set(key, { guid, pairs: [target] });
    return true;
  });
  const checkSharedGuids = (planning: PlanningChange | undefined): string | undefined => {
    if (guidTargets.size === 0) return undefined;
    const wanted = new Set(Array.from(guidTargets.values(), group => group.guid));
    const before = guidOccurrences(source, classes, wanted, guidTargets);
    const after = guidOccurrences(index, outputClasses, wanted, guidTargets);
    let sessionIds: Map<string, string> | undefined;
    let sourceIds: Map<number, string | undefined> | undefined, outputIds: Map<number, string | undefined> | undefined;
    const sourceTaskId = (chunk: number) => source.type(chunk) === 'IFCTASK'
      ? sessionIds?.get(source.id(chunk)) ?? (sourceIds ??= persistedTaskIds(source)).get(chunk) : undefined;
    for (const [key, { guid, pairs }] of guidTargets) {
      const old = before.get(key) ?? [], next = after.get(key) ?? [];
      if (old.length === 1 && old[0] === pairs[0].before && next.length === 1 && next[0] === pairs[0].after) continue;
      sessionIds ??= new Map(Object.entries(planning?.stepIds ?? {}).flatMap(([seed, id]) =>
        seed.startsWith('task:') ? [[String(id), seed.slice(5)] as const] : []));
      const savedIds = outputIds ??= persistedTaskIds(index);
      const oldIds = chunksByTaskId(old, sourceTaskId);
      const nextIds = chunksByTaskId(next, chunk => savedIds.get(chunk));
      for (const pair of pairs) {
        const id = sourceTaskId(pair.before);
        if (id === undefined || oldIds.get(id) !== pair.before || nextIds.get(id) !== pair.after) {
          return `${problem(pair.row, pair.before)} (GlobalId ${guid} biedt geen eenduidige identiteit)`;
        }
      }
    }
  };
  return { checkRow, checkSharedGuids };
}

function memberCounts(index: StepIndex): Map<string, number> {
  const members = new Map<string, number>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const type = index.type(i);
    if (type === 'IFCRELAGGREGATES' || type === 'IFCRELNESTS' || type === 'IFCRELDECLARES') {
      for (const member of index.refsAt(i, 5)) add(members, `${type}|${index.id(member)}`);
    } else if (type === 'IFCPROPERTYSET') {
      const refs = index.refsAt(i, 4);
      if (refs.length < 2) continue;
      const seen = new Set<number>();
      for (const member of refs) {
        if (member < 0) continue;
        if (seen.has(member)) {
          const key = `${type}|${index.id(i)}|${index.id(member)}`;
          members.set(key, (members.get(key) ?? 1) + 1);
        }
        seen.add(member);
      }
    }
  }
  return members;
}

export function structuralCounts(index: StepIndex): StructuralCounts {
  const dangling = new Map<string, number>(), guids = new Map<string, number>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const key = countEntity(index, i, dangling);
    if (key !== undefined) add(guids, key);
  }
  return { dangling, guids, members: memberCounts(index) };
}

const SLASH = 0x2f, QUOTE = 0x27;

function nextCommentOpen(bytes: Uint8Array, from: number): number {
  for (let p = bytes.indexOf(SLASH, from); p >= 0; p = bytes.indexOf(SLASH, p + 1)) if (stepCommentStar(bytes, p) >= 0) return p;
  return -1;
}

export function danglingMayChange(index: StepIndex, classes: ArrayLike<number>, bytes: Uint8Array,
  rewritten?: ArrayLike<number>): (i: number) => boolean {
  let comment = nextCommentOpen(bytes, 0);
  return (i: number) => {
    for (let k = index.outStart(i); k < index.outEnd(i); k++) {
      const target = index.outTarget(k);
      if (target < 0 || classes[target] === 1 || rewritten?.[target] === 1) return true;
    }
    const from = index.entityStart(i), to = index.end(i);
    while (comment >= 0 && comment < from) comment = nextCommentOpen(bytes, comment + 1);
    return comment >= 0 && comment + 1 < to;
  };
}

function guidHash(at: (k: number) => number): number {
  let h = 0;
  for (let k = 0; k < 22; k++) h = (Math.imul(h, 31) + at(k)) | 0;
  return h;
}

const detached = (key: string) => Array.from(key).join('');

export function differenceCounts(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array,
  index: StepIndex, bytes: Uint8Array, preserved: ArrayLike<number>, actual: ArrayLike<number>,
  rewritten?: ArrayLike<number>): { before: StructuralCounts; after: StructuralCounts } {
  const classes = sourceClasses.classes;
  const kept = new Uint8Array(index.count), recount = new Uint8Array(index.count);
  const beforeDangling = new Map<string, number>(), afterDangling = new Map<string, number>();
  const mayChange = danglingMayChange(source, classes, sourceBytes, rewritten);
  for (let j = 0; j < actual.length; j++) {
    const s = preserved[j];
    if (rewritten?.[s] === 1) continue;
    kept[actual[j]] = 1;
    if (source.isEntity(s) && mayChange(s)) { recount[actual[j]] = 1; countEntity(source, s, beforeDangling); }
  }
  const tally = new Map<string, { output: number; source: number; shared: number; first: number }>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    if (kept[i]) { if (recount[i]) countEntity(index, i, afterDangling); continue; }
    const key = countEntity(index, i, afterDangling);
    if (key === undefined) continue;
    const t = tally.get(key);
    if (t) t.output++;
    else tally.set(detached(key), { output: 1, source: 0, shared: 0, first: i });
  }
  for (let i = 0; i < source.count; i++) {
    if (!source.isEntity(i) || (classes[i] !== 1 && rewritten?.[i] !== 1)) continue;
    const key = countEntity(source, i, beforeDangling);
    const t = key === undefined ? undefined : tally.get(key);
    if (t) t.source++;
  }
  const hashes = new Set<number>();
  for (const key of tally.keys()) hashes.add(guidHash(k => key.charCodeAt(k + 1)));
  if (hashes.size > 0) {
    for (let j = 0; j < actual.length; j++) {
      const o = actual[j];
      if (!index.isEntity(o) || kept[o] !== 1) continue;
      for (let p = index.entityStart(o), to = index.end(o); p + 23 < to; p++) {
        if (bytes[p] !== QUOTE || bytes[p + 23] !== QUOTE || !hashes.has(guidHash(k => bytes[p + 1 + k]))) continue;
        const key = countEntity(index, o);
        const t = key === undefined ? undefined : tally.get(key);
        if (t) { t.shared++; if (o < t.first) t.first = o; }
        break;
      }
    }
  }
  const beforeGuids = new Map<string, number>(), afterGuids = new Map<string, number>();
  for (const [key, t] of [...tally].sort((a, b) => a[1].first - b[1].first)) {
    afterGuids.set(key, t.shared + t.output);
    if (t.shared + t.source > 0) beforeGuids.set(key, t.shared + t.source);
  }
  return {
    before: { dangling: beforeDangling, guids: beforeGuids, members: memberCounts(source) },
    after: { dangling: afterDangling, guids: afterGuids, members: memberCounts(index) },
  };
}

const HISTORY_CHAIN_TYPES = new Set(['IFCOWNERHISTORY', 'IFCPERSONANDORGANIZATION', 'IFCPERSON', 'IFCORGANIZATION', 'IFCAPPLICATION',
  'IFCACTORROLE', 'IFCPOSTALADDRESS', 'IFCTELECOMADDRESS']);

export function keptRecordedHistory(source: StepIndex, sourceClasses: Classification, index: StepIndex,
  classification: Classification, changes: readonly ForeignChange[] = []): Set<number> {
  const carried = (i: number): boolean => {
    if (!index.isEntity(i) || classification.classes[i] === 1 || !HISTORY_CHAIN_TYPES.has(index.type(i))) return false;
    const s = source.chunkOf(index.id(i));
    if (s < 0 || sourceClasses.classes[s] !== 1 || source.type(s) !== index.type(i)) return false;
    const before = source.argTokens(s) ?? [], after = index.argTokens(i) ?? [];
    return before.length === after.length && before.every((token, k) => token.trim() === after[k].trim());
  };
  const kept = new Set<number>();
  const stack: number[] = [];
  const restored = new Set(changes.flatMap(c => c.kind === 'teruggezet' ? [c.id] : []));
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i) || index.type(i) !== 'IFCOWNERHISTORY' || !carried(i)) continue;
    if (index.inStart(i) === index.inEnd(i)) stack.push(i);
    for (let k = index.inStart(i); k < index.inEnd(i); k++) {
      if (index.inArg(k) === 1 && restored.has(Number(index.id(index.inSource(k))))) { stack.push(i); break; }
    }
  }
  while (stack.length > 0) {
    const i = stack.pop()!;
    if (kept.has(i)) continue;
    kept.add(i);
    for (let k = index.outStart(i); k < index.outEnd(i); k++) if (carried(index.outTarget(k))) stack.push(index.outTarget(k));
  }
  return kept;
}

function sameTokens(source: StepIndex, s: number, index: StepIndex, i: number, ownHistory = false): boolean {
  if (source.type(s) !== index.type(i)) return false;
  const before = source.argTokens(s) ?? [], after = index.argTokens(i) ?? [];
  return before.length === after.length && before.every((token, k) => token.trim() === after[k].trim() || (ownHistory && k === 1));
}

export function adoptedPieces(source: StepIndex, sourceClasses: Classification, index: StepIndex, classification: Classification,
  adopted: ReadonlySet<number>): Set<number> {
  const kept = new Set<number>();
  const pinned = new Set(sourceClasses.pinnedPsets);
  const stack = [...adopted].map(id => index.chunkOf(String(id))).filter(c => c >= 0);
  while (stack.length > 0) {
    const i = stack.pop()!;
    for (let k = index.outStart(i); k < index.outEnd(i); k++) {
      let t = index.outTarget(k);
      if (t < 0 || kept.has(t) || classification.classes[t] !== 1) continue;
      let s = source.chunkOf(index.id(t));
      if (pinned.has(s) && index.type(i) === 'IFCRELDEFINESBYPROPERTIES' && index.refAt(i, 5) === t && sameTokens(source, s, index, t)) {
        t = index.refAt(t, 1);
        if (t < 0 || kept.has(t) || index.type(t) !== 'IFCOWNERHISTORY' || classification.classes[t] !== 1) continue;
        s = source.chunkOf(index.id(t));
      }
      if (s < 0 || sourceClasses.classes[s] === 1 || !sameTokens(source, s, index, t, adoptedHistory(index, classification, t))) continue;
      kept.add(t);
      stack.push(t);
    }
  }
  return kept;
}

export function releasedPinnedSets(source: StepIndex, sourceClasses: Classification, index: StepIndex,
  classification: Classification): Set<number> {
  const same = (s: number, i: number) => sameTokens(source, s, index, i);
  const released = new Set<number>();
  for (const s of sourceClasses.pinnedPsets) {
    const i = index.chunkOf(source.id(s));
    if (i < 0 || classification.classes[i] === 1 || !same(s, i)) continue;
    const members = source.refsAt(s, 4).filter(m => sourceClasses.classes[m] === 1).map(m => [m, index.chunkOf(source.id(m))] as const);
    if (members.some(([m, o]) => o < 0 || classification.classes[o] === 1 || !same(m, o))) continue;
    released.add(i);
    for (const [, o] of members) released.add(o);
  }
  return released;
}

export function validateMergeOutput(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array,
  bytes: Uint8Array, options: { full?: boolean; changes?: readonly ForeignChange[]; planning?: PlanningChange;
    restoredPsets?: ReadonlySet<number>; taskRestoration?: TaskRestoration } = {}): { index: StepIndex; classification: Classification; problems: string[];
  counting: 'verschil' | 'volledig' } {
  const index = scanForeignStep(bytes), classification = classify(index), problems: string[] = [];
  const { listed, restored, added, rewritten } = listedPieces(source, sourceClasses, sourceBytes, options.changes ?? [], problems);
  const gone = goneFromOutput(source, sourceClasses, index);
  const preservedAll = new Int32Array(source.count);
  let preservedCount = 0;
  for (let i = 0; i < source.count; i++) {
    if (sourceClasses.classes[i] !== 1 && (listed.get(i)?.kind !== 'vervallen' || restored.has(i))) preservedAll[preservedCount++] = i;
  }
  const preserved = preservedAll.subarray(0, preservedCount);
  const actualAll = new Int32Array(index.count), seen = new Set<string>();
  const keptHistory = keptRecordedHistory(source, sourceClasses, index, classification, options.changes);
  for (const i of releasedPinnedSets(source, sourceClasses, index, classification)) keptHistory.add(i);
  let actualCount = 0;
  for (let i = 0; i < index.count; i++) {
    if (keptHistory.has(i)) continue;
    const entity = index.isEntity(i), original = entity ? source.chunkOf(index.id(i)) : -1;
    if (!entity || (original >= 0 && sourceClasses.classes[original] !== 1)) actualAll[actualCount++] = i;
    else if (added.has(index.id(i))) {
      const want = added.get(index.id(i))!;
      if ((classification.classes[i] === 1 && !options.restoredPsets?.has(Number(index.id(i))))
        || !equalBytes(want, bytes, index.entityStart(i), index.end(i))) {
        problems.push(`teruggezet stuk #${index.id(i)}: in de uitvoer niet met de bytes van de wijzigingslijst`);
      }
      seen.add(index.id(i));
    } else if (classification.classes[i] !== 1) problems.push(`extra niet-P-stuk #${index.id(i)}`);
  }
  const actual = actualAll.subarray(0, actualCount);
  for (const id of added.keys()) if (!seen.has(id)) problems.push(`teruggezet stuk #${id} ontbreekt in de uitvoer`);
  if (preserved.length !== actual.length) problems.push(`niet-P-stukken: ${preserved.length} → ${actual.length}`);
  for (let j = 0; j < Math.min(preserved.length, actual.length); j++) {
    const before = preserved[j], after = actual[j], change = listed.get(before);
    if (source.id(before) !== index.id(after)) {
      problems.push(`niet-P-stuk op plek ${j}: #${source.id(before)} ontbreekt, is gewijzigd of verplaatst`);
    } else if (restored.has(before)) {
      if (!equalBytes(restored.get(before)!, bytes, index.start(after), index.end(after))) {
        problems.push(`niet-P-stuk op plek ${j}: #${source.id(before)} heeft niet de teruggezette bytes van de wijzigingslijst`);
      }
    } else if (change?.kind === 'gewijzigd') {
      if (!equalBytes(change.newBytes, bytes, index.start(after), index.end(after))) {
        problems.push(`niet-P-stuk op plek ${j}: #${source.id(before)} heeft niet de nieuwe bytes van de wijzigingslijst`);
      }
    } else if (!equalChunks(source, sourceBytes, before, index, bytes, after)) {
      problems.push(`niet-P-stuk op plek ${j}: #${source.id(before)} ontbreekt, is gewijzigd of verplaatst`);
    }
  }
  const counting = problems.length === 0 && !options.full ? 'verschil' : 'volledig';
  if (problems.length === 0 && sourceBytes !== bytes) {
    const targets = guardedReferenceTargetCheck(source, sourceBytes, index, bytes, sourceClasses.classes, classification.classes, rewritten);
    const hasForeignEdits = listed.size > 0 || restored.size > 0;
    for (let j = 0; j < preserved.length; j++) {
      const chunk = preserved[j], kind = classOf(sourceClasses, chunk);
      if (kind === undefined || (kind === 'V' && !hasForeignEdits)) continue;
      const problem = targets.checkRow(chunk, actual[j]);
      if (problem) { problems.push(problem); break; }
    }
    if (problems.length === 0) {
      const problem = targets.checkSharedGuids(options.planning);
      if (problem) problems.push(problem);
    }
  }
  const releases = releasesOf(source, sourceClasses, index, gone);
  const checks = checksFor(source, sourceClasses, options.planning, index, classification);
  for (const problem of changeListProblems(source, sourceClasses, sourceBytes, index, classification, bytes, listed, gone, restored,
    checks, releases)) problems.push(problem);
  for (const problem of duplicateSetNameProblems(source, index)) problems.push(problem);
  const members = new Set(sourceClasses.foreignMembers);
  for (const rel of listed.keys()) {
    if (source.type(rel) !== 'IFCRELDEFINESBYPROPERTIES' || !checks.leaving(rel).size) continue;
    const set = source.refAt(rel, 5);
    if (set < 0 || sourceClasses.classes[set] === 1) continue;
    const structure = { fields: new Set<string>(), codes: new Map<string, Set<string>>() };
    for (const member of source.refsAt(set, 4)) {
      if (member >= 0 && !isOwnPsetMember(source, structure, source.name(set) ?? '', member)) members.add(member);
    }
  }
  const returningOwners = restoredTaskOwners(source, restored, options.taskRestoration);
  for (const member of members) {
    if (listed.get(member)?.kind === 'vervallen') continue;
    const id = source.id(member), expected = bindings(source, id, added), shown = bindings(index, id, added);
    for (const key of [...expected.keys()]) if (gone.has(Number(JSON.parse(key)[0]))) expected.delete(key);
    for (let k = source.inStart(member); k < source.inEnd(member); k++) {
      const parent = source.inSource(k);
      if (source.inArg(k) !== 4 || source.type(parent) !== 'IFCPROPERTYSET') continue;
      for (const owner of returningOwners.get(parent) ?? []) add(expected, JSON.stringify([owner, source.name(parent)]));
      const leaving = new Set<number>();
      const released = releases.owner.get(Number(source.id(parent)));
      if (released !== undefined) leaving.add(released);
      for (let j = source.inStart(parent); j < source.inEnd(parent); j++) {
        const rel = source.inSource(j);
        if (source.inArg(j) !== 5 || !listed.has(rel)) continue;
        for (const owner of checks.leaving(rel)) leaving.add(owner);
      }
      for (const owner of leaving) {
        if (gone.has(owner) || boundInOutput(index, source.id(parent), String(owner))) continue;
        const key = JSON.stringify([String(owner), source.name(parent)]);
        expected.set(key, Math.max(1, (expected.get(key) ?? 0) - 1));
      }
    }
    if (expected.size !== shown.size || [...expected].some(([key, count]) => shown.get(key) !== count)) {
      problems.push(`vreemd lid #${id} hangt niet meer aan hetzelfde object en dezelfde psetnaam`);
    }
  }
  const { before, after } = counting === 'verschil'
    ? differenceCounts(source, sourceClasses, sourceBytes, index, bytes, preserved, actual, rewritten)
    : { before: structuralCounts(source), after: structuralCounts(index) };
  for (const [key, count] of after.dangling) if (count > (before.dangling.get(key) ?? 0)) problems.push(`nieuwe loze verwijzing ${key}`);
  for (const [key, count] of after.guids) if (count > Math.max(1, before.guids.get(key) ?? 0)) problems.push(`nieuwe dubbele GlobalId ${key}`);
  for (const [key, count] of after.members) if (count > Math.max(1, before.members.get(key) ?? 0)) problems.push(`nieuw dubbel lidmaatschap ${key}`);
  return { index, classification, problems, counting };
}
