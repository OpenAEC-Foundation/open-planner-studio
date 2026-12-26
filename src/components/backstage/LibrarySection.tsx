import { Popover } from '../common/Popover';
import { resolveUniqueCompanyName } from '@/services/library/libraryOps';
import { NewCompany, companyNameIssue } from '../companyWorkspace/CompanyName';
import { CalendarImport } from '../companyWorkspace/CalendarImport';
import { Select } from '../common/Select';
import { useLabel } from '@/components/companyWorkspace/controls';
import { ResourcePanel } from '../panels/ResourcePanel';
import { ResourceOccupancyView } from '../panels/ResourceOccupancyView';
import { useCompanyWorkspace, type CompanyPage } from '../companyWorkspace/state';
import { CompanyStyle } from '../companyWorkspace/CompanyStyle';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog';
import { useLoadedComponent } from '@/hooks/useLoadedComponent';
import './LibrarySection.css';

async function createCompany(name: string, copyOf: string | undefined): Promise<void> {
  const result = await runShowingRefusal('library.editCompanies', { actions: [{ action: 'create', name, ...(copyOf ? { copyOf } : {}) }] });
  const id = result.ok ? (result.data as { createdIds: string[] }).createdIds[0] : undefined;
  if (id) useCompanyWorkspace.setState({ company: id, page: 'Bedrijfsgegevens' });
}

function editCompany(action: Record<string, unknown>): void {
  void runShowingRefusal('library.editCompanies', { actions: [action] });
}

const loadCalendarEditor = () => import('@/components/dialogs/ResourceCalendarDialog').then(m => m.ResourceCalendarDialog);

