import { relationRoles, slotTableNamed, slotTableOf } from '../ifcSlotTables';
import { applyForeignRule, type ForeignChange, type RestoredForeignPiece } from './changeList';
import { pieceReferences, pieceRefs, renumberedPiece, withoutReferences } from './foreignReferences';
import {
  CONTROL, DEFINES, formatRefs, NESTS, refList, refOf, relArgs, setArgs, SINGLE_MEMBERSHIP, type OwnLine,
} from './ownLine';
import type { OutLine } from './outLine';
import { OWNED_BY_TABLE, type SourcePieceSlots } from './sourceSlots';
import { sourceEntity, sourceSlotArgs } from './sourceSlotWrite';
import { skipBlank, splitStepArgs } from './stepScanner';
import { stepText } from '../stepLexical';
import { PSET_OWNER_KIND_BY_NAME } from '../ifcPsets';
import { isEmptyOwnValue } from './emptyOwnValues';

import type { PieceTarget, DetachedPiece, DetachedObject, DetachedRelation, Detached } from './detachedTypes';
export type { DetachedObject, Detached } from './detachedTypes';
interface RestorablePiece {
  readonly key: number;
  readonly bytes: Uint8Array;
  readonly targets: ReadonlyMap<number, PieceTarget>;
  readonly complete: boolean;
  readonly at: number | undefined;
  readonly adopted: boolean;
}

export interface SourceView {
  readonly kept: (id: number) => boolean;
  readonly own: (id: number) => boolean;
  readonly ownBytes: (id: number) => Uint8Array | undefined;
  readonly refs: (id: number) => readonly number[];
  readonly chunkBytes: (id: number) => Uint8Array | undefined;
  readonly type: (id: number) => string | undefined;
}

export type AdoptedComponent = readonly (readonly [number, DetachedPiece])[];

interface ReturningAdopted {
  readonly adopted: ReadonlyMap<number, number>;
  readonly restoring: ReadonlySet<number>;
  readonly carried: ReadonlyMap<number, DetachedPiece>;
}

function withoutMissing(bytes: Uint8Array, missing: ReadonlySet<number>): Uint8Array {
  return missing.size ? withoutReferences(bytes, 0, skipBlank(bytes, 0), bytes.length, missing) : bytes;
}

function returningAdopted(detached: Detached, idOf: (seed: string) => number | undefined, source: SourceView,
  accept: (component: AdoptedComponent) => boolean): ReturningAdopted {
  const adopted = new Map<number, number>(), restoring = new Set<number>(), carried = new Map<number, DetachedPiece>();
  for (const [key, piece] of detached.pieces) {
    const at = piece.at ?? key;
    if (source.own(at)) adopted.set(key, at);
  }
  for (const [key, at] of adopted) {
    if (source.type(at) !== 'IFCPROPERTYSET') continue;
    const set = pieceLine(detached.pieces.get(key)!.bytes);
    if (set?.type !== 'IFCPROPERTYSET') continue;
    const live = pieceLine(source.ownBytes(at)!);
    if (!live || live.args[0].trim() !== set.args[0].trim()) continue;
    for (const member of refList(set.args[4])) {
      const piece = detached.pieces.get(member);
      if (!piece || adopted.has(member)) continue;
      const before = pieceLine(piece.bytes);
      if (before?.type !== 'IFCPROPERTYSINGLEVALUE') continue;
      const found = refList(live.args[4]).filter(id => {
        const bytes = source.ownBytes(id), now = bytes && pieceLine(bytes);
        return now?.type === before.type && now.args[0].trim() === before.args[0].trim();
      });
      if (found.length === 1) adopted.set(member, found[0]);
      else if (!found.length && !source.type(piece.at ?? member)) adopted.set(member, piece.at ?? member);
    }
  }
  for (const [key, at] of adopted) {
    if (restoring.has(key)) continue;
    const current = new Set(source.refs(at));
    const back = [...detached.pieces.get(key)!.objects.values()].some(seed => {
      const id = idOf(seed);
      return id !== undefined && !current.has(id);
    });
    if (!back) continue;
    const component = new Map<number, DetachedPiece>([[key, detached.pieces.get(key)!]]), queue = [key];
    let whole = true;
    while (queue.length > 0 && whole) {
      const id = queue.pop()!;
      const piece = component.get(id)!;
      const missing = new Set<number>();
      for (const ref of pieceRefs(piece.bytes)) {
        const seed = piece.objects.get(ref), own = source.ownBytes(ref);
        if (seed !== undefined) { if (idOf(seed) === undefined) missing.add(ref); }
        else if (component.has(ref) || restoring.has(ref)) continue;
        else if (adopted.has(ref)) { component.set(ref, detached.pieces.get(ref)!); queue.push(ref); }
        else if (detached.pieces.has(ref) || source.kept(ref)) continue;
        else if (own) { component.set(ref, { bytes: own, objects: new Map(), at: ref }); queue.push(ref); }
        else whole = false;
      }
      if (missing.size) {
        const line = pieceLine(piece.bytes);
        const owners = new Set(line?.type === DEFINES ? refList(line.args[4]) : []);
        if (missing.size >= owners.size || [...missing].some(ref => !owners.has(ref))) whole = false;
        else component.set(id, { ...piece, bytes: withoutMissing(piece.bytes, missing) });
      }
    }
    if (!whole || !accept([...component].sort(([a], [b]) => a - b))) continue;
    for (const [k, piece] of component) {
      if (detached.pieces.has(k)) restoring.add(k);
      else carried.set(k, piece);
    }
  }
  return { adopted, restoring, carried };
}

