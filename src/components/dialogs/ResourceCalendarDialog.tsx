import { useLabel } from '../companyWorkspace/controls';
import { normalizeName } from '@/services/library/libraryOps';
import { useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import type { WorkCalendar } from '@/types/calendar';
import { createNewCalendar } from '@/engine/calendar/defaultCalendar';
import { generateId } from '@/utils/id';
import { computeGenerateSpan } from '@/engine/calendar/generateCalendarHolidays';
import { CalendarForm } from './CalendarForm';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { calendarScalarBreakIssue } from '@/utils/effectiveWorkTime';
import { calendarHasHolidayIssue, withCanonicalHolidayEnds } from '@/utils/holidayRange';
import { runTogether } from '@/state/runCommand';
import { libraryWithProjectCalendar } from '@/state/syncProjectCalendar';
import { resourceUpdate } from '@/commands/resources';
import { RESOURCE_CALENDAR_HELP_ARTICLE_ID } from '@/state/helpArticles';

export function ResourceCalendarDialog({
  companyName,
  calendarId,
  poolCompanyId,
  linkResourceId,
  onClose,
}: {
  companyName?: string;
  calendarId?: string;
  poolCompanyId?: string;
  linkResourceId?: string;
  onClose: () => void;
}) {
  const l = useLabel();
  const { t: tCommon } = useTranslation('common');
  const resourceCalendars = useAppStore(s => s.calendars);
  const pools = useAppStore(s => s.pools);
  const project = useAppStore(s => s.project);
  const calculatedEnd = useAppStore(s => s.cpmResult?.projectEnd);
  const projectYearSpan = computeGenerateSpan(project.startDate, project.endDate || undefined, calculatedEnd);

  const sourceCalendars = poolCompanyId ? (pools[poolCompanyId]?.calendars ?? []) : resourceCalendars;
  const existing = calendarId ? sourceCalendars.find(c => c.id === calendarId) : undefined;

  const [draft, setDraft] = useState<WorkCalendar>(() =>
    existing
      ? structuredClone(existing)
      : { ...createNewCalendar(tCommon('resource.calendarDialog.title')), id: generateId('rescal') },
  );
  const [scalarTimeTextInvalid, setScalarTimeTextInvalid] = useState(false);
  const [initialDraft] = useState(() => JSON.stringify(draft));

  const linkedCount=useAppStore(s=>{
    if(!companyName||!existing||!poolCompanyId)return 0;
    const uses=(cal:WorkCalendar)=>cal.libraryOrigin?.companyId===poolCompanyId&&cal.libraryOrigin.libraryItemId===existing.id;
    return Number(s.calendars.some(uses))+s.documents.filter(d=>d.payload?.calendars.some(uses)).length;
  });
  const duplicate = companyName !== undefined && sourceCalendars.some(c =>
    c.id !== calendarId && normalizeName(c.name) === normalizeName(draft.name) && draft.name !== existing?.name);
  const invalid = duplicate || (companyName !== undefined && !normalizeName(draft.name)) || scalarTimeTextInvalid || calendarScalarBreakIssue(draft) !== undefined
    || calendarHasHolidayIssue(draft);

  const handleApply = async (): Promise<boolean> => {
    if (invalid) return false;
    const saved = withCanonicalHolidayEnds(draft);
    if (poolCompanyId) {
      const { id: _id, libraryOrigin: _origin, ...calendar } = saved;
      const edit = {
        id: 'library.editCalendars' as const,
        params: { companyId: poolCompanyId, actions: [existing ? { action: 'update', id: existing.id, ...calendar } : { action: 'create', tempId: 'tmp-calendar', ...calendar }] },
      };
      const link = !existing && linkResourceId
        ? [{ id: 'library.editResources' as const, params: { companyId: poolCompanyId, actions: [resourceUpdate(linkResourceId, { calendarId: 'tmp-calendar' })] } }]
        : [];
      if (!(await runTogether([edit, ...link]))) return false;
    } else {
      const state = useAppStore.getState();
      const calendars = libraryWithProjectCalendar(state);
      const projectDefaultId = state.project.calendarId;
      const replaceAll = {
        id: 'calendar.replaceAll' as const,
        params: { calendars: existing ? calendars.map(c => (c.id === existing.id ? saved : c)) : [...calendars, saved], projectDefaultId },
      };
      const link = !existing && linkResourceId
        ? [{ id: 'resource.edit' as const, params: { actions: [resourceUpdate(linkResourceId, { calendarId: saved.id })] } }]
        : [];
      if (!(await runTogether([replaceAll, ...link]))) return false;
    }
    onClose();
    return true;
  };

  return (
    <Dialog
      onCancel={onClose}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[600px] max-h-[90vh] flex flex-col overflow-hidden"
    >
        <DialogHeader
          title={companyName ? (l('companyCalendar')) + ' · ' + companyName
            : tCommon('resource.calendarDialog.title')}
          onClose={onClose}
          help={{
            articleId: RESOURCE_CALENDAR_HELP_ARTICLE_ID,
            confirmLeave: {
              dirty: JSON.stringify(draft) !== initialDraft,
              onSave: (openHelp) => { if (invalid) return false; void handleApply().then((saved) => { if (saved) openHelp(); }); return 'later'; },
            },
          }}
        />

        {linkedCount>0&&<p className="px-4 py-2 text-text-secondary">{l('changesAffectTheseOpenProjects')} · {linkedCount}</p>}
        <CalendarForm
          draft={draft}
          onChange={patch => setDraft(d => ({ ...d, ...patch }))}
          onScalarTimeValidityChange={setScalarTimeTextInvalid}
          projectYearSpan={projectYearSpan}
        />

        {duplicate && <p className="px-4 py-2 text-body" role="alert">
          {l('thisCompanyAlreadyHasACalendar')}
        </p>}
        <div className="flex justify-end gap-3 px-4 py-3 border-t border-border">
          <button onClick={onClose} className="btn btn--sm btn--secondary">
            {tCommon('cancel')}
          </button>
          <button onClick={() => void handleApply()} disabled={invalid} className="btn btn--sm btn--primary shadow-[var(--shadow-glow)] disabled:opacity-40">
            {tCommon('apply')}
          </button>
        </div>
    </Dialog>
  );
}
