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
  const notify = useAppStore(s => s.notify);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copy = useCallback(async (text: string, key = 'copied'): Promise<void> => {
    if (!await writeToClipboard(text)) {
      notify({ severity: 'error', messageKey: 'notifications.copyFailed', dedupeKey: 'copy-failed' });
      return;
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(current => (current === key ? null : current)), resetMs);
  }, [notify, resetMs]);

  const resetCopied = useCallback(() => setCopiedKey(null), []);

  return { copiedKey, copy, resetCopied };
}
