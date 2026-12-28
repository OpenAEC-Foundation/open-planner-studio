import { useTranslation } from 'react-i18next';
import { Timeline } from './Timeline';
import { Columns, drag, useLayout } from './GridControls';
import { Icon } from '@/components/icons';
import { Search, useLabel } from './controls';
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppStore } from '@/state/appStore';

import { maxUnitsOn } from '@/engine/scheduler/ResourceLoad';
import { localTodayIso, parseDate } from '@/utils/dateUtils';
import { resourceHasLoad, type Resource } from '@/types/resource';
import type { CompanyPool } from '@/types/library';
import type { OccupancyDocInput, OccupancyRow } from '@/services/library/occupancy';
import { useCompanyWorkspace, type Selection } from './state';

const load = (row: OccupancyRow, iso: string) => row.docs.reduce((sum, d) => sum + (d.dailyLoad[iso] ?? 0), 0);
const missing = (row: OccupancyRow) => row.docs.some((d) => !d.counted);
const first = (row: OccupancyRow) => row.docs.flatMap((d) => (d.firstDay ? [d.firstDay] : [])).sort()[0];
export function Occupancy({
  pool,
  rows,
  included,
  excluded,
  docColors,
  chart,
  open,
}: {
  pool: CompanyPool;
  rows: OccupancyRow[];
  included: OccupancyDocInput[];
  excluded: OccupancyDocInput[];
  docColors: Map<string, string>;
  chart: (row: OccupancyRow, item: Resource) => ReactNode;
  open: (docId: string, taskId: string) => void;
}) {
  const { i18n } = useTranslation();
  const l = useLabel();
  const locale = i18n.language;
  const units = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 8 }).format, [locale]);
  const shortDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format,
    [locale],
  );
  const weekDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format,
    [locale],
  );
  const fullDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format,
    [locale],
  );
  const day = (iso: string, long = false) => (long ? fullDate : weekDate)(parseDate(iso));
  const range = (start: string, end: string) => {
    const differentYears = start.slice(0, 4) !== end.slice(0, 4);
    const format = (iso: string) => shortDate(parseDate(iso)) + (differentYears ? ' ' + iso.slice(0, 4) : '');
    return format(start) + ' – ' + format(end);
  };
  const shortage = (row: OccupancyRow, item: Resource, iso: string) => {
    const delta = load(row, iso) - maxUnitsOn(item, iso);
    return units(delta) + l('short');
  };
  const id = pool.companyId;
  const list = useRef<HTMLDivElement>(null);
  const [locate] = useState(() => useCompanyWorkspace.getState().locate);
  const [saved] = useState(() => (locate ? undefined : useCompanyWorkspace.getState().selections[id]));
  const initial = locate ? rows.find((r) => r.libraryItemId === locate) : rows[0];
  const [view, set] = useState<Selection>(
    () =>
      saved ?? {
        zoom: 'week',
        expanded: [],
        collapsed: false,
        height: 185,
        date: initial?.conflictDays[0] ?? (initial && first(initial)) ?? localTodayIso(),
        resource: locate ?? initial?.libraryItemId ?? '',
        query: '',
        onlyConflicts: false,
        unbooked: !!locate && !initial,
        chart: false,
        scroll: 0,
      },
  );
  const patch = (change: Partial<Selection>) => set((prev) => ({ ...prev, ...change }));
  const [back, clearReturn] = useState(() => useCompanyWorkspace.getState().returning);
  const returning =
    back?.company === id && back.conflict && saved?.resource === view.resource && saved?.date === view.date;
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = view.scroll;
    useCompanyWorkspace.setState({ returning: undefined, locate: undefined });
    if (locate)
      list.current?.querySelector('[data-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view.scroll, locate]);
  useLayoutEffect(() => {
    const element = list.current;
    return () => {
      useCompanyWorkspace.setState((s) => ({
        selections: { ...s.selections, [id]: { ...view, scroll: element?.scrollTop ?? 0 } },
      }));
    };
  }, [id, view]);
  const { date, resource } = view;
  const defaults = { width: 435, hidden: ['projects', 'period'] };
  const [layout, editor] = useLayout('timeline', defaults);
  const labels = {
    capacity: l('capacity'),
    peak: l('peak'),
    deficit: l('daysShort'),
    projects: l('projects'),
    period: l('period'),
  };
  const failed = useMemo(
    () => new Set(rows.flatMap((r) => r.docs.filter((d) => !d.counted).map((d) => d.docId))),
    [rows],
  );
  const items = useMemo(() => new Map(pool.resources.map((r) => [r.id, r])), [pool]);
  const all = useMemo(() => {
    if (!view.unbooked) return rows;
    const known = new Set(rows.map((r) => r.libraryItemId));
    const extra: OccupancyRow[] = pool.resources
      .filter((r) => resourceHasLoad(r) && !known.has(r.id))
      .map((r) => ({
        libraryItemId: r.id,
        name: r.name,
        docs: [],
        conflictDays: [],
        totalPeak: 0,
        capacityAtPeak: 0,
      }));
    return rows.concat(extra);
  }, [pool, rows, view.unbooked]);
  const visible = all.filter(
    (r) =>
      (!view.onlyConflicts || r.conflictDays.length) && r.name.toLowerCase().includes(view.query.trim().toLowerCase()),
  );
  const selected =
    visible.find((r) => r.libraryItemId === resource) ??
    (returning ? all.find((r) => r.libraryItemId === resource) : undefined);
  const item = items.get(resource);
  const conflict = selected?.conflictDays.includes(date);
  const conflicts = selected?.conflictDays ?? [];
  const previous = conflicts.filter((d) => d < date).pop();
  const next = conflicts.find((d) => d > date);
  const previousLabel = l('previousDayWithAShortage') + (previous ? ' · ' + day(previous) : '');
  const nextLabel = l('nextDayWithAShortage') + (next ? ' · ' + day(next) : '');
  const visit = (doc: string, task: string) => {
    useCompanyWorkspace.setState({
      returning: { company: id, backstage: useAppStore.getState().ui.activeRibbonTab === 'file', conflict: !!conflict },
    });
    open(doc, task);
  };
  const counted = selected?.docs.filter((d) => d.counted);
  const bookings = useMemo(
    () =>
      selected?.docs.map((doc) => ({
        doc,
        tasks: doc.tasksOn(date),
      })) ?? [],
    [selected, date],
  );
  const modeName = useId();
  return (
    <section className="rp rp-occupancy" data-ops-occupancy-view>
      <div className="rp-scope">
        <strong>
          <Icon id="company.library" size={16} />
          {pool.companyName}
        </strong>
        <div className="rp-projects">
          <span title={l('eachOpenCopyOrVariantCounts')}>
            {l('openProjectsIncluded')} ({included.length})
          </span>
          {included.map((doc) => (
            <span key={doc.docId}>
              <i style={{ background: docColors.get(doc.docId) }} />
              {doc.title}
            </span>
          ))}
        </div>
        {!!excluded.length && (
          <div className="rp-projects">
            <span>
              {l('excluded')} ({excluded.length})
            </span>
            {excluded.map((doc) => (
              <span key={doc.docId}>
                {doc.title} ·{' '}
                {failed.has(doc.docId)
                  ? l('calculationFailed')
                  : !doc.companyId
                    ? l('noLinkedCompany')
                    : doc.companyId !== id
                      ? l('differentCompany')
                      : l('noLinkedBookings')}
              </span>
            ))}
          </div>
        )}
      </div>
      {!!failed.size && (
        <p className="rp-warning" role="alert">
          {l('incompleteUtilisationCalculationFailedFor')}{' '}
          {excluded
            .filter((d) => failed.has(d.docId))
            .map((d) => d.title)
            .join(', ')}
          .
        </p>
      )}
      {rows.some((r) => r.docs.some((d) => d.counted && d.scheduleStale)) && (
        <p className="rp-warning">{l('outdatedSchedulesCheckTheCalculationFor')}</p>
      )}
      <div className="rp-line rp-filter">
        <div className="rp-switch" role="radiogroup" aria-label={l('period')}>
          {(['day', 'week', 'month'] as const).map((zoom, i) => (
            <label key={zoom}>
              <input type="radio" name={modeName} checked={view.zoom === zoom} onChange={() => patch({ zoom })} />
              {[l('day'), l('week'), l('month')][i]}
            </label>
          ))}
        </div>
        <button className="ops-textlink" onClick={() => patch({ date: localTodayIso(), jump: Date.now() })}>
          {l('today')}
        </button>
        <Columns
          labels={labels}
          hidden={layout.hidden}
          toggle={(k) => {
            const delta = k === 'period' ? 170 : k === 'deficit' ? 94 : 74;
            editor.save((current) => {
              const show = current.hidden.includes(k);
              return {
                ...current,
                width: Math.max(160, current.width + (show ? delta : -delta)),
                hidden: show ? current.hidden.filter((x) => x !== k) : [...current.hidden, k],
              };
            });
          }}
          reset={() => editor.save(() => defaults)}
        />
        <Search
          label={l('searchResources')}
          value={view.query}
          onChange={(query) => {
            clearReturn(undefined);
            patch({ query });
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={view.onlyConflicts}
            onChange={(e) => patch({ onlyConflicts: e.target.checked })}
          />
          {l('shortagesOnly')} ({rows.filter((r) => r.conflictDays.length).length})
        </label>
        <label>
          <input type="checkbox" checked={view.unbooked} onChange={(e) => patch({ unbooked: e.target.checked })} />
          {l('includeUnbooked')}
        </label>
        <span className="text-text-secondary">
          {view.zoom === 'day' ? l('plannedCapacity') : l('dailyPeakShortageInPeriod')}
        </span>
      </div>
      {!!visible.length && (
        <Timeline
          list={list}
          view={view}
          patch={patch}
          rows={visible}
          items={items}
          layout={layout}
          editor={editor}
          labels={labels}
          units={units}
        />
      )}
      {!visible.length && (
        <div className="rp-empty">
          {rows.length || view.unbooked ? l('noResourcesMatchYourFilters') : l('noLinkedBookingsInOpenProjects')}
        </div>
      )}
      {returning && !selected && (
        <div className="rp-detail" role="status">
          {item?.name ?? l('resource')} · {l('noLinkedBookingsLeftInThis')}
        </div>
      )}
      {selected && item && counted && (
        <div className="rp-detail" key={resource} style={{ height: view.collapsed ? 'auto' : view.height }}>
          <div
            className="rt-height"
            onPointerDown={(e) =>
              drag(e, (_, y) =>
                patch({
                  collapsed: false,
                  height: Math.max(110, Math.min(window.innerHeight * 0.65, view.height - y)),
                }),
              )
            }
          />
          <div className="rp-line rp-detail-head">
            <strong>{selected.name}</strong>
            <span>{day(date, true)}</span>
            {missing(selected) ? (
              <b>{l('incomplete')}</b>
            ) : (
              <>
                <span>
                  {units(load(selected, date))} {l('planned')} / {units(maxUnitsOn(item, date))} {l('capacityLabel')}
                </span>
                {conflict && <b className="rp-bad">{shortage(selected, item, date)}</b>}
                {returning && !conflict && !selected.docs.some((d) => d.scheduleStale) && (
                  <b>{l('shortageResolved')}</b>
                )}
              </>
            )}
            <span className="rp-spacer" />
            {conflicts.length > 0 && (
              <div className="rp-line rp-jump">
                <button
                  className="rp-icon"
                  disabled={!previous}
                  aria-label={previousLabel}
                  title={previousLabel}
                  onClick={() => previous && patch({ date: previous })}
                >
                  <Icon id="resource.previous" size={14} />
                </button>
                {conflict ? (
                  <span aria-live="polite">
                    {l('shortageDay')}
                    {conflicts.indexOf(date) + 1}
                    {l('of')}
                    {conflicts.length}
                  </span>
                ) : (
                  <button className="ops-textlink" onClick={() => patch({ date: conflicts[0], collapsed: false })}>
                    {l('firstDayWithAShortage')}
                  </button>
                )}
                <button
                  className="rp-icon"
                  disabled={!next}
                  aria-label={nextLabel}
                  title={nextLabel}
                  onClick={() => next && patch({ date: next })}
                >
                  <Icon id="resource.next" size={14} />
                </button>
              </div>
            )}
            <div className="rp-tabs">
              <button
                aria-pressed={!view.chart && !view.collapsed}
                onClick={() => patch({ chart: false, collapsed: false })}
              >
                {l('assignments')}
              </button>
              <button
                disabled={!counted.length}
                aria-pressed={view.chart && !view.collapsed}
                onClick={() => patch({ chart: true, collapsed: false })}
              >
                Histogram
              </button>
            </div>
            <button
              className="rp-icon"
              aria-label={l('details')}
              aria-expanded={!view.collapsed}
              onClick={() => patch({ collapsed: !view.collapsed })}
            >
              {view.collapsed ? '＋' : '−'}
            </button>
          </div>
          {!view.collapsed &&
            (view.chart && counted.length ? (
              chart(selected, item)
            ) : (
              <>
                {!selected.docs.length ? (
                  <p className="rp-empty">{l('noBookingsInOpenProjects')}</p>
                ) : (
                  <div className="rp-bookings">
                    <div className="rp-booking rp-captions">
                      <span>{l('project')}</span>
                      <span>{l('plannedLabel')}</span>
                      <span>{l('tasksOnThisDay')}</span>
                      <span>{l('projectPeriodAndPeak')}</span>
                    </div>
                    {bookings.map(({ doc: d, tasks }) => (
                      <div key={d.docId} className="rp-booking">
                        <span>
                          <i style={{ background: docColors.get(d.docId) }} />
                          {d.title}
                        </span>
                        <b>{d.counted ? units(d.dailyLoad[date] ?? 0) : l('unknown')}</b>
                        <div>
                          {d.scheduleStale && (
                            <span>
                              {!d.counted
                                ? l('excludedLabel')
                                : d.ephemeralComputed
                                  ? l('temporaryCalculation')
                                  : l('lastCalculation')}
                            </span>
                          )}
                          {tasks.length
                            ? tasks.map((task) => (
                                <button
                                  key={task.id}
                                  aria-label={d.title + " · " + task.name + " · " + units(task.plannedUnits)}
                                  className="ops-textlink rp-link"
                                  onClick={() => visit(d.docId, task.id)}
                                >
                                  {task.name} · {units(task.plannedUnits)}
                                  <Icon id="link.open-external" size={12} />
                                </button>
                              ))
                            : d.counted
                              ? '—'
                              : null}
                        </div>
                        <span>
                          {d.firstDay && d.lastDay && (
                            <>
                              {range(d.firstDay, d.lastDay)} · {l('peakLabel')} {units(d.peak)}
                            </>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ))}
        </div>
      )}
    </section>
  );
}
