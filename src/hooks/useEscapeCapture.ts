import { useEscapeKey } from '@/hooks/useEscapeKey';

export function useEscapeCapture(onEscape: () => void): void {
  useEscapeKey((event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    onEscape();
  }, true, true);
}
