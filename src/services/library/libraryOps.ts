import i18next from 'i18next';
import type { WorkCalendar } from '@/types/calendar';
import { clearCostResourceFields, isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { Company, CompanyPool, LibraryOrigin } from '@/types/library';
import { DEFAULT_COMPANY_ID } from '@/types/library';
import { DEMO_COMPANY_ID } from './demoLibrary';
import { firstBlockScalarVariant, withRepairedFirstBlockScalar } from '@/services/subdayIo';
import { withoutXerCalendarFields } from '@/services/xerCalendarFields';
import { isFiniteNumber, isInheritedKey, isRecord } from '@/utils/guards';
import { ifcCalendarBandLayout, invalidBoundedIfcClock, matchesIfcCalendarBaseBandLayout, parseIfcClock } from '@/services/ifc/ifcClock';

export const RESERVED_COMPANY_IDS: ReadonlySet<string> = new Set([DEFAULT_COMPANY_ID, DEMO_COMPANY_ID]);

export function isReservedCompanyId(id: string): boolean {
  return RESERVED_COMPANY_IDS.has(id);
}

const SAFE_COMPANY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeFileCompanyId(id: string): boolean {
  return SAFE_COMPANY_ID_PATTERN.test(id) && !isInheritedKey(id) && id !== 'prototype';
}

export type PoolImportPreselection =
  | { action: 'add' }
  | { action: 'replace'; companyId: string };

export function resolvePoolImportPreselection(
  importedCompanyId: string,
  companies: { id: string }[],
): PoolImportPreselection {
  const canMatchById = !!importedCompanyId && isSafeFileCompanyId(importedCompanyId) && !isReservedCompanyId(importedCompanyId);
  const match = canMatchById ? companies.find((c) => c.id === importedCompanyId) : undefined;
  return match ? { action: 'replace', companyId: match.id } : { action: 'add' };
}

export type PoolImportIdentityHint = 'collision' | 'fresh-identity' | 'none';
export function classifyPoolImportIdentityHint(importedCompanyId: string, companies: { id: string }[]): PoolImportIdentityHint {
  if (isReservedCompanyId(importedCompanyId) || !isSafeFileCompanyId(importedCompanyId)) return 'fresh-identity';
  if (companies.some((c) => c.id === importedCompanyId)) return 'collision';
  return 'none';
}

export function bumpPool(pool: CompanyPool): CompanyPool {
  return { ...pool, poolVersion: pool.poolVersion + 1, modifiedAt: new Date().toISOString() };
}

function isListOf(value: unknown, accepts: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(accepts);
}

function isAbsentOr(value: unknown, accepts: (item: unknown) => boolean): boolean {
  return value === undefined || value === null || accepts(value);
}

function isBandList(value: unknown): boolean {
  return isListOf(value, (band) => isRecord(band) && isFiniteNumber(band.start) && isFiniteNumber(band.end));
}

function isWeekOfBands(value: unknown): boolean {
  return isRecord(value) && isRecord(value.byWeekday)
    && Object.values(value.byWeekday).every((day) => isAbsentOr(day, isBandList));
}

function isDatedListWithBands(value: unknown): boolean {
  return isListOf(value, (item) => isRecord(item) && isAbsentOr(item.bands, isBandList));
}

function isReadableCalendar(raw: unknown): raw is WorkCalendar {
  return isRecord(raw) && typeof raw.id === 'string' && typeof raw.name === 'string'
    && isListOf(raw.workDays, isFiniteNumber)
    && isListOf(raw.holidays, isRecord)
    && isAbsentOr(raw.workTime, isWeekOfBands)
    && isAbsentOr(raw.workingExceptions, isDatedListWithBands)
    && isAbsentOr(raw.boundedWorkingTimes, isDatedListWithBands);
}

function isReadableResource(raw: unknown): raw is Resource {
  return isRecord(raw) && typeof raw.id === 'string' && typeof raw.name === 'string'
    && isAbsentOr(raw.availabilitySteps, (steps) => isListOf(steps, (step) => isRecord(step) && typeof step.from === 'string'));
}

function readableItems<T>(
  raw: unknown, isReadable: (item: unknown) => item is T, libraryName: string, unreadable: string[],
): T[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) unreadable.push(libraryName);
    return [];
  }
  return raw.filter((item): item is T => {
    if (isReadable(item)) return true;
    const name = isRecord(item) && typeof item.name === 'string' ? item.name.trim() : '';
    unreadable.push(name ? `${name} (${libraryName})` : libraryName);
    return false;
  });
}