export function restorablePieces(detached: Detached | undefined, idOf: (seed: string) => number | undefined, source: SourceView,
  accept: (component: AdoptedComponent) => boolean): RestorablePiece[] {
  if (!detached || detached.pieces.size === 0) return [];
  const present = (seed: string) => idOf(seed) !== undefined;
  const { adopted, restoring, carried } = returningAdopted(detached, idOf, source, accept);
  const all = new Map<number, DetachedPiece>([...detached.pieces].filter(([key]) => !adopted.has(key) || restoring.has(key)));
  for (const [key, piece] of carried) all.set(key, piece);
  const pieces = [...all].sort(([a], [b]) => a - b);
  const synthetic = new Map<string, number>(), gone = new Set<number>();
  const syntheticId = (key: string) => {
    let id = synthetic.get(key);
    if (id === undefined) synthetic.set(key, id = -1 - synthetic.size);
    return id;
  };
  const targetsOf = new Map<number, Map<number, PieceTarget | undefined>>();
  for (const [key, piece] of pieces) {
    const targets = new Map<number, PieceTarget | undefined>();
    for (const ref of pieceRefs(piece.bytes)) {
      if (targets.has(ref)) continue;
      const seed = piece.objects.get(ref), at = adopted.get(ref);
      targets.set(ref, seed !== undefined ? (present(seed) ? { seed } : undefined)
        : at !== undefined && !restoring.has(ref) ? { source: at }
          : all.has(ref) ? { piece: ref } : source.kept(ref) ? { source: ref } : undefined);
    }
    targetsOf.set(key, targets);
  }
  const unified = (key: number, ref: number) => {
    const target = targetsOf.get(key)!.get(ref);
    if (target && 'piece' in target) return target.piece;
    const id = syntheticId(!target ? `weg ${key} ${ref}` : 'seed' in target ? `seed ${target.seed}` : `bron ${target.source}`);
    if (!target) gone.add(id);
    return id;
  };
  const references = pieceReferences(pieces.map(([id, piece]) => ({ id, bytes: piece.bytes })), unified);
  const { dropped } = applyForeignRule(references, gone);
  const deferred = unreferencedTaskProperties(all, targetsOf, dropped);
  return pieces.filter(([key]) => !dropped.has(key) && !deferred.has(key)).map(([key, piece]) => {
    const targets = targetsOf.get(key)!;
    const lost = new Set([...targets].filter(([, t]) => !t || ('piece' in t && dropped.has(t.piece))).map(([ref]) => ref));
    const bytes = withoutMissing(piece.bytes, lost);
    const kept = new Map<number, PieceTarget>();
    for (const [ref, t] of targets) if (t && !lost.has(ref)) kept.set(ref, t);
    if (restoring.has(key) || carried.has(key)) return { key, bytes, targets: kept, complete: lost.size === 0, at: adopted.get(key) ?? piece.at ?? key, adopted: true };
    const at = piece.at ?? (source.chunkBytes(key) ? key : undefined);
    return { key, bytes, targets: kept, complete: lost.size === 0, at: at !== undefined && source.chunkBytes(at) ? at : undefined, adopted: false };
  });
}

