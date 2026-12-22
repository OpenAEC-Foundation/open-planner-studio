import type { Sequence, SequenceType } from '@/types/sequence';
import { SEQUENCE_TYPES, SEQUENCE_TYPE_ABBREV } from '@/types/sequence';
import { invertRecord } from '@/utils/collections';
import { formatLagShort, parseLagInput } from '@/utils/lagFormat';

export const SEQ_TYPES: SequenceType[] = [...SEQUENCE_TYPES];

const SEQ_TYPE_ALIASES: Record<string, SequenceType> = invertRecord(SEQUENCE_TYPE_ABBREV);

const SEQ_TYPE_SHORT = Object.keys(SEQ_TYPE_ALIASES);

export function normalizeSeqType(v: unknown): SequenceType | null {
  if (typeof v !== 'string') return null;
  const up = v.trim().toUpperCase();
  if ((SEQ_TYPES as string[]).includes(up)) return up as SequenceType;
  return SEQ_TYPE_ALIASES[up] ?? null;
}

export function unknownTypeReason(raw: unknown): string {
  return `unknown relationship type '${String(raw)}'; allowed: ${SEQ_TYPES.join(' | ')} (or short ${SEQ_TYPE_SHORT.join('/')})`;
}

export const ANCESTOR_RELATION_REJECTION =
  'a relationship between a task and its own ancestor summary task (direct parent or higher) is not allowed (in either direction)';

export function selfRelationReason(taskId: string): string {
  return `a relationship cannot connect task '${taskId}' to itself`;
}

export function seqAbbrev(type: SequenceType): string {
  return SEQUENCE_TYPE_ABBREV[type];
}

export type LagFields = Pick<Sequence, 'lagDays' | 'lagUnit' | 'lagPercent' | 'lagMinutes'>;

export function lagLabel(seq: LagFields): string {
  return seq.lagPercent === 0 ? '' : formatLagShort(seq, 'h');
}

export function lagReport(seq: LagFields): string {
  return lagLabel(seq) || '0';
}

const DAY_WORD = /\s*(?:dag|dagen|day|days|wd)$/i;

const LAG_REASON =
  'give days in the day measure as a number (2, -1; a fraction such as 0.5 is allowed) or a string as the read ' +
  'tools show it: "+2d" (days), "+4h" (hours), "+50%" (of the predecessor duration), with `e` for elapsed ' +
  'time ("+2ed", "+4eh"); no lag = 0';

export function parseLag(raw: unknown): { ok: true; value: LagFields } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, value: { lagDays: 0 } };
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { ok: true, value: { lagDays: raw } }
      : { ok: false, reason: `\`lag\` must be a finite number; ${LAG_REASON}` };
  }
  if (typeof raw !== 'string') return { ok: false, reason: `\`lag\` cannot be ${typeof raw}; ${LAG_REASON}` };
  const text = raw.trim().replace(DAY_WORD, 'd');
  const parsed = text === '' ? null : parseLagInput(text);
  if (!parsed) return { ok: false, reason: `\`lag\` '${raw}' is not a valid lag; ${LAG_REASON}` };
  const { lagDays, lagUnit, lagPercent, lagMinutes } = parsed;
  return {
    ok: true,
    value: {
      lagDays,
      ...(lagUnit !== undefined ? { lagUnit } : {}),
      ...(lagPercent ? { lagPercent } : {}),
      ...(lagMinutes ? { lagMinutes } : {}),
    },
  };
}

export const LAG_FIELD_HINTS: Record<string, string> = {
  lagDays: 'use `lag` (number 2/-1 or string "+2d")',
  lagPercent: 'use `lag: "+50%"` — a percentage lag goes through the same `lag` field',
  lagUnit: 'use `lag` with `e` for elapsed time: "+2ed", "+4eh"',
  lagMinutes: 'use `lag` in hours: "+4h", "+1.5h"',
};

export const SEQ_TYPE_SCHEMA = {
  type: 'string',
  enum: [...SEQ_TYPES, ...SEQ_TYPE_SHORT],
};

export const LAG_SCHEMA = {
  type: ['number', 'string'],
  description:
    'Days (2, -1, "+2d"; a fraction such as 0.5 is kept; negative = lead), hours ("+4h"), "+50%" of the ' +
    'predecessor duration, or elapsed time ("+2ed", "+4eh"). As the read tools show it; 0 = none.',
};

export function relationView(seq: Sequence) {
  return {
    seqId: seq.id,
    predecessorId: seq.predecessorId,
    successorId: seq.successorId,
    type: seqAbbrev(seq.type),
    lag: lagReport(seq),
    ...(seq.p6StartAtPredecessorFinishBoundary !== undefined
      ? { p6StartAtPredecessorFinishBoundary: seq.p6StartAtPredecessorFinishBoundary }
      : {}),
  };
}

export const RELATION_READ_FIELDS = ['wbs', 'predWbs', 'succWbs', 'p6StartAtPredecessorFinishBoundary'];
