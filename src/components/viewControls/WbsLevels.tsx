import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { taskDepths } from '@/utils/wbs';
import { wbsLevelColor } from '@/services/print/barColors';
import type { BarColorSelection } from '@/types/barColor';

function useWbsLevels() {
  const tasks = useAppStore(s => s.tasks);
  return useMemo(() => [...new Set(taskDepths(tasks).values())].sort((a, b) => a - b), [tasks]);
}

export function WbsLevelFilter({ value, onChange }: {
  value?: number;
  onChange: (value: number | undefined) => void;
}) {
  const { t } = useTranslation(['common', 'report']);
  const levels = useWbsLevels();
  return <label className="flex items-center gap-2">
    {t('common:view.filter.throughLevel')}
    <select value={value ?? ''} onChange={e => onChange(Number(e.target.value) || undefined)}
      className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 'auto' }}>
      <option value="">{t('report:tableReports.options.wbsLevelAll')}</option>
      {levels.map(level => <option key={level} value={level}>{level}</option>)}
      {value && !levels.includes(value) && <option value={value}>{value}</option>}
    </select>
  </label>;
}

export function WbsLevelColorsEditor({ selection, onChange }: {
  selection: BarColorSelection;
  onChange: (selection: BarColorSelection) => void;
}) {
  const { t } = useTranslation(['report', 'common']);
  const levels = useWbsLevels();
  return <div className="ribbon-choice-detail">
    {levels.map(level => {
      const label = t('report:legend.wbsLevel', { level });
      return <label key={level} className="ribbon-choice-row">
        <span>{label}</span>
        <input type="color" className="ribbon-color-swatch" aria-label={label} value={wbsLevelColor(level, selection)}
          onChange={event => onChange({ ...selection, levelColors: { ...selection.levelColors, [level]: event.target.value } })} />
      </label>;
    })}
    <button type="button" className="ribbon-check-item" onClick={() => onChange({ ...selection, levelColors: undefined })}>
      {t('common:view.columns.resetDefault')}
    </button>
  </div>;
}
