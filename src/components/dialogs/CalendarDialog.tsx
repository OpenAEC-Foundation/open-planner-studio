import { useCallback, useLayoutEffect, useState, type KeyboardEvent } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import type { WorkCalendar } from '@/types/calendar';
import { createNewCalendar } from '@/engine/calendar/defaultCalendar';
import { generateId } from '@/utils/id';
import { computeGenerateSpan } from '@/engine/calendar/generateCalendarHolidays';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { CalendarForm } from './CalendarForm';
import type { WorkTimeSessionStart } from '@/services/subdayIo';
import { calendarScalarBreakIssue } from '@/utils/effectiveWorkTime';
import { calendarHasHolidayIssue } from '@/utils/holidayRange';
import { runShowingRefusal } from '@/state/runCommand';
import { libraryWithProjectCalendar } from '@/state/syncProjectCalendar';
import { mergeCalendarDialogEdits, type CalendarLibrary } from '@/state/calendarDialogMerge';
import { CALENDARS_HELP_ARTICLE_ID } from '@/state/helpArticles';

const calendarInvalid = (calendar: WorkCalendar): boolean =>
  calendarScalarBreakIssue(calendar) !== undefined || calendarHasHolidayIssue(calendar);

function shownDefaultId(calendars: readonly WorkCalendar[], chosenId: string | null, openedDefaultId: string): string {
  if (chosenId !== null) return chosenId;
  return calendars.some(c => c.id === openedDefaultId) ? openedDefaultId : calendars[0]?.id ?? openedDefaultId;
}

