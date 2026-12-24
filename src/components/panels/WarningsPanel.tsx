import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore } from '@/state/appStore';
import { useDisplayDate, useTaskDateText } from '@/hooks/displayDate';
import { constraintDateField, taskDateFieldSide } from '@/state/migrations/minuteModel';
import { formatLagShort } from '@/utils/lagFormat';
import { formatExternalLagShort } from '@/engine/taskGrid/relationFormat';
import { effectiveExternalLinks } from '@/engine/scheduler/expandSummaryRelations';
import { parseableHourSuffix } from '@/utils/durationFormat';
import { localizeDecimalPoint } from '@/utils/reportNumber';
import { useLagShown } from '@/hooks/useDurationMeasure';
import { SEQUENCE_TYPE_OPTIONS } from '@/types/sequence';
import {
  collectScheduleWarnings, summarizeScheduleWarnings, hasScheduleWarningTarget,
  type ScheduleWarning, type ScheduleWarningFacts,
} from '@/engine/scheduler/scheduleWarnings';
import type { Sequence } from '@/types/sequence';
import { revealScheduleWarning } from '@/state/warningNavigation';
import { scheduleErrorText } from '@/i18n/scheduleErrors';
import type { Task } from '@/types/task';
import { usesExpectedFinish } from '@/engine/expectedFinish';
import { effectiveCalendarOf } from '@/utils/taskDuration';

/**
 * Waarschuwingenpaneel — de detailweergave achter de tellingen in de statusbalk.
 * Eén lijst met álle actieve waarschuwingen en rule-check-fouten uit de laatste berekening
 * (`cpmResult`) en de belasting (`resourceLoadResult`), elk met een navigeerbaar doel. Klik op een
 * rij = `revealScheduleWarning`: naar de taak springen, de relatie-taken selecteren, of de
 * histogramstrook op de resource zetten. De lijst zelf is een pure afleiding
 * (`collectScheduleWarnings`), gememoiseerd op precies de vijf invoeren — er wordt hier niets
 * herberekend en niets opgeslagen.
 *
 * Verouderd (`scheduleStale`) betekent: de rijen komen van de vórige solve. Dat wordt niet
 * verborgen maar benoemd, met de Bereken-knop ernaast — hetzelfde F5-pad als het lint.
 */
