import type { ProjectContact } from '@/types/project';
import { isRecord } from '@/utils/guards';
import { CONTACT_TEXT_KEYS, logoFromStored, normalizeContact } from '@/utils/houseStyle';
import { arrayOf, enumOf, hasKey, NON_EMPTY_TEXT, objectOf, type IfcxField, type IfcxMember } from '../fieldTable';
import type { DocumentReadTarget, DocumentWriteSource } from './documentTargets';

type DocumentField = IfcxField<DocumentWriteSource, DocumentReadTarget>;

const CONTACT_MEMBERS: Record<string, IfcxMember> = {
  addressLines: { value: arrayOf(NON_EMPTY_TEXT), optional: true },
  ...Object.fromEntries(CONTACT_TEXT_KEYS.map(key => [key, { value: NON_EMPTY_TEXT, optional: true }])),
};

function contactValue(contact: ProjectContact | undefined): Record<string, unknown> | undefined {
  const c = normalizeContact(contact);
  if (!c) return undefined;
  const value: Record<string, unknown> = {};
  if (c.addressLines) value.addressLines = [...c.addressLines];
  for (const key of CONTACT_TEXT_KEYS) if (c[key] !== undefined) value[key] = c[key];
  return value;
}

export const HOUSE_STYLE_KEYS = ['contact', 'logo'] as const;

export const HOUSE_STYLE_FIELDS: readonly DocumentField[] = [
  {
    key: 'contact', value: objectOf(CONTACT_MEMBERS), optional: true,
    write: s => contactValue(s.project.contact),
    read: (v, t) => { const contact = normalizeContact(v); if (contact) t.project.contact = contact; },
  },
  {
    key: 'logo', value: objectOf({ mime: { value: enumOf(['image/png', 'image/jpeg']) }, data: { value: NON_EMPTY_TEXT } }), optional: true,
    write: s => (s.project.logo ? { mime: s.project.logo.mime, data: s.project.logo.data } : undefined),
    read: (v, t) => { const logo = isRecord(v) ? logoFromStored(v.mime, v.data) : undefined; if (logo) t.project.logo = logo; },
  },
];

export function documentCarriesHouseStyle(value: unknown): boolean {
  return isRecord(value) && HOUSE_STYLE_KEYS.some(key => hasKey(value, key));
}