function unreferencedTaskProperties(pieces: ReadonlyMap<number, DetachedPiece>,
  targetsOf: ReadonlyMap<number, ReadonlyMap<number, PieceTarget | undefined>>, dropped: ReadonlySet<number>): Set<number> {
  const deferred = new Set<number>();
  for (const key of dropped) {
    const piece = pieces.get(key)!;
    if (!piece.objects.size) continue;
    const rel = pieceLine(piece.bytes);
    if (rel?.type !== DEFINES) continue;
    const target = targetsOf.get(key)?.get(refOf(rel.args[5]));
    if (!target || !('piece' in target) || deferred.has(target.piece)) continue;
    const set = pieceLine(pieces.get(target.piece)!.bytes);
    if (set?.type !== 'IFCPROPERTYSET' || PSET_OWNER_KIND_BY_NAME.get(stepText(set.args[2])) !== 'task') continue;
    deferred.add(target.piece);
    for (const m of refList(set.args[4])) if (pieces.has(m)) deferred.add(m);
  }
  if (!deferred.size) return deferred;
  const needed = [...pieces.keys()].filter(key => !dropped.has(key) && !deferred.has(key));
  while (needed.length) {
    for (const t of targetsOf.get(needed.pop()!)!.values()) if (t && 'piece' in t && deferred.delete(t.piece)) needed.push(t.piece);
  }
  return deferred;
}

interface RestoredOutput {
  readonly inPlace: ReadonlyMap<number, Uint8Array>;
  readonly appended: readonly Uint8Array[];
  readonly entries: readonly RestoredForeignPiece[];
  readonly placed: ReadonlyMap<number, number>;
  readonly restoredPsets: ReadonlySet<number>;
}

export function returningTaskSets(pieces: readonly RestorablePiece[], accept: (component: AdoptedComponent) => boolean) {
  const accepted = new Set<number>(), pending = new Set<number>();
  const byKey = new Map(pieces.map(p => [p.key, p]));
  for (const piece of pieces) {
    if (!piece.targets.size || (piece.complete && piece.adopted)) continue;
    const rel = pieceLine(piece.bytes);
    if (rel?.type !== DEFINES || refList(rel.args[4]).length !== 1) continue;
    const owner = piece.targets.get(refList(rel.args[4])[0]);
    if (!owner || !('seed' in owner) || !owner.seed.startsWith('task:')) continue;
    const set = byKey.get(refOf(rel.args[5]));
    const value = set && pieceLine(set.bytes);
    if (!set || value?.type !== 'IFCPROPERTYSET' || PSET_OWNER_KIND_BY_NAME.get(stepText(value.args[2])) !== 'task') continue;
    const group = [piece, set];
    for (const member of refList(value.args[4])) {
      const prop = byKey.get(member);
      if (prop && pieceLine(prop.bytes)?.type === 'IFCPROPERTYSINGLEVALUE') group.push(prop);
    }
    const objects = new Map([[refList(rel.args[4])[0], owner.seed]]);
    if (accept(group.map(p => [p.key, { bytes: p.bytes, objects: p === piece ? objects : new Map() }]))) {
      for (const p of group) {
        accepted.add(p.key);
        if (!piece.complete) pending.add(p.key);
      }
    }
  }
  return { accepted, pending };
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, k) => byte === b[k]);

export function renderedRestorations(pieces: readonly RestorablePiece[], outOf: (seed: string) => number | undefined,
  nextId: () => number, source: SourceView, taken: (id: number) => boolean, accepted: ReadonlySet<number>): RestoredOutput {
  const placed = new Map<number, number>();
  for (const piece of pieces) placed.set(piece.key, piece.at !== undefined && !(piece.adopted && taken(piece.at)) ? piece.at : nextId());
  const inPlace = new Map<number, Uint8Array>(), appended: Uint8Array[] = [], entries: RestoredForeignPiece[] = [];
  for (const piece of pieces) {
    const id = placed.get(piece.key)!;
    const bytes = renumberedPiece(piece.bytes, id, ref => {
      const t = piece.targets.get(ref)!;
      const out = 'seed' in t ? outOf(t.seed) : 'piece' in t ? placed.get(t.piece) : t.source;
      if (out === undefined) throw new Error(`detached: #${ref} van #${piece.key} heeft geen plek in de uitvoer`);
      return out;
    });
    if (piece.at !== undefined && !piece.adopted) {
      if (sameBytes(source.chunkBytes(piece.at)!, bytes)) continue;
      inPlace.set(piece.at, bytes);
      entries.push({ kind: 'teruggezet', id, newBytes: bytes });
    } else {
      const entity = bytes.subarray(skipBlank(bytes, 0));
      appended.push(entity);
      entries.push({ kind: 'teruggezet', id, newBytes: entity });
    }
  }
  return { inPlace, appended, entries, placed, restoredPsets: new Set([...accepted].map(key => placed.get(key)!)) };
}

