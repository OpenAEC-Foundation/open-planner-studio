import { agentChoiceOf, type ReadText } from './agentChoice';
import type { AgentHost } from './agentHost';

type RustText = { state: 'text'; text: string } | { state: 'missing' } | { state: 'unreadable' };

interface RustAgentFiles {
  own: RustText;
  launcher: RustText;
  launcherProgramExists: boolean;
  launcherWrittenLately: boolean;
}

const readText = (file: RustText): ReadText => (file.state === 'text' ? file.text : file.state);

export const tauriAgentHost: AgentHost = {
  async choice() {
    const { invoke } = await import('@tauri-apps/api/core');
    const files = await invoke<RustAgentFiles>('agent_settings_files');
    return agentChoiceOf({
      own: readText(files.own),
      launcher: readText(files.launcher),
      launcherProgramExists: () => files.launcherProgramExists,
      launcherWrittenLately: files.launcherWrittenLately,
    });
  },
  async documents() {
    const { documentDir, homeDir, join } = await import('@tauri-apps/api/path');
    return documentDir().catch(async () => join(await homeDir(), 'Documents'));
  },
  async save(settings) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('agent_settings_save', { text: `${JSON.stringify(settings, null, 2)}\n` });
  },
};
