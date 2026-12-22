import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parsePositiveDecimal, isAmbiguousThousands } from '@/utils/decimalInput';
import { Picker, useLabel } from './controls';

export function capacityValue(text: string | undefined, initial: number, locale: string) {
  if (text === undefined) return initial;
  return isAmbiguousThousands(text, locale) ? null : parsePositiveDecimal(text);
}

export function CapacityInput({
  initial,
  text,
  change,
  onKeyDown,
}: {
  initial: number;
  text?: string;
  change: (text: string) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  const l = useLabel();
  const { i18n } = useTranslation();
  const invalid = capacityValue(text, initial, i18n.language) === null;
  const label = l('companyTotal');
  return (
    <div>
      <input
        className="input !text-body !py-1 !px-1.5 w-full text-right"
        type="text"
        inputMode="decimal"
        aria-label={label}
        title={label}
        data-rp-company-units
        aria-invalid={invalid}
        value={
          text ??
          String(initial).replace(
            '.',
            new Intl.NumberFormat(i18n.language).formatToParts(1.1).find((p) => p.type === 'decimal')?.value ?? '.',
          )
        }
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={onKeyDown}
        onChange={(e) => change(e.currentTarget.value)}
      />
      {invalid && (
        <span className="text-small" role="alert">
          {l('enterANumberAbove0')}
        </span>
      )}
    </div>
  );
}

export function CompanyCapacity({
  company,
  name,
  projectUnits,
  initial,
  phased,
  adding,
  close,
  save,
}: {
  company: string;
  name: string;
  projectUnits: number;
  initial: number;
  phased: boolean;
  adding: boolean;
  close: () => void;
  save: (units: number) => void;
}) {
  const l = useLabel();
  const { i18n } = useTranslation();
  const [text, setText] = useState<string>();
  const units = capacityValue(text, initial, i18n.language);
  return (
    <Picker
      title={name}
      close={close}
      accept={adding ? l('addToCompany') : l('saveCompanyTotal')}
      disabled={units === null || (!adding && units === initial)}
      submit={() => {
        if (units === null) return;
        save(units);
        close();
      }}
    >
      <strong>{company}</strong>
      <div className="rp-capacity">
        <span>{l('thisProject')}</span>
        <span className="text-right">{projectUnits.toLocaleString(i18n.language)}</span>
        <span>{l('companyTotal')}</span>
        <CapacityInput initial={initial} text={text} change={setText} />
      </div>
      <p>{l('thisSetsTheCapacityForCompany')}</p>
      {phased && <p>{l('existingTimePhasedCapacitiesStillApply')}</p>}
    </Picker>
  );
}
