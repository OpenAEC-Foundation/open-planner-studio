import type { LagUnit, Sequence, SequenceType } from '@/types/sequence';
import { enumOf, NON_EMPTY_TEXT, objectOf, REAL, REFERENCE, type IfcxField, type IfcxValue, type SharedField } from '../fieldTable';
import { SEQUENCE_SOURCE_FIELDS, SEQUENCE_SOURCE_KEYS_CARRIED } from './sequenceSourceFields';
import { daysDuration, ISO_DURATION, minutesDuration, parsedDuration, shiftedDecimal } from '../isoValues';
import { fieldOf, renamed, type NodeLayout } from './placement';
import type { SequenceReadTarget, SequenceWriteSource, SharedLag } from './sequenceTargets';
export type { SequenceReadTarget, SequenceWriteSource } from './sequenceTargets';

type SequenceField = IfcxField<SequenceWriteSource, SequenceReadTarget>;

export const LAG_AMOUNT_UNITS = ['DAYS', 'MINUTES', 'PERCENT'] as const;
type LagAmountUnit = typeof LAG_AMOUNT_UNITS[number];

interface PreciseLag {
  readonly amount: number;
  readonly unit: LagAmountUnit;
}

const SEQUENCE_TYPE = enumOf(['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH']);
const LAG_UNIT = enumOf(['WORKTIME', 'ELAPSEDTIME']);
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

const LAG: IfcxValue = objectOf({ amount: { value: REAL }, unit: { value: enumOf(LAG_AMOUNT_UNITS) } });

function isoLag(amount: number, designator: 'D' | 'M'): string | undefined {
  const magnitude = String(Math.abs(amount));
  if (!PLAIN_NUMBER.test(magnitude)) return undefined;
  return `${amount < 0 ? '-' : ''}${designator === 'D' ? 'P' : 'PT'}${magnitude}${designator}`;
}

const finite = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

function preciseLagOf(sequence: Sequence): PreciseLag | undefined {
  if (finite(sequence.lagPercent)) return { amount: sequence.lagPercent, unit: 'PERCENT' };
  if (finite(sequence.lagMinutes)) return { amount: sequence.lagMinutes, unit: 'MINUTES' };
  return finite(sequence.lagDays) && sequence.lagDays !== 0 ? { amount: sequence.lagDays, unit: 'DAYS' } : undefined;
}

export function sharedLagOf(sequence: Sequence): SharedLag {
  const lag = preciseLagOf(sequence);
  if (lag?.unit === 'PERCENT') return { timeLagRatio: lag.amount / 100 };
  const timeLag = isoLag(lag?.amount ?? 0, lag?.unit === 'MINUTES' ? 'M' : 'D');
  return timeLag ? { timeLag } : {};
}

function applyPreciseLag(sequence: Sequence, lag: PreciseLag | undefined): void {
  sequence.lagDays = lag?.unit === 'DAYS' ? lag.amount : 0;
  if (lag?.unit === 'MINUTES') sequence.lagMinutes = lag.amount;
  if (lag?.unit === 'PERCENT') sequence.lagPercent = lag.amount;
}

export function withCarriedLag(sequence: Sequence): Sequence {
  const { lagDays: _days, lagMinutes: _minutes, lagPercent: _percent, ...rest } = sequence;
  const carried = { ...rest, lagDays: 0 };
  applyPreciseLag(carried, preciseLagOf(sequence));
  return carried;
}

export const SEQUENCE_SHARED_FIELDS: readonly SharedField<SequenceWriteSource>[] = [
  { key: 'relatingProcess', value: REFERENCE, write: s => s.predecessorPath },
  { key: 'relatedProcess', value: REFERENCE, write: s => s.successorPath },
  { key: 'sequenceType', value: SEQUENCE_TYPE, write: s => s.sequence.type },
  { key: 'timeLag', value: ISO_DURATION, optional: true, write: s => s.shared.timeLag },
  { key: 'timeLagRatio', value: REAL, optional: true, write: s => s.shared.timeLagRatio },
  { key: 'lagDurationType', value: LAG_UNIT, optional: true, write: s => s.sequence.lagUnit },
];

