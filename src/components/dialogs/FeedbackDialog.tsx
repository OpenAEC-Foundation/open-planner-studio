import { useState, useCallback, useEffect, useRef } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { openHelpArticleGuarded } from '@/components/common/HelpButton';
import { Icon } from '@/components/icons';
import {
  submitFeedback,
  prepareGitHubFallback,
  openFeedbackUrl,
  isValidFeedbackEmail,
  getFeedbackMeta,
  FeedbackSubmitError,
  type FeedbackErrorKind,
  type FeedbackMeta,
  type FeedbackType,
  type SendResult,
  type SubmitFeedbackResult,
} from '@/services/feedback/feedbackService';
import {
  FEEDBACK_GUIDE,
  answerMaxLength,
  composeDescription,
  composeTitle,
  isDetailedAnswer,
  isSendableAnswer,
} from '@/services/feedback/feedbackGuide';
import { saveFeedbackEmail } from '@/utils/settingsStore';
import { useDialogKeys } from '@/hooks/useDialogKeys';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { collectFeedbackContext, contextReport, suspectIn, type FeedbackContext } from '@/services/feedback/feedbackContext';
import { projectSnapshot, type ProjectSnapshot } from '@/services/feedback/anonymousProject';
import { isFeatureEnabled } from '@/utils/featureFlags';
import {
  NO_ACTIONS, UNKNOWN_ACTION, type AnnotationShape, type FeedbackAnswers, type FeedbackDraft,
} from '@/services/feedback/feedbackDraft';
import { ConfirmDialog } from './ConfirmDialog';
import { RecentActionsField } from './RecentActionsField';
import { ScreenshotAnnotator } from './ScreenshotAnnotator';
import './FeedbackDialog.css';

const ERROR_KEYS = {
  validation: 'feedback.errorValidation',
  rateLimited: 'feedback.errorRateLimited',
  failed: 'feedback.errorFailed',
  uncertain: 'feedback.errorUncertain',
  github: 'feedback.errorGithub',
} as const satisfies Record<Exclude<FeedbackErrorKind, 'duplicate'> | 'github', string>;

const TYPE_KEYS = {
  bug: 'feedback.typeBug',
  feature: 'feedback.typeFeature',
  general: 'feedback.typeGeneral',
} as const satisfies Record<FeedbackType, string>;
const TYPES = Object.keys(TYPE_KEYS) as FeedbackType[];

function languageName(locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale);
    if (name) return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch { }
  return locale;
}

const HELP_ARTICLE_ID = 'howto-feedback-geven';
const firstQuestion = () => document.querySelector<HTMLElement>('.feedback-dialog textarea');

function projectToAttach(): ProjectSnapshot | null {
  const state = useAppStore.getState();
  return isFeatureEnabled(state.ui.featureFlags, 'feedback-project-file') ? projectSnapshot(state) : null;
}

function DoneMark({ done }: { done: boolean }) {
  return (
    <span className="feedback-done-mark" data-step-done={done} aria-hidden>
      {done && <Icon id="menu.item-checked" size={14} />}
    </span>
  );
}

