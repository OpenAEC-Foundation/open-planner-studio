import { useEffect, useRef } from 'react';
import { isTauri } from '@/utils/platform';
import { appLog } from '@/services/debug/appLog';
import { useAppStore } from '@/state/appStore';
import type { RecoveryState } from './useRecoveryRestore';

export function useCommandLineOffer(recoveryResolved: boolean, recovery: RecoveryState | null): void {
  const asked = useRef(false);

  useEffect(() => {
    if (!isTauri() || asked.current || !recoveryResolved || recovery !== null) return;
    asked.current = true;
    void import('@/services/commandLineOffer').then(({ offerCommandLine }) => offerCommandLine(useAppStore.getState().notify))
      .catch((err: unknown) => appLog.emit('error', 'command-line', 'de vraag om de opdrachtregel te installeren kwam er niet', err));
  }, [recoveryResolved, recovery]);
}
