import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAppData } from '@/hooks/useCommand';
import { run, runCommand, runner } from '@/state/runCommand';
import { nameWithProjectCode } from '@/utils/projectCodeName';
import { documentProjectCode } from '@/utils/documentProjectCode';
import { useTranslation } from 'react-i18next';
import { appLog } from '@/services/debug/appLog';
import { isTauri } from '@/utils/platform';
import { Icon } from '@/components/icons';
import { AppLogo } from '@/components/common/AppLogo';
import { isMacPlatform } from '@/hooks/keyboard/shortcutFormat';
import { SwitcherPill } from '@/components/layout/DocumentChrome/SwitcherPill';
import { canRedo, canUndo } from '@/state/sessionHistory';
import { isGlobalShortcutFrozen } from '@/hooks/keyboard/shortcutRegistry';
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog';
import { saveTargetRef, supportsHandles } from '@/services/fileAccess';
import { isFeatureEnabled } from '@/utils/featureFlags';
import { FEEDBACK_AVAILABLE } from '@/utils/buildFlags';

const FEEDBACK_LABEL_KEYS = ['feedback.rotateFeedback', 'feedback.rotateBug', 'feedback.rotateFeature'] as const;
const FEEDBACK_ROTATE_MS = 10 * 60 * 1000;

export function TitleBar() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const project = useAppData(s => s.project);
  const activeCode = useAppData(s => documentProjectCode(s.project, s.xerImportMetadata));
  const undoAvailable = useAppData(canUndo);
  const redoAvailable = useAppData(canRedo);
  const questionPending = useAppData(s => isGlobalShortcutFrozen(s.ui));
  const isDirty = useAppData(s => s.isDirty);
  const filePath = useAppData(s => s.filePath);
  const fileHandle = useAppData(s => s.fileHandle);
  const siteFileId = useAppData(s => s.siteFileId);
  const autoSaveToFile = useAppData(s => s.autoSaveToFile);
  const autoSaveStart = useAppData(s => s.autoSaveStart);
  const [offerAutoSave, setOfferAutoSave] = useState(false);
  const documentChromeStyle = useAppData(s => s.ui.documentChromeStyle);
  const demoAnimation = useAppData(s => isFeatureEnabled(s.ui.featureFlags, 'demo-topbar-animation'));

  const showWindowControls = isTauri() && !isMacPlatform();
  const [maximized, setMaximized] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const apply = () => {
      const reserve = Math.max(
        leftRef.current?.getBoundingClientRect().width ?? 0,
        rightRef.current?.getBoundingClientRect().width ?? 0,
      );
      root.style.setProperty('--title-bar-side-reserve', `${Math.ceil(reserve)}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    if (leftRef.current) observer.observe(leftRef.current);
    if (rightRef.current) observer.observe(rightRef.current);
    return () => observer.disconnect();
  }, []);

  const [feedbackLabelIdx, setFeedbackLabelIdx] = useState(0);
  useEffect(() => {
    const id = setInterval(
      () => setFeedbackLabelIdx(i => (i + 1) % FEEDBACK_LABEL_KEYS.length),
      FEEDBACK_ROTATE_MS,
    );
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!showWindowControls) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (disposed) return;
      const appWindow = getCurrentWindow();
      const logFailure = (error: unknown) => appLog.emit('warn', 'window', error);
      let checking = false;
      let resized = false;
      const updateMaximized = async () => {
        if (disposed) return;
        resized = true;
        if (checking) return;
        checking = true;
        let latest: boolean | undefined;
        let retried = false;
        while (resized && !disposed) {
          resized = false;
          const value = await appWindow.isMaximized().catch(logFailure);
          if (value !== undefined) latest = value;
          else if (!resized && !retried) {
            retried = true;
            resized = true;
          }
        }
        checking = false;
        if (!disposed && latest !== undefined) setMaximized(latest);
      };
      const stop = await appWindow.onResized(() => { void updateMaximized(); }).catch(logFailure);
      if (disposed) stop?.();
      else {
        unlisten = stop ?? undefined;
        void updateMaximized();
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [showWindowControls]);

  const autoSaveTarget = useMemo(
    () => saveTargetRef({ filePath, fileHandle, siteFileId }),
    [fileHandle, filePath, siteFileId],
  );
  const autoSaveOnSite = autoSaveTarget?.kind === 'site';
  const autoSaveRef = autoSaveOnSite ? null : autoSaveTarget;
  const canPrepareAutoSave = !autoSaveTarget && supportsHandles() && autoSaveStart !== 'off';
  const autoSaveActive = autoSaveToFile && (!!autoSaveRef || canPrepareAutoSave);
  const autoSaveTitle = autoSaveOnSite
    ? tCommon('autosave.siteDisabled')
    : !autoSaveRef
      ? tCommon(autoSaveActive ? 'autosave.pending' : 'autosave.noFile')
      : !autoSaveActive ? tCommon('autosave.offHint')
        : tCommon(autoSaveRef.kind === 'handle' ? 'autosave.browserHint' : 'autosave.onHint');
  const toggleAutoSave = useCallback(() => {
    void runCommand('file.autoSave').then((result) => {
      if (result.ok && (result.data as { offerAsDefault?: boolean }).offerAsDefault) setOfferAutoSave(true);
    });
  }, []);

  return (
    <div ref={rootRef} className="title-bar" data-tauri-drag-region style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
      {demoAnimation && (
        <span className="title-bar-demo-animation" data-ops-topbar-animation aria-hidden="true" />
      )}
      <div ref={leftRef} className="title-bar-left">
        <div className="quick-access-toolbar">
          <AppLogo size={18} className="title-bar-app-icon" />
          <div className="quick-access-separator" />

          <button
            className={`title-bar-autosave${autoSaveActive ? ' active' : ''}`}
            role="switch"
            aria-checked={autoSaveActive}
            aria-label={tCommon('autosave.label')}
            disabled={questionPending || (!autoSaveRef && !canPrepareAutoSave)}
            title={autoSaveTitle}
            onClick={toggleAutoSave}
            data-ops-autosave
          >
            <span>{tCommon('autosave.label')}</span>
            <span className="title-bar-autosave-track" aria-hidden><span /></span>
          </button>
          {offerAutoSave && createPortal(
            <ConfirmDialog
              message={tCommon('autosave.offer')}
              confirmLabel={tCommon('autosave.accept')}
              cancelLabel={tCommon('autosave.decline')}
              requireButtonFocus
              onCancel={() => setOfferAutoSave(false)}
              onConfirm={() => {
                run({ id: 'file.autoSaveByDefault', params: { on: true } });
                setOfferAutoSave(false);
              }}
            />,
            document.body,
          )}

          <div className="quick-access-separator" />

          <button
            className="quick-access-btn"
            title={tMenu('ribbon.undoTitle')}
            disabled={questionPending || !undoAvailable}
            onClick={() => { if (!isGlobalShortcutFrozen()) run({ id: 'edit.undo' }); }}
          >
            <Icon id="edit.undo" size={16} className="ops-icon-inline-flip" />
          </button>
          <button
            className="quick-access-btn"
            title={tMenu('ribbon.redoTitle')}
            disabled={questionPending || !redoAvailable}
            onClick={() => { if (!isGlobalShortcutFrozen()) run({ id: 'edit.redo' }); }}
          >
            <Icon id="edit.redo" size={16} className="ops-icon-inline-flip" />
          </button>

          <div className="quick-access-separator" />

          <button
            className="quick-access-btn"
            title={tMenu('ribbon.projectSettings')}
            disabled={questionPending}
            onClick={runner('view.dialog', { dialog: 'settings', open: true })}
          >
            <Icon id="ui.settings" size={16} />
          </button>

          {FEEDBACK_AVAILABLE && (
            <>
              <div className="quick-access-separator" />

              <button
                className="title-bar-feedback-btn"
                data-tour-anchor="feedback-button"
                disabled={questionPending}
                onClick={runner('view.dialog', { dialog: 'feedback', open: true })}
              >
                {tCommon(FEEDBACK_LABEL_KEYS[feedbackLabelIdx])}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="title-bar-center" data-tauri-drag-region style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        {documentChromeStyle === 'switcher' ? (
          <SwitcherPill />
        ) : (
          <>
            <span className="title-bar-app-name" data-ops-title-app-name>Open Planner Studio v{__APP_VERSION__}</span>
            <span className="title-bar-file-name" data-ops-title-file-name>
              {isDirty ? '* ' : ''}{nameWithProjectCode(project.name, activeCode) || tCommon('project.untitled')}
            </span>
          </>
        )}
      </div>

      {showWindowControls && (
        <div ref={rightRef} className="window-controls">
          <button className="window-btn" title={tCommon('window.minimize')} onClick={runner('window.minimize')}>
            <Icon id="window.minimize" size={14} />
          </button>
          <button className="window-btn" title={maximized ? tCommon('window.restore') : tCommon('window.maximize')} onClick={runner('window.maximize')}>
            {maximized ? <Icon id="window.restore" size={11} /> : <Icon id="window.maximize" size={11} />}
          </button>
          <button className="window-btn window-btn-close" title={tCommon('close')} onClick={runner('window.close')}>
            <Icon id="window.close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
