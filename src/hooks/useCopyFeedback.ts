import { useCallback, useState } from 'react';
import { useAppStore } from '@/state/appStore';

function copyViaTextarea(text: string): boolean {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { }
  document.body.removeChild(ta);
  focused?.focus();
  return copied;
}

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyViaTextarea(text);
  }
}

export function useCopyFeedback(resetMs: number) {
  const [outcome, setOutcome] = useState<{ key: string; copied: boolean } | null>(null);

  const copy = useCallback(async (text: string, key = 'copied'): Promise<boolean> => {
    const next = { key, copied: await writeToClipboard(text) };
    setOutcome(next);
    if (next.copied) setTimeout(() => setOutcome(current => (current === next ? null : current)), resetMs);
    return next.copied;
  }, [resetMs]);

  const resetCopied = useCallback(() => setOutcome(null), []);

  return {
    copiedKey: outcome?.copied ? outcome.key : null,
    failedKey: outcome && !outcome.copied ? outcome.key : null,
    copy,
    resetCopied,
  };
}

export function useCopyWithNotice(resetMs: number) {
  const notify = useAppStore(s => s.notify);
  const { copiedKey, copy: copyText } = useCopyFeedback(resetMs);

  const copy = useCallback(async (text: string, key?: string): Promise<void> => {
    if (await copyText(text, key)) return;
    notify({ severity: 'error', messageKey: 'notifications.copyFailed', dedupeKey: 'copy-failed' });
  }, [copyText, notify]);

  return { copiedKey, copy };
}
