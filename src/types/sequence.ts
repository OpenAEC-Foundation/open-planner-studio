export type SequenceType =
  | 'FINISH_START'
  | 'FINISH_FINISH'
  | 'START_START'
  | 'START_FINISH';

export type LagUnit = 'WORKTIME' | 'ELAPSEDTIME';

export interface Sequence {
  id: string;
  predecessorId: string;
  successorId: string;
  type: SequenceType;
  lagDays: number;
  lagMinutes?: number;
  lagUnit?: LagUnit;
  p6StartAtPredecessorFinishBoundary?: boolean;
  lagPercent?: number;
}

export const SEQUENCE_TYPE_OPTIONS: { value: SequenceType; label: string }[] = [
  { value: 'FINISH_START', label: 'FS' },
  { value: 'START_START', label: 'SS' },
  { value: 'FINISH_FINISH', label: 'FF' },
  { value: 'START_FINISH', label: 'SF' },
];

export const SEQUENCE_TYPES: readonly SequenceType[] = ['FINISH_START', 'FINISH_FINISH', 'START_START', 'START_FINISH'];

export const SEQUENCE_TYPE_ABBREV: Record<SequenceType, 'FS' | 'FF' | 'SS' | 'SF'> = {
  FINISH_START: 'FS',
  FINISH_FINISH: 'FF',
  START_START: 'SS',
  START_FINISH: 'SF',
};

export function seqTypeFromAbbrev(abbr: string): SequenceType | undefined {
  const up = abbr.trim().toUpperCase();
  return SEQUENCE_TYPES.find((type) => SEQUENCE_TYPE_ABBREV[type] === up);
}
