import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';
import { Icon } from '@/components/icons';
import type { CompanyPool } from '@/types/library';
import { isCostResource } from '@/types/resource';
import { normalizeName } from '@/services/library/libraryOps';
import { Picker, Search, useLabel } from './controls';

export const typeKeys = {
  LABOR: 'resource.type.labor',
  EQUIPMENT: 'resource.type.equipment',
  MATERIAL: 'resource.type.material',
  SUBCONTRACTOR: 'resource.type.subcontractor',
  CREW: 'resource.type.crew',
  COST: 'resource.type.cost',
} as const;

export function ResourceTools({
  tools,
  pool,
  managed,
  occupancy,
  query,
  search,
  add,
  picker,
  setPicker,
}: {
  tools?: React.ReactNode;
  pool?: CompanyPool;
  managed: boolean;
  occupancy: boolean;
  query: string;
  search: (value: string) => void;
  add: () => void;
  picker: boolean;
  setPicker: (value: boolean) => void;
}) {
  const l = useLabel();
  const setUI = useAppStore((s) => s.setUI);
  const project = useAppStore((s) => s.project);
  return (
    <div className="rp rp-tools">
      {!managed && (
        <div className="rp-tabs">
          <button aria-pressed={!occupancy} onClick={() => setUI({ resourcesView: 'project' })}>
            <Icon id="resource.workspace" size={16} />
            {l('projectResources')}
          </button>
          <button data-ops-occupancy-view-button aria-pressed={occupancy} onClick={() => setUI({ resourcesView: 'occupancy' })}>
            <Icon id="company.library" size={16} />
            {l('utilisation')}
          </button>
        </div>
      )}
      {!occupancy && (
        <>
          <Search label={l('searchResources')} value={query} onChange={search} />
          {tools}
          <span className="rp-spacer" />
          {managed && pool && pool.companyId === project.companyId && project.name && (
            <span className="rp-company-source" title={project.name}>
              <span>Project · {project.name}</span>
            </span>
          )}
          {!managed &&
            (pool ? (
              <button
                className="btn btn--secondary btn--sm rp-company-source"
                title={pool.companyName}
                onClick={() => setPicker(true)}
              >
                <Icon id="company.library" size={16} />
                <span>
                  {l('from')}
                  {pool.companyName}…
                </span>
              </button>
            ) : (
              <button className="btn btn--secondary btn--sm" onClick={() => setUI({ showProjectInfoDialog: true })}>
                {l('linkCompany')}
              </button>
            ))}
          <button className="btn btn--sm btn--primary" data-ops-resource-add onClick={add}>
            <Icon id="company.new" size={16} />
            {managed ? l('addCompanyResource') : l('newResource')}
          </button>
        </>
      )}
      {!managed && (
        <button
          className="rp-icon rp-close"
          aria-label={l('close')}
          onClick={() => setUI({ showResourcePanel: false, resourcesView: 'project' })}
        >
          <Icon id="ui.close" size={15} />
        </button>
      )}
      {picker && pool && (
        <CompanyPicker key={pool.companyId} pool={pool} close={() => setPicker(false)} added={() => search('')} />
      )}
    </div>
  );
}

function CompanyPicker({ pool, close, added }: { pool: CompanyPool; close: () => void; added: () => void }) {
  const { t, i18n } = useTranslation('common');
  const units = new Intl.NumberFormat(i18n.language, { maximumSignificantDigits: 12 });
  const l = useLabel();
  const resources = useAppStore((s) => s.resources);
  const [picked, pick] = useState<string[]>([]);
  const [name, rename] = useState('');
  const [error, setError] = useState(false);
  const linked = new Set(
    resources.flatMap((r) => (r.libraryOrigin?.companyId === pool.companyId ? [r.libraryOrigin.libraryItemId] : [])),
  );
  const term = normalizeName(name);
  const rows = pool.resources
    .filter((r) => !term || normalizeName(r.name).includes(term) || normalizeName(t(typeKeys[r.type])).includes(term))
    .sort((a, b) => Number(linked.has(a.id)) - Number(linked.has(b.id)));
  const ids = picked.filter((id) => !linked.has(id) && pool.resources.some((r) => r.id === id));
  async function submit() {
    if (pool.companyId !== useAppStore.getState().project.companyId) return;
    if (!(await runShowingRefusal('library.useInProject', { resourceIds: ids })).ok) return setError(true);
    added();
    close();
  }
  return (
    <Picker
      title={l('resourcesFrom') + pool.companyName}
      close={close}
      accept={l('addToProjectLabel') + (ids.length ? ' (' + ids.length + ')' : '')}
      submit={() => void submit()}
      disabled={!ids.length}
    >
      <Search label={l('searchByNameOrType')} value={name} onChange={rename} />
      <div className="rp-list">
        {!!rows.length && (
          <div className="rp-choice-head">
            <span>{l('resource')}</span>
            <span>{l('type')}</span>
            <span>{l('companyTotalLabel')}</span>
          </div>
        )}
        {rows.map((r) => (
          <label key={r.id}>
            <input
              type="checkbox"
              disabled={linked.has(r.id)}
              checked={linked.has(r.id) || picked.includes(r.id)}
              onChange={(e) => pick(e.target.checked ? [...picked, r.id] : picked.filter((id) => id !== r.id))}
            />
            <span>
              {r.name}
              {linked.has(r.id) && <small>{l('inProject')}</small>}
            </span>
            <span>{t(typeKeys[r.type])}</span>
            <span>{isCostResource(r) ? '—' : units.format(r.maxUnits)}</span>
          </label>
        ))}
        {!rows.length && <p>{!pool.resources.length ? l('thisCompanyHasNoResourcesYet') : l('noMatchingResources')}</p>}
      </div>
      {!!rows.length && <p className="text-text-secondary">{l('afterAddingAResourceYouCan')}</p>}
      {error && <span role="alert">{l('someResourcesCouldNotBeLinked')}</span>}
    </Picker>
  );
}