function pieceLine(bytes: Uint8Array): { type: string; args: string[] } | undefined {
  const text = new TextDecoder('latin1').decode(bytes.subarray(skipBlank(bytes, 0)));
  const m = /^#\d+\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;\s*$/.exec(text);
  return m ? { type: m[1], args: splitStepArgs(m[2]) } : undefined;
}

interface AdoptedWriterView {
  readonly lines: readonly OwnLine[];
  readonly byId: ReadonlyMap<number, OwnLine>;
  readonly idOf: (seed: string) => number | undefined;
}

export function adoptedReturn(component: AdoptedComponent, writer: AdoptedWriterView): ReadonlySet<number> | undefined {
  const pieces = new Map(component), drop = new Set<number>();
  const valueOf = (bytes: Uint8Array) => { const l = pieceLine(bytes); return l ? `${l.type}(${l.args.join(',')})` : ''; };
  const written = (id: number) => { const l = writer.byId.get(id); return l && !l.drop ? l : undefined; };
  const members = new Set<number>();
  for (const [, piece] of component) {
    const line = pieceLine(piece.bytes);
    if (!line) return undefined;
    if (line.type === 'IFCPROPERTYSET') for (const m of refList(line.args[4])) members.add(m);
    if (line.type !== DEFINES) continue;
    const set = pieces.get(refOf(line.args[5])), setLine = set && pieceLine(set.bytes);
    if (!set || !setLine || setLine.type !== 'IFCPROPERTYSET') return undefined;
    const name = setLine.args[2].trim();
    const membersInSet = refList(setLine.args[4]);
    const properties = membersInSet.flatMap(m => pieces.get(m) ?? []);
    const empty = properties.every(property => {
      const prop = pieceLine(property.bytes);
      return prop?.type === 'IFCPROPERTYSINGLEVALUE' && isEmptyOwnValue(stepText(name), stepText(prop.args[0]), prop.args);
    });
    const values = properties.map(p => valueOf(p.bytes)).sort().join('|');
    const owners = refList(line.args[4]).map(ref => { const seed = piece.objects.get(ref); return seed === undefined ? undefined : writer.idOf(seed); });
    if (owners.some(o => o === undefined)) return undefined;
    for (const owner of owners as number[]) {
      const found = writer.lines.filter(l => !l.drop && l.type === DEFINES && refList(l.args[4]).includes(owner)).flatMap(rel => {
        const pset = written(refOf(rel.args[5]));
        return pset && pset.type === 'IFCPROPERTYSET' && pset.args[2].trim() === name ? [{ rel, pset }] : [];
      });
      if (found.length === 0 && empty) continue;
      if (found.length !== 1) return undefined;
      const { rel, pset } = found[0], own = refList(pset.args[4]).flatMap(m => { const l = written(m); return l ? [l] : []; });
      if (refList(rel.args[4]).some(o => !owners.includes(o))) return undefined;
      if (refList(pset.args[4]).some(m => !written(m) && !membersInSet.includes(m))) return undefined;
      if (!(empty && own.length === 0) && own.map(l => `${l.type}(${l.args.join(',')})`).sort().join('|') !== values) return undefined;
      drop.add(rel.id);
      drop.add(pset.id);
      for (const l of own) drop.add(l.id);
    }
  }
  for (const [key, piece] of component) {
    const type = pieceLine(piece.bytes)?.type;
    if (type !== DEFINES && type !== 'IFCPROPERTYSET' && !members.has(key)) return undefined;
  }
  return drop;
}

