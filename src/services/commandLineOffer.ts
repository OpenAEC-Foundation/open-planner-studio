import type { NotifyInput } from '@/state/slices/types';
import { isTauri } from '@/utils/platform';

const COMMAND = 'planner-cli';

interface Installed {
  folder: string;
  onPath: boolean;
}

type Notify = (notification: NotifyInput) => void;

async function invoke<T>(command: string): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(command);
}

export async function offerCommandLine(notify: Notify): Promise<void> {
  const path = await invoke<string | null>('command_line_offer');
  if (!path) return;
  notify({
    severity: 'info',
    sticky: true,
    messageKey: 'notifications.commandLineOffer',
    params: { command: COMMAND, path },
    action: { kind: 'installCommandLine', labelKey: 'notifications.actions.installCommandLine' },
  });
}

export async function commandLineMissing(): Promise<boolean> {
  return isTauri() && invoke<boolean>('command_line_missing');
}

export async function installCommandLine(notify: Notify): Promise<void> {
  try {
    const installed = await invoke<Installed | null>('command_line_install');
    if (!installed) return;
    notify(installed.onPath
      ? { severity: 'info', messageKey: 'notifications.commandLineInstalled', params: { command: COMMAND }, durationMs: 10_000 }
      : { severity: 'info', sticky: true, messageKey: 'notifications.commandLineInstalledOffPath', params: { command: COMMAND, folder: installed.folder } });
  } catch (error) {
    notify({ severity: 'error', messageKey: 'notifications.commandLineInstallFailed', params: { command: COMMAND }, detail: String(error) });
  }
}