export const SEQUENCE_FIELDS: readonly SequenceField[] = [
  {
    key: 'id', value: NON_EMPTY_TEXT, optional: true,
    write: s => (s.sequence.id !== s.path ? s.sequence.id : undefined),
    read: (v, t) => { t.sequence.id = (v as string | undefined) ?? t.path; },
  },
  {
    key: 'predecessor', value: REFERENCE,
    write: s => s.predecessorPath,
    read: (v, t) => { t.predecessorPath = v as string; },
  },
  {
    key: 'successor', value: REFERENCE,
    write: s => s.successorPath,
    read: (v, t) => { t.successorPath = v as string; },
  },
  {
    key: 'type', value: SEQUENCE_TYPE,
    write: s => s.sequence.type,
    read: (v, t) => { t.sequence.type = v as SequenceType; },
  },
  {
    key: 'lagUnit', value: LAG_UNIT, optional: true,
    write: s => s.sequence.lagUnit,
    read: (v, t) => { if (v !== undefined) t.sequence.lagUnit = v as LagUnit; },
  },
  {
    key: 'lag', value: LAG, optional: true,
    write: s => preciseLagOf(s.sequence),
    read: (v, t) => applyPreciseLag(t.sequence, v as PreciseLag | undefined),
  },
  ...SEQUENCE_SOURCE_FIELDS,
];

const ratioOf = (percent: number) => {
  const ratio = shiftedDecimal(percent, -2);
  return ratio !== undefined && shiftedDecimal(ratio, 2) === percent ? ratio : undefined;
};

function sharedLag(sequence: Sequence): SharedLag & { readonly precise?: PreciseLag } {
  const lag = preciseLagOf(sequence);
  if (lag === undefined) return {};
  if (lag.unit === 'DAYS') return { timeLag: daysDuration(lag.amount) };
  if (lag.unit === 'MINUTES') return { timeLag: minutesDuration(lag.amount) };
  const timeLagRatio = ratioOf(lag.amount);
  return timeLagRatio === undefined ? { precise: lag } : { timeLagRatio };
}

const own = (key: string) => fieldOf(SEQUENCE_FIELDS, key);

export const SEQUENCE_LAYOUT: NodeLayout<SequenceWriteSource, SequenceReadTarget> = {
  shared: [
    renamed(own('predecessor'), 'relatingProcess'),
    renamed(own('successor'), 'relatedProcess'),
    renamed(own('type'), 'sequenceType'),
    {
      key: 'timeLag', value: ISO_DURATION, optional: true,
      write: s => sharedLag(s.sequence).timeLag,
      read: (v, t) => {
        if (v === undefined) return;
        const { amount, unit } = parsedDuration(v as string);
        applyPreciseLag(t.sequence, { amount, unit: unit === 'days' ? 'DAYS' : 'MINUTES' });
      },
    },
    {
      key: 'timeLagRatio', value: REAL, optional: true,
      write: s => sharedLag(s.sequence).timeLagRatio,
      read: (v, t) => {
        const percent = v === undefined ? undefined : shiftedDecimal(v as number, 2);
        if (percent !== undefined) applyPreciseLag(t.sequence, { amount: percent, unit: 'PERCENT' });
      },
    },
    renamed(own('lagUnit'), 'lagDurationType'),
  ],
  own: [
    own('id'),
    {
      key: 'lag', value: LAG, optional: true,
      write: s => sharedLag(s.sequence).precise,
      read: (v, t) => { if (v !== undefined) applyPreciseLag(t.sequence, v as PreciseLag); },
    },
    ...SEQUENCE_SOURCE_FIELDS,
  ],
};

export const SEQUENCE_KEYS_CARRIED: readonly (keyof Sequence)[] = [
  'id', 'predecessorId', 'successorId', 'type', 'lagDays', 'lagMinutes', 'lagUnit', 'lagPercent', ...SEQUENCE_SOURCE_KEYS_CARRIED,
];

export function emptySequence(): Sequence {
  return { id: '', predecessorId: '', successorId: '', type: 'FINISH_START', lagDays: 0 };
}