interface WriterView {
  readonly lines: readonly OwnLine[];
  readonly idOf: (seed: string) => number | undefined;
  readonly scheduleSeed: string;
  readonly returnedSet: (set: number, owner: number) => void;
  readonly tasks: readonly { readonly id: string; readonly parentId: string | null }[];
}

export function withoutRestoredMembers(pieces: readonly RestorablePiece[], writer: WriterView, source: SourceView): void {
  const taken = new Map<string, number[]>(), banned = new Map<string, Set<number>>(), scheduled = new Set<string>();
  for (const piece of pieces) {
    const line = pieceLine(piece.bytes);
    const roles = line && (line.type === DEFINES ? relationRoles(DEFINES) : relArgs(line.type));
    if (!line || !roles) continue;
    const relating = piece.targets.get(refOf(line.args[roles.relating]));
    const members = refList(line.args[roles.related]).flatMap(ref => {
      const t = piece.targets.get(ref);
      return t && 'seed' in t ? [t.seed] : [];
    });
    if (!relating || members.length === 0) continue;
    if (line.type === DEFINES && 'source' in relating) {
      for (const seed of members) {
        const owner = writer.idOf(seed);
        if (owner !== undefined) writer.returnedSet(relating.source, owner);
      }
    }
    if ('seed' in relating) {
      const out = writer.idOf(relating.seed);
      if (out === undefined) continue;
      const key = `${line.type}|${out}`;
      taken.set(key, [...(taken.get(key) ?? []), ...members.flatMap(m => writer.idOf(m) ?? [])]);
      continue;
    }
    if (SINGLE_MEMBERSHIP.has(line.type)) {
      const set = banned.get(line.type) ?? new Set<number>();
      for (const m of members) { const out = writer.idOf(m); if (out !== undefined) set.add(out); }
      banned.set(line.type, set);
    }
    if ((line.type === NESTS || line.type === CONTROL) && 'source' in relating && source.type(relating.source) === 'IFCWORKSCHEDULE') {
      for (const m of members) if (m.startsWith('task:')) scheduled.add(m.slice('task:'.length));
    }
  }
  const outsideSchedule = new Set<number>();
  if (scheduled.size > 0) {
    const parent = new Map(writer.tasks.map(t => [t.id, t.parentId]));
    for (const t of writer.tasks) {
      for (let cur: string | null | undefined = t.id, guard = 0; cur && guard < 10000; cur = parent.get(cur), guard++) {
        if (!scheduled.has(cur)) continue;
        const out = writer.idOf(`task:${t.id}`);
        if (out !== undefined) outsideSchedule.add(out);
        break;
      }
    }
  }
  if (taken.size === 0 && banned.size === 0 && outsideSchedule.size === 0) return;
  const schedule = writer.idOf(writer.scheduleSeed);
  for (const line of writer.lines) {
    const roles = relArgs(line.type);
    if (!roles || line.drop) continue;
    const relating = refOf(line.args[roles.relating]);
    const before = refList(line.args[roles.related]);
    const pool = [...(taken.get(`${line.type}|${relating}`) ?? [])];
    const scheduleRel = relating === schedule && (line.type === NESTS || line.type === CONTROL);
    const after = before.filter(m => {
      const at = pool.indexOf(m);
      if (at >= 0) { pool.splice(at, 1); return false; }
      return !banned.get(line.type)?.has(m) && !(scheduleRel && outsideSchedule.has(m));
    });
    if (after.length === before.length) continue;
    if (after.length === 0) line.drop = true;
    else {
      const args = [...line.args];
      args[roles.related] = formatRefs(after);
      setArgs(line, args);
    }
  }
}

export function withReturnedSlots(objects: ReadonlyMap<string, DetachedObject> | undefined, byId: ReadonlyMap<number, OwnLine>,
  idOf: (seed: string) => number | undefined, carried: (id: number) => boolean): void {
  const apply = (line: OwnLine | undefined, piece: SourcePieceSlots) => {
    if (!line || line.drop) return;
    const table = slotTableOf(line.type, line.args);
    if (!table || table.naam !== piece.table || line.args.length !== table.slots.length) return;
    line.type = sourceEntity(table, piece, line.type);
    setArgs(line, sourceSlotArgs(table, piece, line.args, line.args, () => true, carried));
  };
  for (const [seed, object] of objects ?? []) {
    const id = object.slots && idOf(seed);
    if (!object.slots || id === undefined) continue;
    const line = byId.get(id);
    apply(line, object.slots);
    const owner = OWNED_BY_TABLE.get(object.slots.table);
    if (!line || !owner || !object.slots.owned) continue;
    const slot = slotTableNamed(object.slots.table)!.slots.findIndex(s => s.key === owner.slot);
    apply(byId.get(refOf(line.args[slot])), object.slots.owned);
  }
}

