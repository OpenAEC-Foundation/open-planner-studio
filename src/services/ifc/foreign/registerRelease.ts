import type { StepIndex } from './stepScanner';

const DEFINES = 'IFCRELDEFINESBYPROPERTIES';

export type SetRelease =
  | { readonly kind: 'losgelaten'; readonly leave: ReadonlyMap<number, readonly number[]>; readonly carried: boolean }
  | { readonly kind: 'niet-te-splitsen'; readonly relation: number };

export function releaseOfSet(index: StepIndex, set: number, owner: number, isP: (chunk: number) => boolean,
  relatedAfter: (relation: number) => readonly number[] | undefined): SetRelease {
  const leave = new Map<number, readonly number[]>();
  let carried = false;
  for (let k = index.inStart(set); k < index.inEnd(set); k++) {
    const from = index.inSource(k);
    if (from < 0 || isP(from)) continue;
    const related = relatedAfter(from);
    if (related === undefined) continue;
    if (index.type(from) !== DEFINES || index.inArg(k) !== 5) { carried = true; continue; }
    const others = related.filter(x => x !== owner);
    if (others.length === related.length) {
      if (others.length > 0) carried = true;
      continue;
    }
    const otherSets = index.refsAt(from, 5).some(x => x !== set);
    if (others.length > 0 && otherSets) return { kind: 'niet-te-splitsen', relation: from };
    if (others.length > 0) carried = true;
    leave.set(from, [others.length === 0 && otherSets ? set : owner]);
  }
  return { kind: 'losgelaten', leave, carried };
}