export function normalizePoolShape(
  cid: string, raw: Partial<CompanyPool> | null | undefined, companies: Company[], unreadable: string[] = [],
): CompanyPool {
  const p = raw ?? {};
  const companyName = typeof p.companyName === 'string'
    ? p.companyName
    : (companies.find((c) => c.id === cid)?.name ?? cid);
  return {
    companyId: cid,
    companyName,
    poolVersion: (typeof p.poolVersion === 'number' && Number.isInteger(p.poolVersion))
      ? Math.max(1, p.poolVersion)
      : 1,
    modifiedAt: typeof p.modifiedAt === 'string' ? p.modifiedAt : new Date().toISOString(),
    ...(typeof p.seedVersion === 'number' && Number.isInteger(p.seedVersion) && p.seedVersion >= 0
      ? { seedVersion: p.seedVersion }
      : {}),
    calendars: readableItems(p.calendars, isReadableCalendar, companyName, unreadable).map(storedLibraryCalendar),
    resources: readableItems(p.resources, isReadableResource, companyName, unreadable),
  };
}

function parseTime(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

export function isPoolNewer(local: CompanyPool | undefined, imported: CompanyPool): boolean {
  if (!local) return false;
  return local.poolVersion > imported.poolVersion || parseTime(local.modifiedAt) > parseTime(imported.modifiedAt);
}

export function makeOrigin(pool: CompanyPool, libraryItemId: string, syncedHash?: string): LibraryOrigin {
  return {
    companyId: pool.companyId,
    libraryItemId,
    poolVersion: pool.poolVersion,
    ...(syncedHash !== undefined ? { syncedHash } : {}),
  };
}

export function stripLibraryOrigins(
  target: { resources: Resource[]; calendars: WorkCalendar[] },
  companyId?: string,
): void {
  const strip = <T extends { libraryOrigin?: LibraryOrigin }>(item: T): T => {
    if (companyId !== undefined && item.libraryOrigin?.companyId !== companyId) return item;
    const { libraryOrigin: _drop, ...rest } = item;
    return rest as T;
  };
  target.resources = target.resources.map(strip);
  target.calendars = target.calendars.map(strip);
}

export function findCopyByOrigin<T extends { libraryOrigin?: LibraryOrigin }>(
  items: T[], companyId: string, libraryItemId: string,
): T | undefined {
  if (!companyId || !libraryItemId) return undefined;
  return items.find(
    (i) => i.libraryOrigin?.companyId === companyId && i.libraryOrigin?.libraryItemId === libraryItemId,
  );
}

export interface CalendarCopyResult {
  calendar: WorkCalendar;
  reused: boolean;
}

function poolCalendarById(pool: CompanyPool, id: string | undefined): WorkCalendar | undefined {
  const cal = id ? pool.calendars.find((c) => c.id === id) : undefined;
  return cal ? storedLibraryCalendar(cal) : undefined;
}

function storedLibraryCalendar(stored: WorkCalendar): WorkCalendar {
  const calendar = { ...stored };
  withoutXerCalendarFields(calendar);
  return withRepairedFirstBlockScalar(calendar);
}

export function copyCalendarToProject(
  pool: CompanyPool,
  poolCalendarId: string,
  existingCalendars: WorkCalendar[],
  genId: (prefix: string) => string,
): CalendarCopyResult | null {
  const source = poolCalendarById(pool, poolCalendarId);
  if (!source) return null;
  const existing = findCopyByOrigin(existingCalendars, pool.companyId, poolCalendarId);
  if (existing) return { calendar: existing, reused: true };
  if (!calendarClockLayoutAllowsSync(source)) return null;
  const calendar: WorkCalendar = {
    ...structuredClone(source),
    id: genId('cal'),
    libraryOrigin: makeOrigin(pool, poolCalendarId, computeCalendarHash(source)),
  };
  return { calendar, reused: false };
}

export interface ResourceCopyResult {
  resource: Resource;
  reused: boolean;
  travelingCalendar?: CalendarCopyResult;
}

export function copyResourceToProject(
  pool: CompanyPool,
  poolResourceId: string,
  existingResources: Resource[],
  existingCalendars: WorkCalendar[],
  genId: (prefix: string) => string,
): ResourceCopyResult | null {
  const source = pool.resources.find((r) => r.id === poolResourceId);
  if (!source) return null;
  const existing = findCopyByOrigin(existingResources, pool.companyId, poolResourceId);
  if (existing) return { resource: existing, reused: true };

  let travelingCalendar: CalendarCopyResult | undefined;
  let calendarId = source.calendarId;
  if (isCostResource(source)) {
    calendarId = undefined;
  } else if (source.calendarId && pool.calendars.some((c) => c.id === source.calendarId)) {
    travelingCalendar = copyCalendarToProject(pool, source.calendarId, existingCalendars, genId) ?? undefined;
    if (!travelingCalendar) return null;
    calendarId = travelingCalendar.calendar.id;
  } else {
    calendarId = undefined;
  }

  const resource: Resource = {
    ...structuredClone(source),
    id: genId('res'),
    calendarId,
    libraryOrigin: makeOrigin(pool, poolResourceId, computeResourceHash(source)),
    parentId: undefined,
  };
  if (isCostResource(resource)) clearCostResourceFields(resource);
  return { resource, reused: false, travelingCalendar };
}

export type ItemDiff =
  | { status: 'removed' }
  | { status: 'up-to-date' }
  | { status: 'changed'; fields: DiffField[] };

export interface DiffField {
  field: string;
  project: unknown;
  library: unknown;
}

const CALENDAR_HASH_V1_FIELDS: readonly (keyof WorkCalendar)[] = [
  'name', 'description', 'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay',
  'holidays', 'generation', 'workTime', 'shift',
];

const CALENDAR_FIELDS_AFTER_V1: readonly (keyof WorkCalendar)[] = [
  'simpleBreakStartMinute', 'simpleBreakDurationMinutes', 'workingExceptions',
];

const CALENDAR_HASH_V2_FIELDS = [...CALENDAR_HASH_V1_FIELDS, ...CALENDAR_FIELDS_AFTER_V1];
const CALENDAR_ADDITIONAL_DIFF_FIELDS = [...CALENDAR_FIELDS_AFTER_V1, 'boundedWorkingTimes' as const];
export const CALENDAR_DIFF_FIELDS: (keyof WorkCalendar)[] = [...CALENDAR_HASH_V1_FIELDS, ...CALENDAR_ADDITIONAL_DIFF_FIELDS];

export const RESOURCE_DIFF_FIELDS: (keyof Resource)[] = [
  'name', 'type', 'description', 'costPerHour', 'unitOfMeasure',
];

export function diffKey(value: unknown): string {
  if (Array.isArray(value)) {
    const sorted = value
      .map((el) => JSON.stringify(el))
      .sort();
    return JSON.stringify(sorted);
  }
  return JSON.stringify(value);
}

const fieldKey = <T>(item: T, field: keyof T) => diffKey(item[field]);

function calendarFieldKey(cal: WorkCalendar, field: keyof WorkCalendar): string {
  const rules = cal.boundedWorkingTimes;
  if (field !== 'boundedWorkingTimes' || !Array.isArray(rules)) return fieldKey(cal, field);
  return diffKey(rules.map(({ name, startDate, endDate, recurrence, weekdays, bands }) => ({
    name, startDate, endDate, recurrence,
    weekdays: weekdays && [...new Set(weekdays)].sort((a, b) => a - b),
    bands: bands?.map(({ start, end }) => ({ start, end })),
  })));
}

function diffFields<T>(project: T, library: T, fields: (keyof T)[], keyFor = fieldKey<T>): DiffField[] {
  const out: DiffField[] = [];
  for (const f of fields) {
    const a = project[f];
    const b = library[f];
    if (keyFor(project, f) !== keyFor(library, f)) {
      out.push({ field: String(f), project: a, library: b });
    }
  }
  return out;
}

function hashFields<T>(item: T, fields: readonly (keyof T)[], keyFor = fieldKey<T>): string {
  return JSON.stringify(fields.map((f) => keyFor(item, f)));
}

function hasBoundedClockLayout(cal: WorkCalendar): boolean {
  return (Array.isArray(cal.boundedWorkingTimes) && cal.boundedWorkingTimes.length > 0)
    || (Array.isArray(cal.ifcTimePeriods) && cal.ifcTimePeriods.some(period => typeof period?.binding === 'string'
      && period.binding.startsWith('bounded:')));
}

const preservedClockText = (text: string) => text && (parseIfcClock(text)?.preserve ?? true) ? text : '';

function preservedCalendarClocks(cal: WorkCalendar): readonly [string, string, string][] {
  if (!Array.isArray(cal.ifcTimePeriods)) return [];
  return cal.ifcTimePeriods.flatMap(period => {
    if (typeof period?.binding !== 'string' || typeof period.startText !== 'string' || typeof period.endText !== 'string') return [];
    const start = preservedClockText(period.startText), end = preservedClockText(period.endText);
    return start || end ? [[period.binding, start, end] as [string, string, string]] : [];
  });
}

function clockBindingsAreWellFormed(cal: WorkCalendar): boolean {
  return cal.ifcTimePeriods === undefined || (Array.isArray(cal.ifcTimePeriods)
    && cal.ifcTimePeriods.every(period => typeof period?.binding === 'string'
      && typeof period.startText === 'string' && typeof period.endText === 'string'));
}

function calendarClockLayoutIsValid(cal: WorkCalendar): boolean {
  if (cal.ifcTimePeriods === undefined) return true;
  if (!clockBindingsAreWellFormed(cal)) return false;
  try {
    if (invalidBoundedIfcClock(cal)) return false;
    const hasOtherPreservedClocks = preservedCalendarClocks(cal).some(([binding]) => !binding.startsWith('bounded:'));
    return !hasOtherPreservedClocks || matchesIfcCalendarBaseBandLayout(cal);
  } catch { return false; }
}

export function calendarClockLayoutAllowsSync(cal: WorkCalendar): boolean {
  return !hasBoundedClockLayout(cal) || calendarClockLayoutIsValid(cal);
}

function unboundedClockLayout(cal: WorkCalendar): string {
  return JSON.stringify([
    ifcCalendarBandLayout({ ...cal, boundedWorkingTimes: undefined }),
    cal.workStartHour, cal.workEndHour, cal.hoursPerDay, cal.simpleBreakStartMinute, cal.simpleBreakDurationMinutes,
  ]);
}

function mergeCalendarClocks(project: WorkCalendar, library: WorkCalendar): WorkCalendar | null {
  if (!hasBoundedClockLayout(project) && !hasBoundedClockLayout(library)) return library;
  if (!calendarClockLayoutIsValid(library) || !clockBindingsAreWellFormed(project)) return null;
  const periods = new Map((library.ifcTimePeriods ?? []).map(period => [period.binding, period] as const));
  let retained = false;
  for (const original of project.ifcTimePeriods ?? []) {
    const incoming = periods.get(original.binding);
    const startText = preservedClockText(original.startText) && !preservedClockText(incoming?.startText ?? '')
      ? original.startText : undefined;
    const endText = preservedClockText(original.endText) && !preservedClockText(incoming?.endText ?? '')
      ? original.endText : undefined;
    if (startText === undefined && endText === undefined) continue;
    if (original.binding.startsWith('bounded:')) {
      const period = { ...original, layout: project.ifcTimePeriods?.[0]?.layout };
      if (invalidBoundedIfcClock({ ...library, ifcTimePeriods: [period] })) return null;
    } else if (!matchesIfcCalendarBaseBandLayout(project)
      || unboundedClockLayout(project) !== unboundedClockLayout(library)) {
      return null;
    }
    retained = true;
    periods.set(original.binding, {
      ...(incoming ?? original),
      ...(startText !== undefined ? { startText } : {}),
      ...(endText !== undefined ? { endText } : {}),
    });
  }
  if (!retained) return library;
  const layout = ifcCalendarBandLayout(library);
  const ifcTimePeriods = [...periods.values()].map(({ layout: _layout, ...period }, index) =>
    index === 0 ? { ...period, layout } : period);
  return { ...library, ifcTimePeriods };
}

export function computeCalendarHash(cal: WorkCalendar): string {
  if (cal.boundedWorkingTimes?.length) {
    const fields = hashFields(cal, CALENDAR_DIFF_FIELDS, calendarFieldKey);
    const clocks = preservedCalendarClocks(cal);
    return clocks.length > 0 ? JSON.stringify([fields, diffKey(clocks)]) : fields;
  }
  const later = CALENDAR_FIELDS_AFTER_V1.some((f) => cal[f] !== undefined);
  return hashFields(cal, later ? CALENDAR_HASH_V2_FIELDS : CALENDAR_HASH_V1_FIELDS);
}

function calendarMatchesStamp(projectCal: WorkCalendar, source: WorkCalendar | undefined, syncedHash: string): boolean {
  const matches = (cal: WorkCalendar) => computeCalendarHash(cal) === syncedHash
    || (source !== undefined
      && hashFields(cal, CALENDAR_HASH_V1_FIELDS) === syncedHash
      && CALENDAR_ADDITIONAL_DIFF_FIELDS.every((f) => calendarFieldKey(cal, f) === calendarFieldKey(source, f)));
  if (matches(projectCal)) return true;
  const legacy = firstBlockScalarVariant(projectCal);
  return legacy !== undefined && matches(legacy);
}

export function computeResourceHash(res: Resource): string {
  return hashFields(res, RESOURCE_DIFF_FIELDS);
}

const INVISIBLE_FORMATTING_CHARS = /[\u200B-\u200D\uFEFF\u00AD]/g;

export function normalizeName(name: string): string {
  return name.normalize('NFC').replace(INVISIBLE_FORMATTING_CHARS, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function matchByName<T extends { name: string }>(name: string, candidates: T[]): T | null {
  const target = normalizeName(name);
  if (!target) return null;
  const hits = candidates.filter((c) => normalizeName(c.name) === target);
  return hits.length === 1 ? hits[0] : null;
}

export function createNameMatcher<T extends { name: string }>(candidates: T[]): (name: string) => T | null {
  const byName = new Map<string, T | null>();
  for (const candidate of candidates) {
    const name = normalizeName(candidate.name);
    if (!name) continue;
    byName.set(name, byName.has(name) ? null : candidate);
  }
  return (name) => byName.get(normalizeName(name)) ?? null;
}

export function resolveUniqueCompanyName(rawName: string, existingNames: string[]): string {
  const base = normalizeName(rawName) ? rawName.trim() : (i18next.isInitialized
    ? i18next.t('companyLibrary.newCompany', { ns: 'common' })
    : 'Nieuwe resourcebibliotheek');
  const existing = new Set(existingNames.map(normalizeName));
  if (!existing.has(normalizeName(base))) return base;
  let n = 2;
  while (existing.has(normalizeName(`${base} (${n})`))) n++;
  return `${base} (${n})`;
}

export function diffCalendarVsPool(projectCal: WorkCalendar, pool: CompanyPool): ItemDiff {
  const id = projectCal.libraryOrigin?.libraryItemId;
  const source = poolCalendarById(pool, id);
  if (!source) return { status: 'removed' };
  return calendarSyncDiff(projectCal, source, mergeCalendarClocks(projectCal, source));
}

function calendarSyncDiff(projectCal: WorkCalendar, source: WorkCalendar, synced: WorkCalendar | null): ItemDiff {
  const fields = diffFields(projectCal, source, CALENDAR_DIFF_FIELDS, calendarFieldKey);
  if (hasBoundedClockLayout(projectCal) || hasBoundedClockLayout(source)) {
    const project = preservedCalendarClocks(projectCal), library = preservedCalendarClocks(synced ?? source);
    if (!synced || diffKey(project) !== diffKey(library) || !calendarClockLayoutAllowsSync(projectCal)) {
      fields.push({ field: 'ifcTimePeriods', project, library });
    }
  }
  return fields.length === 0 ? { status: 'up-to-date' } : { status: 'changed', fields };
}

export function diffResourceVsPool(projectRes: Resource, pool: CompanyPool): ItemDiff {
  const id = projectRes.libraryOrigin?.libraryItemId;
  const source = id ? pool.resources.find((r) => r.id === id) : undefined;
  if (!source) return { status: 'removed' };
  const fields = diffFields(projectRes, source, RESOURCE_DIFF_FIELDS);
  return fields.length === 0 ? { status: 'up-to-date' } : { status: 'changed', fields };
}

export type OnOpenStatus =
  | 'in-sync'
  | 'behind'
  | 'deviated'
  | 'removed'
  | 'unbound';

function classifyOnOpen(
  diffStatus: ItemDiff['status'],
  syncedHash: string | undefined,
  fileMatchesStamp: (syncedHash: string) => boolean,
): OnOpenStatus {
  if (diffStatus === 'removed') return 'removed';
  if (diffStatus === 'up-to-date') return 'in-sync';
  if (syncedHash === undefined) return 'deviated';
  return fileMatchesStamp(syncedHash) ? 'behind' : 'deviated';
}

export function classifyCalendarOnOpen(projectCal: WorkCalendar, pool: CompanyPool): OnOpenStatus {
  if (!projectCal.libraryOrigin) return 'unbound';
  const source = poolCalendarById(pool, projectCal.libraryOrigin.libraryItemId);
  if (!source) return 'removed';
  const synced = mergeCalendarClocks(projectCal, source);
  if (!synced) return 'deviated';
  return classifyOnOpen(calendarSyncDiff(projectCal, source, synced).status, projectCal.libraryOrigin.syncedHash,
    (stamp) => calendarMatchesStamp(projectCal, source, stamp));
}

export function classifyResourceOnOpen(projectRes: Resource, pool: CompanyPool): OnOpenStatus {
  if (!projectRes.libraryOrigin) return 'unbound';
  return classifyOnOpen(diffResourceVsPool(projectRes, pool).status, projectRes.libraryOrigin.syncedHash,
    (synced) => computeResourceHash(projectRes) === synced);
}

export function isResourceFieldLocked(status: OnOpenStatus | null): boolean {
  return status !== null && status !== 'removed' && status !== 'unbound';
}

function applyDiffFields<T>(target: T, source: T, fields: readonly (keyof T)[]): T {
  const patched: T = structuredClone(target);
  for (const f of fields) {
    patched[f] = structuredClone(source[f]);
  }
  return patched;
}

export function copyCalendarSyncFields(target: WorkCalendar, source: WorkCalendar): WorkCalendar | null {
  const patched = applyDiffFields(target, source, CALENDAR_DIFF_FIELDS);
  if (hasBoundedClockLayout(target) || hasBoundedClockLayout(source)) {
    const synced = mergeCalendarClocks(target, source);
    if (!synced) return null;
    if (synced.ifcTimePeriods === undefined) delete patched.ifcTimePeriods;
    else patched.ifcTimePeriods = structuredClone(synced.ifcTimePeriods);
  }
  return calendarClockLayoutAllowsSync(patched) ? patched : null;
}

export function applyCalendarUpdate(projectCal: WorkCalendar, pool: CompanyPool): WorkCalendar {
  const id = projectCal.libraryOrigin?.libraryItemId;
  const source = poolCalendarById(pool, id);
  if (!source) {
    throw new Error(`applyCalendarUpdate: pool-origineel niet gevonden voor kalender "${projectCal.name}" (id=${projectCal.id}, libraryItemId=${id ?? 'ontbreekt'})`);
  }
  const patched = copyCalendarSyncFields(projectCal, source);
  if (!patched) return projectCal;
  patched.libraryOrigin = makeOrigin(pool, id!, computeCalendarHash(patched));
  return patched;
}

export function applyResourceUpdate(
  projectRes: Resource,
  pool: CompanyPool,
  assignments: readonly Pick<ResourceAssignment, 'resourceId'>[],
): Resource {
  const id = projectRes.libraryOrigin?.libraryItemId;
  const source = id ? pool.resources.find((r) => r.id === id) : undefined;
  if (!source) {
    throw new Error(`applyResourceUpdate: pool-origineel niet gevonden voor resource "${projectRes.name}" (id=${projectRes.id}, libraryItemId=${id ?? 'ontbreekt'})`);
  }
  if (resourceUpdateBlocked(projectRes, pool, assignments)) {
    const kept = structuredClone(projectRes);
    kept.libraryOrigin = makeOrigin(pool, id!, computeResourceHash(source));
    return kept;
  }
  const patched = applyDiffFields(projectRes, source, RESOURCE_DIFF_FIELDS);
  if (isCostResource(patched)) clearCostResourceFields(patched);
  patched.libraryOrigin = makeOrigin(pool, id!, computeResourceHash(source));
  return patched;
}

export function resourceUpdateBlocked(
  projectRes: Resource,
  pool: CompanyPool,
  assignments: readonly Pick<ResourceAssignment, 'resourceId'>[],
): boolean {
  const id = projectRes.libraryOrigin?.libraryItemId;
  const source = id ? pool.resources.find((r) => r.id === id) : undefined;
  if (!source || source.type === projectRes.type) return false;
  if (source.type !== 'COST' && projectRes.type !== 'COST') return false;
  return assignments.some((a) => a.resourceId === projectRes.id);
}
