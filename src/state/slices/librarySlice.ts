import type { Resource } from '@/types/resource';
import { syncCompanyStyle } from '../projectCompanyBinding';
import { parseHouseStyle, type HouseStyle } from '@/utils/houseStyle';
import { errorText } from '@/utils/errors';
import { castDraft, current } from 'immer';
import i18next from 'i18next';
import type { AppSlice, AppSliceFactory, NotifyInput } from './types';
import type { Company, CompanyPool, CompanyLibrary } from '@/types/library';
import { calendarClockLayoutAllowsSync, copyCalendarSyncFields, createNameMatcher } from '@/services/library/libraryOps';
import { createDefaultLibrary, createEmptyPool, DEFAULT_COMPANY_ID } from '@/types/library';
import { isRecord } from '@/utils/guards';
import { recordById } from '@/utils/collections';
import { generateId } from '@/utils/id';
import { clearCostResourceFields, isCostResource } from '@/types/resource';
import { sameValue } from '@/utils/sameValue';
import { nextFreePaletteColor } from '@/engine/renderer/resourcePalette';
import { keepUnreadableLibraryCopy, loadLibrary, saveLibrary, stripLibraryOrigins, bumpPool, makeOrigin, copyCalendarToProject, copyResourceToProject, diffCalendarVsPool, diffResourceVsPool, applyCalendarUpdate, applyResourceUpdate, resourceUpdateBlocked, writePoolIFC, writePoolIFCX, isPoolNewer, computeCalendarHash, computeResourceHash, classifyCalendarOnOpen, classifyResourceOnOpen, matchByName, normalizePoolShape, resolveUniqueCompanyName, isReservedCompanyId, isSafeFileCompanyId, buildDemoLibrarySeed, migrateDemoLibrarySeed, DEMO_COMPANY_ID, DEMO_LIBRARY_SEED_VERSION, RESOURCE_DIFF_FIELDS as RESOURCE_DIFF_FIELDS_LOCAL } from '@/services/library';
import { markScheduleStale } from '../transaction';
import { refreshProjectCalendarCache, resetProjectCalendarCache, syncProjectCalendar } from '../syncProjectCalendar';
import { appLog } from '@/services/debug/appLog';
import { runInScratchDocument } from '../runtime/scratchDocument';
import { restoreTimephasedLossNoticeClaims, snapshotTimephasedLossNoticeClaims } from '../timephasedLossNotice';
import {
  planDistributionWrites,
  type DistributionApplyRecord,
  type DistributionApplyResult,
  type DistributionUndoReport,
} from '@/services/library/applyDistribution';
import type { DistributionProposal } from '@/services/library/distribute';
import {
  invalidateDocumentRedo,
  recordSessionHistoryDeltas,
  selectUndoHistoryEvent,
  setSessionHistoryEventState,
  type SessionHistoryEvent,
} from '../sessionHistory';
import { snapshotOfPayload, type Snapshot } from '../snapshot';
import {
  assignDocumentRecordedDates, capturePayload, clearBoundCompanyInDocuments, hydratePayload, mergeDocumentPayload,
  renameBoundCompanyInDocuments, replaceDocumentPayload, replaceDocumentResources, type DocumentPayload,
} from '../documentContract';
import { materializeLibraryBoundary, recountShiftedAfterLibraryRefresh } from '../documentActivation';
import { markDocumentEdited } from '@/state/documentEdited';
import {
  appendCalendar, appendResource, assignCalendarLibraryOriginAt, assignRecordedDates, assignResourceLibraryOriginAt, replaceCalendarAt, replaceResourceAt, replaceResources,
} from '../collectionFields';
import { bindProjectCompany, clearProjectCompany, renameBoundProjectCompany } from '../projectCompanyBinding';
import { applyActivationResults } from '../documentActivation';
import { applyDerivedResults } from '../viewRows';
import {
  mergeDocumentPendingWorkRuleSettle, notifyCalendarLibrarySettle, NO_CALENDAR_LIBRARY_SETTLE,
  replaceCalendarsAtFromLibrary, replaceCalendarsFromLibrary,
} from '../calendarTasks';

const DISTRIBUTION_HISTORY_LABEL = 'Verdeling toepassen';

function latestDocumentDataEventSince(
  events: readonly SessionHistoryEvent[],
  documentId: string,
  minSequence: number,
): { id: string; sequence: number } | null {
  let selected: SessionHistoryEvent | null = null;
  for (const event of events) {
    if (event.state !== 'applied' || event.sequence < minSequence) continue;
    if (!event.deltas.some((d) => d.kind === 'document-data' && d.documentId === documentId)) continue;
    if (selected === null || event.sequence > selected.sequence) selected = event;
  }
  return selected === null ? null : { id: selected.id, sequence: selected.sequence };
}

function distributionUndoTarget(
  events: readonly SessionHistoryEvent[],
  documentId: string,
  eventId: string,
): SessionHistoryEvent | null {
  const event = events.find((e) => e.id === eventId);
  if (!event || event.state !== 'applied') return null;
  return selectUndoHistoryEvent(events, documentId)?.id === eventId ? event : null;
}

export interface RecognitionCandidate {
  kind: 'resource' | 'calendar';
  projectId: string;
  projectName: string;
  suggestedPoolId: string | null;
  suggestedPoolName: string | null;
}
interface RecognitionLink {
  kind: 'resource' | 'calendar';
  projectId: string;
  poolId: string;
}

export interface LibrarySlice {
  companies: Company[];
  defaultCompanyId: string;
  pools: Record<string, CompanyPool>;
  libraryLoaded: boolean;
  libraryLoadError: string | null;

  initLibrary: () => Promise<void>;
  updateCompanyStyle: (id:string,style:HouseStyle)=>void;
  addCompany: (name: string) => string;
  seedDemoLibrary: () => string;
  renameCompany: (id: string, name: string) => void;
  removeCompany: (id: string) => void;
  countDocumentsLinkedTo: (companyId: string) => number;
  setDefaultCompany: (id: string) => void;
  promoteCalendarToPool: (companyId: string, calendar: import('@/types/calendar').WorkCalendar, name?: string) => string | null;
  promoteResourceToPool: (companyId: string, resource: import('@/types/resource').Resource, opts?: { dedupByName?: boolean }) => string | null;
  updatePoolCalendar: (companyId: string, calendarId: string, updates: Partial<import('@/types/calendar').WorkCalendar>) => void;
  updatePoolResources: (companyId: string, changes: ReadonlyMap<string, Partial<Resource>>) => void;
  updatePoolResource: (companyId: string, resourceId: string, updates: Partial<import('@/types/resource').Resource>) => void;
  removePoolCalendar: (companyId: string, calendarId: string) => void;
  removePoolResource: (companyId: string, resourceId: string) => void;
  addPoolResource: (companyId: string, resource: Omit<import('@/types/resource').Resource, 'id'>) => string | null;
  addPoolCalendar: (companyId: string, calendar: Omit<import('@/types/calendar').WorkCalendar, 'id'>) => string | null;

