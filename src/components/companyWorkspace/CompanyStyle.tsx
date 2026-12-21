import type { ReactNode } from 'react';
import { HouseStyleEditor } from '@/components/settings/HouseStyleEditor';
import type { Company } from '@/types/library';
import { useLabel } from './controls';
import { useAppStore } from '@/state/appStore';

export function CompanyStyle({ company, children }: { company: Company; children: ReactNode }) {
  const l = useLabel();
  const update = useAppStore((s) => s.updateCompanyStyle);
  const previous = useAppStore((s) => s.ui.houseStyle);
  const project = useAppStore((s) => s.project);
  const linked = project.companyId === company.id;
  return (
    <section className="rp-style">
      <HouseStyleEditor
        value={company.style ?? {}}
        scope="project"
        companySections={{ general: l('general'), address: l('address'), contact: l('contactDetails'), name: children }}
        onChange={(next) => update(company.id, next)}
      />
      {!company.style && (
        <div className="rp-line">
          {linked && (project.contact || project.logo) && (
            <button
              className="btn btn--secondary btn--sm"
              onClick={() => update(company.id, { contact: project.contact, logo: project.logo })}
            >
              {l('useProjectBranding')}
            </button>
          )}
          {(previous.contact || previous.logo) && (
            <button
              className="btn btn--secondary btn--sm"
              onClick={() => update(company.id, { contact: previous.contact, logo: previous.logo })}
            >
              {l('usePreviousBranding')}
            </button>
          )}
        </div>
      )}
      <p>{l('changesAreSavedOnThisDevice')}</p>
    </section>
  );
}
