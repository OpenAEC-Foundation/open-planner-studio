import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { useStoredSettingRefresh } from '@/hooks/useStoredSettingRefresh';
import { readLocal, tryReadLocal } from '@/utils/settingsStore';
import { Popover } from '../common/Popover';
import { Icon } from '../icons';
import { useLabel } from './controls';

export function drag(e: PointerEvent, apply: (x: number, y: number) => void, finish?: () => void) {
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    return null;
  }
  const end = () => {
    el.onpointermove = el.onpointerup = el.onpointercancel = el.onlostpointercapture = null;
    window.removeEventListener('pagehide', end);
    finish?.();
  };
  el.onpointermove = (ev) => {
    if (ev.pointerId === e.pointerId) apply(ev.clientX - e.clientX, ev.clientY - e.clientY);
  };
  el.onpointerup = el.onpointercancel = el.onlostpointercapture = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (ev.type === 'pointerup' && finish) apply(ev.clientX - e.clientX, ev.clientY - e.clientY);
    end();
  };
  if (finish) window.addEventListener('pagehide', end);
  return end;
}

const widthProperty = '--resource-width';
export const columnWidth = (width: number) => `var(${widthProperty}, ${width}px)`;

type Edit<T> = (current: T) => T;
type PendingResize<T> = { apply: Edit<T>; cancel: () => void };
export type LayoutEditor<T> = {
  save: (update: Edit<T>) => void;
  pending: RefObject<PendingResize<T> | null>;
};

export function ColumnResize<T>({
  label,
  width,
  min,
  max,
  preview,
  resize,
  editor,
  ...props
}: {
  className: string;
  style?: CSSProperties;
  label: string;
  width: number;
  min: number;
  max: number;
  preview?: (width?: number) => void;
  resize: (current: T, width: number) => T;
  editor: LayoutEditor<T>;
}) {
  const end = useRef<(() => void) | null>(null);
  const committedWidth = useRef(width);
  useLayoutEffect(() => {
    committedWidth.current = width;
    end.current?.();
  }, [max, width]);
  useLayoutEffect(() => () => end.current?.(), []);
  const clamp = (value: number) => Math.max(min, Math.min(max, value));
  return (
    <span
      {...props}
      role="separator"
      tabIndex={0}
      title={label}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuetext={width + 'px'}
      aria-valuemin={Math.min(min, width)}
      aria-valuemax={max}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 32 : 8;
        const next = clamp(width + (e.key === 'ArrowRight' ? step : -step));
        if (end.current) editor.pending.current?.cancel();
        if (next !== width) editor.save((current) => resize(current, next));
      }}
      onPointerDown={(e) => {
        if (editor.pending.current || e.button !== 0 || !e.isPrimary) return;
        const handle = e.currentTarget;
        const style = handle.parentElement!.style;
        let next = width;
        let cancelled = false;
        const apply = (current: T) => next === width ? current : resize(current, next);
        end.current = drag(
          e,
          (dx) => {
            const value = dx === 0 ? width : clamp(width + dx);
            if (value === next) return;
            next = value;
            handle.ariaValueNow = String(next);
            handle.ariaValueText = next + 'px';
            style.setProperty(widthProperty, next + 'px');
            preview?.(next);
          },
          () => {
            editor.pending.current = end.current = null;
            handle.ariaValueNow = String(committedWidth.current);
            handle.ariaValueText = committedWidth.current + 'px';
            style.removeProperty(widthProperty);
            preview?.();
            if (!cancelled && next !== width) editor.save(apply);
          },
        );
        if (!end.current) return;
        editor.pending.current = {
          apply,
          cancel: () => {
            cancelled = true;
            end.current?.();
          },
        };
      }}
    />
  );
}

const layoutKeys = {
  project: 'ops-company-layout-v1-project',
  company: 'ops-company-layout-v1-company',
  timeline: 'ops-company-layout-v1-timeline',
};

type LayoutKey = keyof typeof layoutKeys;

export const timelineColumnWidths: Readonly<Record<string, number>> = {
  capacity: 74,
  peak: 74,
  deficit: 94,
  projects: 74,
  period: 170,
};

export function timelinePaneWidth(width: number, before: readonly string[], after: readonly string[]): number {
  for (const [key, pixels] of Object.entries(timelineColumnWidths)) {
    if (before.includes(key)) width += pixels;
    if (after.includes(key)) width -= pixels;
  }
  return Math.max(160, width);
}

type Layout = { hidden: string[]; width?: number; widths?: Record<string, number>; order?: string[] };

function mergeUnsaved<T extends Layout>(base: T, local: T, latest: T): T {
  const hidden = new Set(latest.hidden);
  for (const id of local.hidden) if (!base.hidden.includes(id)) hidden.add(id);
  for (const id of base.hidden) if (!local.hidden.includes(id)) hidden.delete(id);
  const merged = { ...latest, hidden: [...hidden] };
  if (latest.width !== undefined && base.width !== undefined && local.width !== undefined) {
    merged.width = latest.width === timelinePaneWidth(base.width, base.hidden, latest.hidden)
      ? timelinePaneWidth(local.width, local.hidden, merged.hidden)
      : timelinePaneWidth(latest.width, latest.hidden, merged.hidden);
  }
  if (local.order !== base.order && JSON.stringify(latest.order) === JSON.stringify(base.order)) {
    merged.order = local.order;
  }
  if (base.widths && local.widths && latest.widths) {
    const widths = { ...latest.widths };
    for (const id of new Set([...Object.keys(base.widths), ...Object.keys(local.widths)])) {
      if (latest.widths[id] !== base.widths[id]) continue;
      if (id in local.widths) widths[id] = local.widths[id];
      else delete widths[id];
    }
    merged.widths = widths;
  }
  return merged;
}

