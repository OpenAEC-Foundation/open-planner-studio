import type { ReactNode } from 'react';

export interface RibbonButtonLook {
  active?: boolean;
  disabled?: boolean;
  title?: string;
  icon?: ReactNode;
}
