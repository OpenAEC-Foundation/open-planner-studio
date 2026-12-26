import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { openFileDialog } from '@/services/fileAccess';
import { PROGRESS_IMPORT_LIMITS, type DateOrder } from '@/services/progressImport/types';
import { suggestTarget, textRole, weeklyFields, validMapping, type WeeklyMapping } from '@/services/weekly/mapping';
import { readWeeklySheet, type WeeklySheet } from '@/services/weekly/sheet';
import { appStoreContext, useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';
import { WEEKLY_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { isApplicable, previewWeekly, type Change, type WeeklyPlan } from '@/state/weeklyUpdate';
import type { CustomFieldDef } from '@/types/structure';
import { initialWeeklyMapping, rememberWeeklyMapping } from './weeklyPreferences';

const selectClass = 'input w-full min-w-0 text-body';
const groups = ['added', 'dates', 'text', 'absent', 'blocked'] as const;

function ChangeGroup({ kind, rows, selected, toggle, labels }: {
  kind: Change['kind']; rows: Change[]; selected: Set<Change>; toggle: (changes: Change[], on: boolean) => void;
  labels: Map<string, string>;
}) {
  const { t, i18n } = useTranslation();
  const [limit, setLimit] = useState(100);
  if (!rows.length) return null;
  const editable = kind !== 'blocked' && kind !== 'absent';
  const checked = rows.filter(row => selected.has(row)).length;
  const weeks = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  return (
    <section data-weekly-group={kind} className="border-b border-border last:border-0">
      <label className="sticky top-0 flex items-center gap-3 bg-surface-alt font-semibold px-3 py-2">
        {editable && <input type="checkbox" className="accent-accent" checked={checked === rows.length}
          ref={el => { if (el) el.indeterminate = checked > 0 && checked < rows.length; }}
          onChange={event => toggle(rows, event.target.checked)} />}
        {t(`weekly.${kind}`)} ({rows.length})
      </label>
      {rows.slice(0, limit).map((row, i) => (
        <label key={i} className="grid grid-cols-[1rem_minmax(0,2fr)_minmax(0,4fr)] items-start px-3 py-2 gap-3 border-t border-border hover:bg-surface-hover break-words">
          {editable ? <input type="checkbox" className="accent-accent mt-1" checked={selected.has(row)}
            onChange={event => toggle([row], event.target.checked)} /> : <span />}
          <span>
            <strong className="tabular-nums">{row.key}</strong> {row.name}
            {row.number && <span className="block text-small text-text-secondary">{t('progressImport.sheetRowHint', { row: row.number })}</span>}
          </span>
          <span>
            {row.kind === 'blocked' && <span className="block text-text-secondary">{t(`weekly.${row.reason}`, { limit: PROGRESS_IMPORT_LIMITS.maxWbsChars })}</span>}
            {row.differences.map(diff => (
              <span className="block whitespace-pre-wrap tabular-nums" key={diff.role}>
                <span className="text-text-secondary">{labels.get(diff.role)} </span>
                {row.kind !== 'added' && diff.before && <>{diff.before} → </>}
                <strong>{diff.after}</strong>
                {!!diff.weeks && <span className="ms-2 text-accent">{t('weekly.weeks', { shift: weeks.format(diff.weeks) })}</span>}
              </span>
            ))}
          </span>
        </label>
      ))}
      {limit < rows.length && <button className="btn btn--sm btn--secondary m-2" onClick={() => setLimit(limit + 100)}>{t('weekly.more')}</button>}
    </section>
  );
}

interface Source extends WeeklySheet {
  added: CustomFieldDef[];
  definitions: CustomFieldDef[];
  fields: CustomFieldDef[];
  mapping: WeeklyMapping;
}

export function WeeklyDialog() {
  const { t } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  const [source, setSource] = useState<Source>();
  const [order, setOrder] = useState<DateOrder | ''>('');
  const [plan, setPlan] = useState<WeeklyPlan>();
  const [selected, setSelected] = useState(() => new Set<Change>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'unreadable' | 'failed' | 'stale'>();
  const [backup, setBackup] = useState<{ name: string; viaDownload?: boolean }>();
  const [received, setReceived] = useState(false);
  const stale = useAppStore(s => !!plan && !plan.current(s));
  const autoWbs = useAppStore(s => s.project.wbsAutoNumber);
  const close = () => { if (!busy) useAppStore.getState().setUI({ showWeeklyDialog: false }); };
  const mapping = source?.mapping;
  const fields = useMemo(() => source ? [...source.fields, ...source.added] : [], [source]);
  const labels = new Map(fields.map(field => [textRole(field), field.name]));
  labels.set('name', tTask('table.name'));
  labels.set('start', tTask('table.start'));
  labels.set('finish', tTask('table.finish'));
  const valid = mapping && validMapping(mapping, fields);
  const total = plan?.changes.filter(row => 'task' in row).length ?? 0;
  const loadSheet = (sheet: WeeklySheet) => {
    const { customFieldDefs: definitions, project } = useAppStore.getState();
    const { added, fields } = weeklyFields(sheet.headers, definitions);
    const mapping = initialWeeklyMapping(project.id, sheet.headers, fields, added);
    setSource({ ...sheet, definitions, fields, added, mapping });
  };
  const pick = async () => {
    setError(undefined);
    setBusy(true);
    try {
      const file = await openFileDialog([{ name: t('weekly.title'), extensions: ['xlsx', 'csv'] }], { binaryExtensions: ['xlsx'] });
      if (!file) return;
      loadSheet(await readWeeklySheet(file));
      setOrder('');
    } catch {
      setSource(undefined);
      setError('unreadable');
    } finally {
      setBusy(false);
    }
  };
  const compare = () => {
    if (!source || !valid) return;
    appStoreContext.runtime.finishPendingTextEdits();
    const state = useAppStore.getState();
    if (source.definitions !== state.customFieldDefs) {
      loadSheet(source);
      setError('stale');
      return;
    }
    const plan = previewWeekly(state, source, source.mapping, source.added, order);
    setPlan(plan);
    setSelected(new Set(plan.changes.filter(row => 'task' in row)));
    setError(undefined);
  };
  const back = () => {
    setPlan(undefined);
    setBackup(undefined);
    setReceived(false);
    setError(undefined);
  };
  const save = async () => {
    const state = useAppStore.getState();
    if (!plan?.current(state) || !selected.size) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await state.saveDocumentBackup(plan.documentId);
      if (!result) setError('failed');
      else if (plan.current(useAppStore.getState())) setBackup(result);
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!source || !plan || !backup || (backup.viaDownload && !received)) return;
    const named = (role: string) => {
      const fresh = source.added.find(field => textRole(field) === role);
      return fresh ? `field:${fresh.name}` : role;
    };
    setBusy(true);
    const result = await runShowingRefusal('weekly.import', {
      headers: source.headers, cells: source.rows.map(row => row.cells),
      key: source.mapping.key, target: named(source.mapping.target), columns: source.mapping.columns.map(named),
      ...(order ? { dateOrder: order } : {}),
      take: plan.changes.filter(change => selected.has(change) && isApplicable(change)).map(({ key, kind }) => ({ key, kind })),
    });
    setBusy(false);
    if (!result.ok) return;
    const { project, customFieldDefs } = useAppStore.getState();
    rememberWeeklyMapping(project.id, source.headers, source.mapping, customFieldDefs);
    close();
  };
  const toggle = (changes: Change[], on: boolean) => {
    const next = new Set(selected);
    for (const change of changes) {
      if (on) next.add(change);
      else next.delete(change);
    }
    setSelected(next);
  };
  const update = (patch: Partial<WeeklyMapping>) => {
    if (source) setSource({ ...source, mapping: { ...source.mapping, ...patch } });
  };
  const options = (header: string) => {
    const added = source?.added.find(field => field.name === header);
    return <>
      {added && <option value={textRole(added)}>{t('weekly.field', { name: header })}</option>}
      {source?.fields.map(field => <option key={field.id} value={textRole(field)}>{field.name}</option>)}
    </>;
  };
  return (
    <Dialog onCancel={close} focusedButtonOwnsEnter panelProps={{ 'data-ops-weekly': true }}
      panelClassName="w-[780px] max-w-[94vw] max-h-[88vh] flex flex-col overflow-hidden bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] text-body">
      <DialogHeader title={t('weekly.title')} onClose={close} closeDisabled={busy} help={{ articleId: WEEKLY_HELP_ARTICLE_ID }} />
      <div className="px-4 py-3 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          {source && <p className="font-semibold truncate" title={source.name}>{source.name}</p>}
          <p className="text-text-secondary">{!source ? t('weekly.intro') : !plan ? t('weekly.hint') :
            t('weekly.selected', { selected: selected.size, total })}</p>
        </div>
        {!plan && <button className="btn btn--sm btn--secondary" disabled={busy} onClick={() => void pick()}>{t('progressImport.chooseFile')}</button>}
      </div>
      {source && mapping && !plan && <>
        <div className="grid grid-cols-3 gap-3 px-4 pb-3">
          <label>{t('weekly.key')}
            <select className={selectClass} value={mapping.key} data-weekly-key onChange={event => {
              const key = Number(event.target.value);
              update({ key, target: suggestTarget(source.headers, key, source.fields, source.added) });
            }}>
              <option value={-1}>{t('weekly.choose')}</option>
              {source.headers.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
          </label>
          <label>{t('weekly.target')}
            <select className={selectClass} data-weekly-target value={mapping.target} disabled={mapping.key < 0}
              onChange={event => update({ target: event.target.value })}>
              <option value="">{t('weekly.choose')}</option>
              <option value="wbs">{tTask('table.wbs')}</option>
              {options(source.headers[mapping.key])}
            </select>
          </label>
          <label>{t('weekly.order')}
            <select className={selectClass} value={order} data-weekly-order onChange={event => setOrder(event.target.value === 'dmy' ? 'dmy' : event.target.value === 'mdy' ? 'mdy' : '')}>
              {(['strict', 'dmy', 'mdy'] as const).map(item => <option key={item} value={item === 'strict' ? '' : item}>{t(`weekly.${item}`)}</option>)}
            </select>
          </label>
        </div>
        <div className="mx-4 min-h-0 overflow-auto rounded-lg border border-border">
          <div className="sticky top-0 grid grid-cols-3 gap-3 bg-surface-alt px-3 py-2 font-semibold">
            <span>{t('csvColumns.column')}</span><span>{t('csvColumns.sample')}</span><span>{t('weekly.mapping')}</span>
          </div>
          {source.headers.map((header, i) => i !== mapping.key && (
            <label key={header} className="grid grid-cols-3 gap-3 items-center border-t border-border px-3 py-2 hover:bg-surface-hover">
              <span className="break-words">{header}</span>
              <span className="truncate text-text-secondary" title={source.rows[0].cells[i]}>{source.rows[0].cells[i]}</span>
              <select aria-label={header} className={selectClass} value={mapping.columns[i]}
                onChange={event => update({ columns: mapping.columns.map((role, j) => i === j ? event.target.value : role) })}>
                <option value="">{t('weekly.skip')}</option>
                {['name', 'start', 'finish'].map(role => <option key={role} value={role}>{labels.get(role)}</option>)}
                {options(header)}
              </select>
            </label>
          ))}
        </div>
        {!valid && mapping.target && <p className="px-4 pt-2" role="alert">{t('weekly.conflict')}</p>}
      </>}
      {plan && <>
        <div className="mx-4 min-h-0 overflow-auto rounded-lg border border-border">
          {groups.map(kind => <ChangeGroup key={kind} kind={kind} rows={plan.changes.filter(row => row.kind === kind)}
            selected={selected} toggle={toggle} labels={labels} />)}
        </div>
        <div className="px-4 pt-3 space-y-1">
          {!total && <p>{t('weekly.noChanges')}</p>}
          {plan.changes.some(row => selected.has(row) && (row.kind === 'dates' || row.kind === 'added')) && <p>{t('weekly.manual')}</p>}
          {autoWbs && plan.target === 'wbs' && plan.changes.some(row => selected.has(row) && row.kind === 'added') && <p>{t('weekly.wbsManual')}</p>}
          {stale ? <p className="font-semibold" role="alert">{t('weekly.stale')}</p> : backup?.viaDownload ?
            <label className="flex items-center gap-2 font-semibold break-all"><input type="checkbox" className="accent-accent" checked={received}
              onChange={event => setReceived(event.target.checked)} />{t('weekly.received', { name: backup.name })}</label>
            : backup && <p>{t('weekly.saved', { name: backup.name })}</p>}
        </div>
      </>}
      {error && <p className="px-4 pt-2 font-semibold" role="alert">{t(`weekly.${error}`)}</p>}
      <div className="flex gap-2 px-4 py-3 justify-end">
        {plan && <button className="btn btn--sm btn--secondary me-auto" disabled={busy} onClick={back}>{t('weekly.mapping')}</button>}
        <button className="btn btn--sm btn--secondary" disabled={busy} onClick={close}>{t('cancel')}</button>
        {source && !plan && <button className="btn btn--sm btn--primary" disabled={!valid || busy} onClick={compare}>{t('weekly.compare')}</button>}
        {plan && !backup && <button className="btn btn--sm btn--primary" disabled={busy || stale || !selected.size} onClick={() => void save()}>{t('weekly.backup')}</button>}
        {backup && <button className="btn btn--sm btn--primary" disabled={busy || stale || !selected.size || (backup.viaDownload && !received)} onClick={() => void apply()}>{t('apply')}</button>}
      </div>
    </Dialog>
  );
}
