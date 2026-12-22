import { useTranslation } from 'react-i18next';

interface ManualLinkFormProps {
  manualProjectId: string;
  manualTaskId: string;
  manualTaskName: string;
  manualAnchor: string;
  hourMode: boolean;
  sideChanged: boolean;
  manualAnchorTouched: boolean;
  onProjectIdChange: (value: string) => void;
  onTaskIdChange: (value: string) => void;
  onTaskNameChange: (value: string) => void;
  onAnchorChange: (value: string) => void;
}

export function ManualLinkForm({
  manualProjectId, manualTaskId, manualTaskName, manualAnchor,
  hourMode, sideChanged, manualAnchorTouched,
  onProjectIdChange, onTaskIdChange, onTaskNameChange, onAnchorChange,
}: ManualLinkFormProps) {
  const { t } = useTranslation('task');
  return (
    <>
              <p className="!text-small text-text-muted">{t('externalLinks.manualHint')}</p>
              <label className="flex flex-col gap-1">
                <span className="text-text-muted">{t('externalLinks.projectId')}</span>
                <input className="input" value={manualProjectId} onChange={(e) => onProjectIdChange(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-text-muted">{t('externalLinks.taskId')}</span>
                <input className="input" value={manualTaskId} onChange={(e) => onTaskIdChange(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-text-muted">{t('externalLinks.taskName')}</span>
                <input className="input" value={manualTaskName} onChange={(e) => onTaskNameChange(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-text-muted">{t('externalLinks.anchorDate')}</span>
                <input
                  className="input"
                  type={hourMode ? 'datetime-local' : 'date'}
                  value={manualAnchor}
                  // Native datevelden in sommige webviews publiceren hun afgeronde ISO-waarde via
                  // `input` en pas later (of niet) via `change`. Beide routes zijn idempotent en
                  // houden dezelfde gecontroleerde React-state bij.
                  onInput={(e) => onAnchorChange(e.currentTarget.value)}
                  onChange={(e) => onAnchorChange(e.currentTarget.value)}
                />
                {sideChanged && !manualAnchorTouched && (
                  <span className="!text-small" style={{ color: 'var(--warning, #d97706)' }}>
                    {t('externalLinks.chooseNewAnchorAfterSideChange')}
                  </span>
                )}
              </label>
    </>
  );
}
