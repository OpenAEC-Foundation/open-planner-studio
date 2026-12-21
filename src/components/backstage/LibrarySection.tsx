import { Popover } from '../common/Popover';
import { resolveUniqueCompanyName } from '@/services/library/libraryOps';
import { NewCompany, companyNameIssue } from '../companyWorkspace/CompanyName';
import { CalendarImport } from '../companyWorkspace/CalendarImport';
import { Select } from '../common/Select';
import { useLabel } from '@/components/companyWorkspace/controls';
import { ResourcePanel } from '../panels/ResourcePanel';
import { ResourceOccupancyView } from '../panels/ResourceOccupancyView';
import { useCompanyWorkspace, useCompanyResources, type CompanyPage } from '../companyWorkspace/state';
import { CompanyStyle } from '../companyWorkspace/CompanyStyle';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore } from '@/state/appStore';
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog';
import type { WorkCalendar } from '@/types/calendar';
import { useLoadedComponent } from '@/hooks/useLoadedComponent';
import './LibrarySection.css';

const loadCalendarEditor = () => import('@/components/dialogs/ResourceCalendarDialog').then(m => m.ResourceCalendarDialog);

export function LibrarySection() {
  const { t } = useTranslation();
  const companies = useAppStore(s => s.companies);
  const pools = useAppStore(s => s.pools);
  const defaultCompanyId = useAppStore(s => s.defaultCompanyId);
  const addCompany = useAppStore(s => s.addCompany);
  const renameCompany = useAppStore(s => s.renameCompany);
  const removeCompany = useAppStore(s => s.removeCompany);
  const countDocumentsLinkedTo = useAppStore(s => s.countDocumentsLinkedTo);
  const setDefaultCompany = useAppStore(s => s.setDefaultCompany);
  const removePoolCalendar = useAppStore(s => s.removePoolCalendar);
  const updatePoolCalendar = useAppStore(s => s.updatePoolCalendar);
  const promoteCalendarToPool = useAppStore(s => s.promoteCalendarToPool);
  const setUI = useAppStore(s => s.setUI);
  const projectCalendars = useAppStore(s => s.calendars);

  const companyMode = useCompanyResources();
  const l = useLabel();
  const projectId = useAppStore(s => s.project.companyId);
  const company = useCompanyWorkspace(s=>s.company);
  const page = useCompanyWorkspace(s=>s.page);
  const [oldId, setOldId] = useState(defaultCompanyId);
  const selectedId = companyMode ? company ?? projectId ?? defaultCompanyId : oldId;
  const setSelectedId = (id: string) => companyMode ? useCompanyWorkspace.setState({ company: id }) : setOldId(id);
  const tabs: CompanyPage[] = ['Bedrijfsgegevens', 'Resources', 'Kalenders', 'Bezetting'];
  const names = {Bedrijfsgegevens:l('companyDetails'), Resources:'Resources', Bezetting:l('utilisation'), Kalenders:l('calendars')};
  const [more, setMore] = useState(false);
  const [copy, setCopy] = useState<string>();
  const selected = companies.find(c => c.id === selectedId) ?? companies[0];
  const pool = pools[selected.id];

  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState(selected.name);
  useEffect(() => setNameDraft(selected.name), [selected.id, selected.name]);
  const nameIssue = companyMode && nameDraft !== selected.name ? companyNameIssue(nameDraft, companies, l, selected.id) : undefined;
  const commitName = () => {
    if (nameIssue) return;
    if (nameDraft.trim() !== '' && nameDraft !== selected.name) renameCompany(selected.id, nameDraft);
    else setNameDraft(selected.name);
  };

  const [promotePanel, setPromotePanel] = useState<'calendar' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRemoveCalendar, setPendingRemoveCalendar] = useState<{ companyId: string; calendarId: string; name: string } | null>(null);
  useEffect(() => { setPromotePanel(null); setNotice(null); setEditingCalendarId(null); setPendingRemoveCalendar(null); }, [selected.id]);

  const onPromoteCalendar = (cal: WorkCalendar) => {
    const id = promoteCalendarToPool(selected.id, cal);
    if (id) setNotice(t('companyLibrary.added'));
  };

  const [editingCalendarId, setEditingCalendarId] = useState<string | null>(null);
  const editingCompanyCalendar = companyMode && page === 'Kalenders' && pool.calendars.find(cal => cal.id === editingCalendarId);
  const newCalendar = companyMode && page === 'Kalenders' && editingCalendarId === '';
  const CalendarEditor = useLoadedComponent(newCalendar || !!editingCompanyCalendar, loadCalendarEditor, () => setEditingCalendarId(null));
  const [calDraft, setCalDraft] = useState('');
  const startEditCalendar = (cal: WorkCalendar) => { setEditingCalendarId(cal.id); setCalDraft(cal.name); };
  const saveEditCalendar = () => {
    if (!editingCalendarId) return;
    const trimmed = calDraft.trim();
    if (trimmed !== '') updatePoolCalendar(selected.id, editingCalendarId, { name: trimmed });
    setEditingCalendarId(null);
  };

  const onExport = () => useAppStore.getState().exportLibrary(selected.id);

  const [pendingRemoveCompany, setPendingRemoveCompany] = useState(false);
  const linkedCount = pendingRemoveCompany ? countDocumentsLinkedTo(selected.id) : 0;

  const onRemoveCompany = () => setPendingRemoveCompany(true);

  return (
    <div className="backstage-panel library-section">
      {companyMode ? <div className="rp">
        <div className="rp-line rp-company">
          <Icon id="company.library" size={20}/><strong>{l('companies')}</strong>
          <div className="rp-company-choice">
            <Select aria-label={l('company')} value={selected.id} onChange={setSelectedId}
              options={companies.map(c=>({value:c.id,label:c.name + (c.id === projectId ? l('currentProject') : '')}))}/>
          </div>
          <button className="btn btn--secondary btn--sm" onClick={() => setCreating(true)}>
            <Icon id="company.new" size={16}/>{l('newCompany')}
          </button>
          {defaultCompanyId === selected.id && <span className="rp-line text-text-secondary"><Icon id="company.default-status" size={14}/>{l('defaultCompany')}</span>}
          <span className="rp-spacer"/>
          <Popover open={more} onClose={()=>setMore(false)} align="right" fitViewport panelClassName="rp-company-menu"
            trigger={<button className="btn btn--secondary btn--sm" aria-expanded={more} aria-label={l('companyActions')} onClick={()=>setMore(!more)}>•••</button>}>
            <div onClick={()=>setMore(false)}>
              <button disabled={selected.id === defaultCompanyId} onClick={()=>setDefaultCompany(selected.id)}>{l('setAsDefaultCompany')}</button>
              <button onClick={()=>setUI({showPoolImportDialog:true, poolImportCompanyId:selected.id})}>{l('importCompany')}</button>
              <button onClick={()=>void onExport()}>{l('exportCompany')}</button>
              <button onClick={()=>setCopy(resolveUniqueCompanyName(selected.name + l('copy'), companies.map(c=>c.name)))}>{l('duplicateCompany')}</button>
              <button disabled={companies.length<=1} title={companies.length<=1 ? l('keepAtLeastOneCompany') : undefined}
                onClick={onRemoveCompany}>{l('removeCompany')}</button>
            </div>
          </Popover>
          {(creating || copy) && <NewCompany copy={copy} close={() => {setCreating(false); setCopy(undefined);}} create={name => {
            const id = copy ? useAppStore.getState().importPoolAsNewCompany({...structuredClone(pool), companyName:name, seedVersion:undefined}) : addCompany(name);
            if (copy && selected.style) useAppStore.getState().updateCompanyStyle(id,structuredClone(selected.style));
            setCreating(false);
            setCopy(undefined);
            useCompanyWorkspace.setState({company:id, page:'Bedrijfsgegevens'});
          }}/>}
        </div>
        <div className="rp-tabs">{tabs.map(tab => <button key={tab} aria-pressed={page === tab} onClick={() => useCompanyWorkspace.setState({page: tab})}>
          {names[tab]}{tab === 'Resources' ? ' (' + pool.resources.length + ')' : tab === 'Kalenders' ? ' (' + pool.calendars.length + ')' : ''}
        </button>)}</div>
      </div> : <>
      <h2>{t('companyLibrary.title')}</h2>
      <p className="library-intro">{t('companyLibrary.intro')}</p>
      <p className="library-intro" data-ops-library-resource-hint>{t('companyLibrary.resourceManagementHint')}</p></>}

      <div className="library-layout">
        {!companyMode && <aside className="library-companies">
          <div className="library-companies-head">
            <span>{t('companyLibrary.companies')}</span>
            <button onClick={() => setSelectedId(addCompany(t('companyLibrary.newCompany')))} title={t('companyLibrary.addCompany')}>
              <Icon id="company.new" size={14} />
            </button>
          </div>
          <ul>
            {companies.map(c => (
              <li key={c.id} className={c.id === selected.id ? 'active' : ''} onClick={() => setSelectedId(c.id)}>
                <Icon id="company.library" size={13} />
                <span>{c.name}</span>
                {c.id === defaultCompanyId && <Icon id="company.default-status" size={12} className="default-star" />}
              </li>
            ))}
          </ul>
        </aside>}

        <section className="library-detail">
          {companyMode && page === 'Resources' && <ResourcePanel key={selected.id} managedId={selected.id} />}
          {companyMode && page === 'Bezetting' && <ResourceOccupancyView key={selected.id} companyId={selected.id} pool={pool} />}
          {companyMode && page === 'Bedrijfsgegevens' && <CompanyStyle key={selected.id} company={selected}>
            <label className="flex flex-col gap-1">
              <span className="text-text-secondary font-medium">{l('companyName')}</span>
              <input id="rp-company-name" className="input" value={nameDraft} aria-invalid={!!nameIssue}
                onChange={e => setNameDraft(e.target.value)} onBlur={commitName}
                onKeyDown={e => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') { e.stopPropagation(); setNameDraft(selected.name); }
                }}/>
              {nameIssue && <span role="alert">{nameIssue}</span>}
            </label>
          </CompanyStyle>}
          {!companyMode && <>
          <div className="library-detail-head">
            <input
              className="library-name-input"
              value={nameDraft}
              onChange={e => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={e => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') { e.stopPropagation(); setNameDraft(selected.name); }
                  }}
              aria-label={t('companyLibrary.companyName')}
            />
            <div className="library-detail-actions">
              <button onClick={() => setDefaultCompany(selected.id)} disabled={selected.id === defaultCompanyId}>
                <Icon id="company.default" size={13} /> {t('companyLibrary.setDefault')}
              </button>
              <button onClick={() => { void onExport(); }}><Icon id="file.export" size={13} /> {t('companyLibrary.export')}</button>
              <button onClick={() => setUI({ showPoolImportDialog: true, poolImportCompanyId: selected.id })}><Icon id="file.import" size={13} /> {t('companyLibrary.import')}</button>
              <button
                className="danger"
                onClick={onRemoveCompany}
                disabled={companies.length <= 1}
                title={companies.length <= 1 ? t('companyLibrary.cannotRemoveLast') : ''}
              >
                <Icon id="edit.delete" size={13} /> {t('companyLibrary.removeCompany')}
              </button>
            </div>
          </div>

          <p className="library-backup-hint">{t('companyLibrary.backupHint')}</p></>}
          {(!companyMode || page === 'Kalenders') && <>

          {notice && (
            <p className="library-notice" data-ops-library-notice>
              <Icon id="status.success" size={13} /> {notice}
            </p>
          )}

          <div className="library-pool">
            {companyMode ? (
              <div className="rp-calendar-header">
                <h3>{l('companyCalendars')}</h3>
                <div className="rp-line">
                  {selected.id === projectId && <CalendarImport key={selected.id} pool={pool} calendars={projectCalendars}/>}
                  <button className="btn btn--sm btn--primary" onClick={() => setEditingCalendarId('')}>
                    <Icon id="company.new" size={16}/>{l('newCalendar')}
                  </button>
                </div>
              </div>
            ) : (
              <h3>
                {t('companyLibrary.calendars')} <span className="pool-version">v{pool.poolVersion}</span>
                <button
                  className="library-promote-toggle"
                  onClick={() => { setPromotePanel(p => (p === 'calendar' ? null : 'calendar')); setNotice(null); }}
                >
                  <Icon id="calendar.promote-menu" size={12} /> {t('companyLibrary.promoteFromProject')}
                </button>
              </h3>
            )}
            {!companyMode && promotePanel === 'calendar' && (
              <div className="library-promote-panel" data-ops-promote-calendar-panel>
                <ul>
                  {projectCalendars.map(cal => {
                    const linked = cal.libraryOrigin?.companyId === selected.id
                      && pool.calendars.some(source => source.id === cal.libraryOrigin?.libraryItemId);
                    return (
                      <li key={cal.id}>
                        <span>{cal.name}</span>
                        {linked ? (
                          <span className="library-promote-linked">{t('companyLibrary.alreadyLinked')}</span>
                        ) : (
                          <button className="library-promote-item" onClick={() => onPromoteCalendar(cal)}>
                            <Icon id="calendar.promote" size={12} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {pool.calendars.length === 0 && <p className="empty">{companyMode ? l('thisCompanyHasNoCalendarsYet') : t('companyLibrary.noCalendars')}</p>}
            <ul>
              {pool.calendars.map(cal => (
                !companyMode && editingCalendarId === cal.id ? (
                  <li key={cal.id} className="library-pool-item-edit">
                    <input
                      className="library-item-name-input"
                      value={calDraft}
                      onChange={e => setCalDraft(e.target.value)}
                      aria-label={t('companyLibrary.field.name')}
                      autoFocus
                    />
                    <div className="library-pool-item-edit-actions">
                      <button className="confirm-icon" onClick={saveEditCalendar} title={t('save')}><Icon id="input.confirm-draft" size={12} /></button>
                      <button className="cancel-icon" onClick={() => setEditingCalendarId(null)} title={t('cancel')}><Icon id="ui.close" size={12} /></button>
                    </div>
                  </li>
                ) : (
                  <li key={cal.id}>
                    {companyMode ? <button className="rp-calendar-name" onClick={() => setEditingCalendarId(cal.id)}>
                      <Icon id="calendar.manage" size={16}/>{cal.name}
                    </button> : <span>{cal.name}</span>}
                    {companyMode && selected.id === projectId && projectCalendars.some(c =>
                      c.libraryOrigin?.companyId === selected.id && c.libraryOrigin.libraryItemId === cal.id
                    ) && <span className="rp-linked">{l('linkedToThisProject')}</span>}
                    <div className="library-pool-item-actions">
                      <button className="edit-icon" onClick={() => companyMode ? setEditingCalendarId(cal.id) : startEditCalendar(cal)}
                        title={companyMode ? l('editCalendar') : t('companyLibrary.editItem')}
                        aria-label={companyMode ? l('editCalendar') + ' · ' + cal.name : undefined}>
                        <Icon id="object.rename" size={companyMode ? 14 : 12} />
                      </button>
                      <button className="danger-icon" aria-label={`${t('delete')} ${cal.name}`} onClick={() => setPendingRemoveCalendar({ companyId: selected.id, calendarId: cal.id, name: cal.name })}><Icon id="edit.delete" size={12} /></button>
                    </div>
                  </li>
                )
              ))}
            </ul>
          </div>

          {companyMode ? selected.id !== projectId && <p className="library-promote-hint">
            {l('openAProjectLinkedToThis')}
          </p> : <p className="library-promote-hint">
            <Icon id="calendar.promote" size={13} /> {t('companyLibrary.promoteHint')}
          </p>}</>}
        </section>
      </div>

      {(newCalendar || editingCompanyCalendar) && CalendarEditor && <CalendarEditor
        key={selected.id + editingCalendarId}
        companyName={selected.name}
        poolCompanyId={selected.id}
        calendarId={editingCalendarId || undefined}
        onClose={() => setEditingCalendarId(null)}
      />}
      {pendingRemoveCalendar && (
        <ConfirmDialog
          message={companyMode ? l('removeCalendarFromCompanyExistingProject', {calendar:pendingRemoveCalendar.name, company:selected.name}) : t('companyLibrary.removeCalendarConfirm', { name: pendingRemoveCalendar.name })}
          danger
          onConfirm={() => {
            removePoolCalendar(pendingRemoveCalendar.companyId, pendingRemoveCalendar.calendarId);
            setPendingRemoveCalendar(null);
          }}
          onCancel={() => setPendingRemoveCalendar(null)}
        />
      )}

      {pendingRemoveCompany && (
        <ConfirmDialog
          message={
            companyMode ? l('removeCompanyAndAllItsResources', {company:selected.name})
              + (linkedCount ? l('openProjectsThatWillBeUnlinked', {linkedCount:linkedCount}) : '') :
            linkedCount > 0
              ? t('companyLibrary.removeCompanyConfirmLinked', { count: linkedCount })
              : t('companyLibrary.removeCompanyConfirm')
          }
          danger
          onConfirm={() => { removeCompany(selected.id); setPendingRemoveCompany(false); }}
          onCancel={() => setPendingRemoveCompany(false)}
        />
      )}
    </div>
  );
}
