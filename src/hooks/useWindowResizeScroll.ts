import { useEffect } from 'react';
import { useLatestRef } from '@/hooks/useLatestRef';

export function useWindowResizeScroll(handler: (event: Event) => void, active = true): void {
  const handlerRef = useLatestRef(handler);
  useEffect(() => {
    if (!active) return;
    const onEvent = (event: Event) => handlerRef.current(event);
    window.addEventListener('resize', onEvent);
    window.addEventListener('scroll', onEvent, true);
    return () => {
      window.removeEventListener('resize', onEvent);
      window.removeEventListener('scroll', onEvent, true);
    };
  }, [active, handlerRef]);
}