export function withReturnedMembers(relations: ReadonlyMap<string, DetachedRelation> | undefined, lines: readonly OutLine[],
  idOf: (seed: string) => number | undefined, carried: ReadonlySet<string>, nextId: () => number): readonly OutLine[] {
  if (!relations || relations.size === 0) return lines;
  const out = [...lines], dropped = new Set<number>(), before = new Map<number, OutLine[]>();
  const byRelating = new Map<string, number[]>(), byGuid = new Map<string, number>();
  lines.forEach((l, i) => {
    const roles = relationRoles(l.type);
    if (!roles) return;
    const key = `${l.type}|${refOf(l.args[roles.relating])}`, list = byRelating.get(key);
    if (list) list.push(i); else byRelating.set(key, [i]);
    byGuid.set(`${l.type}|${l.args[0]?.trim()}`, i);
  });
  const membersAt = (i: number, related: number) => refList(out[i].args[related]);
  const withMembers = (i: number, related: number, members: readonly number[]) => {
    const args = [...out[i].args];
    args[related] = formatRefs(members);
    out[i] = { id: out[i].id, type: out[i].type, args };
  };
  for (const [key, relation] of relations) {
    const roles = relationRoles(relation.type), table = slotTableNamed(relation.slots.table), relating = idOf(relation.relating);
    if (!roles || !table || relating === undefined) continue;
    const own = (byRelating.get(`${relation.type}|${relating}`) ?? []).filter(i => !dropped.has(i) && !carried.has(out[i].args[0]?.trim()));
    const found = byGuid.get(`${relation.type}|${key}`);
    const line = found !== undefined && !dropped.has(found) ? found : -1;
    const current = line >= 0 ? membersAt(line, roles.related) : [];
    const wanted = relation.members.flatMap(m => idOf(m) ?? []);
    const available = own.flatMap(i => membersAt(i, roles.related));
    const follows = relation.type === NESTS && line < 0;
    const inCurrent = new Set(current), inAvailable = new Set(available), inWanted = new Set(wanted);
    const take = follows ? available : wanted.filter(m => !inCurrent.has(m) && inAvailable.has(m));
    if (take.length === 0) continue;
    const pool = [...take];
    for (const i of own) {
      const members = membersAt(i, roles.related);
      const left = members.filter(m => { const at = pool.indexOf(m); if (at < 0) return true; pool.splice(at, 1); return false; });
      if (left.length === members.length) continue;
      if (left.length === 0) dropped.add(i);
      else withMembers(i, roles.related, left);
    }
    const joined = new Set([...current, ...take]);
    const members = follows ? take : [...wanted.filter(m => joined.has(m)), ...current.filter(m => !inWanted.has(m))];
    if (line >= 0) { withMembers(line, roles.related, members); continue; }
    const template = own.length > 0 && lines[own[0]].args.length === table.slots.length ? [...lines[own[0]].args]
      : table.slots.map(slot => relation.slots.slots.get(slot.key) ?? '$');
    template[roles.relating] = `#${relating}`;
    template[roles.related] = formatRefs(members);
    const at = own.length > 0 ? own[0] : out.length;
    before.set(at, [...(before.get(at) ?? []), { id: nextId(), type: sourceEntity(table, relation.slots, relation.type), args: sourceSlotArgs(table, relation.slots, template) }]);
  }
  return [...out.flatMap((l, i) => [...(before.get(i) ?? []), ...(dropped.has(i) ? [] : [l])]), ...(before.get(out.length) ?? [])];
}

export interface CarriedRelation extends DetachedRelation {
  readonly key: string;
}

