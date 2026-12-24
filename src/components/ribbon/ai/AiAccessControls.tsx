import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runCommand } from '@/state/runCommand';
import { agentHost, onAgentSettingsChanged } from '@/services/agents/agentHost';
import { WHEN_APP_CLOSED, type AgentChoice, type WhenAppClosed } from '@/services/agents/agentChoice';

const WHEN_CLOSED_LABEL = {
  launch: 'ai.whenClosedLaunch',
  headless: 'ai.whenClosedHeadless',
  error: 'ai.whenClosedError',
} as const satisfies Record<WhenAppClosed, string>;

const fieldStyle: React.CSSProperties = {
  padding: '3px 6px',
  background: 'var(--theme-input-bg)',
  border: '1px solid var(--theme-control-border)',
  borderRadius: 'var(--radius-sm)',
  color: 'var(--theme-text)',
};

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
  const selected = await open({ directory: true, multiple: false, ...(current ? { defaultPath: current } : {}) });
  return typeof selected === 'string' && selected ? selected : null;
}

export function AiAccessControls() {
  const { t } = useTranslation('common');
  const choice = useAgentChoice();
  if (!choice) return null;
  const { settings, launcher } = choice;

  const folderRow = (kind: 'read' | 'write') => {
    const folder = kind === 'read' ? settings.readFolder : settings.writeFolder;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ minWidth: 70 }}>{t(kind === 'read' ? 'ai.readFolder' : 'ai.writeFolder')}</span>
        <span title={folder || t('ai.documents')} dir="ltr"
          style={{ ...fieldStyle, flex: 1, minWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {folder || t('ai.documents')}
        </span>
        <button type="button" className="ribbon-btn small" disabled={launcher}
          onClick={() => { void pickFolder(folder).then((path) => { if (path) void runCommand('ai.folder', { kind, path }); }); }}>
          <span className="ribbon-btn-label">{t('ai.chooseFolder')}</span>
        </button>
        {folder && (
          <button type="button" className="ribbon-btn small" disabled={launcher}
            onClick={() => { void runCommand('ai.folder', { kind, path: null }); }}>
            <span className="ribbon-btn-label">{t('ai.useDocuments')}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <legend style={{ fontWeight: 600, padding: 0, marginBottom: 4 }}>{t('ai.access')}</legend>
      {launcher && <span className="text-text-secondary">{t('ai.launcherDecides')}</span>}
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }} title={t('ai.allowHint')}>
        <input type="checkbox" checked={settings.allow} disabled={launcher}
          onChange={(event) => { void runCommand('ai.allow', { on: event.target.checked }); }} />
        {t('ai.allow')}
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ minWidth: 70 }}>{t('ai.whenClosed')}</span>
        <select value={settings.whenAppClosed} disabled={launcher} style={fieldStyle}
          onChange={(event) => { void runCommand('ai.whenAppClosed', { mode: event.target.value }); }}>
          {WHEN_APP_CLOSED.map((mode) => <option key={mode} value={mode}>{t(WHEN_CLOSED_LABEL[mode])}</option>)}
        </select>
      </label>
      {folderRow('read')}
      {folderRow('write')}
    </fieldset>
  );
}