export function FeedbackDialog() {
  const { t, i18n } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const setFeedbackDraft = useAppStore(s => s.setFeedbackDraft);
  const storedEmail = useAppStore(s => s.ui.feedbackEmail);
  const [initialDraft] = useState<FeedbackDraft | null>(() => useAppStore.getState().ui.feedbackDraft);

  const [feedbackType, setFeedbackType] = useState<FeedbackType>(initialDraft?.type ?? 'bug');
  const [answers, setAnswers] = useState<FeedbackAnswers>(initialDraft?.answers ?? {});
  const [context, setContext] = useState<FeedbackContext>(
    () => collectFeedbackContext(useAppStore.getState()));
  const [project, setProject] = useState(projectToAttach);
  const [attachProject, setAttachProject] = useState(initialDraft?.attachProject ?? true);
  const [suspect, setSuspect] = useState(() => suspectIn(context, initialDraft?.suspect));
  const [email, setEmail] = useState(initialDraft?.email ?? storedEmail);
  const [attachScreenshot, setAttachScreenshot] = useState(
    !!initialDraft?.attachScreenshot && !!initialDraft.screenshotDataUrl);

  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(initialDraft?.screenshotDataUrl ?? null);
  const [annotatedDataUrl, setAnnotatedDataUrl] = useState<string | null>(initialDraft?.annotatedDataUrl ?? null);
  const [shapes, setShapes] = useState<AnnotationShape[]>(initialDraft?.shapes ?? []);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<keyof typeof ERROR_KEYS | null>(null);
  const [sent, setSent] = useState<SubmitFeedbackResult | null>(null);
  const [alreadyIn, setAlreadyIn] = useState(false);
  const [hadUncertain, setHadUncertain] = useState(initialDraft?.hadUncertain ?? false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [fallback, setFallback] = useState<SendResult | null>(null);

  const close = useCallback(() => setUI({ showFeedbackDialog: false }), [setUI]);

  const draftIsEmpty = Object.values(answers).every(answer => answer.trim() === '')
    && email.trim() === storedEmail.trim() && !attachScreenshot && attachProject && suspect === UNKNOWN_ACTION;
  const draft: FeedbackDraft | null = draftIsEmpty ? null : {
    type: feedbackType, answers, attachProject, suspect, email, attachScreenshot, hadUncertain,
    screenshotDataUrl: attachScreenshot ? screenshotDataUrl : null,
    annotatedDataUrl: attachScreenshot ? annotatedDataUrl : null,
    shapes: attachScreenshot ? shapes : [],
  };
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const discardDraftRef = useRef(false);
  useEffect(() => () => {
    setFeedbackDraft(discardDraftRef.current ? null : draftRef.current);
  }, [setFeedbackDraft]);

  const alreadyInRef = useRef(alreadyIn);
  alreadyInRef.current = alreadyIn;
  useEffect(() => {
    if (alreadyInRef.current) setAlreadyIn(false);
  }, [feedbackType, answers, suspect, email, attachScreenshot, attachProject, screenshotDataUrl, annotatedDataUrl, shapes]);

  const closeAlreadyIn = () => {
    discardDraftRef.current = true;
    setFeedbackDraft(null);
    close();
  };

  const keepsDraft = !sent && !alreadyIn && !draftIsEmpty;
  const closeLabel = keepsDraft ? t('feedback.saveAndClose') : t('feedback.close');
  const closeWindow = alreadyIn ? closeAlreadyIn : close;

  const [meta, setMeta] = useState<FeedbackMeta | null>(null);
  useEffect(() => {
    let alive = true;
    void getFeedbackMeta().then(m => { if (alive) setMeta(m); });
    return () => { alive = false; };
  }, [i18n.language]);

  const sentInfo = [
    t('feedback.whatIsSent'),
    t('feedback.privacy'),
    meta && t('feedback.sentWith', { version: meta.version, os: meta.os, language: languageName(meta.locale) }),
    feedbackType === 'bug' && t('feedback.context.alsoSent', { file: context.file }),
    feedbackType === 'bug' && project && attachProject && t('feedback.project.help'),
  ].filter(Boolean).join('\n');

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, firstQuestion);

  useDialogKeys({ onCancel: sending ? undefined : closeWindow });

  const trimmedEmail = email.trim();
  const emailOk = trimmedEmail === '' || isValidFeedbackEmail(trimmedEmail);
  const guide = FEEDBACK_GUIDE[feedbackType];
  const unanswered = guide.questions.find(question => question.required && !isSendableAnswer(answers[question.id]));
  const formHint: string | null = unanswered
    ? t('feedback.guide.answerMissing', { question: t(unanswered.label) })
    : !emailOk
      ? t('feedback.emailInvalid')
      : null;
  const [annotatorOpen, setAnnotatorOpen] = useState(false);
  const annotatorWasOpen = useRef(false);
  useEffect(() => {
    if (annotatorWasOpen.current && !annotatorOpen) {
      dialogRef.current?.querySelector<HTMLElement>('[data-annotate-button]')?.focus();
    }
    annotatorWasOpen.current = annotatorOpen;
  }, [annotatorOpen]);
  const [attempted, setAttempted] = useState(false);
  const showWhatIsMissing = () => {
    setAttempted(true);
    document.getElementById(unanswered ? `feedback-answer-${unanswered.id}` : 'feedback-email')?.focus();
  };
  const canSubmit = !sending && !capturing && !annotatorOpen && formHint === null;

  const captureRun = useRef(0);
  const abandonCapture = useCallback(() => {
    captureRun.current += 1;
    setCapturing(false);
  }, []);

  const captureScreenshot = useCallback(async () => {
    captureRun.current += 1;
    const run = captureRun.current;
    setCapturing(true);
    setCaptureError(null);
    try {
      const { domToPng } = await import('modern-screenshot');
      const dataUrl = await domToPng(document.getElementById('root') ?? document.body, {
        filter: (node) =>
          !(node instanceof HTMLElement && node.closest?.('.feedback-dialog-overlay') !== null),
      });
      if (run !== captureRun.current) return;
      setScreenshotDataUrl(dataUrl);
      setAnnotatedDataUrl(null);
      setShapes([]);
    } catch (err) {
      console.warn('Screenshot mislukt:', err);
      if (run !== captureRun.current) return;
      setCaptureError(t('feedback.captureFailed'));
      setAttachScreenshot(false);
      setScreenshotDataUrl(null);
      setAnnotatedDataUrl(null);
      setShapes([]);
    } finally {
      if (run === captureRun.current) setCapturing(false);
    }
  }, [t]);

  const handleAttachToggle = useCallback((checked: boolean) => {
    setAttachScreenshot(checked);
    if (checked && !screenshotDataUrl) {
      void captureScreenshot();
    }
    if (!checked) {
      abandonCapture();
      setScreenshotDataUrl(null);
      setAnnotatedDataUrl(null);
      setShapes([]);
      setCaptureError(null);
    }
  }, [screenshotDataUrl, captureScreenshot, abandonCapture]);

  const handleAnnotated = useCallback((flat: string, next: AnnotationShape[]) => {
    setAnnotatedDataUrl(flat);
    setShapes(next);
  }, []);

  const focusAfterClear = useRef(false);
  useEffect(() => {
    if (confirmingClear || !focusAfterClear.current) return;
    focusAfterClear.current = false;
    firstQuestion()?.focus();
  }, [confirmingClear]);

  const clearDraft = useCallback(() => {
    setConfirmingClear(false);
    abandonCapture();
    setFeedbackType('bug');
    setAnswers({});
    setContext(collectFeedbackContext(useAppStore.getState()));
    setProject(projectToAttach());
    setAttachProject(true);
    setSuspect(UNKNOWN_ACTION);
    setAttempted(false);
    setEmail(storedEmail);
    setAttachScreenshot(false);
    setScreenshotDataUrl(null);
    setAnnotatedDataUrl(null);
    setShapes([]);
    setCaptureError(null);
    setSubmitError(null);
    setHadUncertain(false);
    setAlreadyIn(false);
    setFeedbackDraft(null);
    focusAfterClear.current = true;
  }, [storedEmail, setFeedbackDraft, abandonCapture]);

  const flatScreenshot = (): string | null =>
    attachScreenshot ? (annotatedDataUrl ?? screenshotDataUrl) : null;

  const reportDescription = (): string => {
    const description = composeDescription(feedbackType, answers);
    return feedbackType === 'bug'
      ? `${description}\n\n${contextReport(context, suspect, suspect !== NO_ACTIONS)}`
      : description;
  };

  const settle = () => {
    setHadUncertain(false);
    if (trimmedEmail !== storedEmail) {
      setUI({ feedbackEmail: trimmedEmail });
      void saveFeedbackEmail(trimmedEmail);
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSending(true);
    setSubmitError(null);
    setAlreadyIn(false);
    try {
      const res = await submitFeedback({
        type: feedbackType,
        title: composeTitle(feedbackType, answers),
        description: reportDescription(),
        screenshotDataUrl: flatScreenshot(),
        email: trimmedEmail,
        project: feedbackType === 'bug' && attachProject ? project : null,
      });
      settle();
      discardDraftRef.current = true;
      setFeedbackDraft(null);
      setSent(res);
    } catch (err) {
      console.warn('Feedback versturen mislukt:', err);
      const kind: FeedbackErrorKind = err instanceof FeedbackSubmitError ? err.kind : 'failed';
      if (kind === 'duplicate') {
        settle();
        setAlreadyIn(true);
        return;
      }
      const uncertainNow = hadUncertain || kind === 'uncertain';
      if (kind === 'uncertain') setHadUncertain(true);
      setSubmitError(kind === 'failed' && uncertainNow ? 'uncertain' : kind);
    } finally {
      setSending(false);
    }
  };

  const handleGitHubFallback = async () => {
    setSending(true);
    try {
      const flat = flatScreenshot();
      const res = await prepareGitHubFallback({
        type: feedbackType,
        title: composeTitle(feedbackType, answers),
        description: reportDescription(),
        screenshotDataUrl: flat,
      });
      if (flat) {
        setFallback(res);
      } else {
        await openFeedbackUrl(res.githubUrl);
        close();
      }
    } catch (err) {
      console.error('GitHub-terugval mislukt:', err);
      setSubmitError('github');
    } finally {
      setSending(false);
    }
  };

  const openPreparedIssue = async (url: string) => {
    try {
      await openFeedbackUrl(url);
      close();
    } catch (err) {
      console.error('GitHub openen mislukt:', err);
      setFallback(null);
      setSubmitError('github');
    }
  };

  return (
    <div className="feedback-dialog-overlay">
      <div
        ref={dialogRef}
        className="feedback-dialog"
        inert={annotatorOpen}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('feedback.title')}
      >
        <div className="feedback-dialog-header">
          <span className="feedback-dialog-title">{t('feedback.title')}</span>
          {!sent && !fallback && (
            <button
              type="button"
              className="p-1 hover:bg-surface-hover rounded-[8px] disabled:opacity-40 disabled:cursor-not-allowed"
              onClick={() => { closeWindow(); openHelpArticleGuarded(HELP_ARTICLE_ID); }}
              disabled={sending}
              title={sentInfo}
              aria-label={t('feedback.whatIsSent')}
              data-tooltip-instant
              data-tooltip-lead
              data-feedback-sent-info
            >
              <Icon id="ui.help" size={16} />
            </button>
          )}
          <button
            className="modal-close-btn"
            onClick={closeWindow}
            disabled={sending}
            title={closeLabel}
            aria-label={closeLabel}
          >
            <Icon id="ui.close" size={16} />
          </button>
        </div>

        <div className="feedback-dialog-body">
          {sent ? (
            <div className="feedback-confirm" data-feedback-sent>
              <p className="feedback-confirm-title" role="status">{t('feedback.sentTitle')}</p>
              {sent.githubIssueUrl && (
                <p className="feedback-confirm-issue">
                  {t('feedback.sentIssue')}{' '}
                  <a
                    className="feedback-confirm-link"
                    href={sent.githubIssueUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => { e.preventDefault(); if (sent.githubIssueUrl) void openFeedbackUrl(sent.githubIssueUrl).catch(err => console.error('Issue openen mislukt:', err)); }}
                  >
                    {sent.githubIssueUrl.replace(/^https:\/\//, '')}
                  </a>
                </p>
              )}
              {sent.screenshotDropped && (
                <p className="feedback-confirm-fallback">{t('feedback.sentScreenshotDropped')}</p>
              )}
              {sent.projectDropped && (
                <p className="feedback-confirm-fallback" data-feedback-project-dropped>{t('feedback.project.dropped')}</p>
              )}
            </div>
          ) : fallback ? (
            <div className="feedback-confirm">
              <p className="feedback-confirm-title">
                {t(fallback.copied ? 'feedback.instructionTitle' : 'feedback.instructionNotCopiedTitle')}
              </p>
              <ol className="feedback-confirm-steps">
                <li>{t('feedback.instructionStep1')}</li>
                {fallback.copied ? (
                  <>
                    <li>{t('feedback.instructionStep2')}</li>
                    <li>{t('feedback.instructionStep3')}</li>
                  </>
                ) : (
                  <li>
                    {fallback.savedPath
                      ? t('feedback.instructionDragFile', { path: fallback.savedPath })
                      : fallback.downloadName
                        ? t('feedback.instructionDragDownload', { file: fallback.downloadName })
                        : t('feedback.instructionNoFile')}
                  </li>
                )}
                <li>{t('feedback.instructionStep4')}</li>
              </ol>
              {fallback.copied && fallback.savedPath && (
                <p className="feedback-confirm-fallback">
                  {t('feedback.instructionFallback', { path: fallback.savedPath })}
                </p>
              )}
            </div>
          ) : (
            <>
              {alreadyIn && <p className="feedback-confirm-fallback" role="status">{t('feedback.alreadyIn')}</p>}
              <div className="feedback-type-row" role="group" aria-label={t('feedback.title')}>
                {TYPES.map(type => (
                  <button
                    key={type}
                    type="button"
                    className={`btn btn--sm ${feedbackType === type ? 'btn--primary' : 'btn--secondary'}`}
                    aria-pressed={feedbackType === type}
                    onClick={() => setFeedbackType(type)}
                    disabled={sending}
                  >
                    {t(TYPE_KEYS[type])}
                  </button>
                ))}
              </div>

              {guide.questions.map((question) => {
                const answer = answers[question.id] ?? '';
                const detailed = isDetailedAnswer(answer);
                const showTip = !detailed && (answer.trim() !== '' || (attempted && question.required));
                return (
                  <div key={question.id} className="feedback-field" data-feedback-question={question.id}>
                    <div className="feedback-label-row">
                      <label className="feedback-label" htmlFor={`feedback-answer-${question.id}`}>{t(question.label)}</label>
                      <span
                        id={`feedback-help-${question.id}`}
                        className={showTip ? 'feedback-side-note feedback-tip' : 'feedback-side-note'}
                        aria-live="polite"
                      >
                        {showTip ? t(question.tip) : !question.required && !detailed && t('feedback.guide.optional')}
                      </span>
                      <DoneMark done={detailed} />
                    </div>
                    <textarea
                      id={`feedback-answer-${question.id}`}
                      className="input feedback-textarea"
                      value={answer}
                      onChange={e => {
                        const { value } = e.target;
                        setAnswers(previous => ({ ...previous, [question.id]: value }));
                      }}
                      placeholder={t(question.placeholder)}
                      maxLength={answerMaxLength(feedbackType, question.id, answers)}
                      readOnly={sending}
                      rows={guide.questions.length === 1 ? 6 : 3}
                      aria-required={question.required}
                      aria-describedby={`feedback-help-${question.id}`}
                    />
                  </div>
                );
              })}

              <div className="feedback-field">
                <div className="feedback-label-row">
                  <label className="feedback-label" htmlFor="feedback-attach">{t('feedback.attachScreenshot')}</label>
                  {!attachScreenshot && <span className="feedback-side-note">{t('feedback.guide.optional')}</span>}
                  <DoneMark done={attachScreenshot && !!screenshotDataUrl} />
                </div>
                <div className="feedback-attach">
                  <input
                    id="feedback-attach"
                    type="checkbox"
                    checked={attachScreenshot}
                    onChange={e => handleAttachToggle(e.target.checked)}
                    disabled={sending}
                    aria-describedby="feedback-attach-help"
                  />
                  <span id="feedback-attach-help" className="feedback-side-note">
                    {t('feedback.guide.screenshotHelp')}
                  </span>
                </div>
                {capturing && (
                  <p className="feedback-capturing">{t('feedback.capturing')}</p>
                )}
                {captureError && (
                  <p className="feedback-error">{captureError}</p>
                )}

                {attachScreenshot && screenshotDataUrl && !capturing && (
                  <ScreenshotAnnotator
                    key={screenshotDataUrl}
                    screenshotDataUrl={screenshotDataUrl}
                    previewDataUrl={annotatedDataUrl}
                    shapes={shapes}
                    onChange={handleAnnotated}
                    onRetake={() => void captureScreenshot()}
                    onRemove={() => handleAttachToggle(false)}
                    onEditorOpenChange={setAnnotatorOpen}
                    disabled={sending}
                  />
                )}
              </div>

              {feedbackType === 'bug' && project && (
                <div className="feedback-field">
                  <label className="feedback-label" htmlFor="feedback-project">{t('feedback.project.attach')}</label>
                  <div className="feedback-attach">
                    <input
                      id="feedback-project"
                      type="checkbox"
                      checked={attachProject}
                      onChange={e => setAttachProject(e.target.checked)}
                      disabled={sending}
                      aria-describedby="feedback-project-help"
                    />
                    <span id="feedback-project-help" className="feedback-side-note">{t('feedback.project.help')}</span>
                  </div>
                </div>
              )}

              <div className="feedback-extras">
                {feedbackType === 'bug' && context.actions.length > 0 && (
                  <RecentActionsField context={context} suspect={suspect} onSuspectChange={setSuspect} disabled={sending} />
                )}
                <div className="feedback-field">
                  <label className="feedback-label" htmlFor="feedback-email">{t('feedback.fieldEmail')}</label>
                  {!emailOk && <span className="feedback-side-note feedback-tip">{t('feedback.emailInvalid')}</span>}
                  <input
                    id="feedback-email"
                    className={emailOk ? 'input feedback-input' : 'input input--error feedback-input'}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    maxLength={254}
                    readOnly={sending}
                    aria-invalid={!emailOk}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {!sent && !fallback && submitError && (
          <div className="feedback-notice">
            <p className="feedback-error" role="alert" data-feedback-error={submitError}>
              {t(ERROR_KEYS[submitError])}
            </p>
          </div>
        )}

        <div className="feedback-dialog-footer">
          {sent ? (
            <>
              <button key="sent-close" className="btn btn--sm btn--primary" onClick={close} autoFocus>
                {t('feedback.close')}
              </button>
            </>
          ) : fallback ? (
            <button
              key="open-github"
              className="btn btn--sm btn--primary"
              onClick={() => void openPreparedIssue(fallback.githubUrl)}
              autoFocus
            >
              {t('feedback.openGithub')}
            </button>
          ) : (
            <>
              {!draftIsEmpty && (
                <button
                  type="button"
                  className="feedback-clear-btn"
                  onClick={() => setConfirmingClear(true)}
                  disabled={sending}
                  title={t('feedback.clearDraftTitle')}
                >
                  {t('feedback.clearDraft')}
                </button>
              )}
              <div className="feedback-hint" aria-live="polite">
                {formHint && !sending && <p id="feedback-submit-hint" className="sr-only" data-feedback-hint>{formHint}</p>}
              </div>
              <button
                className="btn btn--sm btn--secondary"
                onClick={closeWindow}
                disabled={sending}
              >
                {closeLabel}
              </button>
              {(submitError === 'failed' || submitError === 'github') && (
                <button
                  className="btn btn--sm btn--secondary"
                  onClick={() => void handleGitHubFallback()}
                  disabled={!canSubmit}
                >
                  {t('feedback.fallbackGithub')}
                </button>
              )}
              <button
                className="btn btn--sm btn--primary"
                onClick={() => { if (formHint && !sending) showWhatIsMissing(); else void handleSubmit(); }}
                aria-disabled={!canSubmit}
                aria-describedby={formHint && !sending ? 'feedback-submit-hint' : undefined}
              >
                {sending ? t('feedback.sending') : t('feedback.submit')}
              </button>
            </>
          )}
        </div>
      </div>

      {confirmingClear && (
        <ConfirmDialog
          message={t('feedback.clearDraftConfirm')}
          confirmLabel={t('feedback.clearDraft')}
          danger
          requireButtonFocus
          onCancel={() => setConfirmingClear(false)}
          onConfirm={clearDraft}
        />
      )}
    </div>
  );
}
