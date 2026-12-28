import { errorText } from '@/utils/errors';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { resourceIsLevelable } from '@/types/resource';
import type { LevelingResult } from '@/engine/scheduler/ResourceLeveler';
import { useDisplayDate, useTaskIdDateText } from '@/hooks/displayDate';
import { calendarClock, momentLabel } from '@/utils/taskDateLabel';
import { LEVELING_REASON_KEY } from '@/utils/levelingReasonKey';
import { levelInBackground, LevelingCancelledError, type BackgroundLeveling } from '@/services/leveling/backgroundLeveling';
import { LEVELING_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { LevelingPreviewTable } from './LevelingPreviewTable';
import { keepLevelingResult } from '@/state/levelingResultMemo';
import { runShowingRefusal } from '@/state/runCommand';

export function LevelingDialog() {
  const { t, i18n } = useTranslation('common');
  const resources = useAppStore(s => s.resources);
  const tasks = useAppStore(s => s.tasks);
  const dd = useDisplayDate();
  const taskDate = useTaskIdDateText();
  const projectCalendar = useAppStore(s => s.calendar);
  const fmtEnd = (iso: string) => (iso ? dd.dateTime(momentLabel(calendarClock(projectCalendar), iso, 'end')) : '—');
  const fmtStart = (taskId: string, iso: string) => (iso ? taskDate(taskId, iso, 'start') : '—');
  const cpmResult = useAppStore(s => s.cpmResult);
  const levelingInput = useAppStore(s => s.levelingInput);
  const setUI = useAppStore(s => s.setUI);

  const renewables = useMemo(() => resources.filter(resourceIsLevelable), [resources]);

  const [constrainToFloat, setConstrainToFloat] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(renewables.map(r => r.id)));
  const [result, setResult] = useState<LevelingResult | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const runRef = useRef<BackgroundLeveling | null>(null);
  const previewStillValidRef = useRef<() => boolean>(() => false);
  useEffect(() => () => { runRef.current?.cancel(); }, []);
  const resetResult = () => {
    runRef.current?.cancel();
    runRef.current = null;
    setRunning(false);
    setProblem(null);
    setResult(null);
  };

  const close = () => setUI({ showLevelingDialog: false });
  const selectedRenewableIds = () => renewables.filter(r => selectedIds.has(r.id)).map(r => r.id);

  const needsCPM = !cpmResult || !!cpmResult.error;

  const toggleResource = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    resetResult();
  };

  const calculate = () => {
    if (needsCPM || running) return;
    const options = { constrainToFloat, resourceIds: selectedRenewableIds() };
    const input = levelingInput(options);
    if (!input) return;
    const seen = useAppStore.getState();
    const unchanged = () => {
      const now = useAppStore.getState();
      return now.tasks === seen.tasks && now.sequences === seen.sequences && now.resources === seen.resources
        && now.assignments === seen.assignments && now.calendar === seen.calendar
        && now.calendars === seen.calendars && now.cpmResult === seen.cpmResult
        && now.project === seen.project;
    };
    const run = levelInBackground(input);
    runRef.current = run;
    setRunning(true);
    setProblem(null);
    setResult(null);
    run.result
      .then((levelled) => {
        if (runRef.current !== run) return;
        if (unchanged()) {
          keepLevelingResult(seen, options, levelled);
          previewStillValidRef.current = unchanged;
          setResult(levelled);
        } else setProblem(t('resource.leveling.staleResult'));
      })
      .catch((error: unknown) => {
        if (runRef.current !== run || error instanceof LevelingCancelledError) return;
        setProblem(t('resource.leveling.failed', { message: errorText(error) }));
      })
      .finally(() => {
        if (runRef.current === run) { runRef.current = null; setRunning(false); }
      });
  };

  const stop = () => {
    const run = runRef.current;
    runRef.current = null;
    run?.cancel();
    setRunning(false);
  };

  const apply = async (): Promise<boolean> => {
    if (!result || running) return false;
    if (!previewStillValidRef.current()) {
      setResult(null);
      setProblem(t('resource.leveling.staleResult'));
      return false;
    }
    const applied = await runShowingRefusal('resource.level', { constrainToFloat, resourceIds: selectedRenewableIds() });
    if (applied.ok) close();
    return applied.ok;
  };

  const rows = useMemo(() => {
    if (!result) return [];
    const tasksById = new Map(tasks.map(task => [task.id, task]));
    return Object.entries(result.shifts).map(([taskId, shift]) => {
      const task = tasksById.get(taskId);
      return { taskId, name: task?.name || taskId, oldStart: shift.oldStart, newStart: shift.newStart, delay: shift.delta };
    }).sort((a, b) => a.oldStart.localeCompare(b.oldStart));
  }, [result, tasks]);

  const conflicts = result ? Object.entries(result.unresolved) : [];
  const endChanged = result ? result.projectEndBefore !== result.projectEndAfter : false;

  const numberFmt = useMemo(
    () => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }),
    [i18n.language],
  );

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[720px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-leveling-dialog': true }}
    >
        <DialogHeader
          title={t('resource.leveling.dialogTitle')}
          onClose={close}
          help={{ articleId: LEVELING_HELP_ARTICLE_ID, confirmLeave: { onSave: (openHelp) => { void apply().then((applied) => { if (applied) openHelp(); }); return 'later'; } } }}
        />

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 text-small leading-4">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={constrainToFloat}
              onChange={e => { setConstrainToFloat(e.target.checked); resetResult(); }}
              className="mt-0.5 accent-accent"
            />
            <span>{t('resource.leveling.constrainToFloat')}</span>
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="!text-small uppercase tracking-wide" style={{ color: 'var(--theme-text-muted)' }}>
              {t('resource.leveling.resourceSelect')}
            </span>
            {renewables.length === 0 ? (
              <span className="text-text-secondary">{t('resource.panel.empty')}</span>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {renewables.map(r => (
                  <label key={r.id} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(r.id)}
                      onChange={() => toggleResource(r.id)}
                      className="accent-accent"
                    />
                    <span>{r.name || r.id}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {needsCPM && (
            <div className="!text-body" style={{ color: 'var(--error)' }}>
              {t('resource.leveling.needsCPM')}
            </div>
          )}

          <div className="flex items-center gap-3">
            {running ? (
              <>
                <button onClick={stop} className="btn btn--sm btn--secondary">
                  {t('resource.leveling.stop')}
                </button>
                <span className="text-text-secondary" role="status">{t('resource.leveling.calculating')}</span>
              </>
            ) : (
              <button
                onClick={calculate}
                disabled={needsCPM || selectedIds.size === 0}
                className="btn btn--sm btn--secondary disabled:opacity-40"
              >
                {t('resource.leveling.calculate')}
              </button>
            )}
          </div>
          {problem && (
            <div className="!text-body" role="alert" style={{ color: 'var(--error)' }}>{problem}</div>
          )}

          {result && (
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              <div className="!text-body" style={{ color: endChanged ? 'var(--error)' : 'var(--theme-text-dim)' }}>
                {endChanged
                  ? t('resource.leveling.projectEndChanged', { before: fmtEnd(result.projectEndBefore), after: fmtEnd(result.projectEndAfter) })
                  : t('resource.leveling.projectEndUnchanged', { date: fmtEnd(result.projectEndAfter) })}
              </div>

              {rows.length === 0 && conflicts.length === 0 && (
                <div className="text-text-secondary">{t('resource.leveling.noChanges')}</div>
              )}
              {rows.length > 0 && <LevelingPreviewTable rows={rows} formatStart={fmtStart} />}

              {conflicts.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="ui-card-header !text-small !leading-4" style={{ color: 'var(--error)' }}>
                    {t('resource.leveling.remainingConflicts')}
                  </span>
                  <span className="!text-small text-text-secondary">{t('resource.leveling.remainingConflictsHint')}</span>
                  {conflicts.map(([taskId, days]) => {
                    const task = tasks.find(t => t.id === taskId);
                    const reason = result?.unresolvedReasons[taskId];
                    const intrinsic = result?.intrinsicOverruns?.[taskId];
                    let explain: string | null = null;
                    if (reason === 'INTRINSIC_OVERRUN' && intrinsic) {
                      explain = t(LEVELING_REASON_KEY.INTRINSIC_OVERRUN, {
                        resource: resources.find(r => r.id === intrinsic.resourceId)?.name || intrinsic.resourceId,
                        peak: numberFmt.format(intrinsic.peak),
                        capacity: numberFmt.format(intrinsic.capacity),
                      });
                    } else if (reason && reason !== 'INTRINSIC_OVERRUN') {
                      explain = t(LEVELING_REASON_KEY[reason]);
                    }

                    return (
                      <div key={taskId} className="flex flex-col gap-0.5">
                        <div className="flex items-center justify-between !text-body">
                          <span className="truncate" style={{ maxWidth: 360 }}>{task?.name || taskId}</span>
                          <span style={{ color: 'var(--error)' }}>{t('resource.leveling.conflictDays', { count: days.length })}</span>
                        </div>
                        {explain && (
                          <span className="!text-small pl-3" style={{ color: 'var(--error)' }}>{explain}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 px-4 py-3 border-t border-border">
          <button onClick={close} className="btn btn--sm btn--secondary">
            {t('resource.leveling.cancel')}
          </button>
          <button
            onClick={() => void apply()}
            disabled={!result || running}
            className="btn btn--sm btn--primary shadow-[var(--shadow-glow)] disabled:opacity-40"
          >
            {t('resource.leveling.apply')}
          </button>
        </div>
    </Dialog>
  );
}
