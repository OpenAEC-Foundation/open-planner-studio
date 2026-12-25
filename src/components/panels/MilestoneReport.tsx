import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { useTaskIdDateText } from '@/hooks/displayDate';
import { computeMilestoneRows, MILESTONE_STATUS_COLOR, type MilestoneRow } from '@/services/print/tableReportPdf';

export function useMilestoneRows(): MilestoneRow[] {
  const tasks = useAppStore(s => s.tasks);
  const cpmResult = useAppStore(s => s.cpmResult);
  return useMemo(() => computeMilestoneRows(tasks, cpmResult), [tasks, cpmResult]);
}

export function MilestoneReport() {
  const { t } = useTranslation('report');
  const rows = useMilestoneRows();
  const taskDate = useTaskIdDateText();

  return (
    <table className="w-full text-small leading-4" style={{ borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ borderBottom: '2px solid var(--theme-border)' }}>
          {(['wbs', 'name', 'kind', 'date', 'guardDate', 'float', 'mandatory', 'status'] as const).map(h => (
            <th key={h} className="text-left px-2 py-1.5 font-semibold" style={{ color: 'var(--theme-text-muted)' }}>
              {t(`milestoneReport.${h}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr><td colSpan={8} className="px-2 py-3" style={{ color: 'var(--theme-text-dim)' }}>{t('milestoneReport.empty')}</td></tr>
        )}
        {rows.map(r => (
          <tr key={r.id} style={{ borderBottom: '1px solid var(--theme-border-light)' }}>
            <td className="px-2 py-1.5">{r.wbs}</td>
            <td className="px-2 py-1.5">{r.mandatory ? '◆ ' : ''}{r.name}</td>
            <td className="px-2 py-1.5">{t(`milestoneReport.kind_${r.kind}`)}</td>
            <td className="px-2 py-1.5">{taskDate(r.id, r.date, 'start')}</td>
            <td className="px-2 py-1.5">{taskDate(r.id, r.guardDate, r.guardSide, { milestoneOwn: false }) || '—'}</td>
            <td className="px-2 py-1.5 text-right" style={r.float !== undefined && r.float < 0 ? { color: '#DC2626', fontWeight: 600 } : undefined}>
              {r.float === undefined ? '—' : r.float}
            </td>
            <td className="px-2 py-1.5">{r.mandatory ? t('milestoneReport.yes') : ''}</td>
            <td className="px-2 py-1.5">
              <span style={{ color: MILESTONE_STATUS_COLOR[r.status], fontWeight: 600 }}>
                {t(`milestoneReport.status_${r.status}`)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
