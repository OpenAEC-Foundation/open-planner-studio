import type { ElementLink } from './elementLinkTypes';
import type { SourcePieceSlots } from './sourceSlotsTypes';

export type PieceTarget = { readonly seed: string } | { readonly piece: number } | { readonly source: number };

export interface DetachedPiece {
  readonly bytes: Uint8Array;
  readonly objects: ReadonlyMap<number, string>;
  readonly at?: number;
}

export interface DetachedObject {
  readonly slots?: SourcePieceSlots;
  readonly links?: readonly ElementLink[];
}

export interface DetachedRelation {
  readonly type: string;
  readonly relating: string;
  readonly members: readonly string[];
  readonly rows?: readonly (string | null)[];
  readonly slots: SourcePieceSlots;
}

export interface Detached {
  readonly pieces: ReadonlyMap<number, DetachedPiece>;
  readonly objects: ReadonlyMap<string, DetachedObject>;
  readonly relations: ReadonlyMap<string, DetachedRelation>;
}