  bindProjectToCompany: (companyId: string) => void;
  computeRecognition: () => RecognitionCandidate[];
  linkRecognizedItems: (links: RecognitionLink[]) => void;
  unbindProject: () => void;
  addLibraryCalendarToProject: (companyId: string, poolCalendarId: string) => { added: boolean; calendarId: string | null };
  addLibraryResourceToProject: (companyId: string, poolResourceId: string) => { added: boolean; resourceId: string | null };

  diffProjectCalendar: (calendarId: string) => import('@/services/library').ItemDiff | null;
  diffProjectResource: (resourceId: string) => import('@/services/library').ItemDiff | null;
  updateProjectCalendarFromLibrary: (calendarId: string) => void;
  updateProjectResourceFromLibrary: (resourceId: string) => void;

  exportPoolIFC: (companyId: string) => string | null;
  exportPoolIFCX: (companyId: string) => string | null;
  replacePool: (companyId: string, pool: import('@/types/library').CompanyPool) => void;
  importPoolAsNewCompany: (pool: import('@/types/library').CompanyPool) => string;
  isLocalPoolNewer: (companyId: string, imported: import('@/types/library').CompanyPool) => boolean;

  refreshBehindItems: (companyId: string) => number;

  refreshAllDocumentsFromPool: (companyId: string) => number;


  onOpenStatusForResource: (resourceId: string) => import('@/services/library').OnOpenStatus | null;
  onOpenStatusForCalendar: (calendarId: string) => import('@/services/library').OnOpenStatus | null;

  resolveDeviation: (ref: { kind: 'resource' | 'calendar'; projectId: string }, choice: 'company' | 'file') => void;

  unlinkResourceFromLibrary: (resourceId: string) => void;

  applyDistribution: (
    proposal: DistributionProposal,
    scopeTaskIdsByDoc: Record<string, string[]>,
  ) => DistributionApplyResult;

  undoDistribution: (record: DistributionApplyRecord) => DistributionUndoReport;
}

function libraryLabel(companyId: string, pool: unknown): string {
  return isRecord(pool) && typeof pool.companyName === 'string' && pool.companyName.trim() ? pool.companyName : companyId;
}

function holdsItems(pool: Record<string, unknown>): boolean {
  return [pool.calendars, pool.resources].some((list) => Array.isArray(list) ? list.length > 0 : list !== undefined && list !== null);
}

function entryDetailsLabel(name: string): string {
  return i18next.t('companyLibrary.entryDetails', { ns: 'common', name });
}

function readableCompanies(stored: unknown, pools: ReadonlyMap<string, unknown>, unreadable: string[]): Company[] {
  const companies: Company[] = [];
  const entries: unknown[] = Array.isArray(stored) ? stored : stored === undefined || stored === null ? [] : [stored];
  entries.forEach((entry, index) => {
    const company = isRecord(entry) ? entry : {};
    const { id } = company;
    const name = typeof company.name === 'string' && company.name.trim() ? company.name : undefined;
    const known = typeof id === 'string' && id !== '' && !companies.some((c) => c.id === id);
    const readableStyle = company.style === undefined || company.style === null || isRecord(company.style);
    if (!known || !readableStyle) unreadable.push(entryDetailsLabel(name ?? `#${index + 1}`));
    if (known) companies.push({ ...company, id, name: name ?? libraryLabel(id, pools.get(id)) });
  });
  const listIsDamaged = companies.length < entries.length;
  for (const [id, pool] of pools) {
    if (!isRecord(pool) || companies.some((c) => c.id === id) || !(listIsDamaged || holdsItems(pool))) continue;
    const name = libraryLabel(id, pool);
    unreadable.push(entryDetailsLabel(name));
    companies.push({ id, name });
  }
  return companies.length > 0 ? companies : createDefaultLibrary().companies;
}

export function normalizeLoadedLibrary(
  stored: { companies?: unknown; defaultCompanyId?: unknown; pools?: unknown }, unreadable: string[] = [],
): CompanyLibrary {
  const rawPools = new Map(Object.entries(isRecord(stored.pools) ? stored.pools : {}));
  const companies = readableCompanies(stored.companies, rawPools, unreadable);
  if (stored.pools !== null && stored.pools !== undefined && !isRecord(stored.pools)) unreadable.push(...companies.map((c) => c.name));
  const pools: [string, CompanyPool][] = [];
  for (const [cid, raw] of rawPools) {
    const company = companies.find((c) => c.id === cid);
    if (company && isRecord(raw)) pools.push([cid, normalizePoolShape(cid, raw, companies, unreadable)]);
    else if (raw !== null && !isRecord(raw)) unreadable.push(company?.name ?? cid);
  }
  const defaultCompanyId = companies.find((c) => c.id === stored.defaultCompanyId)?.id ?? companies[0].id;
  return { companies, defaultCompanyId, pools: recordById(pools) };
}

type LibraryPersistenceState = {
  companies: Company[];
  defaultCompanyId: string;
  pools: Record<string, CompanyPool>;
  libraryLoaded: boolean;
  libraryLoadError?: string | null;
  notify: (notification: NotifyInput) => void;
};

function notifyLibraryLoadFailed(notify: (notification: NotifyInput) => void, detail: string): void {
  notify({ severity: 'error', messageKey: 'notifications.libraryLoadFailed', detail, dedupeKey: 'library-load', sticky: true });
}

export async function persistLibrary(
  get: () => LibraryPersistenceState,
  save: (library: CompanyLibrary) => Promise<void> = saveLibrary,
): Promise<void> {
  const s = get();
  if (s.libraryLoadError) notifyLibraryLoadFailed(s.notify, s.libraryLoadError);
  if (!s.libraryLoaded) return;
  const lib: CompanyLibrary = { companies: s.companies, defaultCompanyId: s.defaultCompanyId, pools: s.pools };
  try {
    await save(lib);
  } catch (err) {
    appLog.emit('error', 'library', 'saveLibrary faalde', err);
    s.notify({
      severity: 'error',
      messageKey: 'notifications.librarySaveFailed',
      detail: errorText(err),
      dedupeKey: 'library-save',
    });
  }
}

function notifyCostTypeChangeRefused(notify: (n: NotifyInput) => void): void {
  notify({ severity: 'info', messageKey: 'notifications.costTypeChangeRefused', dedupeKey: 'cost-type-change-refused' });
}

