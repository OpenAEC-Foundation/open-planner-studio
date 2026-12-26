import { WbsLevelColorsEditor } from '@/components/viewControls/WbsLevels';
import { changeBarColorMode } from '@/types/barColor';
import { CriticalBarColorsEditor } from '@/components/viewControls/CriticalBarColors';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { GroupEditor, activeFilter, defaultGroup, type GroupNode } from './FilterDialog';
import { LevelListEditor } from '@/components/viewControls/LevelListEditor';
import { sortFieldList, filterFieldList, fieldOptions } from '@/components/viewControls/fieldCatalog';
import { groupFieldList } from '@/engine/view/fieldLists';
import { useFieldCatalogCtx } from '@/components/viewControls/useFieldCatalogCtx';
import { snapshotLayout } from '@/components/viewControls/layoutSnapshot';
import { LAYOUT_ICON_KEYS, layoutIcon } from '@/components/viewControls/layoutIcons';
import { layoutParts, pickLayoutParts } from '@/engine/view/layoutPresets';
import { ignoreUnreadable, loadLayouts } from '@/utils/settingsStore';
import { runCommand, runShowingRefusal } from '@/state/runCommand';
import { layoutSettingsParams } from '@/state/layoutParams';
import { LAYOUT_PARTS, type Layout, type LayoutPart, type TimeScale } from '@/types/view';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { taskGridSurfaceForRibbonTab } from '@/engine/taskGrid/preferences';
import { currentOverlays } from '@/state/layoutView';
import { barColorFieldOptions } from '@/components/viewControls/barColorFieldOptions';
import { decodeFieldRef, encodeFieldRef } from '@/components/layout/Ribbon/ribbonPrimitives';
import type { LayoutOverlays } from '@/types/view';
import type { BarColorSelection } from '@/types/barColor';
import { LAYOUTS_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { useStoredSettingRefresh } from '@/hooks/useStoredSettingRefresh';
import { sameValue } from '@/utils/sameValue';

type LayoutKey = ParseKeys<['common', 'menu']>;

const PART_KEYS: Record<LayoutPart, { label: LayoutKey; info: LayoutKey }> = {
  columns: { label: 'common:view.columns.title', info: 'common:view.layout.infoColumns' },
  filter: { label: 'common:view.filter.title', info: 'common:view.layout.infoFilter' },
  group: { label: 'common:view.group.title', info: 'common:view.layout.infoGroup' },
  sort: { label: 'common:view.sort.title', info: 'common:view.layout.infoSort' },
  timeScale: { label: 'menu:ribbon.timeScale', info: 'common:view.layout.infoTimeScale' },
  showRelations: { label: 'common:view.layout.partRelations', info: 'common:view.layout.infoRelations' },
  overlays: { label: 'common:view.layout.partOverlays', info: 'common:view.layout.infoOverlays' },
};

const DIALOG_ROWS = LAYOUT_PARTS.filter(part => part !== 'showRelations');
const partsOfRow = (row: LayoutPart): LayoutPart[] => (row === 'overlays' ? ['showRelations', 'overlays'] : [row]);

const OVERLAY_FLAGS: { key: Exclude<keyof LayoutOverlays, 'barColors'>; label: LayoutKey }[] = [
  { key: 'baseline', label: 'menu:ribbon.toggleBaselineOverlay' },
  { key: 'progressLine', label: 'menu:ribbon.toggleProgressLine' },
  { key: 'statusDateLine', label: 'menu:ribbon.toggleStatusDateLine' },
  { key: 'resourceAccent', label: 'menu:ribbon.toggleResourceAccent' },
  { key: 'floatBand', label: 'menu:ribbon.toggleFloatBand' },
];

function encodeBarColors(selection: BarColorSelection): string {
  return selection.mode === 'category' ? `category:${encodeFieldRef(selection.field)}` : selection.mode;
}
function decodeBarColors(value: string): BarColorSelection {
  if (value === 'critical' || value === 'auto' || value === 'wbsLevel') return { mode: value };
  return { mode: 'category', field: decodeFieldRef(value.slice('category:'.length)) };
}

function withPersonsLayoutChanges(opened: Layout, edited: Layout, stored: Layout): Layout {
  const merged: Record<string, unknown> = { ...stored };
  for (const key of ['name', 'icon', ...LAYOUT_PARTS] as const) {
    if (sameValue(opened[key], edited[key])) continue;
    if (edited[key] === undefined) delete merged[key];
    else merged[key] = edited[key];
  }
  return merged as unknown as Layout;
}

export function LayoutsDialog() {
  const { t } = useTranslation(['common', 'menu']);
  const setUI = useAppStore(s => s.setUI);
  const targetId = useAppStore(s => s.ui.layoutDialogTargetId);
  const view = useAppStore(s => s.view);

  const activeSurface = useAppStore(s => taskGridSurfaceForRibbonTab(s.ui.activeRibbonTab));
  const columns = useAppStore(s => s.taskGridSurfaces[activeSurface].columns);

  const close = () => setUI({ showLayoutsDialog: false, layoutDialogTargetId: null });

  const ctx = useFieldCatalogCtx();
  const groupOptions = useMemo(() => fieldOptions(groupFieldList(ctx), ctx), [ctx]);
  const sortOptions = useMemo(() => fieldOptions(sortFieldList(ctx), ctx), [ctx]);
  const filterFields = useMemo(() => filterFieldList(ctx), [ctx]);
  const barColorFields = useMemo(() => barColorFieldOptions(ctx), [ctx]);

  const fromScreen = () => snapshotLayout(view, columns, currentOverlays(useAppStore.getState().ui), '');
  const [layouts, setLayouts] = useState<Layout[] | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>('layout');
  const [parts, setParts] = useState<LayoutPart[]>([...LAYOUT_PARTS]);
  const [draft, setDraft] = useState<Layout>(fromScreen);
  const [overlaysStored, setOverlaysStored] = useState(true);

  const filledRef = useRef(false);
  const [filled, setFilled] = useState(false);
  const waiting = targetId !== null && !filled;
  const receive = useCallback((all: Layout[]) => {
    setLayouts(all);
    if (filledRef.current) return;
    const target = targetId ? all.find(l => l.id === targetId) : undefined;
    if (targetId && !target) return;
    filledRef.current = true;
    setFilled(true);
    if (!target) return;
    setName(target.name);
    setIcon(target.icon ?? 'layout');
    const carried = layoutParts(target);
    const overlayRow = carried.some(part => partsOfRow('overlays').includes(part)) ? partsOfRow('overlays') : [];
    setParts([...new Set([...carried, ...overlayRow])]);
    setOverlaysStored(target.overlays !== undefined);
    setDraft(current => ({ ...current, ...structuredClone(target) }));
  }, [targetId]);

  useStoredSettingRefresh('ops-taskGridLayouts', () => { void loadLayouts().then(receive, ignoreUnreadable); });

  useEffect(() => {
    let cancelled = false;
    filledRef.current = false;
    setFilled(false);
    void loadLayouts().then(all => { if (!cancelled) receive(all); }, ignoreUnreadable);
    return () => { cancelled = true; };
  }, [receive]);

  const target = useMemo(() => layouts?.find(l => l.id === targetId), [layouts, targetId]);
  const editing = targetId !== null;
  const deletedMeanwhile = editing && filled && layouts !== null && target === undefined;

  const togglePart = (row: LayoutPart) => {
    const rowParts = partsOfRow(row);
    setParts(current => (current.includes(row)
      ? current.filter(p => !rowParts.includes(p))
      : [...new Set([...current, ...rowParts])]));
  };
  const filterRoot: GroupNode = draft.filter && draft.filter.kind === 'group' ? draft.filter : defaultGroup();
  const setFilterRoot = (root: GroupNode) => setDraft(d => ({ ...d, filter: activeFilter(root) }));

  const build = (id: string, layoutName: string): Layout => ({
    ...pickLayoutParts({ ...draft, id, name: layoutName }, overlaysStored ? parts : parts.filter(p => p !== 'overlays')),
    icon,
  });
  const savedLayoutName = () => name.trim() || t('common:view.layout.name');

  const openedRef = useRef<Layout | null>(null);
  useEffect(() => {
    if (filled && target && openedRef.current?.id !== target.id) openedRef.current = build(target.id, savedLayoutName());
  });

  const save = async () => {
    if (!layouts || waiting || parts.length === 0) return;
    const editId = deletedMeanwhile ? null : targetId;
    let layout = build(editId ?? '', savedLayoutName());
    if (editId !== null) {
      const all = await loadLayouts();
      const stored = all.find(l => l.id === editId);
      if (!stored) {
        setLayouts(all);
        return;
      }
      if (openedRef.current) layout = withPersonsLayoutChanges(openedRef.current, layout, stored);
    }
    const { id: _id, name: savedName, icon: savedIcon, ...settings } = layout;
    const saved = await runCommand('layout.save', {
      ...(editId !== null ? { layoutId: editId } : {}),
      name: savedName,
      ...(savedIcon ? { icon: savedIcon } : {}),
      ...layoutSettingsParams(settings),
    });
    if (saved.ok) close();
    else if (editId !== null) setLayouts(await loadLayouts());
  };

  const applyOnly = () => {
    if (parts.length === 0) return;
    const { id: _id, name: _name, icon: _icon, ...settings } = build('', '');
    void runShowingRefusal('layout.apply', { settings: layoutSettingsParams(settings) });
    close();
  };

  const info = (key: LayoutKey) => (
    <span
      title={t(key)}
      aria-label={t(key)}
      data-tooltip-instant="true"
      style={{ color: 'var(--theme-text-dim)', display: 'inline-flex' }}
    >
      <Icon id="help.context-hint" size={14} />
    </span>
  );

  const timeScales: TimeScale[] = ['year', 'quarter', 'month', 'week', 'day', 'hour'];

  const partEditor = (part: LayoutPart) => {
    switch (part) {
      case 'columns':
        return <span className="ribbon-info" style={{ whiteSpace: 'normal' }}>{t('common:view.layout.columnsNote')}</span>;
      case 'filter':
        return <GroupEditor node={filterRoot} depth={0} ctx={ctx} fields={filterFields} onChange={fn => setFilterRoot(fn(filterRoot))} />;
      case 'group':
        return (
          <LevelListEditor
            levels={draft.group ?? []} onChange={group => setDraft(d => ({ ...d, group }))} options={groupOptions} maxLevels={2}
            emptyLabel={t('common:view.group.noLevels')} addLabel={t('common:view.group.addLevel')}
          />
        );
      case 'sort':
        return (
          <LevelListEditor
            levels={draft.sort ?? []} onChange={sort => setDraft(d => ({ ...d, sort }))} options={sortOptions}
            emptyLabel={t('common:view.sort.noLevels')} addLabel={t('common:view.sort.addLevel')}
          />
        );
      case 'timeScale':
        return (
          <select
            value={draft.timeScale}
            onChange={e => setDraft(d => ({ ...d, timeScale: e.target.value as TimeScale }))}
            className="input !text-small !leading-4 !px-1.5 !py-1"
            style={{ alignSelf: 'flex-start' }}
            aria-label={t('menu:ribbon.timeScale')}
          >
            {timeScales.map(scale => <option key={scale} value={scale}>{t(`menu:ribbon.${scale}`)}</option>)}
          </select>
        );
      case 'showRelations':
        return null;
      case 'overlays': {
        const overlays = draft.overlays ?? currentOverlays(useAppStore.getState().ui);
        const setOverlay = (patch: Partial<LayoutOverlays>) => {
          setOverlaysStored(true);
          setDraft(d => ({ ...d, overlays: { ...overlays, ...patch } }));
        };
        const colorOptions = [
          { value: 'critical', label: t('menu:ribbon.screenColors_critical') },
          { value: 'auto', label: t('menu:ribbon.screenColors_auto') },
          { value: 'wbsLevel', label: t('menu:ribbon.screenColors_wbsLevel') },
          ...barColorFields.map(option => ({
            value: `category:${encodeFieldRef(option.field)}`,
            label: `${t('menu:ribbon.screenColors_category')}: ${option.label}`,
          })),
        ];
        const colorValue = encodeBarColors(overlays.barColors);
        if (!colorOptions.some(option => option.value === colorValue)) {
          colorOptions.push({ value: colorValue, label: t('common:view.layout.missingColorField') });
        }
        return (
          <>
            {!overlaysStored && (
              <div
                className="rounded-[8px] px-3 py-2"
                style={{ background: 'color-mix(in srgb, var(--theme-accent, #d97706) 14%, transparent)', border: '1px solid color-mix(in srgb, var(--theme-accent, #d97706) 45%, transparent)' }}
                data-ops-layout-overlays-not-stored="true"
              >
                {t('common:view.layout.overlaysNotStored')}
              </div>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.showRelations ?? true}
                onChange={e => setDraft(d => ({ ...d, showRelations: e.target.checked }))}
                data-ops-layout-relations="true"
              />
              <span>{t('common:view.layout.relationsShow')}</span>
            </label>
            {OVERLAY_FLAGS.map(flag => (
              <label key={flag.key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={overlays[flag.key]}
                  onChange={e => setOverlay({ [flag.key]: e.target.checked })}
                  data-ops-layout-overlay={flag.key}
                />
                <span>{t(flag.label)}</span>
              </label>
            ))}
            <label className="flex items-center gap-2">
              <span>{t('menu:ribbon.screenColors')}</span>
              <select
                value={colorValue}
                onChange={e => setOverlay({ barColors: changeBarColorMode(overlays.barColors, decodeBarColors(e.target.value)) })}
                className="input !text-small !leading-4 !px-1.5 !py-1"
                style={{ width: 'auto' }}
                aria-label={t('menu:ribbon.screenColors')}
                data-ops-layout-bar-colors="true"
              >
                {colorOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            {overlays.barColors.mode === 'wbsLevel' && <WbsLevelColorsEditor selection={overlays.barColors}
              onChange={barColors => setOverlay({ barColors })} />}
            {overlays.barColors.mode === 'critical' && <CriticalBarColorsEditor colors={overlays.barColors.colors}
              onChange={colors => setOverlay({ barColors: { ...overlays.barColors, colors } })} />}
          </>
        );
      }
    }
  };

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[640px] max-h-[88vh] flex flex-col overflow-hidden"
    >
      <DialogHeader
        title={t(editing ? 'common:view.layout.editTitle' : 'common:view.layout.newTitle')}
        onClose={close}
        help={{
          articleId: LAYOUTS_HELP_ARTICLE_ID,
          confirmLeave: { onSave: () => { if (!layouts || parts.length === 0 || deletedMeanwhile) return false; void save(); } },
        }}
      />

      <div className="flex-1 overflow-y-auto p-4 text-small leading-4 flex flex-col gap-4" data-ops-layout-dialog="true" inert={waiting} aria-busy={waiting}>
        {deletedMeanwhile && (
          <div role="alert" className="rounded-[8px] px-3 py-2" style={{ background: 'color-mix(in srgb, var(--error) 14%, transparent)', border: '1px solid var(--error)' }} data-ops-layout-deleted="true">
            {t('common:view.layout.deletedMeanwhile')}
          </div>
        )}
        <label className="flex flex-col gap-1">
          <span className="ui-card-header !text-small">{t('common:view.layout.name')}</span>
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            className="input !text-small !leading-4 !px-2.5 !py-1.5"
            data-ops-layout-name="true"
            autoFocus
          />
        </label>

        <div className="flex flex-col gap-1">
          <span className="ui-card-header !text-small">{t('common:view.layout.icon')}</span>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('common:view.layout.icon')}>
            {LAYOUT_ICON_KEYS.map(key => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={icon === key}
                aria-label={key}
                data-ops-layout-icon={key}
                onClick={() => setIcon(key)}
                className={`ribbon-btn small${icon === key ? ' active' : ''}`}
                style={{ minWidth: 0, padding: 6, ...(icon === key ? { borderColor: 'var(--theme-active)' } : {}) }}
              >
                {layoutIcon(key, 18)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="ui-card-header !text-small flex-1">{t('common:view.layout.partsTitle')}</span>
            <button
              type="button"
              onClick={() => setDraft(d => ({ ...fromScreen(), id: d.id, name: d.name }))}
              className="btn btn--sm btn--secondary"
              data-ops-layout-use-current="true"
            >
              {t('common:view.layout.useCurrentView')}
            </button>
            {info('common:view.layout.infoUseCurrentView')}
          </div>
          <div
            className="rounded-[8px] px-3 py-2"
            style={{ background: 'color-mix(in srgb, var(--theme-accent, #d97706) 14%, transparent)', border: '1px solid color-mix(in srgb, var(--theme-accent, #d97706) 45%, transparent)' }}
          >
            {t('common:view.layout.partsHint')}
          </div>
          <div className="flex flex-col">
            {DIALOG_ROWS.map(part => (
              <div key={part} className="flex flex-col gap-2 py-2 border-b border-border-light" data-ops-layout-part-row={part}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={parts.includes(part)}
                    onChange={() => togglePart(part)}
                    data-ops-layout-part={part}
                  />
                  <span className="flex-1 font-semibold">{t(PART_KEYS[part].label)}</span>
                  {info(PART_KEYS[part].info)}
                </label>
                {parts.includes(part) && (
                  <div className="flex flex-col gap-1.5" style={{ paddingInlineStart: 24 }}>{partEditor(part)}</div>
                )}
              </div>
            ))}
          </div>
          {parts.length === 0 && (
            <div className="rounded-[8px] px-3 py-2" style={{ background: 'color-mix(in srgb, var(--error) 14%, transparent)', border: '1px solid var(--error)' }}>
              {t('common:view.layout.needOnePart')}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-3 px-4 py-3 border-t border-border">
        <button onClick={close} className="btn btn--sm btn--secondary">{t('common:cancel')}</button>
        <button
          onClick={applyOnly}
          disabled={waiting || parts.length === 0}
          className="btn btn--sm btn--secondary"
          title={t('common:view.layout.infoApplyOnly')}
          data-ops-layout-apply-only="true"
        >
          {t('common:view.layout.applyOnly')}
        </button>
        <button
          onClick={() => { void save(); }}
          disabled={!layouts || waiting || parts.length === 0}
          className="btn btn--sm btn--primary shadow-[var(--shadow-glow)]"
          data-ops-layout-save="true"
        >
          {t(deletedMeanwhile ? 'common:view.layout.saveAsNew' : 'common:save')}
        </button>
      </div>
    </Dialog>
  );
}
