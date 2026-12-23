import type { CommandCall } from '@/commands/command';
import { useAppStore, type AppState } from '@/state/appStore';
import { isCommandActive, isCommandEnabled, run } from '@/state/runCommand';

type AppData<T> = T extends (...args: never[]) => unknown ? never : T extends { setUI: unknown } ? never : T;

export function useAppData<T>(selector: (s: AppState) => AppData<T>): T {
  return useAppStore(selector) as T;
}

export function readAppData<T>(selector: (s: AppState) => AppData<T>): T {
  return selector(useAppStore.getState()) as T;
}

export function subscribeExternalProjectRefresh(listener: (documentId: string, projectId: string) => void): () => void {
  return useAppStore.getState().subscribeExternalProjectRefresh(listener);
}

export interface CommandBinding {
  onClick: () => void;
  disabled: boolean;
  active: boolean;
}

export function useCommand(call: CommandCall): CommandBinding {
  const disabled = useAppStore((s) => !isCommandEnabled(call.id, s, call.params));
  const active = useAppStore((s) => isCommandActive(call.id, s, call.params));
  return { onClick: () => run(call), disabled, active };
}
