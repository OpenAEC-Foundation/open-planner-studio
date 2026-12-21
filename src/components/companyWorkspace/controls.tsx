import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import type { ReactNode } from 'react';

export function useLabel() {
  return useTranslation('common', { keyPrefix: 'companyWorkspace' }).t;
}

export function Search({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="rp-search">
      <Icon id="view.search" size={14} />
      <input
        className="input"
        type="search"
        aria-label={label}
        placeholder={label + '…'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function Picker({
  title,
  close,
  children,
  accept,
  disabled,
  submit,
  initialFocus,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  accept: string;
  disabled: boolean;
  submit: () => void;
  initialFocus?: () => HTMLElement | null;
}) {
  const { t } = useTranslation('common');
  return (
    <Dialog
      panelClassName="ui-card ui-pop rp-picker"
      panelProps={{ 'aria-label': title }}
      initialFocus={initialFocus}
      onConfirm={initialFocus && !disabled ? submit : undefined}
      onCancel={close}
      onBackdropClick={close}
      focusedButtonOwnsEnter
    >
      <DialogHeader title={title} icon={<Icon id="company.library" size={16} />} onClose={close} />
      <div className="rp-pick-body">{children}</div>
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
        <button className="btn btn--secondary" onClick={close}>
          {t('cancel')}
        </button>
        <button className="btn btn--primary" disabled={disabled} onClick={submit}>
          {accept}
        </button>
      </div>
    </Dialog>
  );
}
