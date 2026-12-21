import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Select } from '@/components/common/Select';
import { computeCalendarHash, normalizeName } from '@/services/library/libraryOps';
import { useAppStore } from '@/state/appStore';
import type { WorkCalendar } from '@/types/calendar';
import type { CompanyPool } from '@/types/library';
import { Picker, useLabel } from './controls';

interface ImportProps {
  pool: CompanyPool;
  calendars: WorkCalendar[];
}

export function CalendarImport({ pool, calendars }: ImportProps) {
  const l = useLabel();
  const [picked, pick] = useState<string>();
  const eligible = calendars.filter(
    ({ libraryOrigin: origin }) =>
      !origin || (origin.companyId === pool.companyId && !pool.calendars.some((c) => c.id === origin.libraryItemId)),
  );
  const source = eligible.find((c) => c.id === picked);
  if (!eligible.length) return null;
  return (
    <>
      <button className="btn btn--secondary btn--sm" onClick={() => pick(eligible[0].id)}>
        <Icon id="calendar.promote" size={16} />
        {l('addFromProject')}
      </button>
      {source && (
        <CalendarTransfer
          key={source.id}
          pool={pool}
          calendars={calendars}
          source={source}
          options={eligible}
          pick={pick}
          close={() => pick(undefined)}
        />
      )}
    </>
  );
}

function CalendarTransfer({
  pool,
  calendars,
  source,
  options,
  pick,
  close,
}: ImportProps & {
  source: WorkCalendar;
  options: WorkCalendar[];
  pick: (id: string) => void;
  close: () => void;
}) {
  const l = useLabel();
  const project = useAppStore((s) => s.project.name);
  const matching = pool.calendars.filter((c) => normalizeName(c.name) === normalizeName(source.name));
  const identical = matching.filter((c) => computeCalendarHash(c) === computeCalendarHash(source));
  const link = identical.length === 1 ? identical[0] : undefined;
  const taken = new Set(
    [...pool.calendars, ...calendars.filter((c) => c.id !== source.id)].map((c) => normalizeName(c.name)),
  );
  const [name, rename] = useState(() => {
    if (!taken.has(normalizeName(source.name))) return source.name;
    const base = source.name + l('copy');
    let next = base;
    for (let i = 2; taken.has(normalizeName(next)); i++) next = base + ' ' + i;
    return next;
  });
  const [error, setError] = useState(false);
  const invalid = !link && (!normalizeName(name) || taken.has(normalizeName(name)));
  const holidayDiff = matching.length === 1 && source.holidays.length !== matching[0].holidays.length;
  const label = l('projectCalendar');

  function submit() {
    const s = useAppStore.getState();
    if (
      invalid ||
      s.project.companyId !== pool.companyId ||
      s.pools[pool.companyId] !== pool ||
      s.calendars !== calendars
    ) {
      return setError(true);
    }
    if (link) s.linkRecognizedItems([{ kind: 'calendar', projectId: source.id, poolId: link.id }]);
    const id = link?.id ?? s.promoteCalendarToPool(pool.companyId, source, name.trim());
    const current = useAppStore.getState().calendars.find((c) => c.id === source.id);
    if (!id || current?.libraryOrigin?.libraryItemId !== id) return setError(true);
    close();
  }

  return (
    <Picker
      title={l('addCalendarFromProject')}
      close={close}
      accept={link ? l('linkCalendar') : l('addAndLink')}
      disabled={invalid}
      submit={submit}
    >
      <dl className="rp-transfer">
        <dt>Project</dt>
        <dd>{project || l('untitled')}</dd>
        <dt>{label}</dt>
        <dd>
          {options.length === 1 ? (
            source.name
          ) : (
            <Select
              aria-label={label}
              value={source.id}
              onChange={pick}
              options={options.map((c) => ({ value: c.id, label: c.name }))}
            />
          )}
        </dd>
        <dt>{l('company')}</dt>
        <dd>{pool.companyName}</dd>
      </dl>
      {link ? (
        <p>{l('thisCompanyAlreadyHasAnIdentical')}</p>
      ) : (
        <>
          {!!matching.length && (
            <p>
              {holidayDiff
                ? l('theProjectCalendarHasProjectdaysHolidays', {
                    projectDays: source.holidays.length,
                    companyDays: matching[0].holidays.length,
                  })
                : l('thisNameIsAlreadyInUse')}{' '}
              {l('theExistingCompanyCalendarStaysUnchanged')}
            </p>
          )}
          <label className="rp-calendar-field">
            {l('nameInProjectAndCompany')}
            <input className="input" value={name} onChange={(e) => rename(e.target.value)} aria-invalid={invalid} />
            {invalid && (
              <span role="alert">{normalizeName(name) ? l('thisNameIsAlreadyInUseLabel') : l('enterAName')}</span>
            )}
          </label>
        </>
      )}
      {error && <span role="alert">{l('couldNotLinkTheCalendarCheck')}</span>}
    </Picker>
  );
}
