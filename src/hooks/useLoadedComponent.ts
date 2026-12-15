import { useEffect, useState, type ComponentType } from 'react';

type Loaded<P> = { component: ComponentType<P> } | { error: unknown };

export function useLoadedComponent<P>(wanted: boolean, load: () => Promise<ComponentType<P>>): ComponentType<P> | null {
  const [loaded, setLoaded] = useState<Loaded<P> | null>(null);
  useEffect(() => {
    if (!wanted || loaded) return;
    let current = true;
    load().then(
      component => { if (current) setLoaded({ component }); },
      (error: unknown) => { if (current) setLoaded({ error }); },
    );
    return () => { current = false; };
  }, [wanted, loaded, load]);
  if (loaded && 'error' in loaded) throw loaded.error;
  return loaded?.component ?? null;
}
