import { useEffect, useRef } from 'react';
import { useAppStore } from '@/state/appStore';
import { runCommand } from '@/state/runCommand';
import { isTauri } from '@/utils/platform';

const AI_LAUNCH_EVENT = 'ops://ai-launch';

async function startWhenAnAssistantLaunchedTheApp(): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  if (!(await invoke<boolean>('take_ai_launch'))) return;
  if (!useAppStore.getState().ui.aiMode) await (await import('@/services/mcp/server')).applyAiModeLive(true);
  if (useAppStore.getState().ui.aiServerStatus.state !== 'live') await runCommand('ai.server', { on: true });
}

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

  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void startWhenAnAssistantLaunchedTheApp();
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen(AI_LAUNCH_EVENT, () => { void startWhenAnAssistantLaunchedTheApp(); }))
      .then((unlisten) => { if (gone) unlisten(); else stop = unlisten; });
    return () => { gone = true; stop?.(); };
  }, []);
}