interface DetachedAfterWrite {
  readonly previous: Detached | undefined;
  readonly adoptedSets?: ReadonlyMap<number, Uint8Array>;
  readonly pendingSets: ReadonlySet<number>;
  readonly restorable: readonly RestorablePiece[];
  readonly placed: ReadonlyMap<number, number>;
  readonly changes: readonly ForeignChange[];
  readonly objectOf: (stepId: number) => string | undefined;
  readonly gone: readonly (readonly [string, DetachedObject])[];
  readonly present: (seed: string) => boolean;
  readonly carried: readonly CarriedRelation[];
  readonly membersOf: (key: string, type: string) => readonly string[] | undefined;
}

export function detachedAfterWrite(input: DetachedAfterWrite): Detached | undefined {
  const pieces = new Map<number, DetachedPiece>();
  const restored = new Map<number, number>();
  for (const piece of input.restorable) {
    const at = input.placed.get(piece.key);
    if (piece.complete && at !== undefined && !input.pendingSets.has(piece.key)) restored.set(piece.key, at);
  }
  const known = new Set<number>();
  for (const [key, piece] of input.previous?.pieces ?? []) {
    const at = input.placed.get(key) ?? piece.at;
    known.add(key);
    if (at !== undefined) known.add(at);
    if (restored.has(key)) continue;
    const target = (ref: number) => piece.objects.has(ref) ? ref : restored.get(ref) ?? ref;
    const moved = restored.size > 0 && pieceRefs(piece.bytes).some(ref => ref !== target(ref));
    pieces.set(key, {
      bytes: moved ? renumberedPiece(piece.bytes, key, target) : piece.bytes, objects: piece.objects,
      ...(at !== undefined ? { at } : {}),
    });
  }
  for (const change of input.changes) {
    if (change.kind === 'teruggezet' || (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined) || known.has(change.id)) continue;
    const objects = new Map<number, string>();
    for (const ref of pieceRefs(change.oldBytes)) {
      const seed = input.objectOf(ref);
      if (seed !== undefined) objects.set(ref, seed);
    }
    pieces.set(change.id, {
      bytes: change.oldBytes, objects,
      ...(change.kind === 'gewijzigd' ? { at: change.id } : {}),
    });
  }
  for (const [id, bytes] of input.adoptedSets ?? []) {
    if (!known.has(id) && !pieces.has(id)) pieces.set(id, { bytes, objects: new Map(), at: id });
  }
  const objects = new Map<string, DetachedObject>();
  for (const [seed, object] of input.previous?.objects ?? []) if (!input.present(seed)) objects.set(seed, object);
  for (const [seed, object] of input.gone) if (!objects.has(seed) && (object.slots || object.links)) objects.set(seed, object);
  const relations = new Map<string, DetachedRelation>();
  const complete = (key: string, relation: DetachedRelation) => {
    const written = input.membersOf(key, relation.type);
    if (written === undefined) return false;
    const members = new Set(written);
    return relation.members.every(m => members.has(m));
  };
  for (const [key, relation] of input.previous?.relations ?? []) if (!complete(key, relation)) relations.set(key, relation);
  for (const { key, ...relation } of input.carried) if (!relations.has(key) && !complete(key, relation)) relations.set(key, relation);
  return pieces.size === 0 && objects.size === 0 && relations.size === 0 ? undefined : { pieces, objects, relations };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function isDetached(value: unknown, isSlots: (value: unknown) => boolean): value is Detached {
  if (!isRecord(value) || !(value.pieces instanceof Map) || !(value.objects instanceof Map) || !(value.relations instanceof Map)) return false;
  for (const [key, piece] of value.pieces) {
    if (!Number.isSafeInteger(key) || !isRecord(piece) || !(piece.bytes instanceof Uint8Array) || !(piece.objects instanceof Map)) return false;
    if (piece.at !== undefined && !Number.isSafeInteger(piece.at)) return false;
  }
  for (const [seed, object] of value.objects) {
    if (typeof seed !== 'string' || !isRecord(object)) return false;
    if (object.slots !== undefined && !isSlots(new Map([[1, object.slots]]))) return false;
    if (object.links !== undefined && !Array.isArray(object.links)) return false;
  }
  for (const [key, relation] of value.relations) {
    if (typeof key !== 'string' || !isRecord(relation) || typeof relation.type !== 'string' || typeof relation.relating !== 'string'
      || !Array.isArray(relation.members) || !relation.members.every(m => typeof m === 'string') || !isSlots(new Map([[1, relation.slots]]))) return false;
  }
  return true;
}
