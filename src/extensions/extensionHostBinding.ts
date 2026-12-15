import type { AppStoreContext } from '@/state/appStore';
import type { ImportLabels } from '@/services/importTypes';
export interface ExtensionHostBinding {
  app: AppStoreContext;
  showNotification(
    extensionId: string,
    message: string,
    type: 'info' | 'warning' | 'error',
  ): void;
  importLabels?(): ImportLabels;
}
