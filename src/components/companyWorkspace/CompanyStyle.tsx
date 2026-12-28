import type { HouseStyle } from '@/utils/houseStyle';
import { useState, type ReactNode } from 'react';
import { HouseStyleEditor } from '@/components/settings/HouseStyleEditor';
import type { Company } from '@/types/library';
import { useLabel } from './controls';
import { useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';

export function CompanyStyle({ company, children }: { company: Company; children: ReactNode }) {
  const l = useLabel();
  const update = (id: string, style: HouseStyle) => void runShowingRefusal('library.editCompanies', {
    actions: [{ action: 'update', id, style: { contact: style.contact ?? null, logo: style.logo ? { mime: style.logo.mime, data: style.logo.data } : null } }],
  });
  const previous = useAppStore((s) => s.ui.houseStyle);
  const project = useAppStore((s) => s.project);
  const [draft, setDraft] = useState<HouseStyle>({});
  const [importing, setImporting] = useState(false);
  const linked = project.companyId === company.id;
  return (
    <section className="rp-style">
      <HouseStyleEditor
        value={company.style ?? draft}
        scope="project"
        onImportingChange={setImporting}
        companySections={{ general: l('general'), address: l('address'), contact: l('contactDetails'), name: children }}
        onChange={(next) => (company.style ? update(company.id, next) : setDraft(next))}
      />
      {!company.style && (
        <div className="rp-line">
          <button disabled={importing} className="btn btn--primary btn--sm" onClick={() => update(company.id, draft)}>
            {l('applyCompanyBranding')}
          </button>
          {linked && (project.contact || project.logo) && (
            <button
              disabled={importing}
              className="btn btn--secondary btn--sm"
              onClick={() => update(company.id, { contact: project.contact, logo: project.logo })}
            >
              {l('useProjectBranding')}
            </button>
          )}
          {(previous.contact || previous.logo) && (
            <button
              disabled={importing}
              className="btn btn--secondary btn--sm"
              onClick={() => update(company.id, { contact: previous.contact, logo: previous.logo })}
            >
              {l('usePreviousBranding')}
            </button>
          )}
        </div>
      )}
      <p>{l(company.style ? 'changesAreSavedOnThisDevice' : 'confirmCompanyBranding')}</p>
    </section>
  );
}
