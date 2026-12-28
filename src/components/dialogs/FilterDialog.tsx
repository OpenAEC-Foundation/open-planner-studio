import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import {
  filterFieldList, fieldOptions, fieldKind, operatorsForKind, selectOptions,
  type FieldCatalogCtx,
} from '@/components/viewControls/fieldCatalog';
import { useFieldCatalogCtx } from '@/components/viewControls/useFieldCatalogCtx';
import { decodeFieldRef, encodeFieldRef } from '@/components/viewControls/fieldRefCodec';
import { WbsLevelFilter } from '@/components/viewControls/WbsLevels';
import { DateTextInput } from '@/components/common/DateTextInput';
import { ignoreUnreadable, loadLayouts } from '@/utils/settingsStore';
import { runCommand, runShowingRefusal } from '@/state/runCommand';
import { filterParams } from '@/state/layoutParams';
import { isFilterOnlyLayout } from '@/engine/view/layoutPresets';
import type { FieldRef, FilterNode, FilterOperator, Layout } from '@/state/slices/types';
import { LAYOUTS_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { useStoredSettingRefresh } from '@/hooks/useStoredSettingRefresh';

export type GroupNode = Extract<FilterNode, { kind: 'group' }>;
type RuleNode = Extract<FilterNode, { kind: 'rule' }>;

const defaultRule = (): RuleNode => ({ kind: 'rule', field: { src: 'builtin', key: 'name' }, operator: 'contains', value: '' });
export const defaultGroup = (): GroupNode => ({ kind: 'group', op: 'AND', children: [] });

export function activeFilter(root: GroupNode): GroupNode | null {
  return root.children.length || root.maxWbsLevel ? root : null;
}

function RuleValueEditor({
  rule, ctx, onChange,
}: {
  rule: RuleNode;
  ctx: FieldCatalogCtx;
  onChange: (changes: Partial<RuleNode>) => void;
}) {
  const { t } = useTranslation('common');
  const kind = fieldKind(rule.field, ctx);

  if (rule.operator === 'isEmpty') return null;

  if (rule.operator === 'in') {
    const options = selectOptions(rule.field, ctx, rule.value);
    const selected = Array.isArray(rule.value) ? rule.value : [];
    return (
      <div className="flex flex-col gap-0.5 max-h-28 overflow-y-auto border border-border rounded-[6px] p-1.5" style={{ minWidth: 140 }}>
        {options.length === 0 && <span className="text-text-secondary !text-body">—</span>}
        {options.map(o => (
          <label key={o.value} className="flex items-center gap-1.5 !text-body cursor-pointer">
            <input
              type="checkbox"
              checked={selected.includes(o.value)}
              onChange={e => {
                const next = e.target.checked ? [...selected, o.value] : selected.filter(v => v !== o.value);
                onChange({ value: next });
              }}
              className="accent-accent"
            />
            <span className="truncate">{o.label}</span>
          </label>
        ))}
      </div>
    );
  }

  if (kind === 'boolean') {
    return (
      <select
        value={rule.value === true ? 'true' : rule.value === false ? 'false' : ''}
        onChange={e => onChange({ value: e.target.value === 'true' })}
        className="input !text-small !leading-4 !px-1.5 !py-1"
        style={{ width: 90, flexShrink: 0 }}
        aria-label={t('view.filter.value')}
      >
        <option value="">—</option>
        <option value="true">{t('yes')}</option>
        <option value="false">{t('no')}</option>
      </select>
    );
  }

  if (kind === 'select') {
    const options = selectOptions(rule.field, ctx, rule.value);
    return (
      <select
        value={typeof rule.value === 'string' ? rule.value : ''}
        onChange={e => onChange({ value: e.target.value })}
        className="input !text-small !leading-4 !px-1.5 !py-1"
        style={{ width: 160, flexShrink: 0 }}
        aria-label={t('view.filter.value')}
      >
        <option value="">—</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }

  if (kind === 'number') {
    if (rule.operator === 'between') {
      return (
        <div className="flex items-center gap-1">
          <input type="number" value={typeof rule.value === 'number' ? rule.value : ''} placeholder={t('view.filter.valueFrom') ?? ''}
            onChange={e => onChange({ value: e.target.value === '' ? undefined : Number(e.target.value) })}
            className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 80, flexShrink: 0 }} />
          <input type="number" value={typeof rule.value2 === 'number' ? rule.value2 : ''} placeholder={t('view.filter.valueTo') ?? ''}
            onChange={e => onChange({ value2: e.target.value === '' ? undefined : Number(e.target.value) })}
            className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 80, flexShrink: 0 }} />
        </div>
      );
    }
    return (
      <input type="number" value={typeof rule.value === 'number' ? rule.value : ''}
        onChange={e => onChange({ value: e.target.value === '' ? undefined : Number(e.target.value) })}
        className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 96, flexShrink: 0 }} aria-label={t('view.filter.value')} />
    );
  }

  if (kind === 'date' || kind === 'activePeriod') {
    if (rule.operator === 'between') {
      return (
        <div className="flex items-center gap-1">
          <DateTextInput value={typeof rule.value === 'string' ? rule.value : ''}
            onCommit={v => onChange({ value: v })}
            className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 140, flexShrink: 0 }} />
          <DateTextInput value={typeof rule.value2 === 'string' ? rule.value2 : ''}
            onCommit={v => onChange({ value2: v })}
            className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 140, flexShrink: 0 }} />
        </div>
      );
    }
    return (
      <DateTextInput value={typeof rule.value === 'string' ? rule.value : ''}
        onCommit={v => onChange({ value: v })}
        className="input !text-small !leading-4 !px-1.5 !py-1" style={{ width: 140, flexShrink: 0 }} ariaLabel={t('view.filter.value')} />
    );
  }

  return (
    <input type="text" value={typeof rule.value === 'string' ? rule.value : ''}
      onChange={e => onChange({ value: e.target.value })}
      className="input !text-small !leading-4 !px-1.5 !py-1 flex-1 min-w-0" aria-label={t('view.filter.value')} />
  );
}

