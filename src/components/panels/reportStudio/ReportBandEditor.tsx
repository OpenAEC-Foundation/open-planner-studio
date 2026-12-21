import { useReportProject } from '@/components/companyWorkspace/useReportProject';
import { useLabel } from '@/components/companyWorkspace/controls';
import { useCompanyResources } from '@/components/companyWorkspace/state';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '@/components/common/Select';
import { HouseStyleImport } from '@/components/settings/HouseStyleImport';
import { useAppStore } from '@/state/appStore';
import { logoDataUrl } from '@/services/houseStyle/logoImport';
import type { LegendEntry } from '@/services/print/reportLegend';
import { contactFooterLines, REPORT_LOGO_SIZES } from '@/utils/houseStyle';
import type { ReportSettings, ReportSettingsPatch } from '@/utils/reportSettings';
import {
  LEGEND_GROUPS, MAX_ZONE_TEXT_LENGTH, REPORT_BANDS, REPORT_FIELDS, ZONE_POSITIONS, assignZone, swapZones, zoneEdges, resizeZone, MIN_ZONE_PERCENT,
  type LegendGroup, type ZoneAddress, type ZoneContent,
} from '@/utils/reportZones';
import { StudioGroup, StudioSegmented, StudioSwitch } from './studioPrimitives';
import { useZoneLabels, type BandSelection, type ZoneControls } from './PaperZones';
import { markReportInput } from './studioPerf';

interface Props {
  settings: ReportSettings;
  patch: (patch: ReportSettingsPatch, input: string) => void;
  controls: ZoneControls;
  entries: readonly LegendEntry[];
}

function LegendEditor({ settings, patch, entries }: Omit<Props, 'controls'>) {
  const { t } = useTranslation('report');
  const selected = settings.legendGroups;
  const available = new Set(entries.map(entry => entry.group));
  const groups = [...available, ...LEGEND_GROUPS.filter(group => !available.has(group))];
  const name = (group: LegendGroup) => {
    switch (group) {
      case 'bars': case 'critical': case 'relations': case 'weekend': case 'holiday': case 'status':
        return t(`studio.zones.${group}`);
      default: return t(`legend.${group}`);
    }
  };
  return (
    <>
      <div className="rs-zone-toggles">
        <StudioSwitch checked={settings.showLegend} onChange={v => patch({ showLegend: v }, 'showLegend')}
          label={t('studio.zones.showLegend')} dataKey="showLegend" />
        <StudioSwitch checked={settings.repeatFooter} disabled={!settings.showLegend && !settings.zones.footer.visible}
          onChange={v => patch({ repeatFooter: v }, 'repeatFooter')} label={t('studio.zones.perPage')}
          title={t('repeatFooter')} dataKey="repeatFooter" />
      </div>
      {settings.showLegend && (
        <>
          <StudioSegmented<'auto' | 'custom'> ariaLabel={t('showLegend')} value={selected ? 'custom' : 'auto'}
            options={[{ value: 'auto', label: t('studio.zones.auto') }, { value: 'custom', label: t('studio.zones.custom') }]}
            onChange={mode => patch({ legendGroups: mode === 'auto' ? null : [...LEGEND_GROUPS] }, 'legendGroups')} dataKey="legendMode" />
          <div className="rs-hint">{t('studio.zones.legendHint')}</div>
          <div className="rs-legend-list">
            {groups.map(group => {
              const samples = entries.filter(entry => entry.group === group);
              if (!selected && !samples.length) return null;
              const active = samples.length > 0;
              const row = (
                <span className="rs-legend-row" data-available={active} title={active ? undefined : t('studio.zones.appearsLater')}>
                  <span>{name(group)}</span>
                  <span className="rs-legend-samples" aria-hidden="true">
                    {samples.slice(0, 8).map((item, index) => (
                      <span key={index} data-symbol={item.symbol} style={{ color: item.color }} title={item.label} />
                    ))}
                    {!active && '—'}
                  </span>
                </span>
              );
              return selected ? (
                <StudioSwitch key={group} label={row} dataKey={`legend-${group}`}
                  checked={selected.includes(group)}
                  onChange={on => patch({
                    legendGroups: LEGEND_GROUPS.filter(key => key === group ? on : selected.includes(key)),
                  }, 'legendGroups')} />
              ) : <div key={group}>{row}</div>;
            })}
          </div>
        </>
      )}
    </>
  );
}

