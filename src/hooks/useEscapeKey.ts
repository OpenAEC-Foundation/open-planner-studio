import { useEffect } from 'react';
import { useLatestRef } from '@/hooks/useLatestRef';

export function useEscapeKey(
  handler: (event: KeyboardEvent) => void,
  active = true,
  capture = false,
): void {
  const handlerRef = useLatestRef(handler);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      handlerRef.current(event);
    };
    document.addEventListener('keydown', onKey, capture);
    return () => document.removeEventListener('keydown', onKey, capture);
  }, [active, capture, handlerRef]);
}
