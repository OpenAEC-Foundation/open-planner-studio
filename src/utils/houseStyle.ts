import type { Project, ProjectContact, ProjectLogo, ProjectLogoMime } from '@/types/project';

export const PROJECT_LOGO_MAX_BYTES = 196_608;
export const PROJECT_LOGO_MAX_SIDE_PX = 1200;

export const REPORT_LOGO_SIZES = ['small', 'medium', 'large'] as const;
export type ReportLogoSize = typeof REPORT_LOGO_SIZES[number];
export const REPORT_LOGO_POSITIONS = ['left', 'right'] as const;
export type ReportLogoPosition = typeof REPORT_LOGO_POSITIONS[number];

export const CONTACT_TEXT_KEYS = ['postalCode', 'town', 'country', 'phone', 'email', 'website'] as const;
type ContactTextKey = typeof CONTACT_TEXT_KEYS[number];

export interface HouseStyle {
  company?: string;
  contact?: ProjectContact;
  logo?: ProjectLogo;
}

const LOGO_MIMES: readonly ProjectLogoMime[] = ['image/png', 'image/jpeg'];

export function isProjectLogoMime(value: unknown): value is ProjectLogoMime {
  return typeof value === 'string' && (LOGO_MIMES as readonly string[]).includes(value);
}

export function normalizeContact(raw: unknown): ProjectContact | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const contact: ProjectContact = {};
  const lines = Array.isArray(source.addressLines)
    ? source.addressLines.filter((line): line is string => typeof line === 'string').map(line => line.trim()).filter(Boolean)
    : [];
  if (lines.length > 0) contact.addressLines = lines;
  for (const key of CONTACT_TEXT_KEYS) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) contact[key] = value.trim();
  }
  return Object.keys(contact).length > 0 ? contact : undefined;
}

export function sameContact(a: ProjectContact | undefined, b: ProjectContact | undefined): boolean {
  const x = normalizeContact(a);
  const y = normalizeContact(b);
  if (!x || !y) return !x && !y;
  if ((x.addressLines ?? []).join('\n') !== (y.addressLines ?? []).join('\n')) return false;
  return CONTACT_TEXT_KEYS.every((key: ContactTextKey) => (x[key] ?? '') === (y[key] ?? ''));
}

export function sameLogo(a: ProjectLogo | undefined, b: ProjectLogo | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.mime === b.mime && a.data === b.data;
}

export function base64ToBytes(data: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) return undefined;
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return undefined;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return undefined;
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) return undefined;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return undefined;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (i + 8 >= bytes.length) return undefined;
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + length;
  }
  return undefined;
}

export function logoFromBytes(bytes: Uint8Array, mime: ProjectLogoMime): ProjectLogo | undefined {
  if (bytes.length === 0 || bytes.length > PROJECT_LOGO_MAX_BYTES) return undefined;
  const size = mime === 'image/png' ? pngSize(bytes) : jpegSize(bytes);
  if (!size || size.width < 1 || size.height < 1) return undefined;
  if (size.width > PROJECT_LOGO_MAX_SIDE_PX || size.height > PROJECT_LOGO_MAX_SIDE_PX) return undefined;
  return { mime, data: bytesToBase64(bytes), width: size.width, height: size.height };
}

export function logoFromStored(mime: unknown, data: unknown): ProjectLogo | undefined {
  if (!isProjectLogoMime(mime) || typeof data !== 'string') return undefined;
  const bytes = base64ToBytes(data);
  return bytes ? logoFromBytes(bytes, mime) : undefined;
}

export function logoBytes(logo: ProjectLogo): Uint8Array {
  return base64ToBytes(logo.data) ?? new Uint8Array();
}

export function houseStyleOf(project: Pick<Project, 'company' | 'contact' | 'logo'>): HouseStyle {
  return {
    ...(project.company ? { company: project.company } : {}),
    ...(normalizeContact(project.contact) ? { contact: normalizeContact(project.contact) } : {}),
    ...(project.logo ? { logo: project.logo } : {}),
  };
}

export function isEmptyHouseStyle(style: HouseStyle): boolean {
  return !style.company && !normalizeContact(style.contact) && !style.logo;
}

export function sameHouseStyle(a: HouseStyle, b: HouseStyle): boolean {
  return (a.company ?? '') === (b.company ?? '') && sameContact(a.contact, b.contact) && sameLogo(a.logo, b.logo);
}

export function parseHouseStyle(raw: unknown): HouseStyle | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const logoSource = source.logo && typeof source.logo === 'object' ? source.logo as Record<string, unknown> : undefined;
  const logo = logoSource ? logoFromStored(logoSource.mime, logoSource.data) : undefined;
  const contact = normalizeContact(source.contact);
  const company = typeof source.company === 'string' ? source.company.trim() : '';
  return {
    ...(company ? { company } : {}),
    ...(contact ? { contact } : {}),
    ...(logo ? { logo } : {}),
  };
}

export function contactFooterLines(company: string | undefined, contact: ProjectContact | undefined): string[] {
  const c = normalizeContact(contact);
  const place = [c?.postalCode, c?.town].filter(Boolean).join(' ');
  const address = [company?.trim(), ...(c?.addressLines ?? []), place, c?.country].filter((part): part is string => !!part);
  const reach = [c?.phone, c?.email, c?.website].filter((part): part is string => !!part);
  if (!c) return [];
  return [address.join(' · '), reach.join(' · ')].filter(Boolean);
}
