import { useTranslation } from 'react-i18next';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { OccupancyRow } from '@/services/library/occupancy';
import { resourceDisplayColor } from '@/engine/renderer/resourcePalette';
import { maxUnitsOn } from '@/engine/scheduler/ResourceLoad';
import { formatDate, parseDate, localTodayIso, addCalendarDays } from '@/utils/dateUtils';
import type { Resource } from '@/types/resource';
import type { Selection } from './state';
import { ColumnResize, columnWidth, timelineColumnWidths, type LayoutEditor } from './GridControls';
import { useLabel } from './controls';
import { Icon } from '../icons';

const shift = (day: string, n: number) => formatDate(addCalendarDays(parseDate(day), n));
const span = (a: string, b: string) => Math.round((+parseDate(b) - +parseDate(a)) / 86400000);
const today = localTodayIso;
type Layout = { width: number; hidden: string[] };
export function Timeline({
  list,
  rows,
  items,
  view,
  patch,
  layout,
  editor,
  labels,
  units,
}: {
  list: RefObject<HTMLDivElement | null>;
  rows: OccupancyRow[];
  items: Map<string, Resource>;
  view: Selection;
  patch: (p: Partial<Selection>) => void;
  layout: Layout;
  editor: LayoutEditor<Layout>;
  labels: Record<string, string>;
  units: (x: number) => string;
}) {
  const { i18n } = useTranslation();
  const l = useLabel();
  const now = today();
  const { zoom, date } = view;
  const [first, setFirst] = useState(0);
  const [width, size] = useState(1000);
  const [limit, more] = useState(() =>
    Math.max(80, Math.ceil(view.scroll / 30) + 40, rows.findIndex((r) => r.libraryItemId === view.resource) + 1),
  );
  const cols = Object.keys(labels).filter((k) => !layout.hidden.includes(k));
  const fixed = Math.min(Math.max(160, layout.width), Math.max(160, width - 140));
  const cell = zoom === 'day' ? 74 : 106;
  const [start, end] = useMemo(() => {
    let lo = now,
      hi = now;
    for (const r of rows)
      for (const d of r.docs) {
        if (d.firstDay && d.firstDay < lo) lo = d.firstDay;
        if (d.lastDay && d.lastDay > hi) hi = d.lastDay;
      }
    const a = shift(lo, -35);
    return [zoom === 'month' ? a.slice(0, 7) + '-01' : shift(a, -(parseDate(a).getUTCDay() + 6) % 7), shift(hi, 63)];
  }, [rows, zoom, now]);
  const stride = zoom === 'week' ? 7 : 1;
  const index = (d: string) =>
    zoom === 'month'
      ? (+d.slice(0, 4) - +start.slice(0, 4)) * 12 + +d.slice(5, 7) - +start.slice(5, 7)
      : Math.floor(span(start, d) / stride);
  const at = (i: number) => {
    if (zoom !== 'month') return shift(start, i * stride);
    const v = parseDate(start);
    v.setUTCMonth(v.getUTCMonth() + i);
    return formatDate(v);
  };
  const count = index(end) + 1;
  const visible = Math.ceil(width / cell) + 5;
  const last = Math.min(count, first + visible);
  const scroll = useCallback((left: number) => {
    setFirst(Math.max(0, Math.min(count - visible, Math.floor(left / cell) - 2)));
  }, [cell, count, visible]);
  const periods = Array.from({ length: Math.max(0, last - first) }, (_, i) => {
    const a = at(first + i),
      b = at(first + i + 1);
    const days = Array.from({ length: span(a, b) }, (_, j) => shift(a, j));
    const dt = parseDate(a);
    const label = dt.toLocaleDateString(i18n.language, {
      timeZone: 'UTC',
      month: 'short',
      ...(zoom === 'month' ? { year: 'numeric' } : { day: 'numeric', weekday: zoom === 'day' ? 'short' : undefined }),
    });
    if (zoom !== 'week') return { a, b, days, label };
    const endDay = shift(b, -1);
    const lastDate = parseDate(endDay).toLocaleDateString(i18n.language, {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    });
    return {
      a,
      b,
      days,
      label: (a.slice(0, 7) === endDay.slice(0, 7) ? Number(a.slice(-2)) : label) + ' – ' + lastDate,
    };
  });
  const idx = index(date);
  const previous = useRef('');
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current!;
    function wheel(event: WheelEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.deltaX || !event.deltaY)
        return;
      const side = header.current!.getBoundingClientRect();
      if (event.clientX < side.right || el.scrollWidth <= el.clientWidth) return;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth - side.width : 1;
      event.preventDefault();
      el.scrollLeft += event.deltaY * scale;
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [list]);
  useLayoutEffect(() => {
    const el = list.current!;
    const observer = new ResizeObserver(() => size(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);
  useLayoutEffect(() => {
    const el = list.current!;
    const x = idx * cell;
    if (
      previous.current !== zoom ||
      view.jump ||
      x < el.scrollLeft ||
      x + cell > el.scrollLeft + el.clientWidth - header.current!.offsetWidth
    )
      el.scrollLeft = Math.max(0, x - cell * 2);
    previous.current = zoom;
  }, [idx, date, cell, zoom, list, view.jump]);
  useLayoutEffect(() => {
    scroll(list.current!.scrollLeft);
  }, [idx, date, zoom, list, fixed, view.jump, scroll]);
  const datesWidth = cell * count;
  const sideWidth = `calc(100% - ${datesWidth}px)`;
  const sideStyle = {
    minWidth: 130 + cols.reduce((n, k) => n + timelineColumnWidths[k], 0),
    gridTemplateColumns:
      'minmax(130px,1fr) ' + cols.map((k) => timelineColumnWidths[k] + 'px').join(' '),
  };
  const offset = useRef(0);
  const pad = <div style={{ width: cell * first }} />;
  function line(r: OccupancyRow, doc?: OccupancyRow['docs'][number]) {
    const id = r.libraryItemId,
      item = items.get(id)!;
    const expanded = view.expanded.includes(id);
    const docs = doc ? [doc] : r.docs;
    const incomplete = docs.some((d) => !d.counted);
    const from = docs.flatMap((d) => (d.firstDay ? [d.firstDay] : [])).sort()[0];
    const to = docs
      .flatMap((d) => (d.lastDay ? [d.lastDay] : []))
      .sort()
      .pop();
    const values: Record<string, string> = {
      capacity: doc ? '' : units(maxUnitsOn(item, date)),
      peak: incomplete ? '?' : units(doc?.peak ?? r.totalPeak),
      deficit: doc ? '' : incomplete ? '?' : String(r.conflictDays.length),
      projects: doc ? '' : String(docs.length),
      period: from && to ? from + ' – ' + to : '—',
    };
    const choose = (day: string) => patch({ resource: id, date: day, collapsed: false });
    return (
      <div
        key={id + ':' + (doc?.docId ?? '')}
        className="rt-row"
        data-ops-occupancy-row={doc ? undefined : id}
        data-project={doc ? (doc === r.docs[r.docs.length - 1] ? 'last' : 'child') : undefined}
        data-expanded={!doc && expanded}
        data-selected={!doc && id === view.resource}
      >
        <div
          className="rt-side"
          style={{ width: sideWidth }}
          ref={(el) => {
            if (el) el.scrollLeft = offset.current;
          }}
        >
          <div style={sideStyle}>
            <div className="rt-name" style={doc && cols[0] === 'capacity' ? { gridColumn: 'span 2' } : undefined}>
              {doc ? (
                <span className="rt-branch" aria-hidden="true" />
              ) : docs.length > 0 ? (
                <button
                  className="rp-icon"
                  aria-label={r.name}
                  aria-expanded={expanded}
                  onClick={() =>
                    patch({ expanded: expanded ? view.expanded.filter((x) => x !== id) : [...view.expanded, id] })
                  }
                >
                  <Icon id={expanded ? 'tree.collapse' : 'tree.expand'} size={13} />
                </button>
              ) : (
                <span style={{ width: 26 }} />
              )}
              {!doc && <i style={{ background: resourceDisplayColor(item) }} />}
              <button
                title={doc ? 'Project · ' + doc.title : r.name}
                aria-label={doc ? 'Project · ' + doc.title : undefined}
                onClick={() => choose(doc?.firstDay ?? r.conflictDays[0] ?? from ?? date)}
              >
                {doc?.title ?? r.name}
              </button>
            </div>
            {cols.map((k) =>
              doc && k === 'capacity' ? null : (
                <button
                  key={k}
                  className={k === 'deficit' && !doc && r.conflictDays.length ? 'rp-bad' : ''}
                  onClick={() => choose(k === 'deficit' ? (r.conflictDays[0] ?? date) : (from ?? date))}
                >
                  {values[k]}
                </button>
              ),
            )}
          </div>
        </div>
        {pad}
        {periods.map(({ a, b, days }) => {
          let peak = 0,
            peakDay = a;
          for (const day of days) {
            const value = docs.reduce((sum, d) => sum + (d.dailyLoad[day] ?? 0), 0);
            if (value > peak) {
              peak = value;
              peakDay = day;
            }
          }
          const problem = !doc && r.conflictDays.find((day) => day >= a && day < b);
          const cap = maxUnitsOn(item, peakDay);
          return (
            <button
              key={a}
              style={{ width: cell }}
              className="rp-cell"
              data-over={!!problem}
              data-weekend={zoom === 'day' && [0, 6].includes(parseDate(a).getUTCDay())}
              title={
                (doc?.title ?? r.name) +
                ' · ' +
                peakDay +
                ' · ' +
                units(peak) +
                (problem ? ' · ' + l('shortOn') + problem : '')
              }
              aria-pressed={!doc && view.resource === id && date >= a && date < b}
              onClick={() => choose(problem || peakDay)}
            >
              {incomplete
                ? '?'
                : zoom === 'day' && !doc
                  ? units(peak) + ' / ' + units(cap)
                  : peak
                    ? units(peak)
                    : doc
                      ? ''
                      : '–'}
              {problem ? ' !' : ''}
              {!doc && !incomplete && peak > 0 && (
                <span style={{ width: Math.min(100, (100 * peak) / (cap || peak)) + '%' }} />
              )}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div
      className="rt-scroll"
      style={{ display: 'grid', alignContent: 'start', gridAutoColumns: fixed + datesWidth }}
      ref={list}
      onScroll={(e) => {
        const el = e.currentTarget;
        scroll(el.scrollLeft);
        if (limit < rows.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 120) more(limit + 80);
      }}
    >
      <div className="rt-row rt-head">
        <div
          className="rt-side"
          style={{ width: sideWidth }}
          ref={header}
          onScroll={(e) => {
            offset.current = e.currentTarget.scrollLeft;
            list.current
              ?.querySelectorAll<HTMLElement>('.rt-row:not(.rt-head) .rt-side')
              .forEach((el) => (el.scrollLeft = offset.current));
          }}
        >
          <div style={sideStyle}>
            <strong>{l('resource')}</strong>
            {cols.map((k) => (
              <strong key={k} title={k === 'capacity' ? date : labels[k]}>
                {labels[k]}
              </strong>
            ))}
          </div>
        </div>
        <ColumnResize
          key={datesWidth}
          className="rt-resize"
          editor={editor}
          style={{ left: `calc(${columnWidth(fixed)} - 3px)` }}
          label={l('resize')}
          width={fixed}
          min={160}
          max={Math.max(160, width - 140)}
          preview={(value) => {
            if (list.current) list.current.style.gridTemplateColumns = value ? value + datesWidth + 'px' : '';
          }}
          resize={(current, width) => current.width === layout.width ? { ...current, width } : current}
        />
        {pad}
        {periods.map(({ a, b, label }) => (
          <button
            key={a}
            style={{ width: cell }}
            data-today={now >= a && now < b}
            onClick={() => patch({ date: a, zoom: 'day' })}
          >
            <small>{zoom === 'month' ? l('month') : a.slice(0, 4)}</small>
            {label}
          </button>
        ))}
      </div>
      {rows
        .slice(0, limit)
        .map((r) => [line(r), ...(view.expanded.includes(r.libraryItemId) ? r.docs.map((d) => line(r, d)) : [])])}
    </div>
  );
}
