import type { StepIndex } from './stepScanner';
import { psetOwners } from './mergeValidation';

const EMPTY_TEXT = /^IFC[A-Z]+\s*\(\s*'\s*(?:\[\s*\]|\{\s*\})?\s*'\s*\)$/;
const SHORT_LINE = 160;

export function isEmptyOwnValue(token: string | undefined): boolean {
  const t = (token ?? '').trim();
  return t === '$' || EMPTY_TEXT.test(t);
}

export function holdsOnlyEmptyValues(index: StepIndex, pset: number, member: (prop: number) => boolean): boolean {
  const props = index.refsAt(pset, 4).filter(p => p >= 0 && member(p));
  return props.length > 0 && props.every(p => index.type(p) === 'IFCPROPERTYSINGLEVALUE' && isEmptyOwnValue(index.argTokens(p)?.[2]));
}

export interface EmptyOwnPset {
  readonly pset: number;
  readonly rel: number;
  readonly owners: readonly number[];
  readonly props: readonly number[];
  readonly onlyEmpty: boolean;
}

export function emptyOwnPsets(index: StepIndex, classes: Uint8Array): EmptyOwnPset[] {
  const byPset = new Map<number, number[]>();
  for (let i = 0; i < index.count; i++) {
    if (classes[i] !== 1 || index.type(i) !== 'IFCPROPERTYSINGLEVALUE' || index.end(i) - index.entityStart(i) > SHORT_LINE) continue;
    if (!isEmptyOwnValue(index.argTokens(i)?.[2])) continue;
    for (let k = index.inStart(i); k < index.inEnd(i); k++) {
      const pset = index.inSource(k);
      if (pset < 0 || index.inArg(k) !== 4 || classes[pset] !== 1 || index.type(pset) !== 'IFCPROPERTYSET') continue;
      const props = byPset.get(pset);
      if (props) props.push(i);
      else byPset.set(pset, [i]);
    }
  }
  return [...byPset].map(([pset, props]) => {
    let rel = -1, rels = 0;
    for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
      const from = index.inSource(k);
      if (from >= 0 && index.inArg(k) === 5 && index.type(from) === 'IFCRELDEFINESBYPROPERTIES') { rel = from; rels++; }
    }
    const empty = new Set(props);
    const onlyEmpty = index.refsAt(pset, 4).every(p => p < 0 || classes[p] !== 1 || empty.has(p));
    return { pset, rel: rels === 1 && classes[rel] === 1 ? rel : -1, owners: psetOwners(index, pset).filter(o => o >= 0), props, onlyEmpty };
  });
}
