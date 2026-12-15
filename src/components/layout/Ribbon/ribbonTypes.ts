import type { ReactNode } from 'react';
export interface RibbonButtonBinding {
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  icon?: ReactNode;
}