function persist(get: () => LibraryPersistenceState): void {
  void persistLibrary(get);
}

type LibrarySliceSet = Parameters<AppSlice<LibrarySlice>>[0];
type LibrarySliceGet = Parameters<AppSlice<LibrarySlice>>[1];

function recountRecordedShift(set: LibrarySliceSet, get: LibrarySliceGet, documentIds: readonly string[]): void {
  const st = get();
  const updates: Array<[string, ReturnType<typeof recountShiftedAfterLibraryRefresh>]> = [];
  for (const id of documentIds) {
    if (id === st.activeDocumentId) {
      if (st.recordedDates) updates.push([id, recountShiftedAfterLibraryRefresh(st)]);
      continue;
    }
    const payload = st.documents.find((d) => d.id === id)?.payload;
    if (payload?.recordedDates) updates.push([id, recountShiftedAfterLibraryRefresh(payload)]);
  }
  if (updates.length === 0) return;
  set((s) => {
    for (const [id, recorded] of updates) {
      if (id === s.activeDocumentId) {
        assignRecordedDates(s, recorded);
        continue;
      }
      assignDocumentRecordedDates(s, id, recorded);
    }
  });
}

export const createLibrarySlice: AppSliceFactory<LibrarySlice> = (runtime) => (set, get) => ({
  companies: createDefaultLibrary().companies,
  defaultCompanyId: DEFAULT_COMPANY_ID,
  pools: createDefaultLibrary().pools,
  libraryLoaded: false,
  libraryLoadError: null,

  initLibrary: async () => {
    const unreadable: string[] = [];
    let lib: CompanyLibrary;
    let setAside: NotifyInput | null = null;
    try {
      const stored = await loadLibrary();
      lib = stored === null ? createDefaultLibrary() : normalizeLoadedLibrary(isRecord(stored) ? stored : {}, unreadable);
      const whole = stored !== null && !isRecord(stored);
      if (whole || unreadable.length > 0) {
        const copy = await keepUnreadableLibraryCopy();
        setAside = {
          severity: 'error', sticky: true,
          ...(whole
            ? { messageKey: 'notifications.libraryUnreadable' }
            : { messageKey: 'notifications.libraryItemsUnreadable', params: { items: [...new Set(unreadable)].join('; ') } }),
          ...(copy ? { detail: copy } : {}),
        };
      }
    } catch (err) {
      appLog.emit('error', 'library', 'loadLibrary faalde', err);
      const reason = errorText(err) || String(err);
      set((s) => { s.libraryLoadError = reason; });
      notifyLibraryLoadFailed(get().notify, reason);
      return;
    }
    set((s) => {
      s.companies = lib.companies.map(company => company.style
        ? { ...company, style: parseHouseStyle(company.style) }
        : company);
      s.defaultCompanyId = lib.defaultCompanyId;
      s.pools = lib.pools;
      for (const c of s.companies) {
        if (!s.pools[c.id]) s.pools[c.id] = createEmptyPool(c);
      }
      s.libraryLoaded = true;
      s.libraryLoadError = null;
    });
    if (setAside) {
      get().notify(setAside);
      await persistLibrary(get);
    }
  },

  addCompany: (name) => {
    const id = generateId('company');
    const company: Company = {
      id,
      name: name.trim() || (i18next.isInitialized
        ? i18next.t('companyLibrary.newCompany', { ns: 'common' })
        : 'Nieuwe resourcebibliotheek'),
    };
    set((s) => {
      s.companies.push(company);
      s.pools[id] = createEmptyPool(company);
    });
    persist(get);
    return id;
  },

  seedDemoLibrary: () => {
    if (get().companies.some((c) => c.id === DEMO_COMPANY_ID)) {
      const existing = get().pools[DEMO_COMPANY_ID];
      if (existing && (existing.seedVersion ?? 0) < DEMO_LIBRARY_SEED_VERSION) {
        const { pool: migrated, changed } = migrateDemoLibrarySeed(existing);
        set((s) => { s.pools[DEMO_COMPANY_ID] = changed ? bumpPool(migrated) : migrated; });
        persist(get);
      }
      return DEMO_COMPANY_ID;
    }
    set((s) => {
      const { company, pool } = buildDemoLibrarySeed();
      s.companies.push(company);
      s.pools[company.id] = pool;
    });
    persist(get);
    return DEMO_COMPANY_ID;
  },

  updateCompanyStyle:(id,style)=>{
    set(s=>{
      const c=s.companies.find(c=>c.id===id);
      if(!c)return;
      const previous = { ...c };
      c.style = {contact: style.contact, logo: style.logo};
      syncCompanyStyle(s, c, previous);
      for (const doc of s.documents) if (doc.payload) syncCompanyStyle(doc.payload, c, previous);
    });
    persist(get);
  },

  renameCompany: (id, name) => {
    set((s) => {
      const c = s.companies.find(c => c.id === id);
      if (!c) return;
      const previous = { ...c };
      c.name = name.trim() || c.name;
      if (s.pools[id]) s.pools[id].companyName = c.name;
      renameBoundProjectCompany(s, id, c.name);
      renameBoundCompanyInDocuments(s, id, c.name);
      syncCompanyStyle(s, c, previous);
      for (const doc of s.documents) if (doc.payload) syncCompanyStyle(doc.payload, c, previous);
    });
    persist(get);
  },

  removeCompany: (id) => {
    const wasActiveCompany = get().companies.length > 1 && get().project.companyId === id;
    set((s) => {
      if (s.companies.length <= 1) return;
      s.companies = s.companies.filter(c => c.id !== id);
      delete s.pools[id];
      if (s.defaultCompanyId === id) s.defaultCompanyId = s.companies[0].id;
      if (s.project.companyId === id) {
        clearProjectCompany(s);
        stripLibraryOrigins(s, id);
        refreshProjectCalendarCache(s);
      }
      clearBoundCompanyInDocuments(s, id);
    });
    persist(get);
    if (wasActiveCompany) {
      get().setUI({ showLibraryLinkDialog: false, libraryRefreshNotice: null });
    }
  },

  countDocumentsLinkedTo: (companyId) => {
    const s = get();
    let n = s.project.companyId === companyId ? 1 : 0;
    for (const d of s.documents) if (d.payload && d.payload.project.companyId === companyId) n++;
    return n;
  },

  setDefaultCompany: (id) => {
    set((s) => {
      if (s.companies.some(c => c.id === id)) s.defaultCompanyId = id;
    });
    persist(get);
  },

  promoteCalendarToPool: (companyId, calendar, name) => {
    if (!calendarClockLayoutAllowsSync(calendar)) {
      get().notify({ severity: 'error', messageKey: 'notifications.librarySaveFailed', detail: calendar.name });
      return null;
    }
    let newId: string | null = null;
    runtime.mutate(set, (s) => {
      const pool = s.pools[companyId];
      if (!pool) return false;
      const idx = s.calendars.findIndex((c) => c.id === calendar.id);
      if (name !== undefined && (idx < 0 || !name.trim() || s.project.companyId !== companyId)) return false;
      const id = generateId('cal');
      const { libraryOrigin: _drop, ...rest } = calendar;
      pool.calendars.push({ ...structuredClone(rest), name: name ?? calendar.name, id });
      const bumped = bumpPool(pool);
      s.pools[companyId] = bumped;
      newId = id;
      if (idx < 0) return false;
      const poolCal = bumped.calendars.find((c) => c.id === id)!;
      const origin = makeOrigin(bumped, id, computeCalendarHash(poolCal));
      if (name === undefined) assignCalendarLibraryOriginAt(s, idx, origin);
      else replaceCalendarAt(s, idx, { ...current(s.calendars[idx]), name, libraryOrigin: origin });
      syncProjectCalendar(s);
    });
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
    return newId;
  },

  promoteResourceToPool: (companyId, resource, opts) => {
    let newId: string | null = null;
    const existingPool = opts?.dedupByName ? get().pools[companyId] : undefined;
    const existingMatch = existingPool ? matchByName(resource.name, existingPool.resources) : null;
    if (existingMatch) {
      let linked = false;
      runtime.mutate(set, (s) => {
        const idx = s.resources.findIndex((r) => r.id === resource.id);
        const pool = s.pools[companyId];
        const origin = idx < 0 ? undefined : s.resources[idx].libraryOrigin;
        if (idx < 0 || (origin && origin.companyId === companyId && pool.resources.some((r) => r.id === origin.libraryItemId))) return false;
        assignResourceLibraryOriginAt(s, idx, makeOrigin(pool, existingMatch.id, computeResourceHash(existingMatch)));
        linked = true;
      });
      if (linked) get().recomputeViewRows();
      return linked ? existingMatch.id : null;
    }
    runtime.mutate(set, (s) => {
      const pool = s.pools[companyId];
      if (!pool) return false;
      const id = generateId('res');
      const { libraryOrigin: _drop, parentId: _p, ...rest } = resource;
      pool.resources.push({ ...structuredClone(rest), id, calendarId: undefined });
      const bumped = bumpPool(pool);
      s.pools[companyId] = bumped;
      const idx = s.resources.findIndex((r) => r.id === resource.id);
      newId = id;
      if (idx < 0) return false;
      const poolRes = bumped.resources.find((r) => r.id === id)!;
      assignResourceLibraryOriginAt(s, idx, makeOrigin(bumped, id, computeResourceHash(poolRes)));
    });
    persist(get);
    get().recomputeViewRows();
    get().refreshAllDocumentsFromPool(companyId);
    return newId;
  },

  updatePoolCalendar: (companyId, calendarId, updates) => {
    let changed = false;
    let refusedClockLayout: string | undefined;
    set((s) => {
      const pool = s.pools[companyId];
      const idx = pool?.calendars.findIndex(c => c.id === calendarId) ?? -1;
      if (!pool || idx < 0) return;
      const currentCal = current(pool.calendars[idx]);
      if (Object.entries(updates).every(([k, v]) => sameValue(currentCal[k as keyof typeof currentCal], v))) return;
      const candidate = { ...currentCal, ...updates };
      if (!calendarClockLayoutAllowsSync(candidate)) { refusedClockLayout = candidate.name; return; }
      pool.calendars[idx] = candidate;
      s.pools[companyId] = bumpPool(pool);
      changed = true;
    });
    if (refusedClockLayout !== undefined) get().notify({ severity: 'error', messageKey: 'notifications.librarySaveFailed', detail: refusedClockLayout });
    if (!changed) return;
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
  },

  updatePoolResource: (companyId, resourceId, updates) => {
    get().updatePoolResources(companyId, new Map([[resourceId, updates]]));
  },

  updatePoolResources: (companyId, changes) => {
    const pool = get().pools[companyId];
    if (!pool || !changes.size) return;
    const indexes = new Map(pool.resources.map((resource, index) => [resource.id, index]));
    if ([...changes.keys()].some(id => !indexes.has(id))) return;
    set((s) => {
      const draft = s.pools[companyId];
      for (const [id, patch] of changes) {
        const resource = draft.resources[indexes.get(id)!];
        Object.assign(resource, patch);
        if (isCostResource(resource)) clearCostResourceFields(resource);
      }
      s.pools[companyId] = bumpPool(draft);
    });
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
  },

  removePoolCalendar: (companyId, calendarId) => {
    set((s) => {
      const pool = s.pools[companyId];
      if (!pool) return;
      pool.calendars = pool.calendars.filter(c => c.id !== calendarId);
      s.pools[companyId] = bumpPool(pool);
    });
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
  },

  removePoolResource: (companyId, resourceId) => {
    set((s) => {
      const pool = s.pools[companyId];
      if (!pool) return;
      pool.resources = pool.resources.filter(r => r.id !== resourceId);
      for (const r of pool.resources) {
        if (r.parentId === resourceId) r.parentId = undefined;
      }
      s.pools[companyId] = bumpPool(pool);
    });
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
  },

  addPoolResource: (companyId, resource) => {
    let newId: string | null = null;
    set((s) => {
      const pool = s.pools[companyId];
      if (!pool) return;
      const id = generateId('res');
      const { libraryOrigin: _o, parentId: _p, calendarId: _c, ...rest } = resource as import('@/types/resource').Resource;
      const color = rest.color ?? nextFreePaletteColor(pool.resources);
      pool.resources.push({ ...structuredClone(rest), id, color });
      s.pools[companyId] = bumpPool(pool);
      newId = id;
    });
    persist(get);
    return newId;
  },
  addPoolCalendar: (companyId, calendar) => {
    let newId: string | null = null;
    set((s) => {
      const pool = s.pools[companyId];
      if (!pool) return;
      const id = generateId('cal');
      const { libraryOrigin: _o, ...rest } = calendar as import('@/types/calendar').WorkCalendar;
      pool.calendars.push({ ...structuredClone(rest), id });
      s.pools[companyId] = bumpPool(pool);
      newId = id;
    });
    persist(get);
    return newId;
  },

  bindProjectToCompany: (companyId) => {
    const previous = get().project.companyId;
    const isRebind = !!previous && previous !== companyId;
    runtime.mutate(set, (s) => {
      const company = s.companies.find(c => c.id === companyId);
      if (!company) return false;
      bindProjectCompany(s, company);
      if (isRebind) {
        stripLibraryOrigins(s, previous);
        refreshProjectCalendarCache(s);
      }
    }, { begin: isRebind });
  },

  addLibraryCalendarToProject: (companyId, poolCalendarId) => {
    if (get().project.companyId !== companyId) {
      appLog.emit('warn', 'library', `materialisatie genegeerd: actief project niet aan bedrijf ${companyId} gekoppeld (project=${get().project.companyId ?? 'geen'})`);
      return { added: false, calendarId: null };
    }
    let result: { added: boolean; calendarId: string | null } = { added: false, calendarId: null };
    runtime.mutate(set, (s) => {
      const draftPool = s.pools[companyId];
      if (!draftPool) return false;
      const pool = current(draftPool);
      const copy = copyCalendarToProject(pool, poolCalendarId, s.calendars, generateId);
      if (!copy) return false;
      if (copy.reused) {
        result = { added: false, calendarId: copy.calendar.id };
        return false;
      }
      appendCalendar(s, copy.calendar);
      markDocumentEdited(s);
      result = { added: true, calendarId: copy.calendar.id };
    });
    get().recomputeResourceLoad();
    return result;
  },

  addLibraryResourceToProject: (companyId, poolResourceId) => {
    if (get().project.companyId !== companyId) {
      appLog.emit('warn', 'library', `materialisatie genegeerd: actief project niet aan bedrijf ${companyId} gekoppeld (project=${get().project.companyId ?? 'geen'})`);
      return { added: false, resourceId: null };
    }
    let result: { added: boolean; resourceId: string | null } = { added: false, resourceId: null };
    runtime.mutate(set, (s) => {
      const draftPool = s.pools[companyId];
      if (!draftPool) return false;
      const pool = current(draftPool);
      const copy = copyResourceToProject(pool, poolResourceId, s.resources, s.calendars, generateId);
      if (!copy) return false;
      if (copy.reused) {
        result = { added: false, resourceId: copy.resource.id };
        return false;
      }
      if (copy.travelingCalendar && !copy.travelingCalendar.reused) {
        appendCalendar(s, copy.travelingCalendar.calendar);
      }
      appendResource(s, copy.resource);
      result = { added: true, resourceId: copy.resource.id };
    });
    get().recomputeResourceLoad();
    get().recomputeViewRows();
    return result;
  },

  diffProjectCalendar: (calendarId) => {
    const s = get();
    const cal = s.calendars.find(c => c.id === calendarId);
    const companyId = cal?.libraryOrigin?.companyId;
    const pool = companyId ? s.pools[companyId] : undefined;
    if (!cal || !cal.libraryOrigin || !pool) return null;
    return diffCalendarVsPool(cal, pool);
  },

  diffProjectResource: (resourceId) => {
    const s = get();
    const res = s.resources.find(r => r.id === resourceId);
    const companyId = res?.libraryOrigin?.companyId;
    const pool = companyId ? s.pools[companyId] : undefined;
    if (!res || !res.libraryOrigin || !pool) return null;
    return diffResourceVsPool(res, pool);
  },

  updateProjectCalendarFromLibrary: (calendarId) => {
    let settled = NO_CALENDAR_LIBRARY_SETTLE;
    let refusedClockLayout: string | undefined;
    runtime.mutate(set, (s) => {
      const idx = s.calendars.findIndex(c => c.id === calendarId);
      const cal = idx >= 0 ? s.calendars[idx] : undefined;
      const companyId = cal?.libraryOrigin?.companyId;
      const draftPool = companyId ? s.pools[companyId] : undefined;
      if (!cal || !cal.libraryOrigin || !draftPool) return false;
      const pool = current(draftPool);
      const snapCal = current(cal);
      if (diffCalendarVsPool(snapCal, pool).status !== 'changed') return false;
      const updated = applyCalendarUpdate(snapCal, pool);
      if (updated === snapCal) { refusedClockLayout = snapCal.name; return false; }
      settled = replaceCalendarsAtFromLibrary(s, [[idx, updated]], { syncCache: true });
    }, { stale: true });
    if (refusedClockLayout !== undefined) get().notify({ severity: 'error', messageKey: 'notifications.saveFailed', detail: refusedClockLayout });
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, settled);
    get().recomputeResourceLoad();
  },

  updateProjectResourceFromLibrary: (resourceId) => {
    let refusedCostTypeChange = false;
    runtime.mutate(set, (s) => {
      const idx = s.resources.findIndex(r => r.id === resourceId);
      const res = idx >= 0 ? s.resources[idx] : undefined;
      const companyId = res?.libraryOrigin?.companyId;
      const draftPool = companyId ? s.pools[companyId] : undefined;
      if (!res || !res.libraryOrigin || !draftPool) return false;
      const pool = current(draftPool);
      const snapRes = current(res);
      if (diffResourceVsPool(snapRes, pool).status !== 'changed') return false;
      if (resourceUpdateBlocked(snapRes, pool, s.assignments)) { refusedCostTypeChange = true; return false; }
      replaceResourceAt(s, idx, applyResourceUpdate(snapRes, pool, s.assignments));
    });
    if (refusedCostTypeChange) notifyCostTypeChangeRefused(get().notify);
    get().recomputeResourceLoad();
    get().recomputeViewRows();
  },

  exportPoolIFC: (companyId) => {
    const pool = get().pools[companyId];
    const style = get().companies.find(c => c.id === companyId)?.style;
    return pool ? writePoolIFC(pool, style) : null;
  },

  exportPoolIFCX: (companyId) => {
    const pool = get().pools[companyId];
    const style = get().companies.find(c => c.id === companyId)?.style;
    return pool ? writePoolIFCX(pool, style) : null;
  },

  replacePool: (companyId, pool) => {
    const state = get();
    const company = state.companies.find(c => c.id === companyId);
    if (!company) return;
    const normalized = {
      ...normalizePoolShape(companyId, pool, state.companies),
      companyName: company.name,
    };
    const pools = recordById([...Object.entries(state.pools), [companyId, normalized]]);
    const activation = materializeLibraryBoundary({
      payload: capturePayload(state),
      companies: state.companies,
      pools,
      mode: 'open-boundary',
    });
    set((s) => {
      s.pools[companyId] = normalized;
      hydratePayload(s, activation.payload);
      applyActivationResults(s, activation);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, s.activeDocumentId);
    });
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, activation.workRuleSettle);
    persist(get);
  },

  importPoolAsNewCompany: (pool) => {
    const state = get();
    const name = resolveUniqueCompanyName(pool.companyName ?? '', state.companies.map((c) => c.name));
    const fileId = pool.companyId;
    const canKeepFileId = !!fileId
      && isSafeFileCompanyId(fileId)
      && !isReservedCompanyId(fileId)
      && !state.companies.some((c) => c.id === fileId);
    const id = canKeepFileId ? fileId : generateId('company');
    const company: Company = { id, name };
    const companies = [...state.companies, company];
    const normalized = { ...normalizePoolShape(id, pool, companies), companyName: name };
    const pools = recordById([...Object.entries(state.pools), [id, normalized]]);
    const activation = materializeLibraryBoundary({
      payload: capturePayload(state),
      companies,
      pools,
      mode: 'open-boundary',
    });
    set((s) => {
      s.companies.push(company);
      s.pools[id] = normalized;
      hydratePayload(s, activation.payload);
      applyActivationResults(s, activation);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, s.activeDocumentId);
    });
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, activation.workRuleSettle);
    persist(get);
    return id;
  },

  isLocalPoolNewer: (companyId, imported) => {
    return isPoolNewer(get().pools[companyId], imported);
  },

  refreshBehindItems: (companyId) => {
    const state = get();
    if (state.project.companyId !== companyId) return 0;
    const activation = materializeLibraryBoundary({
      payload: capturePayload(state),
      companies: state.companies,
      pools: state.pools,
      mode: 'silent-switch',
    });
    const changed = activation.signals.refreshed;
    if (changed === 0) return 0;
    set((s) => {
      hydratePayload(s, activation.payload);
      applyDerivedResults(s, activation);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, s.activeDocumentId);
    });
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, activation.workRuleSettle);
    return changed;
  },

  refreshAllDocumentsFromPool: (companyId) => {
    let changed = 0;
    let activeSettle = NO_CALENDAR_LIBRARY_SETTLE;
    const calendarRefreshed: string[] = [];
    set((s) => {
      if (!s.companies.some((c) => c.id === companyId)) return;
      const draftPool = s.pools[companyId];
      if (!draftPool) return;
      const pool = current(draftPool);

      const refreshCalendars = (
        cals: import('@/types/calendar').WorkCalendar[],
      ): { items: import('@/types/calendar').WorkCalendar[]; calChanged: number } => {
        let calChanged = 0;
        const items = cals.map((cal) => {
          if (cal.libraryOrigin?.companyId !== companyId) return cal;
          if (classifyCalendarOnOpen(cal, pool) !== 'behind') return cal;
          const updated = applyCalendarUpdate(cal, pool);
          if (updated === cal) return cal;
          calChanged++;
          return updated;
        });
        return { items, calChanged };
      };
      const refreshResources = (
        ress: import('@/types/resource').Resource[],
        assignments: readonly import('@/types/resource').ResourceAssignment[],
      ): { items: import('@/types/resource').Resource[]; resChanged: number } => {
        let resChanged = 0;
        const items = ress.map((res) => {
          if (res.libraryOrigin?.companyId !== companyId) return res;
          if (classifyResourceOnOpen(res, pool) !== 'behind') return res;
          resChanged++;
          return applyResourceUpdate(res, pool, assignments);
        });
        return { items, resChanged };
      };

      if (s.project.companyId === companyId) {
        const cals = refreshCalendars(s.calendars.map((c) => current(c)));
        const ress = refreshResources(s.resources.map((r) => current(r)), s.assignments);
        const docChanged = cals.calChanged + ress.resChanged;
        invalidateDocumentRedo(s, s.activeDocumentId);
        if (docChanged > 0) {
          markDocumentEdited(s);
          if (ress.resChanged > 0) replaceResources(s, ress.items);
          if (cals.calChanged > 0) {
            activeSettle = replaceCalendarsFromLibrary(s, cals.items);
          }
          refreshProjectCalendarCache(s);
          if (cals.calChanged > 0) {
            markScheduleStale(s);
            calendarRefreshed.push(s.activeDocumentId);
          }
          changed += docChanged;
        }
      }

      for (const doc of s.documents) {
        if (!doc.payload) continue;
        const payload = doc.payload;
        if (payload.project.companyId !== companyId) continue;
        const cals = refreshCalendars(payload.calendars.map((c) => current(c)));
        const ress = refreshResources(payload.resources.map((r) => current(r)), payload.assignments);
        const docChanged = cals.calChanged + ress.resChanged;
        invalidateDocumentRedo(s, doc.id);
        if (docChanged > 0) {
          markDocumentEdited(payload);
          if (ress.resChanged > 0) replaceDocumentResources(s, doc.id, ress.items);
          if (cals.calChanged > 0) {
            const settled = replaceCalendarsFromLibrary(payload, cals.items);
            if (settled.changed + settled.lost > 0) {
              mergeDocumentPendingWorkRuleSettle(s, doc.id, settled);
            }
            markScheduleStale(payload);
            calendarRefreshed.push(doc.id);
          }
          changed += docChanged;
        }
      }
    });
    recountRecordedShift(set, get, calendarRefreshed);
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, activeSettle);
    if (changed > 0) {
      get().recomputeResourceLoad();
      get().recomputeViewRows();
    }
    return changed;
  },

  onOpenStatusForResource: (resourceId) => {
    const s = get();
    const res = s.resources.find((r) => r.id === resourceId);
    const companyId = res?.libraryOrigin?.companyId;
    if (!res || !companyId || companyId !== s.project.companyId || !s.companies.some((c) => c.id === companyId)) return null;
    const pool = s.pools[companyId];
    return pool ? classifyResourceOnOpen(res, pool) : null;
  },
  onOpenStatusForCalendar: (calendarId) => {
    const s = get();
    const cal = s.calendars.find((c) => c.id === calendarId);
    const companyId = cal?.libraryOrigin?.companyId;
    if (!cal || !companyId || companyId !== s.project.companyId || !s.companies.some((c) => c.id === companyId)) return null;
    const pool = s.pools[companyId];
    return pool ? classifyCalendarOnOpen(cal, pool) : null;
  },

  computeRecognition: () => {
    const s = get();
    const companyId = s.project.companyId;
    if (!companyId || !s.companies.some((c) => c.id === companyId)) return [];
    const pool = s.pools[companyId];
    if (!pool) return [];
    const out: RecognitionCandidate[] = [];
    let matchResourceName: ReturnType<typeof createNameMatcher<typeof pool.resources[number]>> | undefined;
    let matchCalendarName: ReturnType<typeof createNameMatcher<typeof pool.calendars[number]>> | undefined;
    for (const r of s.resources) {
      if (r.libraryOrigin) continue;
      matchResourceName ??= createNameMatcher(pool.resources);
      const m = matchResourceName(r.name);
      out.push({ kind: 'resource', projectId: r.id, projectName: r.name, suggestedPoolId: m?.id ?? null, suggestedPoolName: m?.name ?? null });
    }
    for (const c of s.calendars) {
      if (c.libraryOrigin) continue;
      matchCalendarName ??= createNameMatcher(pool.calendars);
      const m = matchCalendarName(c.name);
      out.push({ kind: 'calendar', projectId: c.id, projectName: c.name, suggestedPoolId: m?.id ?? null, suggestedPoolName: m?.name ?? null });
    }
    return out;
  },

  linkRecognizedItems: (links) => {
    let settled = NO_CALENDAR_LIBRARY_SETTLE;
    runtime.mutate(set, (s) => {
      const companyId = s.project.companyId;
      if (!companyId) return false;
      const draftPool = s.pools[companyId];
      if (!draftPool) return false;
      const pool = current(draftPool);
      const anyApplicable = links.some((link) => link.kind === 'resource'
        ? pool.resources.some((r) => r.id === link.poolId)
          && s.resources.some((r) => r.id === link.projectId)
        : pool.calendars.some((c) => c.id === link.poolId)
          && s.calendars.some((c) => c.id === link.projectId));
      if (!anyApplicable) return false;
      let calendarLinked = false;
      for (const link of links) {
        if (link.kind !== 'resource') continue;
        if (!pool.resources.some((r) => r.id === link.poolId)) continue;
        const idx = s.resources.findIndex((r) => r.id === link.projectId);
        if (idx < 0) continue;
        const stamped = { ...current(s.resources[idx]), libraryOrigin: makeOrigin(pool, link.poolId) };
        replaceResourceAt(s, idx, applyResourceUpdate(stamped, pool, s.assignments));
      }
      const calendarLinks = links.filter((link) => link.kind === 'calendar'
        && pool.calendars.some((c) => c.id === link.poolId));
      if (calendarLinks.length > 0) {
        const updates: [number, import('@/types/calendar').WorkCalendar][] = [];
        for (const link of calendarLinks) {
          const idx = s.calendars.findIndex((c) => c.id === link.projectId);
          if (idx < 0) continue;
          const stamped = { ...current(s.calendars[idx]), libraryOrigin: makeOrigin(pool, link.poolId) };
          const updated = applyCalendarUpdate(stamped, pool);
          if (updated === stamped) continue;
          updates.push([idx, updated]);
          calendarLinked = true;
        }
        if (updates.length > 0) settled = replaceCalendarsAtFromLibrary(s, updates);
      }
      refreshProjectCalendarCache(s);
      return { stale: calendarLinked };
    });
    notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, settled);
    get().recomputeResourceLoad();
    get().recomputeViewRows();
  },

  unbindProject: () => {
    runtime.mutate(set, (s) => {
      if (!s.project.companyId) return false;
      clearProjectCompany(s);
      stripLibraryOrigins(s);
      resetProjectCalendarCache(s);
    });
    get().recomputeResourceLoad();
    get().recomputeViewRows();
  },

  resolveDeviation: (ref, choice) => {
    const companyId = get().project.companyId;
    if (!companyId) return;
    if (choice === 'company') {
      let refusedCostTypeChange = false;
      let settled = NO_CALENDAR_LIBRARY_SETTLE;
      let calendarRefreshed = false;
      set((s) => {
        const draftPool = s.pools[companyId];
        if (!draftPool) return;
        const pool = current(draftPool);
        if (ref.kind === 'resource') {
          const idx = s.resources.findIndex((r) => r.id === ref.projectId);
          if (idx < 0 || diffResourceVsPool(current(s.resources[idx]), pool).status !== 'changed') return;
          if (resourceUpdateBlocked(current(s.resources[idx]), pool, s.assignments)) { refusedCostTypeChange = true; return; }
          replaceResourceAt(s, idx, applyResourceUpdate(current(s.resources[idx]), pool, s.assignments));
        } else {
          const idx = s.calendars.findIndex((c) => c.id === ref.projectId);
          if (idx < 0 || diffCalendarVsPool(current(s.calendars[idx]), pool).status !== 'changed') return;
          const cal = current(s.calendars[idx]);
          const updated = applyCalendarUpdate(cal, pool);
          if (updated === cal) return;
          settled = replaceCalendarsAtFromLibrary(s, [[idx, updated]]);
          markScheduleStale(s);
          calendarRefreshed = true;
        }
        invalidateDocumentRedo(s, s.activeDocumentId);
      });
      if (calendarRefreshed) recountRecordedShift(set, get, [get().activeDocumentId]);
      if (refusedCostTypeChange) notifyCostTypeChangeRefused(get().notify);
      notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, settled);
      get().recomputeResourceLoad();
      get().recomputeViewRows();
      return;
    }
    let refusedClockLayout: string | undefined;
    set((s) => {
      const draftPool = s.pools[companyId];
      if (!draftPool) return;
      if (ref.kind === 'resource') {
        const rIdx = s.resources.findIndex((r) => r.id === ref.projectId);
        if (rIdx < 0) return;
        const item = current(s.resources[rIdx]);
        const libId = item.libraryOrigin?.libraryItemId;
        const pIdx = libId ? draftPool.resources.findIndex((r) => r.id === libId) : -1;
        if (pIdx < 0) return;
        for (const f of RESOURCE_DIFF_FIELDS_LOCAL) (draftPool.resources[pIdx] as unknown as Record<string, unknown>)[f] = (item as unknown as Record<string, unknown>)[f];
        if (isCostResource(draftPool.resources[pIdx])) clearCostResourceFields(draftPool.resources[pIdx]);
        const bumped = bumpPool(draftPool);
        s.pools[companyId] = bumped;
        const newHash = computeResourceHash(bumped.resources[pIdx]);
        replaceResourceAt(s, rIdx, { ...item, libraryOrigin: makeOrigin(bumped, libId!, newHash) });
      } else {
        const cIdx = s.calendars.findIndex((c) => c.id === ref.projectId);
        if (cIdx < 0) return;
        const item = current(s.calendars[cIdx]);
        const libId = item.libraryOrigin?.libraryItemId;
        const pIdx = libId ? draftPool.calendars.findIndex((c) => c.id === libId) : -1;
        if (pIdx < 0) return;
        const updated = copyCalendarSyncFields(current(draftPool.calendars[pIdx]), item);
        if (!updated) { refusedClockLayout = item.name; return; }
        draftPool.calendars[pIdx] = updated;
        const bumped = bumpPool(draftPool);
        s.pools[companyId] = bumped;
        const newHash = computeCalendarHash(item);
        replaceCalendarAt(s, cIdx, { ...item, libraryOrigin: makeOrigin(bumped, libId!, newHash) });
        refreshProjectCalendarCache(s);
      }
      invalidateDocumentRedo(s, s.activeDocumentId);
    });
    if (refusedClockLayout !== undefined) {
      get().notify({ severity: 'error', messageKey: 'notifications.librarySaveFailed', detail: refusedClockLayout });
      return;
    }
    persist(get);
    get().refreshAllDocumentsFromPool(companyId);
  },

  unlinkResourceFromLibrary: (resourceId) => {
    runtime.mutate(set, (s) => {
      const idx = s.resources.findIndex((r) => r.id === resourceId);
      if (idx < 0 || !s.resources[idx].libraryOrigin) return false;
      const calendarId = s.resources[idx].calendarId;
      const { libraryOrigin: _drop, ...rest } = s.resources[idx];
      replaceResourceAt(s, idx, rest);
      if (calendarId) {
        const calIdx = s.calendars.findIndex((c) => c.id === calendarId);
        const cal = calIdx >= 0 ? s.calendars[calIdx] : undefined;
        if (cal?.libraryOrigin) {
          const stillFollowed = s.resources.some(
            (r) => r.id !== resourceId && r.calendarId === calendarId && !!r.libraryOrigin,
          );
          if (!stillFollowed) {
            const { libraryOrigin: _calDrop, ...calRest } = cal;
            replaceCalendarAt(s, calIdx, calRest);
            refreshProjectCalendarCache(s);
          }
        }
      }
    });
  },

  applyDistribution: (proposal, scopeTaskIdsByDoc) => {
    const plan = planDistributionWrites(proposal, scopeTaskIdsByDoc);
    if (!plan.ok) return { ok: false, reason: plan.reason };

    runtime.resetUndoCoalescing();

    const state = get();
    const activeWrite = plan.writes.find((w) => w.docId === state.activeDocumentId);
    const sleepingWrites = plan.writes.filter((w) => w.docId !== state.activeDocumentId);

    const sleepingResults: { docId: string; before: DocumentPayload; after: DocumentPayload }[] = [];
    const pendingNotifications: NotifyInput[] = [];
    const claimSnapshot = snapshotTimephasedLossNoticeClaims();
    for (const w of sleepingWrites) {
      const entry = state.documents.find((d) => d.id === w.docId);
      if (!entry?.payload) continue;
      const out = runInScratchDocument(entry.payload, (s) => {
        s.applyLeveling(w.write, { scopeTaskIds: w.scopeTaskIds });
      }, w.docId);
      pendingNotifications.push(...out.notifications);
      const cpmError = out.ok ? out.payload.cpmResult?.error : undefined;
      if (!out.ok || cpmError) {
        restoreTimephasedLossNoticeClaims(claimSnapshot);
        return { ok: false, reason: 'scratch-failed', docId: w.docId, error: out.error ?? cpmError };
      }
      sleepingResults.push({ docId: w.docId, before: entry.payload, after: out.payload });
    }

    let activeEvent: { id: string; sequence: number } | null = null;
    if (activeWrite) {
      const sequenceBefore = get().nextHistorySequence;
      get().applyLeveling(activeWrite.write, { scopeTaskIds: activeWrite.scopeTaskIds });
      activeEvent = latestDocumentDataEventSince(
        get().historyEvents, activeWrite.docId, sequenceBefore,
      );
    }

    const sleepingEvents = new Map<string, { id: string; sequence: number }>();
    if (sleepingResults.length > 0) {
      set((s) => {
        for (const r of sleepingResults) {
          if (!replaceDocumentPayload(s, r.docId, r.after)) continue;
          const event = recordSessionHistoryDeltas(s, DISTRIBUTION_HISTORY_LABEL, [{
            kind: 'document-data',
            documentId: r.docId,
            before: snapshotOfPayload(r.before),
            after: snapshotOfPayload(r.after),
          }]);
          if (event) sleepingEvents.set(r.docId, { id: event.id, sequence: event.sequence });
        }
      });
    }

    const docs: DistributionApplyRecord['docs'] = [];
    if (activeWrite && activeEvent) {
      const docResult = proposal.docs.find((d) => d.docId === activeWrite.docId);
      if (docResult) {
        docs.push({
          docId: activeWrite.docId, title: docResult.title,
          historyEventId: activeEvent.id, historySequence: activeEvent.sequence,
        });
      }
    }
    for (const r of sleepingResults) {
      const event = sleepingEvents.get(r.docId);
      const docResult = proposal.docs.find((d) => d.docId === r.docId);
      if (!event || !docResult) continue;
      docs.push({
        docId: r.docId, title: docResult.title,
        historyEventId: event.id, historySequence: event.sequence,
      });
    }
    if (docs.length === 0) return { ok: false, reason: 'nothing-to-write' };

    for (const n of pendingNotifications) get().notify(n);

    return {
      ok: true,
      record: { libraryItemId: proposal.libraryItemId, appliedAt: new Date().toISOString(), docs },
    };
  },

  undoDistribution: (record) => {
    const state = get();
    const undoneDocIds: string[] = [];
    const skippedDocIds: string[] = [];

    const activeEntry = record.docs.find((d) => d.docId === state.activeDocumentId);
    const sleepingEntries = record.docs.filter((d) => d.docId !== state.activeDocumentId);

    const restores: { docId: string; before: Snapshot; eventId: string }[] = [];
    for (const d of sleepingEntries) {
      const entry = state.documents.find((x) => x.id === d.docId);
      const event = distributionUndoTarget(state.historyEvents, d.docId, d.historyEventId);
      const delta = event?.deltas.find((x) => x.kind === 'document-data' && x.documentId === d.docId);
      if (!entry?.payload || !event || delta?.kind !== 'document-data') {
        skippedDocIds.push(d.docId);
        continue;
      }
      restores.push({ docId: d.docId, before: delta.before, eventId: event.id });
    }

    if (activeEntry) {
      if (distributionUndoTarget(state.historyEvents, activeEntry.docId, activeEntry.historyEventId)) {
        get().undo();
        undoneDocIds.push(activeEntry.docId);
      } else {
        skippedDocIds.push(activeEntry.docId);
      }
    }

    const restoredDocIds: string[] = [];
    if (restores.length > 0) {
      set((s) => {
        for (const r of restores) {
          const entry = s.documents.find((x) => x.id === r.docId);
          const stored = s.historyEvents.find((e) => e.id === r.eventId);
          if (!entry || entry.payload === null || !stored || stored.state !== 'applied') continue;
          mergeDocumentPayload(s, r.docId, { ...castDraft(r.before), isDirty: true, resourceLoadResult: null });
          setSessionHistoryEventState(s, r.eventId, 'undone');
          restoredDocIds.push(r.docId);
        }
      });
    }
    for (const r of restores) {
      if (restoredDocIds.includes(r.docId)) undoneDocIds.push(r.docId);
      else skippedDocIds.push(r.docId);
    }

    return { undoneDocIds, skippedDocIds };
  },
});
