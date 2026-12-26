import { forwardRef, useState } from 'react';
import type { ResourceCurve } from '@/types/resource';
import type { CustomFieldDef, CustomFieldValue } from '@/types/structure';
import { DateTextInput } from '@/components/common/DateTextInput';

export { RESOURCE_CURVES } from '@/types/resource';

export const CURVE_KEY = {
  UNIFORM: 'resource.curve.uniform',
  FRONT_LOADED: 'resource.curve.frontLoaded',
  BACK_LOADED: 'resource.curve.backLoaded',
  BELL: 'resource.curve.bell',
  EARLY_PEAK: 'resource.curve.earlyPeak',
  LATE_PEAK: 'resource.curve.latePeak',
  DOUBLE_PEAK: 'resource.curve.doublePeak',
  TURTLE: 'resource.curve.turtle',
} as const satisfies Record<ResourceCurve, string>;

export function CustomFieldInput({ def, value, onCommit }: {
  def: CustomFieldDef;
  value: CustomFieldValue | undefined;
  onCommit: (value: CustomFieldValue | null) => void;
}) {
  const cls = 'input !text-small !leading-4 !px-2.5 !py-1.5';
  if (def.type === 'boolean') {
    return (
      <input
        type="checkbox"
        checked={value === true}
        onChange={e => onCommit(e.target.checked ? true : null)}
        className="w-4 h-4 accent-[var(--theme-accent)]"
      />
    );
  }
  if (def.type === 'date') {
    return (
      <DateTextInput
        value={typeof value === 'string' ? value : ''}
        onCommit={v => onCommit(v || null)}
        className={cls}
      />
    );
  }
  if (def.type === 'text') {
    return <LiveInput value={typeof value === 'string' ? value : ''} parse={text => text || null} onCommit={onCommit} className={cls} />;
  }
  const parseNumber = (text: string): number | null => {
    if (text === '') return null;
    const n = def.type === 'integer' ? parseInt(text, 10) : parseFloat(text);
    return Number.isFinite(n) ? n : null;
  };
  return (
    <LiveInput
      type="number"
      step={def.type === 'integer' ? 1 : 'any'}
      value={typeof value === 'number' ? String(value) : ''}
      parse={parseNumber}
      onCommit={onCommit}
      className={cls}
    />
  );
}

function LiveInput<V extends CustomFieldValue>({ value, parse, onCommit, className, type, step }: {
  value: string;
  parse: (text: string) => V | null;
  onCommit: (value: V | null) => void;
  className: string;
  type?: 'number';
  step?: number | 'any';
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    if (String(parse(text) ?? '') !== value) setText(value);
  }
  return (
    <input
      type={type}
      step={step}
      value={text}
      onChange={e => {
        setText(e.target.value);
        const next = parse(e.target.value);
        if (String(next ?? '') !== value) onCommit(next);
      }}
      onBlur={() => setText(value)}
      className={className}
    />
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label
        className="!text-small uppercase tracking-wide"
        style={{ color: 'var(--theme-text-muted)' }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, {
  value: string | number;
  onChange: (v: string) => void;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  required?: boolean;
}>(function Input({ value, onChange, type = 'text', min, max, step, disabled, required }, ref) {
  const [pendingEmpty, setPendingEmpty] = useState<string | null>(null);
  return (
    <input
      ref={ref}
      type={type}
      value={pendingEmpty ?? value}
      onChange={e => {
        const v = e.target.value;
        if (required && !v.trim()) { setPendingEmpty(v); return; }
        setPendingEmpty(null);
        onChange(v);
      }}
      onBlur={() => setPendingEmpty(null)}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className="input !text-small !leading-4 !px-2.5 !py-1.5 disabled:opacity-50"
    />
  );
});
