import { useState, type PointerEvent } from 'react';
import { Popover } from '../common/Popover';
import { Icon } from '../icons';
import { useLabel } from './controls';

export function drag(e: PointerEvent, apply: (x: number, y: number) => void) {
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  el.onpointermove = (ev) => apply(ev.clientX - e.clientX, ev.clientY - e.clientY);
  el.onlostpointercapture = () => {
    el.onpointermove = null;
  };
}

const PROJECT_LAYOUT = 'ops-company-layout-v1-project';
const COMPANY_LAYOUT = 'ops-company-layout-v1-company';
const TIMELINE_LAYOUT = 'ops-company-layout-v1-timeline';

const layoutKeys = { project: PROJECT_LAYOUT, company: COMPANY_LAYOUT, timeline: TIMELINE_LAYOUT };

export function useLayout<T>(key: keyof typeof layoutKeys, initial: T) {
  const [value, set] = useState<T>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(layoutKeys[key]) ?? 'null');
      const names = (list: unknown) => Array.isArray(list) && list.every((k) => typeof k === 'string');
      if (!value || !names(value.hidden) || value.hidden.includes('name')) return initial;
      if (key === 'timeline') return Number.isFinite(value.width) ? value : initial;
      if (
        !names(value.order) ||
        !value.widths ||
        typeof value.widths !== 'object' ||
        !Object.values(value.widths).every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
      )
        return initial;
      return value as T;
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next: T) => {
      set(next);
      try {
        const json = JSON.stringify(next);
        if (key === 'project') localStorage.setItem(PROJECT_LAYOUT, json);
        else if (key === 'company') localStorage.setItem(COMPANY_LAYOUT, json);
        else localStorage.setItem(TIMELINE_LAYOUT, json);
      } catch {
        return;
      }
    },
  ] as const;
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
