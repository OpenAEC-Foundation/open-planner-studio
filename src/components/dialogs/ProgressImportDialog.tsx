import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { documentContentOf } from '@/state/documentSaveState';
import { progressImportInputs } from '@/state/progressImport';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore } from '@/state/appStore';
import { displayIsoTime } from '@/utils/displayTime';
import type { TimeNotation } from '@/types/view';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { PROGRESS_IMPORT_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { openFileDialog } from '@/services/fileAccess';
import { localTodayIso, parseDate } from '@/utils/dateUtils';
import { formatDisplayDate } from '@/i18n/dateFormat';
import { extensionOf } from '@/utils/filePath';
import { isTauri } from '@/utils/platform';
import { ProgressImportLinkPicker } from './ProgressImportLinkPicker';
import { runShowingRefusal } from '@/state/runCommand';
import { previewProgressSheet, type ProgressImportView } from '@/commands/progressImport';
import { detectDateOrder } from '@/services/progressImport/sheetValues';
import { readProgressSheet } from '@/services/progressImport/readProgressSheet';
import type {
  DateOrder,
  DateOrderDetection,
  ProgressConflictChoice,
  ProgressFieldChange,
  ProgressFileIssue,
  ProgressPlanRow,
  ProgressSheet,
} from '@/services/progressImport/types';

type Stage = 'pick' | 'reading' | 'dateOrder' | 'preview' | 'result';

const MAX_RENDERED_ROWS = 200;

function capRows<T>(rows: readonly T[]): { shown: readonly T[]; hiddenCount: number } {
  if (rows.length <= MAX_RENDERED_ROWS) return { shown: rows, hiddenCount: 0 };
  return { shown: rows.slice(0, MAX_RENDERED_ROWS), hiddenCount: rows.length - MAX_RENDERED_ROWS };
}

function formatIsoForDisplay(iso: string, locale: string, timeNotation: TimeNotation): string {
  const datePart = iso.slice(0, 10);
  const timePart = displayIsoTime(iso, timeNotation);
  const dateLabel = formatDisplayDate(parseDate(datePart), locale);
  return timePart ? `${dateLabel} ${timePart}` : dateLabel;
}

function localMinuteIso(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${localTodayIso(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type SheetPreview = NonNullable<Awaited<ReturnType<typeof previewProgressSheet>>>;

export function ProgressImportDialog() {
  const open = useAppStore(s => s.ui.showProgressImportDialog);
  const session = useAppStore(s => JSON.stringify(documentContentOf(s, s.activeDocumentId)));
  return open ? <ProgressImportSession key={session} /> : null;
}

function ProgressImportSession() {
  const { t, i18n } = useTranslation();
  const setUI = useAppStore(s => s.setUI);
  const tasks = useAppStore(s => s.tasks);
  const timeNotation = useAppStore(s => s.ui.timeNotation);
  const inputs = useAppStore(useShallow(progressImportInputs));
  const percent = useMemo(() => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 4 }), [i18n.language]);

  const [stage, setStage] = useState<Stage>('pick');
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [fileIssue, setFileIssue] = useState<ProgressFileIssue | null>(null);
  const [sheet, setSheet] = useState<ProgressSheet | null>(null);
  const [detection, setDetection] = useState<DateOrderDetection | null>(null);
  const [overrides, setOverrides] = useState<Map<number, string>>(new Map());
  const [conflictChoices, setConflictChoices] = useState<Map<number, ProgressConflictChoice>>(new Map());
  const [result, setResult] = useState<ProgressImportView | null>(null);
  const [order, setOrder] = useState<DateOrder | null>(null);
  const [editingRows, setEditingRows] = useState<Set<number>>(new Set());

  const [retry, refresh] = useState(0);
  const submitting = useRef(false);
  const request = useMemo(() => (
    stage === 'preview' && sheet && order
      ? { sheet, order, overrides, conflictChoices, inputs, retry, today: localTodayIso() }
      : null
  ), [stage, sheet, order, overrides, conflictChoices, inputs, retry]);
  const [ready, setReady] = useState<{ request: typeof request; preview: SheetPreview } | null>(null);
  const preview = ready?.request === request ? ready.preview : null;
  const plan = request && ready?.request?.sheet === request.sheet && ready.request.order === request.order
    && ready.request.inputs === request.inputs ? ready.preview.plan : undefined;
  const canApply = preview && preview.plan.appliedCount > 0 && preview.plan.unresolvedConflictCount === 0;

  useEffect(() => {
    if (!request || submitting.current) return;
    const controller = new AbortController();
    const { sheet, order, overrides, conflictChoices, today } = request;
    void previewProgressSheet(useAppStore.getState(), sheet, order, overrides, conflictChoices, today, controller.signal)
      .then(result => {
        if (result && !controller.signal.aborted) setReady({ request, preview: result });
      }).catch(() => {
        if (controller.signal.aborted) return;
        setFileIssue('unreadable');
        setStage('pick');
      });
    return () => controller.abort();
  }, [request]);

  const takenTaskIds = useMemo(() => {
    const ids = new Set(overrides.values());
    if (plan) for (const row of plan.rows) if (row.taskId) ids.add(row.taskId);
    return ids;
  }, [plan, overrides]);

  const needsLinkRows = useMemo(
    () => (plan ? plan.rows.filter(r => r.reason === 'unmatched' || r.reason === 'ambiguousWbs') : []),
    [plan],
  );
  const doubtfulRows = useMemo(() => (plan ? plan.rows.filter(r => r.needsConfirmation) : []), [plan]);
  const conflictRows = useMemo(() => (plan ? plan.rows.filter(r => r.conflicts) : []), [plan]);
  const appNewerRows = useMemo(
    () => (plan ? plan.rows.filter(r => r.outcome === 'noop' && r.keptApp && !r.conflicts) : []),
    [plan],
  );
  const generalRows = useMemo(
    () => (plan
      ? plan.rows.filter(r => r.outcome !== 'noop' && !r.conflicts && !r.needsConfirmation && r.reason !== 'unmatched' && r.reason !== 'ambiguousWbs')
      : []),
    [plan],
  );

  const loadSheet = (res: { name: string; bytes?: Uint8Array }) => {
    const extension = extensionOf(res.name);
    if (extension === 'csv') { setFileIssue('csvNotSupported'); return; }
    if (extension !== 'xlsx' || !res.bytes) { setFileIssue('unreadable'); return; }
    setStage('reading');
    setBytes(res.bytes);
  };

  useEffect(() => {
    if (!bytes) return;
    const controller = new AbortController();
    const read = async () => {
      const parsed = await readProgressSheet(bytes, controller.signal);
      if (controller.signal.aborted) return;
      setBytes(null);
      if (parsed.fileIssue) {
        setFileIssue(parsed.fileIssue);
        setStage('pick');
        return;
      }
      setSheet(parsed);
      setOverrides(new Map());
      setConflictChoices(new Map());
      setEditingRows(new Set());
      const det = detectDateOrder(parsed.detectionCells, useAppStore.getState().tasks);
      setDetection(det);
      if (det.order === 'ambiguous') {
        setStage('dateOrder');
      } else {
        setOrder(det.order);
        setStage('preview');
      }
    };
    void read().catch(() => {
      if (controller.signal.aborted) return;
      setBytes(null);
      setFileIssue('unreadable');
      setStage('pick');
    });
    return () => controller.abort();
  }, [bytes]);

  useEffect(() => {
    if (!import.meta.env.DEV || isTauri()) return;
    let closed = false;
    void import('@/utils/devOpenLink').then(({ takeDevProgressSheet }) => {
      if (closed) return;
      const opened = takeDevProgressSheet();
      if (opened) loadSheet(opened);
    });
    return () => { closed = true; };
  }, []);

  const close = () => {
    setUI({ showProgressImportDialog: false });
  };

  const pick = async () => {
    setFileIssue(null);
    try {
      const res = await openFileDialog(
        [{ name: 'Progress sheet', extensions: ['xlsx', 'csv'] }],
        { binaryExtensions: ['xlsx'] },
      );
      if (!res) return;
      loadSheet(res);
    } catch {
      setFileIssue('unreadable');
    }
  };

  const chooseOrder = (order: DateOrder) => {
    if (!sheet) return;
    setOrder(order);
    setStage('preview');
  };

  const setOverride = (rowNumber: number, taskId: string) => {
    setOverrides(prev => {
      for (const [otherRow, selected] of prev) if (otherRow !== rowNumber && selected === taskId) return prev;
      const next = new Map(prev);
      next.set(rowNumber, taskId);
      return next;
    });
  };

  const clearOverride = (rowNumber: number) => {
    setOverrides(prev => {
      const next = new Map(prev);
      next.delete(rowNumber);
      return next;
    });
  };

  const openPickerFor = (rowNumber: number) => {
    setEditingRows(prev => new Set(prev).add(rowNumber));
  };

  const pickAndClosePicker = (rowNumber: number, taskId: string) => {
    setOverride(rowNumber, taskId);
    setEditingRows(prev => {
      const next = new Set(prev);
      next.delete(rowNumber);
      return next;
    });
  };

  const chooseConflict = (rowNumber: number, choice: ProgressConflictChoice) => {
    setConflictChoices(prev => new Map(prev).set(rowNumber, choice));
  };

  const chooseAllConflicts = (choice: ProgressConflictChoice) => {
    setConflictChoices(new Map(conflictRows.map(row => [row.rowNumber, choice] as const)));
  };

  const runImport = async (): Promise<ProgressImportView | null> => {
    if (!preview || !canApply || submitting.current) return null;
    if (preview.today !== localTodayIso()) {
      refresh(n => n + 1);
      return null;
    }
    submitting.current = true;
    try {
      const applied = await runShowingRefusal('progress.import', preview.params);
      if (applied.ok) return applied.data as ProgressImportView;
      refresh(n => n + 1);
      return null;
    } finally {
      submitting.current = false;
    }
  };

  const confirm = async () => {
    const applied = await runImport();
    if (!applied) return;
    setResult(applied);
    setStage('result');
  };

  const applyAndClose = (openHelp: () => void): 'later' | false => {
    if (!canApply) return false;
    void runImport().then((applied) => { if (applied) { close(); openHelp(); } });
    return 'later';
  };

  const cappedNeedsLink = capRows(needsLinkRows);
  const cappedDoubtful = capRows(doubtfulRows);
  const cappedConflicts = capRows(conflictRows);
  const cappedAppNewer = capRows(appNewerRows);
  const cappedGeneral = capRows(generalRows);
  const refusedResultRows = result ? result.rows.filter(r => r.outcome === 'refused') : [];
  const cappedRefusedResult = capRows(refusedResultRows);

  const emptyLabel = t('progressImport.empty');

  const showFieldValue = (field: ProgressFieldChange['field'], value: string | number | undefined) => {
    if (value === undefined) return emptyLabel;
    if (field === 'completion') {
      const fraction = value as number;
      if (fraction > 0 && fraction < 0.000001) return `<${percent.format(0.0001)}%`;
      if (fraction > 0.999999 && fraction < 1) return `>${percent.format(99.9999)}%`;
      return `${percent.format(fraction * 100)}%`;
    }
    return formatIsoForDisplay(value as string, i18n.language, timeNotation);
  };

  const renderChanges = (row: ProgressPlanRow) => (
    <ul className="flex flex-col gap-0.5 pl-4 list-disc text-text-secondary">
      {row.changes.map(change => (
        <li key={change.field}>
          {t(`progressImport.field.${change.field}`)}:{' '}
          {showFieldValue(change.field, change.before)}
          {' → '}
          {showFieldValue(change.field, change.after)}
        </li>
      ))}
    </ul>
  );

  const renderSinceExport = (row: ProgressPlanRow) => {
    if (!row.keptApp && !row.plannedShifts) return null;
    return (
      <ul className="flex flex-col gap-0.5 pl-4 list-disc text-text-secondary">
        {row.keptApp?.map(kept => (
          <li key={kept.field}>
            {t('progressImport.sinceExport.keptField', {
              field: t(`progressImport.field.${kept.field}`),
              exported: showFieldValue(kept.field, kept.exported),
              app: showFieldValue(kept.field, kept.app),
            })}
          </li>
        ))}
        {row.plannedShifts?.map(shift => (
          <li key={shift.field}>
            {t('progressImport.sinceExport.shiftedField', {
              field: t(`progressImport.sinceExport.plannedField.${shift.field}`),
              exported: formatDisplayDate(parseDate(shift.exported.slice(0, 10)), i18n.language),
              current: formatDisplayDate(parseDate(shift.current.slice(0, 10)), i18n.language),
            })}
          </li>
        ))}
      </ul>
    );
  };

  const renderChoiceButtons = (
    selected: ProgressConflictChoice | undefined,
    choose: (choice: ProgressConflictChoice) => void,
  ) => (
    <div className="flex gap-2 shrink-0">
      {(['app', 'sheet'] as const).map(choice => (
        <button
          key={choice}
          onClick={() => choose(choice)}
          aria-pressed={selected === choice}
          className={`btn btn--sm ${selected === choice ? 'btn--primary' : 'btn--secondary'}`}
          style={{ fontWeight: 600 }}
        >
          {t(choice === 'app' ? 'progressImport.sinceExport.keepApp' : 'progressImport.sinceExport.takeSheet')}
        </button>
      ))}
    </div>
  );

  const renderRowOutcome = (row: ProgressPlanRow) => {
    if (row.outcome === 'apply') return renderChanges(row);
    if (row.outcome === 'refused' && row.reason) {
      return <span style={{ color: 'var(--error)' }}>{t(`progressImport.reason.${row.reason}`)}</span>;
    }
    return null;
  };

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[720px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-progress-import-dialog': true }}
    >
      <DialogHeader
        title={t('progressImport.title')}
        onClose={close}
        help={{
          articleId: PROGRESS_IMPORT_HELP_ARTICLE_ID,
          confirmLeave: { dirty: stage === 'dateOrder' || stage === 'preview', onSave: applyAndClose },
        }}
      />

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 text-small leading-4">
        {stage === 'pick' && (
          <>
            <p>{t('progressImport.intro')}</p>
            <button onClick={() => { void pick(); }} className="btn btn--sm btn--secondary self-start">
              {t('progressImport.chooseFile')}
            </button>
            {fileIssue && (
              <p style={{ color: 'var(--error)' }}>{t(`progressImport.fileIssue.${fileIssue}`)}</p>
            )}
          </>
        )}

        {stage === 'dateOrder' && detection && detection.order === 'ambiguous' && (
          <div className="flex flex-col gap-3">
            <p className="font-medium">{t('progressImport.dateOrderTitle')}</p>
            <p>{t('progressImport.dateOrderQuestion', { sample: detection.sample })}</p>
            <div className="flex flex-col gap-2">
              <button onClick={() => chooseOrder('dmy')} className="btn btn--sm btn--secondary self-start">
                {t('progressImport.dateOrderOptionA', { date: formatIsoForDisplay(detection.sampleAlternatives[0], i18n.language, timeNotation) })}
              </button>
              <button onClick={() => chooseOrder('mdy')} className="btn btn--sm btn--secondary self-start">
                {t('progressImport.dateOrderOptionB', { date: formatIsoForDisplay(detection.sampleAlternatives[1], i18n.language, timeNotation) })}
              </button>
            </div>
          </div>
        )}

        {(stage === 'reading' || (stage === 'preview' && !plan)) && (
          <span role="status">{t('resource.leveling.calculating')}</span>
        )}

        {stage === 'preview' && plan && (
          <div className="flex flex-col gap-4" aria-busy={!preview}>
            <div className="flex flex-col gap-1 border border-border rounded-[10px] p-2.5">
              {plan.exportedAt && (
                <span className="text-text-secondary">
                  {t('progressImport.sinceExport.exportedAt', {
                    date: formatIsoForDisplay(localMinuteIso(plan.exportedAt), i18n.language, timeNotation),
                  })}
                </span>
              )}
              <span>{t('progressImport.summaryApplied', { applied: plan.appliedCount })}</span>
              <span>{t('progressImport.summaryNoop', { noop: plan.noopCount })}</span>
              <span>{t('progressImport.summaryNeedsLink', { needsLink: plan.needsLinkCount })}</span>
              <span>{t('progressImport.summaryRefused', { refused: plan.refusedCount })}</span>
              {plan.conflictCount > 0 && (
                <span>{t('progressImport.sinceExport.summaryConflicts', { conflicts: plan.conflictCount, open: plan.unresolvedConflictCount })}</span>
              )}
              {plan.appNewerCount > 0 && (
                <span>{t('progressImport.sinceExport.summaryAppNewer', { kept: plan.appNewerCount })}</span>
              )}
              {plan.plannedShiftCount > 0 && (
                <span>{t('progressImport.sinceExport.summaryPlannedShift', { shifted: plan.plannedShiftCount })}</span>
              )}
            </div>

            {plan.withoutExportStateCount > 0 && (
              <div className="alert alert--warning">
                {t('progressImport.sinceExport.missingState', { rows: plan.withoutExportStateCount })}
              </div>
            )}

            {conflictRows.length > 0 && (
              <div className="flex flex-col gap-2" data-ops-progress-conflicts>
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">{t('progressImport.sinceExport.sectionConflicts')}</p>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-text-secondary">{t('progressImport.sinceExport.allRows')}</span>
                    {renderChoiceButtons(
                      conflictRows.every(row => conflictChoices.get(row.rowNumber) === 'app') ? 'app'
                        : conflictRows.every(row => conflictChoices.get(row.rowNumber) === 'sheet') ? 'sheet' : undefined,
                      chooseAllConflicts,
                    )}
                  </div>
                </div>
                <p className="text-text-secondary">{t('progressImport.sinceExport.conflictIntro')}</p>
                {cappedConflicts.shown.map(row => (
                  <div
                    key={row.rowNumber}
                    data-ops-progress-row={row.rowNumber}
                    className="flex flex-col gap-1.5 border border-border rounded-[10px] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-text-primary">{row.taskLabel}</span>
                      {renderChoiceButtons(conflictChoices.get(row.rowNumber), choice => chooseConflict(row.rowNumber, choice))}
                    </div>
                    <ul className="flex flex-col gap-0.5 pl-4 list-disc text-text-secondary">
                      {row.conflicts?.map(conflict => (
                        <li key={conflict.field}>
                          {t('progressImport.sinceExport.conflictField', {
                            field: t(`progressImport.field.${conflict.field}`),
                            exported: showFieldValue(conflict.field, conflict.exported),
                            app: showFieldValue(conflict.field, conflict.app),
                            sheet: showFieldValue(conflict.field, conflict.sheet),
                          })}
                        </li>
                      ))}
                    </ul>
                    {row.outcome !== 'unresolved' && renderRowOutcome(row)}
                    {renderSinceExport(row)}
                  </div>
                ))}
                {cappedConflicts.hiddenCount > 0 && (
                  <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedConflicts.hiddenCount })}</span>
                )}
              </div>
            )}

            {detection && detection.order !== 'ambiguous' && detection.evidence === 'contradictoryNoSample' && (
              <div className="alert alert--warning flex items-center gap-2">
                <Icon id="status.warning" size={16} />
                {t('progressImport.dateOrderContradictory')}
              </div>
            )}

            {plan.ignoredOverrideRows.length > 0 && (
              <div className="alert alert--warning flex flex-col gap-1">
                <Icon id="status.warning" size={16} />
                {plan.ignoredOverrideRows.map(rowNumber => (
                  <span key={rowNumber}>{t('progressImport.overrideDropped', { row: rowNumber })}</span>
                ))}
              </div>
            )}

            {needsLinkRows.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="font-medium">{t('progressImport.sectionNeedsLink')}</p>
                {cappedNeedsLink.shown.map(row => {
                  const sheetRow = sheet?.rawRows.find(r => r.rowNumber === row.rowNumber);
                  const sheetLabel = [sheetRow?.wbsCode, sheetRow?.name].filter(Boolean).join(' ');
                  const sheetTaskId = sheetRow?.taskId
                    ? t('progressImport.sheetTaskId', { id: sheetRow.taskId })
                    : null;
                  return (
                    <div
                      key={row.rowNumber}
                      data-ops-progress-row={row.rowNumber}
                      className="flex flex-col gap-1.5 border border-border rounded-[10px] p-2.5"
                    >
                      <span className="font-medium text-text-primary break-words">
                        {sheetLabel || sheetTaskId || t('progressImport.sheetRowHint', { row: row.rowNumber })}
                      </span>
                      {renderRowOutcome(row)}
                      {sheetLabel && sheetTaskId && (
                        <span className="text-text-secondary break-all">{sheetTaskId}</span>
                      )}
                      <span className="text-text-secondary">
                        {t('progressImport.sheetRowHint', { row: row.rowNumber })}
                      </span>
                      <ProgressImportLinkPicker
                        tasks={tasks}
                        takenTaskIds={takenTaskIds}
                        value={overrides.get(row.rowNumber)}
                        currentTaskId={row.taskId}
                        onChange={taskId => setOverride(row.rowNumber, taskId)}
                      />
                    </div>
                  );
                })}
                {cappedNeedsLink.hiddenCount > 0 && (
                  <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedNeedsLink.hiddenCount })}</span>
                )}
              </div>
            )}

            {doubtfulRows.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="font-medium">{t('progressImport.sectionDoubtful')}</p>
                {cappedDoubtful.shown.map(row => (
                  <div
                    key={row.rowNumber}
                    data-ops-progress-row={row.rowNumber}
                    className="flex flex-col gap-1.5 border border-border rounded-[10px] p-2.5"
                  >
                    <span className="font-medium text-text-primary">{row.taskLabel}</span>
                    {renderRowOutcome(row)}
                    <div className="flex gap-2">
                      <button
                        onClick={() => row.taskId && setOverride(row.rowNumber, row.taskId)}
                        className="btn btn--sm btn--secondary"
                      >
                        {t('progressImport.confirmLink')}
                      </button>
                      <button
                        onClick={() => openPickerFor(row.rowNumber)}
                        className="btn btn--sm btn--secondary"
                      >
                        {t('progressImport.changeLink')}
                      </button>
                    </div>
                    {editingRows.has(row.rowNumber) && (
                      <ProgressImportLinkPicker
                        tasks={tasks}
                        takenTaskIds={takenTaskIds}
                        value={overrides.get(row.rowNumber)}
                        currentTaskId={row.taskId}
                        onChange={taskId => pickAndClosePicker(row.rowNumber, taskId)}
                      />
                    )}
                  </div>
                ))}
                {cappedDoubtful.hiddenCount > 0 && (
                  <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedDoubtful.hiddenCount })}</span>
                )}
              </div>
            )}

            {generalRows.length > 0 && (
              <div className="flex flex-col gap-2">
                {cappedGeneral.shown.map(row => (
                  <div
                    key={row.rowNumber}
                    data-ops-progress-row={row.rowNumber}
                    className="flex flex-col gap-1.5 border border-border rounded-[10px] p-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-text-primary">{row.taskLabel}</span>
                      {overrides.has(row.rowNumber) && (
                        <button onClick={() => clearOverride(row.rowNumber)} className="btn btn--sm btn--secondary">
                          {t('progressImport.clearLink')}
                        </button>
                      )}
                    </div>
                    {renderRowOutcome(row)}
                    {renderSinceExport(row)}
                  </div>
                ))}
                {cappedGeneral.hiddenCount > 0 && (
                  <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedGeneral.hiddenCount })}</span>
                )}
              </div>
            )}

            {appNewerRows.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="font-medium">{t('progressImport.sinceExport.sectionAppNewer')}</p>
                {cappedAppNewer.shown.map(row => (
                  <div
                    key={row.rowNumber}
                    data-ops-progress-row={row.rowNumber}
                    className="flex flex-col gap-1.5 border border-border rounded-[10px] p-2.5"
                  >
                    <span className="font-medium text-text-primary">{row.taskLabel}</span>
                    {renderSinceExport(row)}
                  </div>
                ))}
                {cappedAppNewer.hiddenCount > 0 && (
                  <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedAppNewer.hiddenCount })}</span>
                )}
              </div>
            )}

            {detection?.order === 'ambiguous' && (
              <button onClick={() => setStage('dateOrder')} className="btn btn--sm btn--secondary self-start">
                {t('progressImport.dateOrderBack')}
              </button>
            )}
          </div>
        )}

        {stage === 'result' && result && (
          <div className="flex flex-col gap-3">
            <p className="font-medium">{t('progressImport.resultTitle')}</p>
            <div className="flex flex-col gap-1 border border-border rounded-[10px] p-2.5">
              <span>{t('progressImport.summaryApplied', { applied: result.appliedCount })}</span>
              <span>{t('progressImport.summaryNoop', { noop: result.noopCount })}</span>
              <span>{t('progressImport.summaryNeedsLink', { needsLink: result.needsLinkCount })}</span>
              <span>{t('progressImport.summaryRefused', { refused: result.refusedCount })}</span>
            </div>
            {cappedRefusedResult.shown.map(row => (
              <div
                key={row.rowNumber}
                data-ops-progress-row={row.rowNumber}
                className="flex flex-col gap-1 border border-border rounded-[10px] p-2.5"
              >
                <span className="font-medium text-text-primary">
                  {row.taskLabel ?? t('progressImport.sheetRowHint', { row: row.rowNumber })}
                </span>
                {row.reason && <span style={{ color: 'var(--error)' }}>{t(`progressImport.reason.${row.reason}`)}</span>}
              </div>
            ))}
            {cappedRefusedResult.hiddenCount > 0 && (
              <span className="text-text-secondary">{t('progressImport.moreRows', { more: cappedRefusedResult.hiddenCount })}</span>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-end items-center gap-3 px-4 py-3 border-t border-border">
        {stage === 'preview' && plan && !preview && (
          <span role="status" className="mr-auto text-small text-text-secondary">{t('resource.leveling.calculating')}</span>
        )}
        {preview && preview.plan.unresolvedConflictCount > 0 && (
          <span className="mr-auto text-small text-text-secondary">{t('progressImport.sinceExport.chooseFirst')}</span>
        )}
        {stage === 'result' ? (
          <button onClick={close} className="btn btn--sm btn--primary">{t('progressImport.close')}</button>
        ) : (
          <>
            <button onClick={close} className="btn btn--sm btn--secondary">{t('cancel')}</button>
            {stage === 'preview' && (
              <button
                onClick={() => void confirm()}
                disabled={!canApply}
                className="btn btn--sm btn--primary"
              >
                {t('progressImport.confirm')}
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