export function CalendarDialog() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const project = useAppStore(s => s.project);
  const calculatedEnd = useAppStore(s => s.cpmResult?.projectEnd);
  const setUI = useAppStore(s => s.setUI);

  const [ready, setReady] = useState(false);
  const [localCalendars, setLocalCalendars] = useState<WorkCalendar[]>([]);
  const [chosenDefaultId, setChosenDefaultId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scalarTimeTextInvalid, setScalarTimeTextInvalid] = useState(false);
  const [enterCommitRequested, setEnterCommitRequested] = useState(false);
  const [committedSnapshot, setCommittedSnapshot] = useState('');
  const [sessionStarts, setSessionStarts] = useState<Record<string, WorkTimeSessionStart>>({});
  const [opened, setOpened] = useState<CalendarLibrary>({ calendars: [], projectDefaultId: project.calendarId });

  const startFromStore = useCallback((keepSelectedId: string | null) => {
    const st = useAppStore.getState();
    const cals = structuredClone(libraryWithProjectCalendar(st)) as WorkCalendar[];
    setLocalCalendars(cals);
    setChosenDefaultId(null);
    setOpened({ calendars: cals, projectDefaultId: st.project.calendarId });
    const keep = cals.find(c => c.id === keepSelectedId) ?? cals.find(c => c.id === st.project.calendarId) ?? cals[0];
    setSelectedId(keep?.id ?? null);
    setCommittedSnapshot(JSON.stringify([cals, st.project.calendarId]));
    setReady(true);
  }, []);

  useLayoutEffect(() => startFromStore(null), [startFromStore]);

  const localProjectId = shownDefaultId(localCalendars, chosenDefaultId, opened.projectDefaultId);

  const selected = localCalendars.find(c => c.id === selectedId) ?? null;
  const invalid = scalarTimeTextInvalid || localCalendars.some(calendarInvalid);
  const projectYearSpan = computeGenerateSpan(project.startDate, project.endDate || undefined, calculatedEnd);

  const cancel = () => setUI({ showCalendarDialog: false });

  const commit = useCallback(async (): Promise<boolean> => {
    const st = useAppStore.getState();
    const merged = mergeCalendarDialogEdits(
      opened,
      { calendars: localCalendars, chosenDefaultId },
      { calendars: libraryWithProjectCalendar(st), projectDefaultId: st.project.calendarId },
    );
    const saved = await runShowingRefusal('calendar.replaceAll', { calendars: merged.calendars, projectDefaultId: merged.projectDefaultId, calculate: true });
    if (!saved.ok) return false;
    if (merged.editedButDeletedMeanwhile.length > 0) {
      useAppStore.getState().notify({
        severity: 'error',
        messageKey: 'notifications.calendarDeletedMeanwhile',
        params: { names: merged.editedButDeletedMeanwhile.join(', ') },
      });
    }
    startFromStore(selectedId);
    return true;
  }, [opened, localCalendars, chosenDefaultId, selectedId, startFromStore]);
  const dirty = ready && JSON.stringify([localCalendars, localProjectId]) !== committedSnapshot;

  const confirm = async (): Promise<boolean> => {
    if (invalid) return false;
    const saved = await commit();
    if (saved) setUI({ showCalendarDialog: false });
    return saved;
  };

  const commitOnInputEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target;
    const ownsEnter = target instanceof HTMLButtonElement
      || target instanceof HTMLSelectElement
      || (target instanceof HTMLInputElement
        && ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].includes(target.type));
    if (ownsEnter) {
      event.stopPropagation();
      return;
    }
    if (!(target instanceof HTMLInputElement) || target.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    setEnterCommitRequested(true);
  };

  useLayoutEffect(() => {
    if (!enterCommitRequested) return;
    setEnterCommitRequested(false);
    if (!invalid) void commit();
  }, [enterCommitRequested, invalid, commit]);

  const handleNew = () => {
    const cal: WorkCalendar = { ...createNewCalendar(tCommon('calendar.library.new')), id: generateId('cal') };
    setLocalCalendars(cs => [...cs, cal]);
    setSelectedId(cal.id);
  };

  const handleDuplicate = () => {
    if (!selected) return;
    const dup: WorkCalendar = {
      ...structuredClone(selected),
      id: generateId('cal'),
      name: `${selected.name} (${tCommon('calendar.library.duplicate').toLowerCase()})`,
    };
    setLocalCalendars(cs => [...cs, dup]);
    setSelectedId(dup.id);
  };

  const handleRemove = () => {
    if (!selected || localCalendars.length <= 1) return;
    const removedId = selected.id;
    const remaining = localCalendars.filter(c => c.id !== removedId);
    const nextChosenId = chosenDefaultId === removedId ? null : chosenDefaultId;
    const nextProjectId = shownDefaultId(remaining, nextChosenId, opened.projectDefaultId);
    setLocalCalendars(remaining);
    setChosenDefaultId(nextChosenId);
    if (selectedId === removedId) {
      setSelectedId(remaining.find(c => c.id === nextProjectId)?.id ?? remaining[0]?.id ?? null);
    }
  };

  const handleSetDefault = () => {
    if (!selected) return;
    setChosenDefaultId(selected.id);
  };

  const patchSelected = (patch: Partial<WorkCalendar>) => {
    if (!selectedId) return;
    if (selected) {
      const before = { workTime: selected.workTime, hoursPerDay: selected.hoursPerDay };
      setSessionStarts(m => (m[selectedId] ? m : { ...m, [selectedId]: before }));
    }
    setLocalCalendars(cs => cs.map(c => (c.id === selectedId ? { ...c, ...patch } : c)));
  };

  return (
    <Dialog
      onCancel={cancel}
      onConfirm={() => void confirm()}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[860px] max-h-[90vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-calendar-dialog': true, onKeyDown: commitOnInputEnter }}
    >
        <DialogHeader
          title={tCommon('calendar.library.title')}
          onClose={cancel}
          help={{
            articleId: CALENDARS_HELP_ARTICLE_ID,
            confirmLeave: { dirty, onSave: (openHelp) => { if (invalid) return false; void confirm().then((saved) => { if (saved) openHelp(); }); return 'later'; } },
          }}
        />

        <div className="flex flex-1 overflow-hidden">
          <div className="w-[220px] border-r border-border flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto py-2">
              {localCalendars.map(cal => {
                const isDefault = cal.id === localProjectId;
                const isSelected = cal.id === selectedId;
                return (
                  <button
                    key={cal.id}
                    onClick={() => setSelectedId(cal.id)}
                    className={
                      'w-full text-left px-3 py-2 text-small leading-4 flex items-center gap-1.5 ' +
                      (isSelected ? 'bg-accent/10 text-text-primary' : 'text-text-secondary hover:bg-surface-hover')
                    }
                    data-ops-calendar-row={cal.id}
                  >
                    {isDefault && <Icon id="status.project-calendar" size={11} className="shrink-0" />}
                    <span className="truncate flex-1">{cal.name || tCommon('calendar.library.new')}</span>
                    {calendarInvalid(cal) && (
                      <span role="img" className="shrink-0 text-red-600" title={tCommon('calendar.library.invalid')}
                        aria-label={tCommon('calendar.library.invalid')} data-ops-calendar-row-invalid>
                        <Icon id="status.error" size={11} aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-1 p-2 border-t border-border">
              <button onClick={handleNew} className="btn btn--sm btn--secondary flex-1 flex items-center justify-center gap-1" title={tCommon('calendar.library.new')}>
                <Icon id="calendar.new" size={12} />
              </button>
              <button onClick={handleDuplicate} disabled={!selected} className="btn btn--sm btn--secondary flex-1 flex items-center justify-center gap-1 disabled:opacity-40" title={tCommon('calendar.library.duplicate')}>
                <Icon id="calendar.duplicate" size={12} />
              </button>
              <button
                onClick={handleRemove}
                disabled={!selected || localCalendars.length <= 1}
                className="btn btn--sm btn--secondary flex-1 flex items-center justify-center gap-1 disabled:opacity-40"
                title={tCommon('delete')}
              >
                <Icon id="edit.delete" size={12} />
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col overflow-hidden">
            {ready && selected ? (
              <>
                <div className="flex items-center justify-between px-4 pt-3">
                  {localProjectId === selected.id ? (
                    <span className="!text-body font-medium text-accent flex items-center gap-1">
                      <Icon id="status.project-calendar" size={11} />
                      {tCommon('calendar.library.project')}
                    </span>
                  ) : (
                    <button onClick={handleSetDefault} className="btn btn--sm btn--secondary">
                      {tCommon('calendar.library.setDefault')}
                    </button>
                  )}
                </div>
                <CalendarForm
                  key={selected.id}
                  draft={selected}
                  onChange={patchSelected}
                  onScalarTimeValidityChange={setScalarTimeTextInvalid}
                  projectYearSpan={projectYearSpan}
                  sessionStart={sessionStarts[selected.id] ?? selected}
                  onSessionStartChange={start => setSessionStarts(m => ({ ...m, [selected.id]: start }))}
                />
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-small leading-4 text-text-secondary">
                {tMenu('ribbon.calendarDialog.noHolidays')}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-3 px-4 py-3 border-t border-border">
          <button onClick={cancel} className="btn btn--sm btn--secondary" data-ops-cal-cancel>
            {tCommon('cancel')}
          </button>
          <button onClick={() => void confirm()} disabled={invalid}
            className="btn btn--sm btn--primary shadow-[var(--shadow-glow)] disabled:opacity-40" data-ops-cal-apply>
            {tCommon('apply')}
          </button>
        </div>
    </Dialog>
  );
}