function readLayout<T>(key: LayoutKey, initial: T, raw = readLocal(layoutKeys[key])) {
  function parse(): T | undefined {
    try {
      const value = JSON.parse(raw || 'null');
      const names = (list: unknown) => Array.isArray(list) && list.every((k) => typeof k === 'string');
      if (!value || !names(value.hidden) || value.hidden.includes('name')) return;
      if (key === 'timeline') return Number.isFinite(value.width) ? value : undefined;
      if (
        !names(value.order) ||
        !value.widths ||
        typeof value.widths !== 'object' ||
        !Object.values(value.widths).every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
      )
        return;
      return value as T;
    } catch {
      return;
    }
  }
  const value = parse() ?? initial;
  return { key, raw, value, base: value };
}

function refreshLayout<T extends Layout>(
  state: ReturnType<typeof readLayout<T>>,
  key: LayoutKey,
  initial: T,
  raw: string | null | false,
) {
  if (state.key !== key) return readLayout(key, initial, raw || null);
  if (raw === false || state.raw === raw) return state;
  const fresh = readLayout(key, initial, raw);
  if (state.base !== state.value) fresh.value = mergeUnsaved(state.base, state.value, fresh.value);
  return fresh;
}

export function useLayout<T extends Layout>(key: LayoutKey, initial: T) {
  const [state, set] = useState(() => readLayout(key, initial));
  const pending = useRef<PendingResize<T> | null>(null);
  const reload = useCallback(() => {
    const raw = tryReadLocal(layoutKeys[key]);
    set((prev) => refreshLayout(prev, key, initial, raw));
  }, [key, initial]);
  useLayoutEffect(reload, [reload]);
  useStoredSettingRefresh(layoutKeys[key], reload);
  const save = (update: Edit<T>) => {
    const resize = pending.current;
    resize?.cancel();
    const raw = tryReadLocal(layoutKeys[key]);
    const current = refreshLayout(state, key, initial, raw);
    const next = update(resize ? resize.apply(current.value) : current.value);
    let result = { ...current, value: next };
    if (next !== current.value && raw !== false) {
      try {
        const json = JSON.stringify(next);
        localStorage.setItem(layoutKeys[key], json);
        result = { key, raw: json, value: next, base: next };
      } catch {}
    }
    set((prev) => prev.key === key ? result : prev);
  };
  return [state.key === key ? state.value : initial, { save, pending }] as const;
}

export function Columns({
  labels,
  hidden,
  toggle,
  reset,
}: {
  labels: Record<string, string>;
  hidden: string[];
  toggle: (id: string) => void;
  reset: () => void;
}) {
  const [open, set] = useState(false);
  const [query, search] = useState('');
  const l = useLabel();
  const title = l('columns');
  const placeholder = l('searchColumns');
  const items = Object.entries(labels).filter(([, label]) =>
    label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const close = () => {
    set(false);
    search('');
  };
  return (
    <Popover
      open={open}
      onClose={close}
      fitViewport
      panelRole="dialog"
      panelAriaLabel={title}
      panelClassName="task-grid-column-chooser rp-columns"
      panelStyle={{
        width: 'min(310px, calc(100vw - 16px))',
        marginTop: 4,
        background: 'var(--theme-surface-elevated)',
        borderRadius: 6,
      }}
      trigger={
        <button
          className="btn btn--secondary btn--sm"
          aria-expanded={open}
          data-rp-columns
          onClick={() => (open ? close() : set(true))}
        >
          <Icon id="table.columns" size={15} />
          {title}
        </button>
      }
    >
      <div className="task-grid-column-chooser-title">{title}</div>
      <label className="task-grid-column-chooser-search">
        <Icon id="view.search" size={14} />
        <input
          autoFocus
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="task-grid-column-chooser-list">
        {items.map(([id, label]) => (
          <button
            key={id}
            className="task-grid-column-chooser-item"
            aria-pressed={!hidden.includes(id)}
            onClick={() => toggle(id)}
          >
            <span className="task-grid-column-chooser-check" aria-hidden="true">
              {!hidden.includes(id) && <Icon id="status.column-present" size={13} />}
            </span>
            {label}
          </button>
        ))}
        {!items.length && <div className="task-grid-column-chooser-empty">{l('noColumnsFound')}</div>}
      </div>
      <div className="task-grid-column-chooser-footer">
        <button
          className="task-grid-column-chooser-reset"
          onClick={() => {
            reset();
            close();
          }}
        >
          <Icon id="table.columns-reset" size={13} />
          {l('resetLayout')}
        </button>
      </div>
    </Popover>
  );
}
