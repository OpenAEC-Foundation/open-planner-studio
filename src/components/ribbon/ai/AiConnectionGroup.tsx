import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import type { AiConnectionDetailsDialog } from '@/components/dialogs/AiConnectionDetailsDialog';
import { RibbonButton } from '@/components/layout/Ribbon/ribbonPrimitives';
import { isTauri } from '@/utils/platform';

export function AiConnectionGroup() {
  const { t } = useTranslation('common');
  const [showDetails, setShowDetails] = useState(false);
  const [Details, setDetails] = useState<typeof AiConnectionDetailsDialog | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('@/components/dialogs/AiConnectionDetailsDialog').then(({ AiConnectionDetailsDialog: loaded }) => {
      if (!cancelled) setDetails(() => loaded);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || isTauri()) return;
    void import('@/utils/devOpenLink').then(({ takeDevConnectionDetails }) => {
      if (takeDevConnectionDetails()) setShowDetails(true);
    });
  }, []);

  return (
    <>
      <span title={t('ai.connectHint')}>
        <RibbonButton
          icon={<Icon id="ai.connection-details" size={24} />}
          label={t('ai.connect')}
          onClick={() => setShowDetails(true)}
        />
      </span>
      {showDetails && Details && <Details onClose={() => setShowDetails(false)} />}
    </>
  );
}
