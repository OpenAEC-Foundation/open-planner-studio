import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/common/Dialog';
import { useDocumentCards } from '@/components/layout/DocumentChrome/useDocumentCards';
import { useAppStore } from '@/state/appStore';
import { hasChangedOnDisk } from '@/state/documentSaveState';
import { activeVariant, type VariantPromotion } from '@/state/planVariant';

export function VariantPromotionDialog({ promotion, close }: { promotion: VariantPromotion | null; close: () => void }) {
  const { t } = useTranslation('common');
  const cards = useDocumentCards();
  const sourceId = useAppStore(s => activeVariant(s)?.main.id);
  const externalChange = useAppStore(s => sourceId && hasChangedOnDisk(s, sourceId));
  const main = cards.find(card => card.id === sourceId);
  const variant = cards.find(card => card.isActive && card.id === promotion?.variantId);
  const [backup, setBackup] = useState<Awaited<ReturnType<VariantPromotion['backup']>>>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const cancel = () => { if (!busy) close(); };
  const makeBackup = async () => {
    if (!promotion || busy) return;
    setBusy(true);
    const result = await promotion.backup();
    setBusy(false);
    if (!result) setError(t('documents.backupStopped'));
    else setBackup(result);
  };
  const apply = () => {
    if (!backup || (backup.viaDownload && !checked)) return;
    if (backup.apply()) close();
    else setError(t('documents.variantStale'));
  };
  const blocked = !promotion || !main || main.id !== promotion.mainId || !variant || externalChange;
  const unavailable = externalChange && main
    ? t('documents.changedOnDisk', { name: main.fileName || main.title })
    : t('documents.variantUnavailable');
  return (
    <Dialog
      onCancel={cancel}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[440px] max-w-[90vw] max-h-[90vh] overflow-auto p-4 flex flex-col gap-3"
      panelProps={{ 'aria-labelledby': 'variant-promotion-title' }}
    >
      <h3 id="variant-promotion-title" className="!text-heading font-semibold">{t('documents.useVariant')}</h3>
      {blocked || error ? (
        <div className="alert alert--error" role="alert">{error || unavailable}</div>
      ) : (
        <>
          <p className="break-words">{t('documents.replacePlan', { main: main.title, variant: variant.title })}</p>
          {promotion.changed && <div className="alert alert--warning" role="alert">{t('documents.mainChanged')}</div>}
          {!backup ? <p>{busy ? t('documents.stillSaving') : t('documents.backupFirst')}</p>
            : backup.viaDownload ? (
              <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
                <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
                {t('documents.checkDownload', { file: backup.name })}
              </label>
            ) : <p className="break-words">{t('documents.backupDone', { file: backup.name })}</p>}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn btn--secondary" disabled={busy} onClick={cancel}>{t('cancel')}</button>
        {!blocked && !error && (backup
          ? <button className="btn btn--danger" disabled={backup.viaDownload && !checked} onClick={apply}>{t('documents.useVariant')}</button>
          : <button className="btn btn--primary" disabled={busy} onClick={() => void makeBackup()}>{t('documents.makeBackup')}</button>)}
      </div>
    </Dialog>
  );
}
