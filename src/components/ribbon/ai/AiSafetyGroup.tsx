import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppData } from '@/hooks/useCommand';
import { isTauri } from '@/utils/platform';
import { basename } from '@/utils/filePath';
import { loadAiAutoBackup } from '@/utils/settingsStore';
import { runCommand, runner } from '@/state/runCommand';
import { RibbonButton } from '@/components/layout/Ribbon/ribbonPrimitives';

type Feedback = { kind: 'ok' | 'err'; text: string } | null;

export function AiSafetyGroup() {
  const { t } = useTranslation('common');
  const paused = useAppData((s) => s.ui.aiPaused);
  const readOnly = useAppData((s) => s.ui.aiReadOnly);

  const [autoBackup, setAutoBackup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const tauri = isTauri();

  useEffect(() => { void loadAiAutoBackup().then(setAutoBackup); }, []);

  const onToggleAutoBackup = () => {
    const next = !autoBackup;
    setAutoBackup(next);
    void runCommand('ai.autoBackup', { on: next });
  };

  const flash = (fb: Feedback) => {
    setFeedback(fb);
    if (fb) setTimeout(() => setFeedback((cur) => (cur === fb ? null : cur)), 4000);
  };

  const onManualBackup = async () => {
    if (!tauri || busy) return;
    setBusy(true);
    const result = await runCommand('ai.backup');
    setBusy(false);
    if (result.ok) flash({ kind: 'ok', text: t('aiSafety.backupOk', { name: basename((result.data as { result: string }).result) }) });
    else flash({ kind: 'err', text: t('aiSafety.backupErr', { error: result.error }) });
  };

  const onOpenFolder = () => {
    if (!tauri) return;
    void runCommand('ai.openBackupFolder').then((result) => {
      if (!result.ok) flash({ kind: 'err', text: t('aiSafety.openErr', { error: result.error }) });
    });
  };

  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <span title={t('aiSafety.pauseHint')}>
          <RibbonButton
            icon={paused ? <Icon id="ai.resume" size={24} /> : <Icon id="ai.pause" size={24} />}
            label={paused ? t('aiSafety.resume') : t('aiSafety.pause')}
            active={paused}
            danger={paused}
            onClick={runner('ai.pause', { on: !paused })}
          />
        </span>
        <span title={t('aiSafety.readOnlyHint')}>
          <RibbonButton
            icon={readOnly ? <Icon id="ai.read-only-toggle" size={24} /> : <Icon id="ai.read-only-off" size={24} />}
            label={t('aiSafety.readOnly')}
            active={readOnly}
            onClick={runner('ai.readOnly', { on: !readOnly })}
          />
        </span>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <span title={t('aiSafety.autoBackupHint')}>
          <RibbonButton
            icon={<Icon id="backup.auto" size={24} />}
            label={autoBackup ? t('aiSafety.autoBackupOn') : t('aiSafety.autoBackupOff')}
            active={autoBackup}
            onClick={onToggleAutoBackup}
          />
        </span>
        <span title={!tauri ? t('ai.desktopOnly') : undefined}>
          <RibbonButton
            icon={<Icon id="backup.create" size={24} />}
            label={t('aiSafety.backupNow')}
            disabled={!tauri || busy}
            onClick={() => void onManualBackup()}
          />
        </span>
        <span title={!tauri ? t('ai.desktopOnly') : undefined}>
          <RibbonButton
            icon={<Icon id="backup.folder" size={24} />}
            label={t('aiSafety.openFolder')}
            disabled={!tauri}
            onClick={onOpenFolder}
          />
        </span>
      </div>

      {feedback && (
        <div
          className="!text-body"
          style={{
            display: 'flex', alignItems: 'center', gap: 4, maxWidth: 200,
            color: feedback.kind === 'ok' ? 'var(--success)' : 'var(--theme-critical-text)',
          }}
        >
          {feedback.kind === 'ok' ? <Icon id="status.success" size={13} /> : <Icon id="status.error" size={13} />}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
