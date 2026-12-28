import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { recoveryPauseReason, subscribeToRecoveryPause } from '@/services/recovery/recoveryStore';
import { useAppStore } from '@/state/appStore';
import { leaveBackstageGuarded } from '@/state/backstageLeaveGuard';
import { RECOVERY_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { NoticeStrip } from './NoticeStrip';

export function RecoverySessionStatus() {
  const { t } = useTranslation('common');
  const reason = useSyncExternalStore(subscribeToRecoveryPause, recoveryPauseReason);
  if (!reason) return null;
  const openHelp = () => leaveBackstageGuarded(() => {
    const store = useAppStore.getState();
    if (store.ui.presentationMode) store.setPresentationMode(false);
    store.openHelpArticle(RECOVERY_HELP_ARTICLE_ID);
  });
  return (
    <NoticeStrip
      icon="status.error"
      text={reason === 'session' ? t('notifications.recoverySessionPaused')
        : reason === 'read' ? t('notifications.recoveryReadPaused') : t('notifications.recoveryHoldBlocked')}
      actionLabel={t('notifications.readMore')}
      onAction={openHelp}
      role="alert"
      tone="error"
      stripProps={{ 'data-ops-recovery-session-paused': '' }}
    />
  );
}
