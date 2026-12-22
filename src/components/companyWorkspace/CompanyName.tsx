import { useCallback, useRef, useState } from 'react';
import { normalizeName } from '@/services/library/libraryOps';
import { useAppStore } from '@/state/appStore';
import type { Company } from '@/types/library';
import { Picker, useLabel } from './controls';

export function companyNameIssue(name: string, companies: Company[], l: ReturnType<typeof useLabel>, except?: string) {
  const key = normalizeName(name);
  if (!key) return l('enterTheCompanyName');
  if (companies.some((c) => c.id !== except && normalizeName(c.name) === key)) {
    return l('aCompanyWithThisNameAlready');
  }
}

export function NewCompany({
  close,
  create,
  copy,
}: {
  copy?: string;
  close: () => void;
  create: (name: string) => void;
}) {
  const l = useLabel();
  const companies = useAppStore((s) => s.companies);
  const previousName = useAppStore((s) => s.ui.houseStyle.company?.trim());
  const input = useRef<HTMLInputElement>(null);
  const focusName = useCallback(() => input.current, []);
  const [name, setName] = useState(copy ?? '');
  const issue = companyNameIssue(name, companies, l);
  return (
    <Picker
      title={copy ? l('duplicateCompanyLabel') : l('newCompanyLabel')}
      close={close}
      accept={copy ? l('duplicate') : l('createCompany')}
      initialFocus={focusName}
      disabled={!!issue}
      submit={() => create(name.trim())}
    >
      <label className="rp-field">
        {l('companyName')}
        <input
          ref={input}
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={!!name && !!issue}
          aria-describedby={name && issue ? 'rp-name-issue' : undefined}
        />
      </label>
      {!copy && !name && previousName && !companyNameIssue(previousName, companies, l) && (
        <button type="button" className="ops-textlink" onClick={() => setName(previousName)}>
          {l('usePreviousName', { name: previousName })}
        </button>
      )}
      {name && issue && (
        <span id="rp-name-issue" role="alert">
          {issue}
        </span>
      )}
      <p className="text-text-secondary">{l('theCurrentProjectStaysUnchanged')}</p>
    </Picker>
  );
}
