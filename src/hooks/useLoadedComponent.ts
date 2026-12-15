import { useEffect, useState, type ComponentType } from 'react';
import { useAppStore } from '@/state/appStore';
import { errorText } from '@/utils/errors';
import { useLatestRef } from './useLatestRef';

export function useLoadedComponent<P>(
  wanted: boolean, load: () => Promise<ComponentType<P>>, onLoadFailed: () => void,
): ComponentType<P> | null {
  const [loaded, setLoaded] = useState<{ component: ComponentType<P> } | null>(null);
  const loadFailed = useLatestRef(onLoadFailed);
  useEffect(() => {
    if (!wanted || loaded) return;
    let current = true;
    load().then(
      component => { if (current) setLoaded({ component }); },
      (error: unknown) => {
        if (!current) return;
        useAppStore.getState().notify({
          severity: 'error', messageKey: 'notifications.dialogLoadFailed', detail: errorText(error), dedupeKey: 'dialog-load',
        });
        loadFailed.current();
      },
    );
    return () => { current = false; };
  }, [wanted, loaded, load, loadFailed]);
  return loaded?.component ?? null;
}
