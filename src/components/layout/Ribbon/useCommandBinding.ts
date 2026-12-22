import { useAppStore } from '@/state/appStore';
import { isCommandEnabled, runner } from '@/state/runCommand';
import type { RibbonButtonBinding } from './ribbonTypes';

export function useCommandBinding(id: string): RibbonButtonBinding {
  const enabled = useAppStore(s => isCommandEnabled(id, s));
  return {
    onClick: runner(id),
    disabled: !enabled,
  };
}