function ProjectStyle() {
  const { t } = useTranslation('report');
  const project = useReportProject();
  const activeDocumentId = useAppStore(s => s.activeDocumentId);
  const setUI = useAppStore(s => s.setUI);
  const setProject = useAppStore(s => s.setProject);
  const contact = contactFooterLines(undefined, project.contact).join(' · ');
  return (
    <div className="rs-style" role="group" aria-label={t('studio.zones.style')}>
      {(project.logo || project.company || contact) && (
        <div className="rs-style-source">
          {project.logo && <img alt={t('studio.headerFooter.logo')} src={logoDataUrl(project.logo)} />}
          <div className="min-w-0">
            {project.company && <div data-rs-house-style-company className="truncate font-semibold" dir="auto">{project.company}</div>}
            {contact && <div data-rs-house-style-contact className="rs-hint truncate" title={contact} dir="auto">{contact}</div>}
          </div>
        </div>
      )}
      <div className="rs-style-actions">
        <button type="button" className="ops-textlink" data-rs-edit-house-style title={t('studio.headerFooter.houseStyleHint')}
          onClick={() => { markReportInput('step'); setUI({ showProjectInfoDialog: true }); }}>
          {t('studio.headerFooter.editHouseStyle')}
        </button>
        <HouseStyleImport key={activeDocumentId} current={project} onApply={({ company, logo, contact }) => {
          markReportInput('step');
          setProject({ company: company ?? '', logo, contact });
        }} />
      </div>
    </div>
  );
}

