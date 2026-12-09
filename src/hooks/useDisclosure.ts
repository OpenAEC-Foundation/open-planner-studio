import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

export interface DisclosureActions {
  open: () => void;
  close: () => void;
  toggle: () => void;
  set: Dispatch<SetStateAction<boolean>>;
}

export function useDisclosure(initialOpen = false): [boolean, DisclosureActions] {
  const [open, setOpen] = useState(initialOpen);
  const openDisclosure = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen(value => !value), []);
  return [open, { open: openDisclosure, close, toggle, set: setOpen }];
}
