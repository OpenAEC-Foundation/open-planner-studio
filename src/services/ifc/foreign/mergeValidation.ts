import { classOf, classify, classifyAppendedPlanning, retainedAppendProjects, type Classification } from './classify';
import { isRootLine, refsOutsideText, replaceRefsOutsideText } from './lossCheck';
import { departuresOf, type PlanningChange } from './departures';
import { ACTIVITY_CODE_ID_SUFFIX, PSET, PROP } from '../ifcPsets';
import type { WriteIFCInput } from '../ifcWriter';
import { hasStepGlobalIdToken, isKnownRootType, retainedStepEdges, writtenRootClaim, type StepIndex } from './stepScanner';
import { scanForeignStep } from './oldOwnHeader';
import type { ForeignChange, RestoredForeignPiece } from './changeList';
import { entityValue, losesItsPlace, placeTriggers, serializeStepValue, withoutRemovedMembers } from './stepValue';
import { hasAppendPlacement, hasSuffixPlacement } from './mergeStepLayout';

export function psetOwners(index: StepIndex, pset: number): number[] {
  const owners: number[] = [];
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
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
      if (chunk >= 0 && sourceClasses.classes[chunk] === 1) problems.push(`wijzigingslijst: teruggezet #${change.id} is een P-stuk van de bron`);
      else if (restored.has(chunk) || added.has(String(change.id))) problems.push(`wijzigingslijst: teruggezet #${change.id} staat er twee keer op`);
      else if (chunk >= 0) { restored.set(chunk, change.newBytes); rewritten[chunk] = 1; }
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
  readonly newNames: ReadonlySet<string>;
}

function checksFor(source: StepIndex, sourceClasses: Classification, planning: PlanningChange | undefined): Checks {
  const departure = departuresOf(source, sourceClasses.selection.inD, planning);
  const cache = new Map<number, ReadonlySet<number>>();
  const leaving = (relation: number) => {
    let set = cache.get(relation);
    if (!set) {
      const d = departure(relation);
      cache.set(relation, set = 'leave' in d ? d.leave : new Set());
    }
    return set;
  };
  if (!planning) return { leaving, newNames: new Set() };
  const names = (d: WriteIFCInput) => new Set([...(d.customFieldDefs ?? []).map(f => f.name), ...(d.activityCodeTypes ?? []).map(t => t.name)]);
  const before = names(planning.before);
  return { leaving, newNames: new Set([...names(planning.after)].filter(name => !before.has(name))) };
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
  const codeType = name.endsWith(ACTIVITY_CODE_ID_SUFFIX) ? name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length) : name;
  if (!checks.newNames.has(name) && !checks.newNames.has(codeType)) return false;
  for (let k = source.inStart(chunk); k < source.inEnd(chunk); k++) {
    const parent = source.inSource(k);
    if (source.type(parent) === 'IFCPROPERTYSET' && source.inArg(k) === 4 && psetOwners(source, parent).length !== 1) return false;
  }
  const expected = foreignMemberBindings(source, source.id(chunk));
  if (expected.size === 0) return false;
  const shown = replacements(index, classes, name);
  return [...expected].every(([key, count]) => (shown.get(key) ?? 0) >= count);
}

