import { useEffect, useRef } from 'react';
import { isTauri } from '@/utils/platform';
import { appLog } from '@/services/debug/appLog';
import type { RecoveryState } from './useRecoveryRestore';

export function useAgentLink(recoveryResolved: boolean, recovery: RecoveryState | null): void {
  const started = useRef(false);

  useEffect(() => {
    if (!isTauri() || started.current || !recoveryResolved || recovery !== null) return;
    started.current = true;
    void import('@/services/agents/appLink').then(({ startDesktopAppLink }) => startDesktopAppLink())
      .catch((err: unknown) => appLog.emit('error', 'agent-link', 'de koppeling voor assistenten startte niet', err));
  }, [recoveryResolved, recovery]);
}
