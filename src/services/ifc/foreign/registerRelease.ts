import type { StepIndex } from './stepScanner';

const DEFINES = 'IFCRELDEFINESBYPROPERTIES';

export interface SetsRelease {
  readonly leave: ReadonlyMap<number, readonly number[]>;
  readonly carried: ReadonlySet<number>;
  readonly unsplittable: ReadonlyMap<number, number>;
}

export function releaseOfSets(index: StepIndex, released: ReadonlyMap<number, number>, isP: (chunk: number) => boolean,
  relatedAfter: (relation: number) => readonly number[] | undefined): SetsRelease {
  const carried = new Set<number>(), unsplittable = new Map<number, number>(), leave = new Map<number, readonly number[]>();
  const intents = new Map<number, Map<number, number>>();
  for (const [set, owner] of released) {
    for (let k = index.inStart(set); k < index.inEnd(set); k++) {
      const from = index.inSource(k);
      if (from < 0 || isP(from)) continue;
      const related = relatedAfter(from);
      if (related === undefined) continue;
      if (index.type(from) !== DEFINES || index.inArg(k) !== 5) { carried.add(set); continue; }
      if (!related.includes(owner)) {
        if (related.length > 0) carried.add(set);
        continue;
      }
      let sets = intents.get(from);
      if (!sets) intents.set(from, sets = new Map());
      sets.set(set, owner);
    }
  }
  for (const [relation, sets] of intents) {
    const related = relatedAfter(relation)!;
    const owners = new Set(sets.values()), owner = [...owners][0];
    if (owners.size === 1 && index.refsAt(relation, 5).every(s => sets.has(s))) {
      leave.set(relation, [owner]);
      if (related.some(x => x !== owner)) for (const s of sets.keys()) carried.add(s);
    } else if (owners.size === 1 && related.every(x => x === owner)) {
      leave.set(relation, [...sets.keys()]);
    } else {
      for (const s of sets.keys()) unsplittable.set(s, relation);
    }
  }
  return { leave, carried, unsplittable };
}
