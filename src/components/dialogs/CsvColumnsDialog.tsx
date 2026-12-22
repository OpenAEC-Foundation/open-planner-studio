import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { useAppStore } from '@/state/appStore';
import type { CsvColumnQuestion } from '@/state/csvColumnQuestion';
import { answerCsvColumns } from '@/state/pendingQuestion';

export function CsvColumnsDialog() {
  const request = useAppStore(s => s.ui.pendingCsvColumns);
  return request && <ColumnPicker key={request.columns[0].id} {...request} />;
}

function ColumnPicker({ name, columns }: CsvColumnQuestion) {
  const { t } = useTranslation('common');
  const [selected, setSelected] = useState(() => new Set(columns.map(column => column.id)));
  const cancel = () => answerCsvColumns(null);
  const open = () => answerCsvColumns([...selected]);
  const all = selected.size === columns.length;

  return (
    <Dialog onCancel={cancel} onConfirm={open} focusedButtonOwnsEnter
      overlayClassName="bg-black/60 z-[90]"
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[560px] max-w-[94vw] max-h-[85vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-csv-columns': true }}>
      <DialogHeader title={t('csvColumns.title')} onClose={cancel} />
      <div className="px-4 py-3 text-small">
        <p className="font-semibold truncate" title={name}>{name}</p>
        <p className="mt-1 text-text-secondary">{t('csvColumns.hint')}</p>
      </div>
      <div className="min-h-0 overflow-auto mx-4 rounded-lg border border-border bg-surface-alt text-small">
        <label className="sticky top-0 grid grid-cols-[auto_2fr_3fr] items-center gap-3 px-3 py-2 bg-surface border-b border-border font-semibold">
          <input type="checkbox" className="accent-accent" aria-label={t('csvColumns.all')} checked={all}
            ref={el => { if (el) el.indeterminate = !all && selected.size > 0; }}
            onChange={() => setSelected(new Set(all ? [] : columns.map(c => c.id)))} />
          <span>{t('csvColumns.column')}</span>
          <span>{t('csvColumns.sample')}</span>
        </label>
        {columns.map(({ id, name, sample }) => (
          <label key={id} className="grid grid-cols-[auto_minmax(0,2fr)_minmax(0,3fr)] gap-3 items-center border-b border-border last:border-0 px-3 py-2.5 hover:bg-surface-hover cursor-pointer">
            <input type="checkbox" className="accent-accent" checked={selected.has(id)} aria-label={name}
              onChange={() => setSelected(current => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })} />
            <span className="font-medium break-words">{name}</span>
            <span className="text-text-secondary truncate tabular-nums" dir="auto" title={sample}>{sample || '—'}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center flex-wrap gap-2 px-4 py-3">
        <span className="text-small text-text-secondary me-auto" aria-live="polite">
          {t('csvColumns.selection', { selected: selected.size, total: columns.length })}
        </span>
        <button type="button" className="btn btn--sm btn--secondary" onClick={cancel}>{t('cancel')}</button>
        <button type="button" className="btn btn--sm btn--primary" onClick={open} data-ops-csv-open>{t('csvColumns.open')}</button>
      </div>
    </Dialog>
  );
}