function FieldEditor({ controls, settings, patch, here }: Omit<Props, 'entries'> & { here: ZoneAddress }) {
  const { t } = useTranslation('report');
  const companyMode = useCompanyResources();
  const l = useLabel();
  const { label, address, place } = useZoneLabels();
  const { t: common } = useTranslation('common');
  const project = useReportProject();
  const companyId = useAppStore(s => companyMode && s.project.companyId && s.companies.some(c => c.id === s.project.companyId && c.style) ? s.project.companyId : undefined);
  const { zones, change, selectBand } = controls;
  const { band, position } = here;
  const layout = zones[band];
  const field = layout[position];
  const kind = typeof field === 'string' ? 'field' : field.kind;
  const mode = controls.selection.editor ?? kind;
  const { refusal } = controls;
  const failure = refusal && refusal.band === band && refusal.position === position && refusal.content === field
    && (refusal.target === 'logo' ? mode === 'field' : mode === 'image') ? refusal.reason : null;
  const image = typeof field !== 'string' && field.kind === 'image' ? field : null;
  const text = typeof field !== 'string' && field.kind === 'text' ? field.text : '';
  const editorEnd = useRef<HTMLDivElement>(null);
  const hasImage = !!image;
  useLayoutEffect(() => {
    editorEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [band, position, mode, hasImage, failure, layout.visible]);
  const put = (value: ZoneContent) => change(assignZone(zones, here, value));
  const select = (value: ZoneContent) => {
    put(value);
    selectBand(here);
  };
  const empty = (field === 'contact' && !contactFooterLines(project.company, project.contact).length)
    || (field === 'logo' && !project.logo) || (field === 'author' && !project.author)
    || (field === 'company' && !project.company) || (field === 'statusDate' && !project.statusDate);
  const destinations = REPORT_BANDS.flatMap(b => ZONE_POSITIONS.map(p => ({ band: b, position: p })));
  const [start, end] = zoneEdges(layout, position);
  const width = end - start;
  const maxWidth = (position === 'right' ? 100 - layout.cuts[0] : position === 'left' ? layout.cuts[1] : 100 - start) - MIN_ZONE_PERCENT;
  const setWidth = (next: number) => {
    if (!Number.isFinite(next) || next === width) return;
    const cuts = resizeZone(layout.cuts, position === 'left' ? 0 : 1, position === 'right' ? 100 - next : start + next);
    change({ ...zones, [band]: { ...layout, cuts } });
  };
  const index = destinations.findIndex(d => d.band === band && d.position === position);
  return (
    <>
      <div className="rs-zone-toggles">
        <StudioSwitch checked={layout.visible} onChange={visible => change({ ...zones, [band]: { ...layout, visible } })}
          label={t(band === 'header' ? 'studio.zones.showHeader' : 'studio.zones.showFooter')} dataKey={`show-${band}`} />
        {band === 'header' ? (
          <StudioSwitch checked={settings.repeatHeader} onChange={v => patch({ repeatHeader: v }, 'repeatHeader')}
            label={t('studio.zones.perPage')} title={t('repeatHeader')} dataKey="repeatHeader" />
        ) : (
          <StudioSwitch checked={settings.repeatFooter} disabled={!layout.visible && !settings.showLegend}
            onChange={v => patch({ repeatFooter: v }, 'repeatFooter')} label={t('studio.zones.perPage')}
            title={t('repeatFooter')} dataKey="repeatFooter" />
        )}
      </div>
      {layout.visible && (
        <>
          <div className="rs-zone-list" role="group" aria-label={t('studio.zones.widths')}>
            {ZONE_POSITIONS.map(slot => {
              const [a, b] = zoneEdges(layout, slot);
              const value = layout[slot];
              const caption = typeof value !== 'string' && value.kind === 'text' && value.text.trim() ? value.text : label(value);
              return <button key={slot} data-rs-zone={slot} type="button" aria-pressed={slot === position} title={caption}
                onClick={() => selectBand({ band, position: slot })}>
                <span>{place(slot)}</span><strong className="truncate">{caption}</strong><span>{b - a}%</span>
              </button>;
            })}
          </div>
          <StudioGroup label={place(position) + ' · ' + t('studio.zones.field')}>
            <div data-rs-field-choice>
              <Select aria-label={t('studio.zones.field')} value={mode === 'field' ? typeof field === 'string' ? field : '' : 'custom-' + mode}
                options={[...REPORT_FIELDS.map(value => ({ value, label: label(value) })),
                  { value: 'custom-text', label: t('studio.zones.text') }, { value: 'custom-image', label: t('studio.zones.image') }]}
                onChange={value => {
                  if (value === 'custom-text' || value === 'custom-image') selectBand({ ...here, editor: value === 'custom-text' ? 'text' : 'image' });
                  else {
                    const item = REPORT_FIELDS.find(v => v === value);
                    if (item) select(item);
                  }
                }} />
            </div>
          </StudioGroup>
          {mode === 'text' && (
            <div className="rs-zone-text">
              <textarea rows={2} maxLength={MAX_ZONE_TEXT_LENGTH} data-rs-zone-text dir="auto"
                aria-label={t('studio.zones.text')} placeholder={t('studio.zones.example')} value={text}
                onChange={event => {
                  const value = event.target.value.replace(/\r/g, '').split('\n');
                  put({ kind: 'text', text: value.length <= 2 ? value.join('\n') : value[0] + '\n' + value.slice(1).join(' ') });
                }} />
              <div className="rs-zone-status rs-hint">
                <span>{t('studio.zones.lines')}</span>
                {text && <button type="button" className="ops-textlink" data-rs-zone-clear onClick={() => select('empty')}>{t('studio.zones.clear')}</button>}
                <span dir="ltr">{text.length} / {MAX_ZONE_TEXT_LENGTH}</span>
              </div>
            </div>
          )}
          {mode === 'image' && (
            <div className="rs-zone-image">
              {image && <img alt={t('studio.zones.image')} src={logoDataUrl(image.image)} />}
              <button type="button" className="btn btn--secondary btn--sm" data-rs-zone-image disabled={controls.pending}
                onClick={() => controls.pickImage(here, 'image')}>
                {t(image ? 'studio.zones.replaceImage' : 'studio.zones.chooseImage')}
              </button>
              {image && (
                <button type="button" className="btn btn--secondary btn--sm" data-rs-zone-clear
                  disabled={controls.pending} onClick={() => select('empty')}>{t('studio.zones.clear')}</button>
              )}
            </div>
          )}
          {mode === 'field' && field === 'logo' && (
            <button type="button" className="btn btn--secondary btn--sm" data-rs-zone-logo disabled={controls.pending}
              onClick={() => controls.pickImage(here, 'logo')}>
              {companyId ? l('manageCompanyLogo') : common(project.logo ? 'houseStyle.logoReplace' : 'houseStyle.logoPick')}
            </button>
          )}
          {failure && (
            <div data-rs-image-error role="alert" className="rs-hint">
              {failure === 'unreadable' ? common('houseStyle.logoUnreadable') : t('studio.zones.tooLarge')}
            </div>
          )}
          {mode === 'image' && image && (
            <StudioSegmented ariaLabel={t('studio.zones.imageSize')} value={image.size} dataKey="zoneImageSize"
              options={REPORT_LOGO_SIZES.map(value => ({ value, label: t(`studio.headerFooter.logoSizes.${value}`) }))}
              onChange={size => put({ ...image, size })} />
          )}
          {mode !== 'field' && <div ref={editorEnd} className="rs-hint">{t('studio.zones.session')}</div>}
          <div className="rs-zone-format">
            <StudioGroup label={t('studio.zoom.width')}>
              <label><input type="number" key={band + position + width} aria-label={t('studio.zoom.width')}
                min={MIN_ZONE_PERCENT} max={maxWidth} defaultValue={width}
                onKeyDown={e => {
                  if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = String(width); }
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
                }}
                onBlur={e => { setWidth(e.currentTarget.valueAsNumber); e.currentTarget.value = String(width); }} />%</label>
            </StudioGroup>
            <StudioGroup label={t('studio.zones.alignment')}>
              <StudioSegmented ariaLabel={t('studio.zones.alignment')} dataKey="alignment" value={layout.align?.[position] ?? position}
                options={ZONE_POSITIONS.map(value => ({ value, label: place(value) }))}
                onChange={value => change({ ...zones, [band]: { ...layout, align: { ...layout.align, [position]: value } } })} />
            </StudioGroup>
          </div>
          <details className="rs-zone-more" key={band + position}>
            <summary>{t('studio.zones.move')}…</summary>
            <Select aria-label={t('studio.zones.move')} value={String(index)}
              options={destinations.map((to, i) => ({
                value: String(i), label: address(to), hint: label(zones[to.band][to.position]),
                disabled: !zones[to.band].visible,
              }))}
              onChange={value => {
                const to = destinations[Number(value)];
                if (!to) return;
                change(swapZones(zones, here, to));
                selectBand(to);
              }} />
            <span className="rs-hint">{t('studio.zones.guide')}</span>
          </details>
          {mode === 'field' && empty && field !== 'logo' && <div className="rs-hint">{t('studio.zones.missing')}</div>}
          {mode === 'field' && field === 'pageNumber' && <div className="rs-hint">{t('studio.zones.pageHint')}</div>}
          {mode === 'field' && field === 'author' && project.author && <div className="rs-hint truncate" dir="auto">{project.author}</div>}
          {mode === 'field' && field === 'logo' && project.logo && (
            <StudioGroup label={t('studio.headerFooter.logoSize')}>
              <StudioSegmented ariaLabel={t('studio.headerFooter.logoSize')} value={settings.logoSize} dataKey="logoSize"
                options={REPORT_LOGO_SIZES.map(value => ({ value, label: t(`studio.headerFooter.logoSizes.${value}`) }))}
                onChange={logoSize => patch({ logoSize }, 'logoSize')} />
            </StudioGroup>
          )}
        </>
      )}
      {!companyMode && (
        <details className="rs-zone-more" data-rs-style-options>
          <summary>{t('studio.zones.style')}</summary>
          <ProjectStyle />
        </details>
      )}
    </>
  );
}

export function ReportBandEditor({ settings, patch, entries, controls }: Props) {
  const { t } = useTranslation('report');
  const { band, position } = controls.selection;
  return (
    <>
      <StudioSegmented<BandSelection['band']> ariaLabel={t('studio.steps.headerFooter')} value={band} dataKey="reportBand"
        options={[
          { value: 'header', label: t('studio.zones.header') },
          { value: 'footer', label: t('studio.zones.footer') },
          { value: 'legend', label: t('showLegend') },
        ]}
        onChange={value => controls.selectBand({ band: value, position })} />
      {band === 'legend'
        ? <LegendEditor settings={settings} patch={patch} entries={entries} />
        : <FieldEditor controls={controls} settings={settings} patch={patch} here={{ band, position }} />}
    </>
  );
}
