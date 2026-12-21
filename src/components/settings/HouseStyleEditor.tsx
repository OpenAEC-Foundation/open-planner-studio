import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useAppStore } from '@/state/appStore';
import type { ProjectContact } from '@/types/project';
import { CONTACT_TEXT_KEYS, parseHouseStyle, sameHouseStyle, type HouseStyle } from '@/utils/houseStyle';
import { importLogoFile, logoDataUrl, type LogoImportRefusal } from '@/services/houseStyle/logoImport';
import { saveHouseStyle } from '@/utils/settingsStore';
import { applySetting } from './applySetting';

export const HOUSE_STYLE_INPUT_CLASS =
  'px-2 py-1.5 bg-surface border-[1.5px] border-[var(--theme-control-border)] rounded-[8px] text-text-primary focus:outline-none focus:border-accent focus:shadow-[0_0_0_3px_rgba(217,119,6,0.2)] transition-[border-color,box-shadow]';

const CONTACT_LABEL_KEYS = {
  postalCode: 'houseStyle.postalCode',
  town: 'houseStyle.town',
  country: 'houseStyle.country',
  phone: 'houseStyle.phone',
  email: 'houseStyle.email',
  website: 'houseStyle.website',
} as const satisfies Record<typeof CONTACT_TEXT_KEYS[number], string>;

const REFUSAL_KEYS = {
  unreadable: 'houseStyle.logoUnreadable',
  tooLarge: 'houseStyle.logoTooLarge',
} as const satisfies Record<LogoImportRefusal, string>;

export const houseStyleSearchTexts = (t: TFunction<'common'>): string[] => [
  t('houseStyle.company'), t('houseStyle.addressLines'), ...CONTACT_TEXT_KEYS.map(key => t(CONTACT_LABEL_KEYS[key])),
  t('houseStyle.logo'), t('houseStyle.logoPick'), t('houseStyle.logoReplace'), t('houseStyle.logoRemove'),
];

interface HouseStyleEditorProps {
  value: HouseStyle;
  onChange: (next: HouseStyle) => void;
  onImportingChange?: (pending: boolean) => void;
  showCompany?: boolean;
  companyLabel?: string;
  companySections?: { general: string; address: string; contact: string; name: React.ReactNode };
  scope: 'app' | 'project';
}

export function HouseStyleEditor({ value, onChange, onImportingChange, showCompany, companyLabel, companySections, scope }: HouseStyleEditorProps) {
  const { t } = useTranslation('common');
  const fileInput = useRef<HTMLInputElement>(null);
  const [refusal, setRefusal] = useState<LogoImportRefusal | null>(null);
  const [importing, setImporting] = useState(false);
  const latest = useRef(value);
  useEffect(() => { latest.current = value; });
  const contact = value.contact ?? {};
  const setContact = (patch: Partial<ProjectContact>) => onChange({ ...value, contact: { ...contact, ...patch } });

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    onImportingChange?.(true);
    try {
      const result = await importLogoFile(file);
      if ('logo' in result) {
        setRefusal(null);
        onChange({ ...latest.current, logo: result.logo });
      } else {
        setRefusal(result.refusal);
      }
    } finally {
      setImporting(false);
      onImportingChange?.(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const field = (key: typeof CONTACT_TEXT_KEYS[number], type = 'text') => (
    <label className="flex flex-col gap-1" key={key}>
      <span className="text-text-secondary font-medium">{t(CONTACT_LABEL_KEYS[key])}</span>
      <input
        type={type}
        value={contact[key] ?? ''}
        onChange={e => setContact({ [key]: e.target.value })}
        className={HOUSE_STYLE_INPUT_CLASS}
        data-ops-house-style-field={key}
      />
    </label>
  );

  const address = <>
      <label className="flex flex-col gap-1">
        <span className="text-text-secondary font-medium">{t('houseStyle.addressLines')}</span>
        <textarea
          rows={2}
          value={(contact.addressLines ?? []).join('\n')}
          onChange={e => setContact({ addressLines: e.target.value.split('\n') })}
          className={`${HOUSE_STYLE_INPUT_CLASS} resize-none`}
          data-ops-house-style-field="addressLines"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        {field('postalCode')}
        {field('town')}
      </div>
      {field('country')}
  </>;
  const details = <>
      <div className="grid grid-cols-2 gap-3">
        {field('phone', 'tel')}
        {field('email', 'email')}
      </div>
      {field('website', 'url')}
  </>;
  const logo = (
      <div className="flex flex-col gap-1" data-ops-house-style-logo>
        <span className="text-text-secondary font-medium">{t('houseStyle.logo')}</span>
        <div className="flex items-center gap-2 flex-wrap">
          {value.logo && (
            <img
              src={logoDataUrl(value.logo)}
              alt={t('houseStyle.logo')}
              className="max-h-12 max-w-40 object-contain rounded-[4px] bg-white p-1 border border-[var(--theme-border-light)]"
              data-ops-house-style-logo-preview
            />
          )}
          <button type="button" className="btn btn--secondary btn--sm" disabled={importing} onClick={() => fileInput.current?.click()}
            data-ops-house-style-logo-pick>
            {t(value.logo ? 'houseStyle.logoReplace' : 'houseStyle.logoPick')}
          </button>
          {value.logo && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setRefusal(null); onChange({ ...value, logo: undefined }); }}
              data-ops-house-style-logo-remove>
              {t('houseStyle.logoRemove')}
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
            className="hidden"
            onChange={e => { void pickLogo(e.target.files?.[0]); }}
            data-ops-house-style-logo-input
          />
        </div>
        <p className="settings-hint">{t('houseStyle.logoHint')}</p>
        {refusal && <p className="alert alert--warning" role="alert" data-ops-house-style-logo-refusal={refusal}>{t(REFUSAL_KEYS[refusal])}</p>}
      </div>
  );
  if (companySections) return <div className="rp-fields">
    <section><h3>{companySections.general}</h3>{companySections.name}{logo}</section>
    <section><h3>{companySections.address}</h3>{address}</section>
    <section><h3>{companySections.contact}</h3>{details}</section>
  </div>;

  return (
    <div className="flex flex-col gap-3 text-small leading-4" data-ops-house-style-editor={scope}>
      {showCompany && (
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary font-medium">{companyLabel ?? t('houseStyle.company')}</span>
          <input
            value={value.company ?? ''}
            onChange={e => onChange({ ...value, company: e.target.value })}
            className={HOUSE_STYLE_INPUT_CLASS}
            data-ops-house-style-field="company"
          />
        </label>
      )}
      {address}
      {details}
      {logo}
    </div>
  );
}

export function HouseStyleSettingControl() {
  const stored = useAppStore(s => s.ui.houseStyle);
  const [draft, setDraft] = useState<HouseStyle>(stored);
  useEffect(() => {
    setDraft(current => (sameHouseStyle(parseHouseStyle(current) ?? {}, stored) ? current : stored));
  }, [stored]);
  const change = (next: HouseStyle) => {
    setDraft(next);
    applySetting('houseStyle', parseHouseStyle(next) ?? {}, saveHouseStyle);
  };
  return <HouseStyleEditor value={draft} onChange={change} showCompany scope="app" />;
}
