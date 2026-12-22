import { CONTACT_TEXT_KEYS } from '@/utils/houseStyle';
import { splitStepArgs, type StepIndex } from './stepScanner';

export const ADDRESS_TYPES = ['IFCPOSTALADDRESS', 'IFCTELECOMADDRESS'] as const;
export type AddressType = typeof ADDRESS_TYPES[number];
export type OrganizationAddressKind = 'postal' | 'telecom';
export type HiddenAddressEntries = Readonly<Partial<Record<typeof CONTACT_FIELDS[number], readonly string[]>>>;
export const CONTACT_FIELDS = ['addressLines', ...CONTACT_TEXT_KEYS] as const;

export const ADDRESS_SLOT_FIELDS: Readonly<Record<AddressType, Readonly<Record<number, typeof CONTACT_FIELDS[number]>>>> = {
  IFCPOSTALADDRESS: { 4: 'addressLines', 6: 'town', 8: 'postalCode', 9: 'country' },
  IFCTELECOMADDRESS: { 3: 'phone', 6: 'email', 7: 'website' },
};

const FIRST_ENTRY_FIELDS: ReadonlySet<string> = new Set(['phone', 'email']);

export function hiddenListEntries(type: AddressType, slot: number, token: string | undefined): readonly string[] {
  const list = token?.trim() ?? '';
  if (!FIRST_ENTRY_FIELDS.has(ADDRESS_SLOT_FIELDS[type][slot] ?? '') || !list.startsWith('(') || !list.endsWith(')')) return [];
  return splitStepArgs(list.slice(1, -1)).slice(1).map(entry => entry.trim());
}

const KIND_OF: Readonly<Record<AddressType, OrganizationAddressKind>> = { IFCPOSTALADDRESS: 'postal', IFCTELECOMADDRESS: 'telecom' };
const WRITTEN_PURPOSE = '.OFFICE.';

function ownOwnerHistory(index: StepIndex, object: number): number {
  const history = object >= 0 ? index.refAt(object, 1) : -1;
  if (history < 0 || !index.isEntity(history) || index.type(history) !== 'IFCOWNERHISTORY') return -1;
  const app = index.refAt(history, 1);
  return app >= 0 && index.isEntity(app) && index.type(app) === 'IFCAPPLICATION' && index.application(app)?.identifier === 'OPS' ? history : -1;
}

function firstOfType(index: StepIndex, type: string): number {
  for (let i = 0; i < index.count; i++) if (index.isEntity(i) && index.type(i) === type) return i;
  return -1;
}

function readOrganization(index: StepIndex): number {
  const project = ownOwnerHistory(index, firstOfType(index, 'IFCPROJECT'));
  const history = project >= 0 ? project : ownOwnerHistory(index, firstOfType(index, 'IFCWORKPLAN'));
  const owner = history >= 0 ? history : firstOfType(index, 'IFCOWNERHISTORY');
  const party = owner >= 0 ? index.refAt(owner, 0) : -1;
  if (party < 0 || !index.isEntity(party) || index.type(party) !== 'IFCPERSONANDORGANIZATION') return -1;
  const org = index.refAt(party, 1);
  return org >= 0 && index.isEntity(org) && index.type(org) === 'IFCORGANIZATION' ? org : -1;
}

export function holdsMoreThanTheEditor(index: StepIndex, address: number, type: AddressType): boolean {
  const args = index.argTokens(address);
  if (!args) return false;
  return args.some((token, slot) => {
    const value = token.trim();
    if (slot in ADDRESS_SLOT_FIELDS[type]) return hiddenListEntries(type, slot, value).length > 0;
    return slot === 0 ? value !== WRITTEN_PURPOSE : value !== '$';
  });
}

export function keptOrganizationAddresses(index: StepIndex, isOwn: (chunk: number) => boolean): ReadonlyMap<OrganizationAddressKind, HiddenAddressEntries> {
  const kept = new Map<OrganizationAddressKind, HiddenAddressEntries>();
  const org = readOrganization(index);
  if (org < 0) return kept;
  const seen = new Set<AddressType>();
  for (const address of index.refsAt(org, 4)) {
    if (address < 0 || !index.isEntity(address)) continue;
    const type = index.type(address);
    if (type !== 'IFCPOSTALADDRESS' && type !== 'IFCTELECOMADDRESS') continue;
    if (seen.has(type)) continue;
    seen.add(type);
    if (!isOwn(address) || !holdsMoreThanTheEditor(index, address, type)) continue;
    const args = index.argTokens(address);
    kept.set(KIND_OF[type], Object.fromEntries(Object.entries(ADDRESS_SLOT_FIELDS[type])
      .map(([slot, field]) => [field, hiddenListEntries(type, Number(slot), args?.[Number(slot)])])));
  }
  return kept;
}