export function LibrarySection() {
  const { t } = useTranslation();
  const companies = useAppStore(s => s.companies);
  const pools = useAppStore(s => s.pools);
  const defaultCompanyId = useAppStore(s => s.defaultCompanyId);
  const countDocumentsLinkedTo = useAppStore(s => s.countDocumentsLinkedTo);
  const setUI = useAppStore(s => s.setUI);
  const projectCalendars = useAppStore(s => s.calendars);

  const l = useLabel();
  const projectId = useAppStore(s => s.project.companyId);
  const company = useCompanyWorkspace(s=>s.company);
  const page = useCompanyWorkspace(s=>s.page);
  const selectedId = company ?? projectId ?? defaultCompanyId;
  const setSelectedId = (id: string) => useCompanyWorkspace.setState({ company: id });
  const tabs: CompanyPage[] = ['Bedrijfsgegevens', 'Resources', 'Kalenders', 'Bezetting'];
  const names = {Bedrijfsgegevens:l('companyDetails'), Resources:t('ribbon.resources', { ns: 'menu' }), Bezetting:l('utilisation'), Kalenders:l('calendars')};
  const [more, setMore] = useState(false);
  const [copy, setCopy] = useState<string>();
  const selected = companies.find(c => c.id === selectedId) ?? companies[0];
  const pool = pools[selected.id];

  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState(selected.name);
  useEffect(() => setNameDraft(selected.name), [selected.id, selected.name]);
  const nameIssue = nameDraft !== selected.name ? companyNameIssue(nameDraft, companies, l, selected.id) : undefined;
  const commitName = () => {
    if (nameIssue) return;
    if (nameDraft.trim() !== '' && nameDraft !== selected.name) editCompany({ action: 'update', id: selected.id, name: nameDraft });
    else setNameDraft(selected.name);
  };

  const [pendingRemoveCalendar, setPendingRemoveCalendar] = useState<{ companyId: string; calendarId: string; name: string } | null>(null);
  useEffect(() => { setEditingCalendarId(null); setPendingRemoveCalendar(null); }, [selected.id]);

  const [editingCalendarId, setEditingCalendarId] = useState<string | null>(null);
  const editingCompanyCalendar = page === 'Kalenders' && pool.calendars.find(cal => cal.id === editingCalendarId);
  const newCalendar = page === 'Kalenders' && editingCalendarId === '';
  const CalendarEditor = useLoadedComponent(newCalendar || !!editingCompanyCalendar, loadCalendarEditor, () => setEditingCalendarId(null));
  const onExport = () => runShowingRefusal('library.export', { companyId: selected.id });

  const [pendingRemoveCompany, setPendingRemoveCompany] = useState(false);
  const linkedCount = pendingRemoveCompany ? countDocumentsLinkedTo(selected.id) : 0;

  const onRemoveCompany = () => setPendingRemoveCompany(true);

  return (
    <div className="backstage-panel library-section">
      <div className="rp">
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
              <button disabled={selected.id === defaultCompanyId} onClick={()=>editCompany({ action: 'update', id: selected.id, default: true })}>{l('setAsDefaultCompany')}</button>
              <button onClick={()=>setUI({showPoolImportDialog:true, poolImportCompanyId:selected.id})}>{l('importCompany')}</button>
              <button onClick={()=>void onExport()}>{l('exportCompany')}</button>
              <button onClick={()=>setCopy(resolveUniqueCompanyName(selected.name + l('copy'), companies.map(c=>c.name)))}>{l('duplicateCompany')}</button>
              <button disabled={companies.length<=1} title={companies.length<=1 ? l('keepAtLeastOneCompany') : undefined}
                onClick={onRemoveCompany}>{l('removeCompany')}</button>
            </div>
          </Popover>
          {(creating || copy) && <NewCompany copy={copy} close={() => {setCreating(false); setCopy(undefined);}} create={name => {
            setCreating(false);
            setCopy(undefined);
            void createCompany(name, copy ? selected.id : undefined);
          }}/>}
        </div>
        <div className="rp-tabs">{tabs.map(tab => <button key={tab} aria-pressed={page === tab} onClick={() => useCompanyWorkspace.setState({page: tab})}>
          {names[tab]}{tab === 'Resources' ? ' (' + pool.resources.length + ')' : tab === 'Kalenders' ? ' (' + pool.calendars.length + ')' : ''}
        </button>)}</div>
      </div>

      <div className="library-layout">

        <section className="library-detail">
          {page === 'Resources' && <ResourcePanel key={selected.id} managedId={selected.id} />}
          {page === 'Bezetting' && <ResourceOccupancyView key={selected.id} companyId={selected.id} pool={pool} />}
          {page === 'Bedrijfsgegevens' && <CompanyStyle key={selected.id} company={selected}>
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

          {page === 'Kalenders' && <>

          <div className="library-pool">
            <div className="rp-calendar-header">
              <h3>{l('companyCalendars')}</h3>
              <div className="rp-line">
                <CalendarImport key={selected.id} pool={pool} calendars={projectCalendars}/>
                <button className="btn btn--sm btn--primary" onClick={() => setEditingCalendarId('')}>
                  <Icon id="company.new" size={16}/>{l('newCalendar')}
                </button>
              </div>
            </div>

            {pool.calendars.length === 0 && <p className="empty">{l('thisCompanyHasNoCalendarsYet')}</p>}
            <ul>
              {pool.calendars.map(cal => (
                  <li key={cal.id}>
                    <button className="rp-calendar-name" onClick={() => setEditingCalendarId(cal.id)}>
                      <Icon id="calendar.manage" size={16}/>{cal.name}
                    </button>
                    {selected.id === projectId && projectCalendars.some(c =>
                      c.libraryOrigin?.companyId === selected.id && c.libraryOrigin.libraryItemId === cal.id
                    ) && <span className="rp-linked">{l('linkedToThisProject')}</span>}
                    <div className="library-pool-item-actions">
                      <button className="edit-icon" onClick={() => setEditingCalendarId(cal.id)}
                        title={l('editCalendar')}
                        aria-label={l('editCalendar') + ' · ' + cal.name}>
                        <Icon id="object.rename" size={14} />
                      </button>
                      <button className="danger-icon" aria-label={`${t('delete')} ${cal.name}`} onClick={() => setPendingRemoveCalendar({ companyId: selected.id, calendarId: cal.id, name: cal.name })}><Icon id="edit.delete" size={12} /></button>
                    </div>
                  </li>
              ))}
            </ul>
          </div>

          </>}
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
          message={l('removeCalendarFromCompanyExistingProject', {calendar:pendingRemoveCalendar.name, company:selected.name})}
          danger
          onConfirm={() => {
            void runShowingRefusal('library.editCalendars', { companyId: pendingRemoveCalendar.companyId, actions: [{ action: 'delete', id: pendingRemoveCalendar.calendarId }] });
            setPendingRemoveCalendar(null);
          }}
          onCancel={() => setPendingRemoveCalendar(null)}
        />
      )}

      {pendingRemoveCompany && (
        <ConfirmDialog
          message={
            l('removeCompanyAndAllItsResources', {company:selected.name})
              + (linkedCount ? l('openProjectsThatWillBeUnlinked', {linkedCount:linkedCount}) : '')
          }
          danger
          onConfirm={() => { editCompany({ action: 'delete', id: selected.id }); setPendingRemoveCompany(false); }}
          onCancel={() => setPendingRemoveCompany(false)}
        />
      )}
    </div>
  );
}
