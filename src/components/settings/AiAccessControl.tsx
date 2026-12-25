import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { runCommand } from '@/state/runCommand';
import { agentHost, onAgentSettingsChanged } from '@/services/agents/agentHost';
import { WHEN_APP_CLOSED, isNetworkPath, type AgentChoice, type WhenAppClosed } from '@/services/agents/agentChoice';
import { Select } from '@/components/common/Select';
import { SettingToggle } from './settingControls';

const WHEN_CLOSED_LABEL = {
  launch: 'ai.whenClosedLaunch',
  headless: 'ai.whenClosedHeadless',
  error: 'ai.whenClosedError',
} as const satisfies Record<WhenAppClosed, string>;

function useAgentChoice(): AgentChoice | null {
  const [choice, setChoice] = useState<AgentChoice | null>(null);
  useEffect(() => {
    const host = agentHost();
    if (!host) return;
    let live = true;
    const load = () => { void host.choice().then((next) => { if (live) setChoice(next); }); };
    load();
    const stop = onAgentSettingsChanged(load);
    window.addEventListener('focus', load);
    return () => {
      live = false;
      stop();
      window.removeEventListener('focus', load);
    };
  }, []);
  return choice;
}

async function pickFolder(current: string): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({ directory: true, recursive: true, multiple: false, ...(current ? { defaultPath: current } : {}) });
  return typeof selected === 'string' && selected ? selected : null;
}

export function aiAccessSearchTexts(t: TFunction<'common'>): string[] {
  return [t('ai.allow'), t('ai.whenClosed'), t('ai.readFolder'), t('ai.writeFolder'), ...WHEN_APP_CLOSED.map((mode) => t(WHEN_CLOSED_LABEL[mode]))];
}

export function AiAccessControl() {
  const { t } = useTranslation('common');
  const choice = useAgentChoice();
  const [folderFailure, setFolderFailure] = useState<'ai.localFolderOnly' | 'notifications.saveFailed' | null>(null);
  if (!choice) return null;
  const { settings, launcher } = choice;

  const setFolder = async (kind: 'read' | 'write', path: string | null) => {
    if ((await runCommand('ai.folder', { kind, path })).ok) setFolderFailure(null);
    else setFolderFailure(path !== null && isNetworkPath(path) ? 'ai.localFolderOnly' : 'notifications.saveFailed');
  };

  const folderRow = (kind: 'read' | 'write') => {
    const folder = kind === 'read' ? settings.readFolder : settings.writeFolder;
    const label = t(kind === 'read' ? 'ai.readFolder' : 'ai.writeFolder');
    return (
      <div className="settings-inline-field">
        <span>{label}</span>
        <div>
          <span title={folder || t('ai.documents')} dir="ltr" style={{ overflowWrap: 'anywhere' }}>{folder || t('ai.documents')}</span>
          <div className="settings-button-row">
            <button type="button" className="settings-link" disabled={launcher}
              onClick={() => { void pickFolder(folder).then((path) => { if (path) void setFolder(kind, path); }); }}>
              {t('ai.chooseFolder')}
            </button>
            {folder && (
              <button type="button" className="settings-link" disabled={launcher} onClick={() => { void setFolder(kind, null); }}>
                {t('ai.useDocuments')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="settings-toggle-list">
      {launcher && <p className="settings-hint">{t('ai.launcherDecides')}</p>}
      <SettingToggle label={t('ai.allow')} hint={t('ai.allowHint')} checked={settings.allow} disabled={launcher}
        onChange={(on) => { void runCommand('ai.allow', { on }); }} />
      <label className="settings-inline-field">
        <span>{t('ai.whenClosed')}</span>
        <Select aria-label={t('ai.whenClosed')} value={settings.whenAppClosed} disabled={launcher}
          onChange={(mode) => { void runCommand('ai.whenAppClosed', { mode }); }}
          options={WHEN_APP_CLOSED.map((mode) => ({ value: mode, label: t(WHEN_CLOSED_LABEL[mode]) }))} />
      </label>
      {folderRow('read')}
      {folderRow('write')}
      {folderFailure && <p className="settings-hint" role="alert">{t(folderFailure)}</p>}
    </div>
  );
}