export function WarningsPanel() {
  const { t, i18n } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  const { t: tMenu } = useTranslation('menu');
  const lagShown = useLagShown();
  const dd = useDisplayDate();
  const taskDate = useTaskDateText();
  const tasks = useAppStore(s => s.tasks);
  const sequences = useAppStore(s => s.sequences);
  const resources = useAppStore(s => s.resources);
  const cpmResult = useAppStore(s => s.cpmResult);
  const resourceLoadResult = useAppStore(s => s.resourceLoadResult);
  const statusDate = useAppStore(s => s.project.statusDate);
  const expectedFinishInUse = useAppStore(s => usesExpectedFinish(s.project));
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const scheduleStale = useAppStore(s => s.scheduleStale);
  const activeTaskId = useAppStore(s => s.activeTaskId);
  const histogramResourceId = useAppStore(s => s.view.histogramResourceId);
  const recalculate = useAppStore(s => s.recalculate);

  const warnings = useMemo(
    () => collectScheduleWarnings({
      tasks, sequences, resources, cpmResult, resourceLoadResult,
      ...(statusDate ? { progress: {
        statusDate, usesExpectedFinish: expectedFinishInUse, calendarOf: task => effectiveCalendarOf(task, calendar, calendars),
      } } : {}),
    }),
    [tasks, sequences, resources, cpmResult, resourceLoadResult, statusDate, expectedFinishInUse, calendar, calendars],
  );
  const summary = useMemo(() => summarizeScheduleWarnings(warnings), [warnings]);

  const taskById = useMemo(() => {
    const m = new Map<string, Task>();
    for (const task of tasks) m.set(task.id, task);
    return m;
  }, [tasks]);
  const linksOf = useMemo(() => effectiveExternalLinks(tasks), [tasks]);
  const seqById = useMemo(() => {
    const m = new Map<string, Sequence>();
    for (const seq of sequences) m.set(seq.id, seq);
    return m;
  }, [sequences]);
  const resourceNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of resources) m.set(r.id, r.name || r.id);
    return m;
  }, [resources]);

  const taskLabel = (taskId: string): string => {
    const task = taskById.get(taskId);
    if (!task) return taskId;
    return task.wbsCode ? `${task.wbsCode} ${task.name}` : task.name;
  };

  // B4: een datum van een taak toont een tijd alleen als het moment midden op de werkdag valt. Zonder
  // taak (een verwijderde taak) blijft alleen de datum.
  const dateOfTask = (taskId: string | undefined, value: string | undefined, side: 'start' | 'end', milestoneOwn: boolean): string => {
    const task = taskId ? taskById.get(taskId) : undefined;
    return task ? taskDate(task, value, side, { milestoneOwn }) : dd.date(value);
  };

  const warningTaskId = (w: ScheduleWarning): string | undefined => (w.target.type === 'task' ? w.target.taskId : undefined);

  const constraintLabel = (facts: ScheduleWarningFacts, taskId: string | undefined): string => {
    if (!facts.constraintType) return '';
    const name = tTask(`constraintType.${facts.constraintType}`);
    const field = constraintDateField(facts.constraintType);
    const side = field ? taskDateFieldSide(field) : 'start';
    return facts.constraintDate ? `${name} ${dateOfTask(taskId, facts.constraintDate, side, false)}` : name;
  };

  const describe = (w: ScheduleWarning): string => {
    const f = w.facts;
    switch (w.kind) {
      case 'scheduleError': return t('warnings.kind.scheduleError', {
        message: scheduleErrorText({ error: f.message, errorInfo: f.errorInfo }, t),
      });
      case 'missedDeadline': return t('warnings.kind.missedDeadline', {
        deadline: dateOfTask(warningTaskId(w), f.deadline, 'end', false),
        finish: dateOfTask(warningTaskId(w), f.finish, 'end', true),
      });
      case 'violatedConstraint': return t('warnings.kind.constraintLogicConflict', { constraint: constraintLabel(f, warningTaskId(w)) });
      case 'externalSuccessorViolated': {
        const relType = f.relType ?? 'FS';
        const taskId = warningTaskId(w);
        // Ook een geërfde koppeling van de fase erboven (review #810).
        const owner = taskId ? taskById.get(taskId) : undefined;
        const link = owner ? linksOf(owner).find(l => l.id === f.externalLinkId) : undefined;
        const lag = link
          ? localizeDecimalPoint(formatExternalLagShort(link, parseableHourSuffix(t('duration.suffixHour')), owner ? lagShown.external(owner.id) : undefined), i18n.language)
          : '';
        // Het anker is de start (FS/SS) of het einde (FF/SF) van de externe opvolger; de eigen datum
        // is het einde (FS/FF) of de start (SS/SF) van deze taak.
        const anchorSide = relType === 'FS' || relType === 'SS' ? 'start' : 'end';
        const ownStart = relType === 'SS' || relType === 'SF';
        return t(`warnings.kind.externalSuccessorViolated${relType}`, {
          task: f.externalTaskName ?? '', project: f.externalProjectName ?? '', relation: `${relType}${lag}`,
          anchor: dateOfTask(taskId, f.anchor, anchorSide, false),
          own: ownStart ? dateOfTask(taskId, f.start, 'start', true) : dateOfTask(taskId, f.finish, 'end', true),
        });
      }
      case 'actualAfterStatusDate': return t('warnings.kind.actualAfterStatusDate', {
        date: f.start ? dateOfTask(warningTaskId(w), f.start, 'start', true) : dateOfTask(warningTaskId(w), f.finish, 'end', true),
        statusDate: dd.dateTime(f.statusDate),
      });
      case 'expectedFinishPassed': return t('warnings.kind.expectedFinishPassed', {
        date: dateOfTask(warningTaskId(w), f.finish, 'end', false), statusDate: dd.dateTime(f.statusDate),
      });
      case 'outOfSequence': return t('warnings.kind.outOfSequence');
      case 'truncatedLead': return t('warnings.kind.truncatedLead');
      case 'droppedSequence': return t('warnings.kind.droppedSequence');
      case 'hammockNoFinishDriver': return t('warnings.kind.hammockNoFinishDriver');
      case 'cappedTask': return t('warnings.kind.cappedTask');
      case 'externalLagCalendar': return t('warnings.kind.externalLagCalendar');
      case 'overallocation': {
        const count = f.days ?? 0;
        const nonWorking = f.nonWorkingDays ?? 0;
        const first = dd.date(f.firstDay);
        const last = dd.date(f.lastDay);
        // Alle overbezette dagen zijn vrije dagen van de resourcekalender ⇒ eigen tekst; een
        // mix van reden krijgt beide aantallen; puur over-capacity de gewone tekst.
        if (nonWorking > 0 && nonWorking === count) {
          return t('warnings.kind.overallocationNonWorkingDay', { count, first, last });
        }
        if (nonWorking > 0) {
          return t('warnings.kind.overallocationMixed', { count, nonWorking, first, last });
        }
        return t('warnings.kind.overallocation', { count, first, last });
      }
    }
  };

  const targetLabel = (w: ScheduleWarning): string => {
    const tg = w.target;
    switch (tg.type) {
      case 'task': return taskLabel(tg.taskId);
      case 'sequence': {
        const seq = seqById.get(tg.sequenceId);
        const type = seq ? (SEQUENCE_TYPE_OPTIONS.find(o => o.value === seq.type)?.label ?? seq.type) : '';
        // Weergave-only: het decimaalteken van de app-taal, net als het gezondheidsrapport.
        const lag = seq
          ? localizeDecimalPoint(formatLagShort(seq, parseableHourSuffix(t('duration.suffixHour')), lagShown.internal(seq)), i18n.language)
          : '';
        const relation = t('warnings.target.relation', {
          predecessor: taskLabel(tg.predecessorId), successor: taskLabel(tg.successorId),
        });
        return seq ? `${relation} (${type}${lag})` : relation;
      }
      case 'resource': return resourceNameById.get(tg.resourceId) ?? tg.resourceId;
      case 'project':
        return tg.taskIds.length > 0 ? tg.taskIds.map(taskLabel).join(' → ') : t('warnings.target.project');
    }
  };

  const isCurrent = (w: ScheduleWarning): boolean => {
    const tg = w.target;
    if (tg.type === 'task') return tg.taskId === activeTaskId;
    if (tg.type === 'sequence') return tg.successorId === activeTaskId;
    if (tg.type === 'resource') return tg.resourceId === histogramResourceId;
    return tg.taskIds.length > 0 && tg.taskIds[0] === activeTaskId;
  };

  const onReveal = (w: ScheduleWarning) => revealScheduleWarning(useAppStore.getState(), w);

  return (
    <div className="flex flex-col h-full !text-body" data-ops-warnings-panel>
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border text-text-secondary flex-shrink-0">
        <span className="flex-1 min-w-0 truncate" data-ops-warnings-summary>
          {cpmResult
            ? t('warnings.summary', { errors: summary.errors, warnings: summary.warnings })
            : t('warnings.noSchedule')}
        </span>
        {scheduleStale && (
          <span
            className="flex items-center gap-1 flex-shrink-0"
            style={{ color: 'var(--theme-warning-text)' }}
            title={t('warnings.stale')}
            data-ops-warnings-stale
          >
            <Icon id="status.warning" size={12} />
          </span>
        )}
        {(scheduleStale || !cpmResult) && (
          <button
            onClick={() => recalculate()}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-surface-hover text-text-primary flex-shrink-0"
            title={tMenu('ribbon.calculateTitle')}
          >
            <Icon id="solver.run" size={12} />
            <span>{tMenu('ribbon.calculate')}</span>
          </button>
        )}
      </div>

      {cpmResult && warnings.length === 0 ? (
        <div className="flex items-center gap-2 px-3 py-3 text-text-secondary" data-ops-warnings-empty>
          <Icon id="status.success" size={14} style={{ color: 'var(--success)' }} />
          <span>{t('warnings.empty')}</span>
        </div>
      ) : (
        <ul className="flex-1 overflow-y-auto m-0 p-0 list-none" role="list">
          {warnings.map(w => {
            const current = isCurrent(w);
            const error = w.severity === 'error';
            const label = targetLabel(w);
            const navigable = hasScheduleWarningTarget(w);
            const body = (
              <>
                {error
                  ? <Icon id="status.error" size={13} className="flex-shrink-0 mt-0.5" style={{ color: 'var(--error)' }} />
                  : <Icon id={w.kind === 'overallocation' ? 'status.resource-overallocated' : 'status.warning'} size={13} className="flex-shrink-0 mt-0.5" style={{ color: 'var(--theme-warning-text)' }} />}
                <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <span className="text-text-primary font-medium truncate">{label}</span>
                  <span className="text-text-secondary whitespace-normal break-words">{describe(w)}</span>
                </span>
              </>
            );
            return (
              <li key={w.id} className="border-b border-border">
                {navigable ? (
                  <button
                    onClick={() => onReveal(w)}
                    aria-current={current ? 'true' : undefined}
                    className={`w-full text-left flex items-start gap-2 px-3 py-1.5 hover:bg-surface-hover${current ? ' bg-surface-hover' : ''}`}
                    title={t('warnings.goTo', { target: label })}
                    data-ops-warning-id={w.id}
                    data-ops-warning-kind={w.kind}
                  >
                    {body}
                  </button>
                ) : (
                  // Een solverfout zonder doel (kalender zonder werkdagen, ongeldige datum): niets om
                  // naartoe te springen, dus ook geen knop die dat belooft.
                  <div
                    className="w-full text-left flex items-start gap-2 px-3 py-1.5"
                    data-ops-warning-id={w.id}
                    data-ops-warning-kind={w.kind}
                  >
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
