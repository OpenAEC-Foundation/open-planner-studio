import type { Project, ProjectContact } from '@/types/project';
import { CONTACT_TEXT_KEYS, sameContact } from '@/utils/houseStyle';
import { indexedIfcSlotText } from '../ifcReader';
import { splitStepArgs, type StepIndex } from './stepScanner';

export const ADDRESS_TYPES = ['IFCPOSTALADDRESS', 'IFCTELECOMADDRESS'] as const;
export type AddressType = typeof ADDRESS_TYPES[number];
export type OrganizationAddressKind = 'postal' | 'telecom';
export const CONTACT_FIELDS = ['addressLines', ...CONTACT_TEXT_KEYS] as const;
export type HiddenAddressEntries = Readonly<Partial<Record<typeof CONTACT_FIELDS[number], readonly string[]>>>;

export const ADDRESS_SLOT_FIELDS: Readonly<Record<AddressType, Readonly<Record<number, typeof CONTACT_FIELDS[number]>>>> = {
  IFCPOSTALADDRESS: { 4: 'addressLines', 6: 'town', 8: 'postalCode', 9: 'country' },
  IFCTELECOMADDRESS: { 3: 'phone', 6: 'email', 7: 'website' },
};

const FIRST_ENTRY_FIELDS = ['phone', 'email'] as const;
const FIRST_ENTRY_SLOTS = Object.entries(ADDRESS_SLOT_FIELDS.IFCTELECOMADDRESS)
  .flatMap(([slot, name]) => FIRST_ENTRY_FIELDS.filter(field => field === name).map(field => ({ slot: Number(slot), field })));

interface FilledEntry { readonly token: string; readonly text: string }

function filledEntries(token: string | undefined): readonly FilledEntry[] {
  const value = token?.trim() ?? '';
  const entries = value.startsWith('(') && value.endsWith(')') ? splitStepArgs(value.slice(1, -1)) : [value];
  return entries.map(entry => ({ token: entry.trim(), text: indexedIfcSlotText(entry.trim()).trim() })).filter(entry => entry.text !== '');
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

export function holdsMoreThanTheEditor(type: AddressType, args: readonly string[]): boolean {
  return args.some((token, slot) => {
    const value = token.trim();
    if (!(slot in ADDRESS_SLOT_FIELDS[type])) return slot === 0 ? value !== WRITTEN_PURPOSE : value !== '$';
    const filled = filledEntries(value).length;
    return filled === 0 ? value !== '$' : filled > 1 && type === 'IFCTELECOMADDRESS';
  });
}

type KeptAddresses = ReadonlyMap<OrganizationAddressKind, HiddenAddressEntries>;

export interface OrganizationContactPlan {
  readonly replaced: boolean;
  readonly hasClearedFirstEntry: boolean;
  readonly records: ReadonlySet<number>;
  readonly hidden: ReadonlyMap<number, ReadonlyMap<number, readonly string[]>>;
  readonly keptInSource: KeptAddresses;
  readonly keptInOutput: KeptAddresses;
  readonly opened?: ProjectContact;
  readonly written?: ProjectContact;
}

type CompanyDetails = Pick<Project, 'company' | 'companyId' | 'contact'>;

function companyReplaced(before: CompanyDetails, after: CompanyDetails): boolean {
  const name = before.company?.trim();
  return !!name && name !== after.company?.trim()
    && (!sameContact(before.contact, after.contact) || (!!after.companyId && after.companyId !== before.companyId));
}

export function organizationContactPlan(index: StepIndex, isOwn: (chunk: number) => boolean,
  opened: CompanyDetails | undefined, input: CompanyDetails, inFile?: CompanyDetails): OrganizationContactPlan {
  let hasClearedFirstEntry = false;
  const replaced = !!opened && companyReplaced(opened, input);
  const records = new Set<number>(), hidden = new Map<number, Map<number, readonly string[]>>();
  const keptInSource = new Map<OrganizationAddressKind, HiddenAddressEntries>(), keptInOutput = new Map<OrganizationAddressKind, HiddenAddressEntries>();
  const shown: ProjectContact = { ...opened?.contact }, written: ProjectContact = { ...input.contact };
  const org = readOrganization(index);
  if (org >= 0 && isOwn(org)) records.add(org);
  const seen = new Set<AddressType>();
  for (const address of org < 0 ? [] : index.refsAt(org, 4)) {
    if (address < 0 || !index.isEntity(address)) continue;
    const type = index.type(address);
    if (type !== 'IFCPOSTALADDRESS' && type !== 'IFCTELECOMADDRESS') continue;
    if (!isOwn(address)) { seen.add(type); continue; }
    records.add(address);
    if (seen.has(type)) continue;
    seen.add(type);
    const args = index.argTokens(address);
    if (!args) continue;
    const behindFirst: Partial<Record<keyof HiddenAddressEntries, readonly string[]>> = {};
    const behindWritten: Partial<Record<keyof HiddenAddressEntries, readonly string[]>> = {};
    const hiddenSlots = new Map<number, readonly string[]>();
    if (type === 'IFCTELECOMADDRESS') for (const { slot, field } of FIRST_ENTRY_SLOTS) {
      const entries = filledEntries(args[slot]);
      behindFirst[field] = entries.slice(1).map(entry => entry.token);
      const visible = opened ? opened.contact?.[field]?.trim() : entries[0]?.text;
      const cleared = !visible && entries.length > 0 && (!inFile || inFile.contact?.[field]?.trim() === entries[0].text);
      const unseen = cleared ? entries : entries.slice(1);
      hiddenSlots.set(slot, unseen.map(entry => entry.text));
      if (cleared) {
        hasClearedFirstEntry = true;
        shown[field] = entries[0].text;
      }
      const value = written[field]?.trim();
      const movesUp = !replaced && (cleared || !!visible) && unseen.length > 0 && (!value || (value !== visible && value === unseen[0].text));
      if (movesUp) written[field] = unseen[0].text;
      behindWritten[field] = unseen.slice(movesUp && unseen[0].text !== visible ? 1 : 0).map(entry => entry.token);
    }
    hidden.set(address, hiddenSlots);
    if (holdsMoreThanTheEditor(type, args)) keptInSource.set(KIND_OF[type], behindFirst);
    if (!replaced && (holdsMoreThanTheEditor(type, args) || Object.values(behindWritten).some(entries => entries.length > 0))) {
      keptInOutput.set(KIND_OF[type], behindWritten);
    }
  }
  return { replaced, hasClearedFirstEntry, records, hidden, keptInSource, keptInOutput, opened: shown, written };
}

export function accountsForEveryEntry(plan: OrganizationContactPlan | undefined, record: number, slot: number): boolean {
  return !!plan?.records.has(record) && (plan.replaced || !!plan.hidden.get(record)?.has(slot));
}

export function hasHiddenEntries(plan: OrganizationContactPlan | undefined, record: number): boolean {
  return [...plan?.hidden.get(record)?.values() ?? []].some(entries => entries.length > 0);
}

export function keepsHiddenEntries(plan: OrganizationContactPlan | undefined, record: number, slot: number, source: string, out: string): boolean {
  const hidden = plan?.hidden.get(record)?.get(slot) ?? filledEntries(source).slice(1).map(entry => entry.text);
  const kept = filledEntries(out).map(entry => entry.text);
  return kept.length <= hidden.length + 1 && hidden.every((text, i) => kept[kept.length - hidden.length + i] === text);
}
