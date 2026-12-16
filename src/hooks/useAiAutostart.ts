import { useEffect, useRef } from 'react';
import { useAppStore } from '@/state/appStore';

export function useAiAutostart(): void {
  const aiMode = useAppStore(s => s.ui.aiMode);
  const aiAutostart = useAppStore(s => s.ui.aiAutostart);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    if (!aiMode || !aiAutostart) return;
    started.current = true;
    void import('@/services/mcp/server').then(({ startMcpServer }) => startMcpServer());
  }, [aiMode, aiAutostart]);
}
