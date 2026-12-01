import { useCallback, useState, type RefObject } from 'react';
import { useWindowResizeScroll } from '@/hooks/useWindowResizeScroll';

export interface AnchorRect {
  left: number;
  top: number;
  width: number;
}

export function useAnchoredPopover<T extends HTMLElement>(
  anchorRef: RefObject<T | null>,
  active = true,
): [AnchorRect | null, () => void] {
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const sync = useCallback(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ left: rect.left, top: rect.top, width: rect.width });
  }, [anchorRef]);
  useWindowResizeScroll(sync, active);
  return [anchor, sync];
}
