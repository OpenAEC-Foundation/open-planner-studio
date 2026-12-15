import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Sequence } from '@/types/sequence';
import { formatLagShort, parseLagInput, sameLagInput, type LagShownUnit } from '@/utils/lagFormat';
import { parseableHourSuffix } from '@/utils/durationFormat';

export function SequenceLagInput({ seq, shown, title, className, onCommit, onDraftChange }: {
  seq: Sequence;
  shown: LagShownUnit | undefined;
  title: string;
  className?: string;
  onCommit: (patch: Pick<Sequence, 'lagDays' | 'lagUnit' | 'lagPercent' | 'lagMinutes'>) => void;
  onDraftChange?: (patch: Pick<Sequence, 'lagDays' | 'lagUnit' | 'lagPercent' | 'lagMinutes'>) => void;
}) {
  const { t } = useTranslation('common');
  const hourSuffix = parseableHourSuffix(t('duration.suffixHour'));
  const shownText = formatLagShort(seq, hourSuffix, shown);
  const [val, setVal] = useState(shownText);
  useEffect(() => {
    setVal(shownText);
  }, [shownText]);
  const invalid = val !== '' && parseLagInput(val) === null;
  const commit = () => {
    if (sameLagInput(val, shownText)) { setVal(shownText); return; }
    const parsed = parseLagInput(val);
    if (parsed) {
      onCommit(parsed);
      setVal(formatLagShort(parsed, hourSuffix, shown));
    } else {
      setVal(shownText);
    }
  };
  return (
    <input
      value={val}
      title={title}
      aria-invalid={invalid || undefined}
      placeholder="0d"
      onChange={e => {
        const next = e.target.value;
        setVal(next);
        const parsed = sameLagInput(next, shownText)
          ? { lagDays: seq.lagDays, lagUnit: seq.lagUnit, lagPercent: seq.lagPercent, lagMinutes: seq.lagMinutes }
          : parseLagInput(next);
        if (parsed) onDraftChange?.(parsed);
      }}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      onClick={e => e.stopPropagation()}
      className={className ?? 'input !text-small !px-1 !py-0.5 w-14 text-right'}
      style={invalid ? { borderColor: 'var(--error)', boxShadow: '0 0 0 1px var(--error)' } : undefined}
    />
  );
}
