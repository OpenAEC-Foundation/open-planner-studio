

export interface SourcePieceSlots {
  readonly entity: string;
  readonly table: string;
  readonly slots: ReadonlyMap<string, string>;
  readonly owned?: SourcePieceSlots;
}

export type SourceSlots = ReadonlyMap<number, SourcePieceSlots>;