function changeListProblems(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array, index: StepIndex, classes: Classification,
  bytes: Uint8Array, listed: ReadonlyMap<number, Exclude<ForeignChange, RestoredForeignPiece>>, gone: ReadonlySet<number>,
  restored: ReadonlyMap<number, Uint8Array>, checks: Checks): string[] {
  const problems: string[] = [];
  const removed = new Set(gone);
  const valueOf = (ix: StepIndex, b: Uint8Array, chunk: number) =>
    chunk < 0 ? undefined : entityValue(b, ix.entityStart(chunk), ix.end(chunk), ix.entityLiteralQuotes(chunk));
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
  const justified = new Set<number>(), queue = [...removed];
  for (let i = 0; i < queue.length; i++) {
    for (const { id, list } of watchers.get(queue[i]!) ?? []) {
      if ((list && --list.left > 0) || justified.has(id)) continue;
      justified.add(id);
      if (!removed.has(id)) { removed.add(id); queue.push(id); }
    }
  }
  const chunkOfId = new Map([...listed].map(([chunk, change]) => [change.id, chunk]));
  for (const piece of pending) {
    if (justified.has(piece.id)) continue;
    const leaving = checks.leaving(chunkOfId.get(piece.id)!);
    const lists = piece.value ? placeTriggers(piece.value).lists : [];
    if (leaving.size > 0 && lists.some(list => list.every(id => removed.has(id) || leaving.has(id)))) continue;
    if (ownNameInOutput(source, sourceClasses, index, classes, chunkOfId.get(piece.id)!, checks)) continue;
    problems.push(`wijzigingslijst: #${piece.id} vervalt, maar geen verwijderd stuk laat het vervallen`);
  }
  for (const [chunk, change] of listed) {
    if (change.kind !== 'gewijzigd') continue;
    const before = valueOf(source, sourceBytes, chunk), after = valueOf(index, bytes, index.chunkOf(String(change.id)));
    if (!before || !after) {
      problems.push(`wijzigingslijst: gewijzigd stuk #${change.id} is niet te lezen`);
      continue;
    }
    const lost = new Set([...removed, ...checks.leaving(chunk)]);
    const want = serializeStepValue(withoutRemovedMembers(before, lost));
    if (losesItsPlace(before, lost)) problems.push(`wijzigingslijst: #${change.id} staat als gewijzigd op de lijst, maar vervalt volgens §4.7`);
    else if (want === serializeStepValue(before)) problems.push(`wijzigingslijst: #${change.id} staat als gewijzigd op de lijst, maar verliest geen lid`);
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
    const missing = [...checks.leaving(chunk)].filter(id => !removed.has(id));
    if (missing.length > 0) problems.push(`#${source.id(chunk)} staat niet op de wijzigingslijst, maar ${missing.map(id => `#${id}`).join(', ')} hoort er volgens de planning uit`);
  }
  return problems;
}

export function foreignMemberBindings(index: StepIndex, memberId: string): Map<string, number> {
  const result = new Map<string, number>(), member = index.chunkOf(memberId);
  if (member < 0) return result;
  for (let k = index.inStart(member); k < index.inEnd(member); k++) {
    const parent = index.inSource(k), type = index.type(parent), name = index.name(parent);
    if (type === 'IFCPROPERTYSET' && index.inArg(k) === 4) {
      for (const owner of psetOwners(index, parent)) add(result, JSON.stringify([index.id(owner), name]));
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
    const literalQuotes = index.entityLiteralQuotes(i);
    for (let arg = 0; arg < args.length; arg++) for (const id of refsOutsideText(args[arg], literalQuotes)) {
      if (index.chunkOf(String(id)) < 0) add(dangling, `${index.id(i)}|${arg}|${id}`);
    }
  }
  return args.length >= 5 && isRootLine({ args }) ? args[0].trim() : undefined;
}

type ReferenceTargetIndex = Pick<StepIndex, 'id' | 'type' | 'chunkOf' | 'globalId' |
  'entityStart' | 'end' | 'outStart' | 'outEnd' | 'outTarget' | 'entityLiteralQuotes'>;

function canonicalEntity(index: ReferenceTargetIndex, bytes: Uint8Array, chunk: number): string | undefined {
  const literalQuotes = index.entityLiteralQuotes(chunk);
  const value = entityValue(bytes, index.entityStart(chunk), index.end(chunk), literalQuotes);
  return value && replaceRefsOutsideText(serializeStepValue(value), () => '#', literalQuotes);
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
    if (hasUniqueMembership(type)) {
      for (const member of index.refsAt(i, 5)) add(members, `${type}|${index.id(member)}`);
    }
  }
  return members;
}

function hasUniqueMembership(type: string): boolean {
  return type === 'IFCRELAGGREGATES' || type === 'IFCRELNESTS' || type === 'IFCRELDECLARES';
}

export interface RetainedAppendClaims {
  readonly index: StepIndex;
  readonly projects: readonly number[] | null;
  readonly possibleGuids: ReadonlySet<string>;
  readonly memberships: ReadonlySet<string>;
  readonly rootGuids: ReadonlySet<string> | null;
}

function* possibleGlobalIds(bytes: Uint8Array): Generator<string> {
  const decoder = new TextDecoder();
  for (let at = bytes.indexOf(QUOTE); at >= 0; at = bytes.indexOf(QUOTE, at + 1)) {
    if (bytes[at + 23] === QUOTE) yield decoder.decode(bytes.subarray(at, at + 24));
  }
}

export function retainedAppendClaims(index: StepIndex, bytes: Uint8Array): RetainedAppendClaims {
  const rootGuids = new Set<string>();
  let distinct = true;
  for (let part = 0; part < index.count; part++) {
    if (!isKnownRootType(index.type(part))) continue;
    const root = index.globalId(part);
    if (!root || rootGuids.has(root)) { distinct = false; break; }
    rootGuids.add(root);
  }
  return { index, projects: retainedAppendProjects(index) ?? null, possibleGuids: new Set(possibleGlobalIds(bytes)),
    memberships: new Set(memberCounts(index).keys()), rootGuids: distinct ? rootGuids : null };
}

function appendedClaimsAreDistinct(sourceBytes: Uint8Array, index: StepIndex, first: number, classes: Classification,
  retained?: RetainedAppendClaims): boolean {
  const tail = index.count - 1;
  if (classes.counts.P !== tail - first) return false;
  if (index.danglingRefCount) return false;
  const guids = new Set<string>(), memberships = new Set<string>();
  const literalDangling = new Map<string, number>();
  const suffix = retained !== undefined && hasSuffixPlacement(index, retained.index);
  for (let part = first; part < tail; part++) {
    if (classes.classes[part] !== 1) return false;
    const literal = index.entityLiteralQuotes(part);
    const guid = literal || (suffix ? hasStepGlobalIdToken(index, part) : index.argCount(part) >= 5)
      ? countEntity(index, part, literal ? literalDangling : undefined) : undefined;
    if (literalDangling.size) return false;
    if (guid !== undefined) {
      if (guids.has(guid)) return false;
      guids.add(detached(guid));
    }
    const type = index.type(part);
    if (!hasUniqueMembership(type)) continue;
    for (const member of index.refsAt(part, 5)) {
      const key = `${type}|${member}`;
      if (memberships.has(key)) return false;
      memberships.add(key);
      if (member >= first) continue;
      if (retained) {
        if (retained.memberships.has(`${type}|${index.id(member)}`)) return false;
        continue;
      }
      for (let k = index.inStart(member); k < index.inEnd(member); k++) {
        const from = index.inSource(k);
        if (from >= first) break;
        if (index.inArg(k) === 5 && index.type(from) === type) return false;
      }
    }
  }
  if (guids.size === 0) return true;
  if (retained) {
    for (const guid of guids) if (retained.possibleGuids.has(guid)) return false;
    return true;
  }
  for (const guid of possibleGlobalIds(sourceBytes)) if (guids.has(guid)) return false;
  return true;
}

export function classifyVerifiedSuffix(index: StepIndex, source: Classification, bytes: Uint8Array,
  retained: RetainedAppendClaims): Classification | undefined {
  if (!retained.projects || source.counts.P || source.counts.C || source.counts.A || source.foreignMembers.length
    || !hasSuffixPlacement(index, retained.index)) return undefined;
  const classification = classifyAppendedPlanning(index, retained.index, source, retained.projects);
  return appendedClaimsAreDistinct(bytes, index, retained.index.count - 1, classification, retained) ? classification : undefined;
}

export function proveWrittenPlanningTail(index: StepIndex, source: Classification, retained: RetainedAppendClaims,
  project: number, application?: number): ReadonlySet<string> | undefined {
  if (source.counts.P || source.counts.C || source.counts.A || source.foreignMembers.length || index.danglingRefCount
    || !hasSuffixPlacement(index, retained.index) || retained.projects?.length !== 1 || !retained.rootGuids) return undefined;
  const first = retained.index.count - 1;
  const projectPart = index.chunkOf(project), applicationPart = index.chunkOf(application);
  if (projectPart !== retained.projects[0]) return undefined;
  for (const [target, edges] of retainedStepEdges(index) ?? []) {
    if (target === projectPart) {
      if (edges.some(([part, argument]) => argument !== 4
        || (index.type(part) !== 'IFCRELDEFINESBYPROPERTIES' && index.type(part) !== 'IFCRELDECLARES'))) return undefined;
    } else if (target === applicationPart && retained.index.application(target)?.identifier === 'OPS') {
      if (edges.some(([part, argument]) => argument !== 1 || index.type(part) !== 'IFCOWNERHISTORY')) return undefined;
    } else return undefined;
  }
  const roots = new Set<string>();
  const membership = new Map<string, Set<number>>();
  for (let part = first; part < index.count - 1; part++) {
    const type = index.type(part);
    const guid = writtenRootClaim(index, part);
    if (guid === undefined) {
      if (isKnownRootType(type) || hasStepGlobalIdToken(index, part) && countEntity(index, part)) return undefined;
    } else {
      if (roots.has(guid) || retained.possibleGuids.has(guid)) return undefined;
      roots.add(guid);
    }
    if (!hasUniqueMembership(type)) continue;
    let seen = membership.get(type);
    if (!seen) membership.set(type, seen = new Set());
    for (let ref = index.outStart(part), end = index.outEnd(part); ref < end; ref++) {
      if (index.outArg(ref) !== 5) continue;
      const member = index.outTarget(ref);
      if (seen.has(member) || member < first && retained.memberships.has(`${type}|${index.id(member)}`)) return undefined;
      seen.add(member);
    }
  }
  return roots;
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

const SLASH = 0x2f, STAR = 0x2a, QUOTE = 0x27;

function nextCommentOpen(bytes: Uint8Array, from: number): number {
  for (let p = bytes.indexOf(SLASH, from); p >= 0; p = bytes.indexOf(SLASH, p + 1)) if (bytes[p + 1] === STAR) return p;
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

export function validateMergeOutput(source: StepIndex, sourceClasses: Classification, sourceBytes: Uint8Array,
  bytes: Uint8Array, options: { full?: boolean; changes?: readonly ForeignChange[]; planning?: PlanningChange;
    placedIndex?: StepIndex; retained?: RetainedAppendClaims } = {}): { index: StepIndex; classification: Classification; problems: string[];
  counting: 'verschil' | 'volledig'; appendedAt?: number } {
  const index = options.placedIndex ?? scanForeignStep(bytes);
  const append = !options.full && !options.changes?.length && !sourceClasses.counts.P && !sourceClasses.counts.C && !sourceClasses.counts.A
    && !sourceClasses.foreignMembers.length && hasAppendPlacement(index, source, sourceBytes, bytes);
  const retained = options.retained?.index === source ? options.retained : undefined;
  const classification = append ? classifyAppendedPlanning(index, source, sourceClasses, retained?.projects) : classify(index);
  const problems: string[] = [];
  if (append && appendedClaimsAreDistinct(sourceBytes, index, source.count - 1, classification, retained)) {
    return { index, classification, problems, counting: 'verschil', appendedAt: source.count - 1 };
  }
  const { listed, restored, added, rewritten } = listedPieces(source, sourceClasses, sourceBytes, options.changes ?? [], problems);
  const gone = goneFromOutput(source, sourceClasses, index);
  const preservedAll = new Int32Array(source.count);
  let preservedCount = 0;
  for (let i = 0; i < source.count; i++) {
    if (sourceClasses.classes[i] !== 1 && (listed.get(i)?.kind !== 'vervallen' || restored.has(i))) preservedAll[preservedCount++] = i;
  }
  const preserved = preservedAll.subarray(0, preservedCount);
  const actualAll = new Int32Array(index.count), seen = new Set<string>();
  let actualCount = 0;
  for (let i = 0; i < index.count; i++) {
    const entity = index.isEntity(i), original = entity ? source.chunkOf(index.id(i)) : -1;
    if (!entity || (original >= 0 && sourceClasses.classes[original] !== 1)) actualAll[actualCount++] = i;
    else if (added.has(index.id(i))) {
      const want = added.get(index.id(i))!;
      if (classification.classes[i] === 1 || !equalBytes(want, bytes, index.entityStart(i), index.end(i))) {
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
  for (const problem of changeListProblems(source, sourceClasses, sourceBytes, index, classification, bytes, listed, gone, restored,
    checksFor(source, sourceClasses, options.planning))) problems.push(problem);
  for (const member of sourceClasses.foreignMembers) {
    if (listed.get(member)?.kind === 'vervallen') continue;
    const id = source.id(member), expected = foreignMemberBindings(source, id), shown = foreignMemberBindings(index, id);
    for (const key of [...expected.keys()]) if (gone.has(Number(JSON.parse(key)[0]))) expected.delete(key);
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
