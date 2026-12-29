import {
  Children,
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { ParseKeysWithoutVariables } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { Resource } from '@/types/resource';
import { useAppStore } from '@/state/appStore';
import { HOST_EVENTS, subscribeExtensionEvent } from '@/services/extensionEvents';
import { runShowingRefusal } from '@/state/runCommand';
import { resourceCreate, resourceUpdate, type ResourceFields } from '@/commands/resources';
import { resourceCostTotals } from '@/utils/resourceCostTotals';
import { placeMenuInViewport } from '@/components/canvas/ContextMenu';
import { TASK_GRID_COLUMN_MAX_WIDTH } from '@/engine/taskGrid/preferences';
import { ColumnResize, Columns, columnWidth, useLayout } from './GridControls';
import { Picker, useLabel } from './controls';
import { typeKeys } from './ResourceTools';

const widths: Record<string, number> = {
  color: 34,
  name: 200,
  type: 115,
  maxUnits: 100,
  companyUnits: 101,
  calendar: 153,
  costPerHour: 84,
  total: 94,
  unit: 70,
  parent: 108,
  actions: 148,
  origin: 155,
};
type Layout = { order: string[]; hidden: string[]; widths: Record<string, number> };
const projectDefaults: Layout = { order: [], hidden: ['origin', 'tasks', 'hours', 'peak', 'over', 'first', 'last'], widths: {} };
const companyDefaults: Layout = { order: [], hidden: [], widths: {} };
type ResourcePatches = Map<string, Partial<Resource>>;
type CompanyChange = { before: ResourcePatches; after: ResourcePatches };

function useCompanyEdits(id: string | undefined, resources: Resource[]) {
  const [history, setHistory] = useState<{ rows: Resource[]; past: CompanyChange[]; future: CompanyChange[] }>();
  const current = history?.rows === resources ? history : undefined;
  const apply = async (changes: ResourcePatches, past: CompanyChange[], future: CompanyChange[]) => {
    if (!id || useAppStore.getState().pools[id]?.resources !== resources) return;
    const actions = [...changes].map(([resourceId, patch]) => resourceUpdate(resourceId, patch as ResourceFields));
    if (!(await runShowingRefusal('library.editResources', { companyId: id, actions })).ok) return;
    setHistory({ rows: useAppStore.getState().pools[id].resources, past, future });
  };
  const submit = (rows: Resource[], field: keyof Resource, patch: Partial<Resource>) => {
    const changed = rows.filter(row => row[field] !== patch[field]);
    if (!changed.length) return;
    const before: ResourcePatches = new Map(changed.map((row) => [row.id, { [field]: row[field] }]));
    const after: ResourcePatches = new Map(changed.map((row) => [row.id, patch]));
    void apply(after, [...(current?.past ?? []).slice(-49), { before, after }], []);
  };
  const last = current?.past[current.past.length - 1];
  const next = current?.future[current.future.length - 1];
  const undo =
    current && last ? () => void apply(last.before, current.past.slice(0, -1), [...current.future, last]) : undefined;
  const redo =
    current && next ? () => void apply(next.after, [...current.past, next], current.future.slice(0, -1)) : undefined;
  useEffect(() => {
    if (!id) return;
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,[contenteditable=true],[role=dialog]')
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo?.();
      else undo?.();
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
  return { submit, undo, redo };
}

function gridLabels<K extends string>(translate: (key: K) => string) {
  const labels = new Map<K, string>();
  return (key: K) => {
    const cached = labels.get(key);
    if (cached !== undefined) return cached;
    const label = translate(key);
    labels.set(key, label);
    return label;
  };
}

export function useResourceGrid(base: string[], documentKey: string, managed?: string, draft = false) {
  const label = useLabel();
  const { t: translate, i18n } = useTranslation('common');
  const t = useMemo(() => gridLabels<ParseKeysWithoutVariables<'common'>>(translate), [translate]);
  const l = useMemo(() => gridLabels<ParseKeysWithoutVariables<'common', 'companyWorkspace'>>(label), [label]);
  const { numberFmt, unitsFmt, detailFmt, collator } = useMemo(() => ({
    numberFmt: new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    unitsFmt: new Intl.NumberFormat(i18n.language, { maximumSignificantDigits: 12 }),
    detailFmt: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 4 }),
    collator: new Intl.Collator(i18n.language, { numeric: true }),
  }), [i18n.language]);
  const project = useAppStore((s) => s.project);
  const company = useAppStore((s) => s.pools[managed ?? project.companyId ?? '']);
  const resources = useAppStore((s) => s.resources);
  const assignments = useAppStore((s) => s.assignments);
  const projectTasks = useAppStore((s) => s.tasks);
  const loads = useAppStore((s) => s.resourceLoadResult);
  const projectCalendars = useAppStore((s) => s.calendars);
  const calendar = managed ? company?.calendars : projectCalendars;
  const source = useMemo(() => (managed ? (company?.resources ?? []) : resources), [managed, company, resources]);
  const companyEdits = useCompanyEdits(managed, source);
  const labels: Record<string, string> = {
    color: l('colour'),
    name: l('name'),
    type: l('type'),
    maxUnits: managed ? l('companyTotalLabel') : l('thisProject'),
    companyUnits: l('companyTotalLabel'),
    calendar: l('calendar'),
    costPerHour: l('rateHour'),
    total: l('cost'),
    unit: l('unit'),
    parent: l('crew'),
    actions: '',
    origin: l('source'),
    tasks: l('tasks'),
    hours: l('plannedHours'),
    peak: l('peak'),
    over: l('daysOver'),
    first: l('firstUse'),
    last: l('lastUse'),
  };
  const defaults = managed ? companyDefaults : projectDefaults;
  const [layout, editor] = useLayout(managed ? 'company' : 'project', defaults);
  const keys = [...base.filter((k) => k !== 'actions'), ...defaults.hidden];
  const ordered = [...new Set([...layout.order.filter((k) => keys.includes(k)), ...keys])];
  const columns = [
    ...ordered.filter((k) => !layout.hidden.includes(k) || (draft && ['type', 'maxUnits', 'companyUnits'].includes(k))),
    'actions',
  ];
  if (columns[0] === 'total') columns.unshift(...columns.splice(columns.indexOf('name'), 1));
  const [sort, order] = useState({ key: '', direction: 1 });
  const [filter, setFilter] = useState({ key: '', term: '' });
  const [selected, select] = useState<string[]>([]);
  const [bulk, edit] = useState('');
  const [value, setValue] = useState('');
  const [menu, open] = useState<{
    x: number; y: number; id: string; documentKey: string; managed?: string; host: Element;
  }>();
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!menu) return;
    if (!menuRef.current) open(undefined);
    else setMenuPosition(placeMenuInViewport(menuRef.current, menu.x, menu.y));
  }, [menu, source, documentKey, managed]);
  useLayoutEffect(() => {
    if (!menu || managed) return;
    return subscribeExtensionEvent(HOST_EVENTS.projectLoaded, () => open(undefined));
  }, [menu, managed]);
  type Actions = {
    remove: () => void;
    steps: () => void;
    calendar: () => void;
    promote?: () => void;
    unlink?: () => void;
    assign?: () => void;
    company?: () => void;
    occupancy?: () => void;
  };
  const costByResource = useMemo(
    () => resourceCostTotals(resources, assignments, loads?.hours, projectTasks),
    [resources, assignments, loads?.hours, projectTasks],
  );
  const needs = (key: string) => columns.includes(key) || sort.key === key || filter.key === key;
  const showTasks = needs('tasks');
  const showDays = needs('first') || needs('last') || needs('peak');
  const { assignmentCounts, taskCounts } = useMemo(() => {
    const assignmentCounts = new Map<string, number>();
    const taskCounts = new Map<string, Set<string>>();
    for (const a of assignments) {
      assignmentCounts.set(a.resourceId, (assignmentCounts.get(a.resourceId) ?? 0) + 1);
      if (!showTasks) continue;
      if (!taskCounts.has(a.resourceId)) taskCounts.set(a.resourceId, new Set());
      taskCounts.get(a.resourceId)!.add(a.taskId);
    }
    return { assignmentCounts, taskCounts };
  }, [assignments, showTasks]);
  const values = useMemo(() => {
    const map = new Map<string, Record<string, string | number | undefined>>();
    const names = new Map(source.map((r) => [r.id, r.name]));
    const items = new Map(company?.resources.map((r) => [r.id, r]));
    for (const r of source) {
      const day = loads?.load[r.id];
      const days = day && showDays
        ? Object.keys(day)
            .filter((d) => day[d] > 0)
            .sort()
        : [];
      const origin = r.libraryOrigin;
      const data = {
        ...r,
        type: t(typeKeys[r.type]),
        unit: r.unitOfMeasure,
        parent: r.parentId ? names.get(r.parentId) : undefined,
        companyUnits: origin ? items.get(origin.libraryItemId)?.maxUnits : undefined,
        calendar: calendar?.find((c) => c.id === r.calendarId)?.name ?? (managed ? '—' : t('resource.projectCalendar')),
        total: costByResource[r.id],
        origin: origin ? (company?.companyName ?? l('external')) : l('project'),
        tasks: taskCounts.get(r.id)?.size ?? 0,
        hours: loads?.hours[r.id],
        peak: day ? days.reduce((peak, d) => Math.max(peak, day[d]), 0) : undefined,
        over: day ? (loads?.overallocatedDays[r.id]?.length ?? 0) : undefined,
        first: days[0],
        last: days[days.length - 1],
      };
      const { availabilitySteps, libraryOrigin, ...row } = data;
      map.set(r.id, row);
    }
    return map;
  }, [source, taskCounts, costByResource, showDays, loads, company, calendar, t, managed, l]);
  const raw = (r: Resource, k: string) => values.get(r.id)?.[k];
  const display = (r: Resource, k: string) => {
    const v = raw(r, k);
    return typeof v === 'number' ? detailFmt.format(v) : (v ?? '—');
  };
  function arrange(rows: Resource[]) {

    const result = filter.term
      ? rows.filter((r) => display(r, filter.key).toLowerCase().includes(filter.term.toLowerCase()))
      : rows;
    if (!sort.key) return result;
    return [...result].sort((a, b) => {
      const x = raw(a, sort.key),
        y = raw(b, sort.key);
      return (
        sort.direction *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : collator.compare(String(x ?? ''), String(y ?? '')))
      );
    });
  }
  const width = (k: string) => layout.widths[k] ?? widths[k] ?? 115;
  const tableStyle = { tableLayout: 'fixed' as const };
  const header = (
    <thead>
      <tr>
        {columns.map((k) => (
          <th
            key={k}
            data-ops-resource-total-head={k === "total" || undefined}
            style={{ width: columnWidth(width(k)) }}
            draggable={!draft && k !== 'actions'}
            onDragStart={(e) => e.dataTransfer.setData('application/ops-column', k)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const from = e.dataTransfer.getData('application/ops-column');
              if (draft || !ordered.includes(from) || from === k) return;
              const next = ordered.filter((x) => x !== from);
              next.splice(k === 'actions' ? next.length : ordered.indexOf(k), 0, from);
              editor.save((current) => ({ ...current, order: next }));
            }}
          >
            {k !== 'actions' && (
              <>
                <button
                  title={labels[k]}
                  onClick={() => order({ key: k, direction: sort.key === k ? -sort.direction : 1 })}
                >
                  {k === 'color' ? '◼' : labels[k]}
                  {sort.key === k ? (sort.direction === 1 ? ' ↑' : ' ↓') : ''}
                </button>
                {k !== 'color' && (
                  <button
                    className="rg-filter"
                    data-active={filter.key === k}
                    aria-label={labels[k] + ' filter'}
                    onClick={() => setFilter({ key: filter.key === k ? '' : k, term: '' })}
                  >
                    ⌄
                  </button>
                )}
                <ColumnResize
                  key={managed ? 'company' : 'project'}
                  className="rg-size"
                  editor={editor}
                  label={l('resize') + ' ' + labels[k]}
                  width={width(k)}
                  min={k === 'color' ? 30 : 65}
                  max={Math.max(TASK_GRID_COLUMN_MAX_WIDTH, width(k))}
                  resize={(current, width) => current.widths[k] === layout.widths[k]
                    ? { ...current, widths: { ...current.widths, [k]: width } }
                    : current}
                />
              </>
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
  const cells = (r: Resource | null, children: ReactNode) => {
    const nodes = Children.toArray(children);
    return columns.map((k) => (
      <Fragment key={k}>
        {base.includes(k) ? (
          nodes[base.indexOf(k)]
        ) : !r ? (
          <td />
        ) : (
          <td className="px-2 text-right" title={display(r, k)}>
            {display(r, k)}
          </td>
        )}
      </Fragment>
    ));
  };
  function events(r: Resource, rows: Resource[], remove: () => void) {
    const choose = (e: MouseEvent) => {
      if (e.shiftKey && selected.length) {
        const ids = rows.map((x) => x.id),
          a = ids.indexOf(selected[0]),
          b = ids.indexOf(r.id);
        if (a >= 0) {
          select(a <= b ? ids.slice(a, b + 1) : ids.slice(b, a + 1).reverse());
          return;
        }
      }
      select(
        e.ctrlKey || e.metaKey
          ? selected.includes(r.id)
            ? selected.filter((id) => id !== r.id)
            : [...selected, r.id]
          : [r.id],
      );
    };
    return {
      'data-picked': selected.includes(r.id),
      onClick: choose,
      tabIndex: 0,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Delete' && selected.length <= 1) {
          e.preventDefault();
          remove();
        }
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault();
          const row = e.currentTarget as HTMLElement;
          const next = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
          if (next instanceof HTMLElement && next.dataset.opsGridRow) {
            next.focus();
            select([next.dataset.opsGridRow]);
          }
        }
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          e.currentTarget.querySelector<HTMLElement>('[data-ops-grid-cell]:not(:disabled)')?.focus();
        }
      },
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault();
        if (!selected.includes(r.id)) select([r.id]);
        open({
          x: e.clientX,
          y: e.clientY,
          id: r.id, documentKey, managed,
          host: e.currentTarget.closest('[data-rp-grid]') ?? document.body,
        });
      },
    };
  }
  const start = (key: string) => {
    setValue(key === 'color' ? '#D97706' : '');
    edit(key);
    open(undefined);
  };
  const options = ['calendar', 'color', 'costPerHour', 'maxUnits', 'parent'];
  const copy = (r: Resource) => {
    const { id, libraryOrigin, ...rest } = structuredClone(r);
    let name = r.name + l('copy'),
      i = 2;
    while (source.some((x) => x.name === name)) name = r.name + ' (' + i++ + ')';
    if (!managed) {
      const unitOfMeasure = r.type === 'MATERIAL' ? rest.unitOfMeasure : undefined;
      const parentId = source.some((x) => x.id === r.parentId && x.type === 'CREW') ? r.parentId : undefined;
      return void runShowingRefusal('resource.edit', { actions: [resourceCreate({ ...rest, name, unitOfMeasure, parentId }, 'tmp-copy')] });
    }
    const cost = r.type === 'COST';
    const calendarId = cost ? undefined : company?.calendars.find((c) => c.id === r.calendarId)?.id;
    const parentId = cost ? undefined : source.find((res) => res.type === 'CREW' && res.id === r.parentId)?.id;
    const unitOfMeasure = r.type === 'MATERIAL' ? rest.unitOfMeasure : undefined;
    void runShowingRefusal('library.editResources', { companyId: managed, actions: [resourceCreate({ ...rest, name, unitOfMeasure, calendarId, parentId }, 'tmp-copy')] });
  };

  function rowMenu(target: Resource, rows: Resource[], actions: Actions) {
    if (!menu || menu.id !== target.id || menu.documentKey !== documentKey || menu.managed !== managed) return null;
    const chosen = rows.filter(r => selected.includes(r.id));
    return createPortal(
      <div
        className="fixed inset-0 z-[500]"
        onMouseDown={() => open(undefined)}
        onContextMenu={(e) => {
          e.preventDefault();
          open(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') open(undefined);
        }}
      >
        <div
          ref={menuRef}
          className="rp-company-menu rg-menu"
          style={menuPosition}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => open(undefined)}
        >
          <strong>{chosen.length === 1 ? target.name : chosen.length + l('selected')}</strong>
          {options.map((k, i) => (
            <button autoFocus={!i} key={k} onClick={() => start(k)}>
              {labels[k]}…
            </button>
          ))}
          {chosen.length === 1 && (
            <>
              <button onClick={() => copy(target)}>{l('duplicate')}</button>
              {target.type !== 'COST' && <button onClick={actions.steps}>{l('availability')}</button>}
              {target.calendarId && <button onClick={actions.calendar}>{l('editCalendarLabel')}</button>}
              {actions.company && <button onClick={actions.company}>{l('editAtCompany')}</button>}
              {actions.occupancy && <button onClick={actions.occupancy}>{l('viewUtilisation')}</button>}
              {actions.assign && <button onClick={actions.assign}>{l('addToProject')}</button>}
              {actions.promote && !target.libraryOrigin && (
                <button onClick={actions.promote}>{l('addToCompanyLabel')}</button>
              )}
              {actions.unlink && target.libraryOrigin && (
                <button onClick={actions.unlink}>{l('unlinkFromCompany')}</button>
              )}
              <button className="rg-danger" onClick={actions.remove}>
                {l('delete')}
              </button>
            </>
          )}
        </div>
      </div>,
      menu.host,
    );
  }
  const toolbar = (rows: Resource[]) => {
    const chosen = rows.filter((r) => selected.includes(r.id));
    const valid =
      bulk === 'color' ||
      bulk === 'calendar' ||
      bulk === 'parent' ||
      (value.trim() !== '' && Number.isFinite(+value) && (+value > 0 || (+value === 0 && bulk === 'costPerHour')));
    const eligible = chosen.filter(
      (r) =>
        !(r.libraryOrigin && bulk === 'costPerHour') &&
        (r.type !== 'COST' || bulk === 'color') &&
        (bulk !== 'parent' || r.type !== 'CREW'),
    );
    return (
      <>
        <Columns
          labels={Object.fromEntries(keys.filter((k) => k !== 'name').map((k) => [k, labels[k]]))}
          hidden={layout.hidden}
          toggle={(k) => {
            editor.save((current) => ({
              ...current,
              hidden: current.hidden.includes(k) ? current.hidden.filter((x) => x !== k) : [...current.hidden, k],
            }));
            if (filter.key === k) setFilter({ key: '', term: '' });
          }}
          reset={() => {
            editor.save(() => defaults);
            order({ key: '', direction: 1 });
            setFilter({ key: '', term: '' });
          }}
        />
        {filter.key && (
          <input
            autoFocus
            className="input rg-search"
            placeholder={labels[filter.key] + '…'}
            value={filter.term}
            onChange={(e) => setFilter({ ...filter, term: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setFilter({ key: '', term: '' });
            }}
          />
        )}
        {companyEdits.undo && (
          <button className="btn btn--secondary btn--sm" onClick={companyEdits.undo}>
            {l('undoCompanyEdit')}
          </button>
        )}
        {companyEdits.redo && (
          <button className="btn btn--secondary btn--sm" onClick={companyEdits.redo}>
            {l('redoCompanyEdit')}
          </button>
        )}
        {chosen.length > 1 && (
          <button className="btn btn--secondary btn--sm" onClick={() => start('calendar')}>
            {l('edit')} ({chosen.length})
          </button>
        )}
        {bulk && (
          <Picker
            title={l('editResources') + ' · ' + chosen.length}
            close={() => edit('')}
            accept={l('apply') + ' (' + eligible.length + ')'}
            disabled={!valid || !eligible.length}
            submit={() => {
              const field = bulk === 'parent' ? 'parentId' : bulk === 'calendar' ? 'calendarId' : bulk;
              const changes = {
                [field]:
                  bulk === 'calendar' || bulk === 'parent'
                    ? value || undefined
                    : bulk === 'color'
                      ? value
                      : Number(value),
              };
              if (managed) companyEdits.submit(eligible, field as keyof Resource, changes);
              else void runShowingRefusal('resource.edit', { actions: eligible.map((r) => resourceUpdate(r.id, changes)) });
              edit('');
              select([]);
            }}
          >
            <select className="input" value={bulk} onChange={(e) => start(e.target.value)}>
              {options.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
            {bulk === 'calendar' || bulk === 'parent' ? (
              <select className="input" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">{bulk === 'calendar' && !managed ? t('resource.projectCalendar') : l('none')}</option>
                {(bulk === 'calendar' ? calendar : source.filter((r) => r.type === 'CREW'))?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type={bulk === 'color' ? 'color' : 'number'}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
            {eligible.length !== chosen.length && (
              <p>
                {l('skippedDueToTypeOrCompany')} · {chosen.length - eligible.length}
              </p>
            )}
          </Picker>
        )}
      </>
    );
  };
  return { arrange, toolbar, header, cells, events, rowMenu, columns, tableStyle, t, l, numberFmt, unitsFmt, costByResource, assignmentCounts };
}