function RuleEditor({
  rule, ctx, fields, onChange, onRemove,
}: {
  rule: RuleNode;
  ctx: FieldCatalogCtx;
  fields: FieldRef[];
  onChange: (changes: Partial<RuleNode>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation('common');
  const kind = fieldKind(rule.field, ctx);
  const ops = operatorsForKind(kind);
  const options = useMemo(() => fieldOptions(fields, ctx), [fields, ctx]);

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <select
        value={encodeFieldRef(rule.field)}
        onChange={e => {
          const field = decodeFieldRef(e.target.value);
          const newKind = fieldKind(field, ctx);
          const newOps = operatorsForKind(newKind);
          onChange({ field, operator: newOps[0], value: undefined, value2: undefined });
        }}
        className="input !text-small !leading-4 !px-1.5 !py-1"
        style={{ width: 150, flexShrink: 0 }}
        aria-label={t('view.filter.field')}
      >
        {options.map(({ field: f, label }) => <option key={encodeFieldRef(f)} value={encodeFieldRef(f)}>{label}</option>)}
      </select>
      <select
        value={rule.operator}
        onChange={e => onChange({ operator: e.target.value as FilterOperator, value: undefined, value2: undefined })}
        className="input !text-small !leading-4 !px-1.5 !py-1"
        style={{ width: 140, flexShrink: 0 }}
        aria-label={t('view.filter.operator')}
      >
        {ops.map(op => <option key={op} value={op}>{t(`view.filter.op.${op}`)}</option>)}
      </select>
      <RuleValueEditor rule={rule} ctx={ctx} onChange={onChange} />
      <button onClick={onRemove} title={t('delete')} style={{ color: 'var(--error)' }} className="flex-shrink-0">
        <Icon id="edit.delete" size={13} />
      </button>
    </div>
  );
}

export function GroupEditor({
  node, depth, ctx, fields, onChange, onRemove,
}: {
  node: GroupNode;
  depth: number;
  ctx: FieldCatalogCtx;
  fields: FieldRef[];
  onChange: (updater: (g: GroupNode) => GroupNode) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation('common');

  return (
    <div
      className="border border-border rounded-[8px] p-2 flex flex-col gap-2"
      style={depth > 0 ? { background: 'var(--theme-hover)' } : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <select
          value={node.op}
          onChange={e => onChange(g => ({ ...g, op: e.target.value as 'AND' | 'OR' }))}
          className="input !text-small !leading-4 !px-1.5 !py-1"
          style={{ width: 220, flexShrink: 0 }}
        >
          <option value="AND">{t('view.filter.all')}</option>
          <option value="OR">{t('view.filter.any')}</option>
        </select>
        {depth > 0 && onRemove && (
          <button onClick={onRemove} title={t('delete')} style={{ color: 'var(--error)' }}>
            <Icon id="list.item-remove" size={13} />
          </button>
        )}
      </div>

      {depth === 0 && <WbsLevelFilter value={node.maxWbsLevel} onChange={maxWbsLevel => onChange(g => ({ ...g, maxWbsLevel }))} />}
      {node.children.length === 0 && !node.maxWbsLevel && (
        <span className="text-text-secondary !text-body">{t('view.filter.noRules')}</span>
      )}

      <div className="flex flex-col gap-2">
        {node.children.map((child, i) =>
          child.kind === 'rule' ? (
            <RuleEditor
              key={i}
              rule={child}
              ctx={ctx}
              fields={fields}
              onChange={changes => onChange(g => ({
                ...g,
                children: g.children.map((c, ci) => (ci === i ? { ...c, ...changes } as FilterNode : c)),
              }))}
              onRemove={() => onChange(g => ({ ...g, children: g.children.filter((_, ci) => ci !== i) }))}
            />
          ) : (
            <GroupEditor
              key={i}
              node={child}
              depth={depth + 1}
              ctx={ctx}
              fields={fields}
              onChange={fn => onChange(g => ({
                ...g,
                children: g.children.map((c, ci) => (ci === i ? fn(c as GroupNode) : c)),
              }))}
              onRemove={() => onChange(g => ({ ...g, children: g.children.filter((_, ci) => ci !== i) }))}
            />
          ),
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => onChange(g => ({ ...g, children: [...g.children, defaultRule()] }))}
          className="btn btn--sm btn--secondary"
        >
          {t('view.filter.addRule')}
        </button>
        {depth === 0 && (
          <button
            onClick={() => onChange(g => ({ ...g, children: [...g.children, defaultGroup()] }))}
            className="btn btn--sm btn--secondary"
          >
            {t('view.filter.addGroup')}
          </button>
        )}
      </div>
    </div>
  );
}

export function FilterDialog() {
  const { t } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const viewFilter = useAppStore(s => s.view.filter);

  const close = () => setUI({ showFilterDialog: false });

  const [root, setRoot] = useState<GroupNode>(
    () => (viewFilter && viewFilter.kind === 'group' ? viewFilter : defaultGroup()),
  );
  const [shownRoot, setShownRoot] = useState(() => JSON.stringify(root));
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const savedFilters = useMemo(() => layouts.filter(isFilterOnlyLayout), [layouts]);
  const [savedFilterName, setSavedFilterName] = useState('');
  const [selectedSavedFilterId, setSelectedSavedFilterId] = useState('');

  useEffect(() => {
    let cancelled = false;
    void loadLayouts().then(all => { if (!cancelled) setLayouts(all); }, ignoreUnreadable);
    return () => { cancelled = true; };
  }, []);
  useStoredSettingRefresh('ops-taskGridLayouts', () => { void loadLayouts().then(setLayouts, ignoreUnreadable); });

  const ctx: FieldCatalogCtx = useFieldCatalogCtx();
  const fields = useMemo(() => filterFieldList(ctx), [ctx]);

  const showFilter = async (tree: GroupNode, filter = activeFilter(tree)) => {
    const shown = (await runShowingRefusal('view.filter', { filter: filterParams(filter) })).ok;
    if (shown) setShownRoot(JSON.stringify(tree));
    return shown;
  };

  const apply = async () => {
    if (JSON.stringify(root) === shownRoot || await showFilter(root)) close();
  };

  const clear = () => {
    const empty = defaultGroup();
    setRoot(empty);
    void showFilter(empty, null);
    setSelectedSavedFilterId('');
  };

  const selectSavedFilter = (id: string) => {
    setSelectedSavedFilterId(id);
    const saved = savedFilters.find(filter => filter.id === id);
    if (!saved) return;
    const filter = saved.filter ? structuredClone(saved.filter) as GroupNode : null;
    const tree = filter ?? defaultGroup();
    setRoot(tree);
    void showFilter(tree, filter);
  };

  const saveCurrentFilter = async () => {
    if (!activeFilter(root)) return;
    const result = await runCommand('layout.save', { name: savedFilterName.trim() || t('view.layout.name'), filter: filterParams(root) });
    if (!result.ok) return;
    setLayouts(await loadLayouts());
    setSelectedSavedFilterId((result.data as { layoutId: string }).layoutId);
    setSavedFilterName('');
  };

  const removeSelectedSavedFilter = async () => {
    if (!selectedSavedFilterId) return;
    if (!(await runCommand('layout.delete', { layoutId: selectedSavedFilterId })).ok) return;
    setLayouts(await loadLayouts());
    setSelectedSavedFilterId('');
  };

  return (
    <Dialog
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[640px] max-h-[88vh] flex flex-col overflow-hidden"
    >
        <DialogHeader
          title={t('view.filter.title')}
          onClose={close}
          help={{ articleId: LAYOUTS_HELP_ARTICLE_ID, confirmLeave: { dirty: JSON.stringify(root) !== shownRoot, onSave: (openHelp) => { void showFilter(root).then((shown) => { if (shown) { close(); openHelp(); } }); return 'later'; } } }}
        />

        <div className="flex-1 overflow-y-auto p-4 text-small leading-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 border border-border rounded-[8px] p-2">
            <select
              value={selectedSavedFilterId}
              onChange={e => selectSavedFilter(e.target.value)}
              className="input !text-small !leading-4 !px-2 !py-1 flex-1 min-w-[170px]"
              aria-label={t('view.filter.title')}
            >
              <option value="">{t('view.layout.none')}</option>
              {savedFilters.map(filter => <option key={filter.id} value={filter.id}>{filter.name}</option>)}
            </select>
            <button
              onClick={() => { void removeSelectedSavedFilter(); }}
              disabled={!selectedSavedFilterId}
              title={t('delete')}
              aria-label={t('delete')}
              className="btn btn--sm btn--secondary"
              style={{ color: selectedSavedFilterId ? 'var(--error)' : undefined }}
            >
              <Icon id="edit.delete" size={13} />
            </button>
            <input
              value={savedFilterName}
              onChange={e => setSavedFilterName(e.target.value)}
              placeholder={t('view.layout.name')}
              aria-label={t('view.layout.name')}
              className="input !text-small !leading-4 !px-2 !py-1 flex-1 min-w-[120px]"
            />
            <button onClick={() => { void saveCurrentFilter(); }} disabled={!activeFilter(root)} className="btn btn--sm btn--secondary">
              {t('save')}
            </button>
          </div>
          <GroupEditor node={root} depth={0} ctx={ctx} fields={fields} onChange={fn => setRoot(fn(root))} />
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-border">
          <button onClick={clear} className="btn btn--sm btn--secondary">
            {t('view.filter.clear')}
          </button>
          <div className="flex items-center gap-2">
            <button onClick={close} className="btn btn--sm btn--secondary">{t('cancel')}</button>
            <button onClick={() => void apply()} className="btn btn--sm btn--primary">{t('apply')}</button>
          </div>
        </div>
    </Dialog>
  );
}
