import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { recoverySessionPaused, subscribeToRecoverySessionPause } from '@/services/recovery/recoveryStore';
import { useAppStore } from '@/state/appStore';
import { leaveBackstageGuarded } from '@/state/backstageLeaveGuard';
import { RECOVERY_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { NoticeStrip } from './NoticeStrip';

export function RecoverySessionStatus() {
  const { t } = useTranslation('common');
  const paused = useSyncExternalStore(subscribeToRecoverySessionPause, recoverySessionPaused);
  if (!paused) return null;
  const openHelp = () => leaveBackstageGuarded(() => {
    const store = useAppStore.getState();
    if (store.ui.presentationMode) store.setPresentationMode(false);
    store.openHelpArticle(RECOVERY_HELP_ARTICLE_ID);
  });
  return (
    <NoticeStrip
      icon="status.error"
      text={t('notifications.recoverySessionPaused')}
      actionLabel={t('notifications.readMore')}
      onAction={openHelp}
      role="alert"
      tone="error"
      stripProps={{ 'data-ops-recovery-session-paused': '' }}
    />
  );
}
