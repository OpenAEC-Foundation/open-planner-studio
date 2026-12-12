import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDisplayDate } from '@/hooks/displayDate';
import { useAppStore } from '@/state/appStore';
import { finishAdvice, planHasProgress, provisionalStart } from '@/state/finishAdvice';
import { formatReportNumber } from '@/utils/reportNumber';

interface Props {
  startDate: string;
  endDate: string;
  settingsChanged: boolean;
  onChoose: (date: string) => void;
}

export function ProjectFinishAdvice({ startDate, endDate, settingsChanged, onChoose }: Props) {
  const { t, i18n } = useTranslation('menu', { keyPrefix: 'projectInfo.finish' });
  const { t: common } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  const dd = useDisplayDate();
  const project = useAppStore(s => s.project);
  const initial = useAppStore(provisionalStart);
  const tasks = useAppStore(s => s.tasks);
  const seed = useMemo(() => initial && !planHasProgress(tasks) ? initial : undefined, [initial, tasks]);
  const sequences = useAppStore(s => s.sequences);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const input = useMemo(() => ({
    project: { ...project, startDate, endDate }, tasks, sequences, calendar, calendars,
  }), [project, startDate, endDate, tasks, sequences, calendar, calendars]);
  const [checked, setChecked] = useState<{ input: typeof input; advice: ReturnType<typeof finishAdvice> }>();
  const advice = checked?.input === input ? checked.advice : undefined;

  if (settingsChanged || (!seed && startDate !== project.startDate)) return <p className="settings-hint">{t('changed')}</p>;
  if (!advice) return (
    <div className="flex flex-col gap-1">
      <button type="button" className="btn btn--secondary btn--sm self-start"
        onClick={() => setChecked({ input, advice: finishAdvice(input, seed) })}
        onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation(); }}>
        {t(seed && !startDate ? 'back' : 'check')}
      </button>
      {seed && startDate && <p className="settings-hint">{t('apply')}</p>}
    </div>
  );
  if (advice.kind === 'empty') return <p className="settings-hint">{t(seed ? 'empty' : 'noWork')}</p>;
  if (advice.kind === 'error') return <p className="alert alert--warning">{t('error')}</p>;

  const { latest, late, daysLate, reason, path, conflict, constraint } = advice;
  const cause = reason === 'statusDate' ? common('scheduleShift.reason.statusDate', { date: dd.date(project.statusDate) })
    : reason === 'constraint' && constraint ? tTask(`constraintType.${constraint.type}`)
    : reason === 'constraint' ? common('scheduleShift.reason.constraintPlain')
    : reason === 'leveling' ? common('scheduleShift.reason.resourceLeveling')
    : reason && reason !== 'other' ? common(`scheduleShift.reason.${reason}`) : '';
  const sourceDate = reason === 'constraint' ? constraint?.date : reason === 'statusDate' ? undefined : advice.from;
  const chain = path.length > 4 ? ['…', ...path.slice(-2)] : path.slice(1);
  return (
    <div role="status" data-ops-finish-advice className="flex flex-col gap-1 border-s-2 border-accent ps-2 text-body">
      {latest && <strong>{t('latest', { start: dd.date(latest) })}</strong>}
      {(!conflict || late) && (
        <p className={late ? 'font-medium text-error' : ''}>
          {t(late ? 'late' : 'fits', { finish: dd.dateTime(advice.finish) })}
          {daysLate > 0 && <> {common('scheduleShift.deliveryLater', { count: daysLate, days: formatReportNumber(daysLate, i18n.language) })}</>}
        </p>
      )}
      {conflict && <p className="alert alert--warning">{t('conflict', { task: conflict })}</p>}
      <p className="break-words">
        {t('driver')} · {path[0]}
        {cause && <> ({cause}{sourceDate && ` ${dd.dateTime(sourceDate)}`})</>}
        {chain.map((name, i) => <span key={i}> → {name}</span>)}
      </p>
      <p className="settings-hint">{t('basis', { target: dd.dateTime(advice.target), calendar: calendar.name })}</p>
      {advice.progress && <p className="settings-hint">{t('actual')}</p>}
      {latest && (
        <button type="button" className="btn btn--secondary btn--sm self-start" onClick={() => onChoose(latest)}
          onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation(); }}>
          {t('use')}
        </button>
      )}
      {seed && (latest || startDate) && <p className="settings-hint">{t('apply')}</p>}
    </div>
  );
}
