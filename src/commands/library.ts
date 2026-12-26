import type { Command, CommandContext, CommandResult } from './command';
import { commandError, postAwaitGuards, type ItemRejection } from './runtime';
import { done, okDirect, TEMP_ID_PATTERN } from './helpers';
import type { AppState } from '@/state/appStore';
import type { Resource, ResourceType } from '@/types/resource';
import type { WorkCalendar } from '@/types/calendar';
import type { Company, CompanyPool } from '@/types/library';
import type { ProjectContact } from '@/types/project';
import type { HouseStyle } from '@/utils/houseStyle';
import { logoFromStored } from '@/utils/houseStyle';
import { errorText } from '@/utils/errors';
import { extensionOf } from '@/utils/filePath';
import { readPoolIFC } from '@/services/library/libraryIfc';
import { runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { fileToolDeps, scopeFor } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { calendarClockLayoutAllowsSync, copyCalendarSyncFields, copyCalendarToProject, copyResourceToProject, isResourceFieldLocked, makeOrigin, matchByName, normalizeName, resourceUpdateBlocked } from '@/services/library/libraryOps';
import { isRecord } from '@/utils/guards';
import { withoutRepeated } from '@/utils/withoutRepeated';
import { buildNewResource, parseResourceFields, RESOURCE_FIELD_KEYS, RESOURCE_FIELD_SCHEMA, typeFieldReason, type FieldPatch } from './resources';
import { asStoredCalendar, keptAsRead, LISTED_ONLY, WHOLE_CALENDAR_KEYS, WHOLE_CALENDAR_PROPERTIES, wholeCalendarReason } from './calendarsAndProject';
import { resourceView } from './resourceView';
import { calendarView } from './calendarView';

type Item = Record<string, unknown>;

const CONTACT_KEYS = ['addressLines', 'postalCode', 'town', 'country', 'phone', 'email', 'website'] as const;

function libraryUnavailable(ctx: CommandContext): CommandResult | null {
  const s = ctx.app.store.getState();
  if (s.libraryLoaded) return null;
  return commandError(ctx, 'VALIDATION', s.libraryLoadError
    ? `The resource library could not be read (${s.libraryLoadError}); it cannot be changed until that is solved.`
    : 'The resource library is still loading; try again in a moment.');
}

function poolOf(ctx: CommandContext, companyId: string): CompanyPool | CommandResult {
  const s = ctx.app.store.getState();
  const pool = s.pools[companyId];
  if (pool) return pool;
  return commandError(ctx, 'NOT_FOUND', `Unknown company '${companyId}'; there are: ${s.companies.map((c) => `${c.id} (${c.name})`).join(', ')}.`);
}

function keyReason(item: Item, allowed: readonly string[]): string | null {
  const bad = Object.keys(item).filter((k) => !allowed.includes(k));
  return bad.length === 0 ? null : `unknown key(s) ${bad.map((k) => `\`${k}\``).join(', ')} for action '${String(item.action)}'; allowed are: ${allowed.join(', ')}`;
}

function tempIdReason(item: Item, used: ReadonlySet<string>): string | null {
  if (item.tempId === undefined) return null;
  if (typeof item.tempId !== 'string' || !TEMP_ID_PATTERN.test(item.tempId)) return '`tempId` must start with `tmp-` or `tmp_`';
  return used.has(item.tempId) ? `\`tempId\` '${item.tempId}' was already used earlier in this call` : null;
}

function labelOf(item: Item, index: number): string {
  return typeof item.id === 'string' ? item.id : typeof item.tempId === 'string' ? item.tempId : `#${index}`;
}

function companyRow(s: AppState, company: Company) {
  const pool = s.pools[company.id];
  return {
    id: company.id,
    name: company.name,
    isDefault: company.id === s.defaultCompanyId,
    linkedToActiveProject: s.project.companyId === company.id,
    linkedOpenDocuments: s.countDocumentsLinkedTo(company.id),
    resourceCount: pool?.resources.length ?? 0,
    calendarCount: pool?.calendars.length ?? 0,
  };
}

function styleView(style: HouseStyle | undefined) {
  if (!style) return null;
  return {
    ...(style.contact ? { contact: style.contact } : {}),
    ...(style.logo ? { logo: { mime: style.logo.mime, width: style.logo.width, height: style.logo.height } } : {}),
  };
}

const listLibrary: Command = {
  id: 'library.list',
  keywords: ['company', 'companies', 'resource library', 'pool', 'company calendar', 'house style'],
  description:
    'The resource library: without `companyId` its companies; with `companyId` that company\'s house style, ' +
    'resources and calendars, as library.editCompanies, library.editResources and library.editCalendars take them.',
  policy: 'read',
  needsApp: true,
  params: {
    type: 'object',
    properties: { companyId: { type: 'string', minLength: 1 } },
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const s = ctx.app.store.getState();
    const { companyId } = params as { companyId?: string };
    if (companyId === undefined) {
      return done(ctx, { companies: s.companies.map((c) => companyRow(s, c)), defaultCompanyId: s.defaultCompanyId });
    }
    const company = s.companies.find((c) => c.id === companyId);
    const pool = poolOf(ctx, companyId);
    if ('ok' in pool || !company) return 'ok' in pool ? pool : commandError(ctx, 'NOT_FOUND', `Unknown company '${companyId}'.`);
    return done(ctx, {
      company: { ...companyRow(s, company), style: styleView(company.style) },
      resources: pool.resources.map((r) => ({ id: r.id, ...resourceView(r) })),
      calendars: pool.calendars.map(calendarView),
    });
  },
};

interface StyleChange { contact?: ProjectContact | null; logo?: { mime: string; data: string } | null }

function styleReason(raw: unknown): string | null {
  if (!isRecord(raw)) return '`style` must be an object with `contact` and/or `logo`';
  const extra = Object.keys(raw).filter((k) => k !== 'contact' && k !== 'logo');
  if (extra.length > 0) return `unknown key(s) ${extra.join(', ')} in \`style\`; allowed are contact, logo`;
  if (raw.contact !== undefined && raw.contact !== null) {
    if (!isRecord(raw.contact)) return '`style.contact` must be an object';
    const contact = raw.contact;
    const bad = Object.keys(contact).filter((k) => !(CONTACT_KEYS as readonly string[]).includes(k));
    if (bad.length > 0) return `unknown key(s) ${bad.join(', ')} in \`style.contact\`; allowed are ${CONTACT_KEYS.join(', ')}`;
    if (contact.addressLines !== undefined && !(Array.isArray(contact.addressLines) && contact.addressLines.every((l) => typeof l === 'string'))) {
      return '`style.contact.addressLines` must be a list of strings';
    }
    const notText = CONTACT_KEYS.filter((k) => k !== 'addressLines' && contact[k] !== undefined && typeof contact[k] !== 'string');
    if (notText.length > 0) return `\`style.contact\`: ${notText.join(', ')} must be text`;
  }
  if (raw.logo !== undefined && raw.logo !== null) {
    if (!isRecord(raw.logo) || !logoFromStored(raw.logo.mime, raw.logo.data)) {
      return '`style.logo` must be `{ mime: "image/png" | "image/jpeg", data: <base64 of the image> }`';
    }
  }
  return null;
}

function styleAfter(current: HouseStyle | undefined, change: StyleChange): HouseStyle {
  const contact = change.contact === undefined ? current?.contact : change.contact === null ? undefined : structuredClone(change.contact);
  const logo = change.logo === undefined ? current?.logo : change.logo === null ? undefined : logoFromStored(change.logo.mime, change.logo.data);
  return { contact, logo };
}

const COMPANY_KEYS: Record<string, readonly string[]> = {
  create: ['action', 'tempId', 'name', 'copyOf', 'style'],
  update: ['action', 'id', 'name', 'default', 'style'],
  delete: ['action', 'id'],
};

type CompanyPlan =
  | { mode: 'create'; tempId?: string; name: string; copyOf?: string; style?: StyleChange }
  | { mode: 'update'; id: string; name?: string; makeDefault: boolean; style?: StyleChange }
  | { mode: 'delete'; id: string };

function planCompanies(s: AppState, actions: Item[]): { plans: CompanyPlan[]; rejections: ItemRejection[] } {
  const plans: CompanyPlan[] = [];
  const rejections: ItemRejection[] = [];
  const names = new Map(s.companies.map((c) => [c.id, c.name]));
  const temps = new Set<string>();
  const nameReason = (name: unknown, self?: string): string | null => {
    if (typeof name !== 'string' || !normalizeName(name)) return '`name` must be a non-empty string';
    const taken = [...names].find(([id, other]) => id !== self && normalizeName(other) === normalizeName(name));
    return taken ? `a company named '${taken[1]}' already exists (${taken[0]})` : null;
  };
  actions.forEach((item, index) => {
    const at = labelOf(item, index);
    const allowed = COMPANY_KEYS[String(item.action)];
    if (!allowed) { rejections.push({ id: at, reason: 'unknown `action` (create | update | delete)' }); return; }
    const reason = keyReason(item, allowed)
      ?? (item.style !== undefined ? styleReason(item.style) : null)
      ?? (item.action === 'create' ? tempIdReason(item, temps) ?? nameReason(item.name) : null)
      ?? (item.action !== 'create' && !names.has(String(item.id)) ? `unknown company '${String(item.id)}'` : null)
      ?? (item.action === 'create' && item.copyOf !== undefined && !names.has(String(item.copyOf)) ? `\`copyOf\`: unknown company '${String(item.copyOf)}'` : null)
      ?? (item.action === 'update' && item.name !== undefined ? nameReason(item.name, String(item.id)) : null)
      ?? (item.action === 'update' && item.default !== undefined && item.default !== true ? '`default` can only be `true`: make another company the default instead' : null)
      ?? (item.action === 'update' && item.name === undefined && item.default === undefined && item.style === undefined ? 'no changes given; pass `name`, `default` or `style`' : null)
      ?? (item.action === 'delete' && names.size <= 1 ? 'the library keeps at least one company' : null);
    if (reason) { rejections.push({ id: at, reason }); return; }
    if (item.action === 'create') {
      const key = (item.tempId as string | undefined) ?? `\u0000new-${index}`;
      if (typeof item.tempId === 'string') temps.add(item.tempId);
      names.set(key, item.name as string);
      plans.push({ mode: 'create', tempId: item.tempId as string | undefined, name: (item.name as string).trim(), copyOf: item.copyOf as string | undefined, style: item.style as StyleChange | undefined });
    } else if (item.action === 'update') {
      if (typeof item.name === 'string') names.set(item.id as string, item.name);
      plans.push({ mode: 'update', id: item.id as string, name: (item.name as string | undefined)?.trim(), makeDefault: item.default === true, style: item.style as StyleChange | undefined });
    } else {
      names.delete(item.id as string);
      plans.push({ mode: 'delete', id: item.id as string });
    }
  });
  return { plans, rejections };
}

const editCompanies: Command = {
  id: 'library.editCompanies',
  keywords: ['company', 'new company', 'rename company', 'delete company', 'default company', 'duplicate company', 'house style', 'logo', 'contact'],
  description:
    'Create (`name`, optionally `copyOf` to copy a company\'s resources, calendars and style), update (`id` + ' +
    '`name`, `default: true`, `style`) or delete (`id`) companies of the resource library. `style.contact` and ' +
    '`style.logo` replace that part; left out = unchanged, null clears it. A rename or style change also reaches ' +
    'open projects linked to that company; deleting one unlinks them. The library keeps at least one company.',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['create', 'update', 'delete'] },
            id: { type: 'string' },
            tempId: { type: 'string', description: '`create` only; must start with `tmp-` or `tmp_`.' },
            name: { type: 'string' },
            copyOf: { type: 'string', description: '`create` only: the company to copy.' },
            default: { type: 'boolean', description: '`true` makes it the default company for new projects.' },
            style: {
              type: 'object',
              properties: {
                contact: {
                  type: ['object', 'null'],
                  properties: {
                    addressLines: { type: 'array', items: { type: 'string' } },
                    postalCode: { type: 'string' }, town: { type: 'string' }, country: { type: 'string' },
                    phone: { type: 'string' }, email: { type: 'string' }, website: { type: 'string' },
                  },
                  additionalProperties: false,
                },
                logo: {
                  type: ['object', 'null'],
                  properties: {
                    mime: { type: 'string', enum: ['image/png', 'image/jpeg'] },
                    data: { type: 'string', description: 'The image as base64.' },
                  },
                  additionalProperties: false,
                },
              },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['actions'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { plans, rejections } = planCompanies(ctx.app.store.getState(), (params as { actions: Item[] }).actions);
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    const created: Record<string, string> = {};
    const createdIds: string[] = [];
    for (const plan of plans) {
      const s = ctx.app.store.getState();
      if (plan.mode === 'delete') { s.removeCompany(created[plan.id] ?? plan.id); continue; }
      let id: string;
      if (plan.mode === 'create') {
        const copyOf = plan.copyOf === undefined ? undefined : created[plan.copyOf] ?? plan.copyOf;
        const source = copyOf ? s.companies.find((c) => c.id === copyOf) : undefined;
        id = copyOf
          ? s.importPoolAsNewCompany({ ...structuredClone(s.pools[copyOf]), companyName: plan.name, seedVersion: undefined })
          : s.addCompany(plan.name);
        if (source?.style) ctx.app.store.getState().updateCompanyStyle(id, structuredClone(source.style));
        if (plan.tempId) created[plan.tempId] = id;
        createdIds.push(id);
      } else {
        id = created[plan.id] ?? plan.id;
        if (plan.name !== undefined) s.renameCompany(id, plan.name);
        if (plan.makeDefault) s.setDefaultCompany(id);
      }
      if (plan.style) {
        const now = ctx.app.store.getState();
        now.updateCompanyStyle(id, styleAfter(now.companies.find((c) => c.id === id)?.style, plan.style));
      }
    }
    return done(ctx, { created, createdIds, companies: ctx.app.store.getState().companies.map((c) => ({ id: c.id, name: c.name })) });
  },
};

const RESOURCE_KEYS: Record<string, readonly string[]> = {
  create: ['action', 'tempId', ...RESOURCE_FIELD_KEYS],
  update: ['action', 'id', ...RESOURCE_FIELD_KEYS],
  delete: ['action', 'id'],
};

type PoolResourcePlan =
  | { mode: 'create'; tempId?: string; fields: FieldPatch }
  | { mode: 'update'; id: string; fields: FieldPatch }
  | { mode: 'delete'; id: string };

function planPoolResources(pool: CompanyPool, actions: Item[]): { plans: PoolResourcePlan[]; rejections: ItemRejection[] } {
  const plans: PoolResourcePlan[] = [];
  const rejections: ItemRejection[] = [];
  const sim = new Map<string, { type: ResourceType; parentId?: string; created: boolean; shown?: Item }>(
    pool.resources.map((r) => [r.id, { type: r.type, parentId: r.parentId, created: false, shown: resourceView(r) }]));
  const calendarIds = new Set(pool.calendars.map((c) => c.id));
  const temps = new Set<string>();
  const wouldCycle = (selfId: string, parentId: string): boolean => {
    const seen = new Set<string>();
    for (let cur: string | undefined = parentId; cur !== undefined && !seen.has(cur); cur = sim.get(cur)?.parentId) {
      if (cur === selfId) return true;
      seen.add(cur);
    }
    return false;
  };
  const referenceReason = (fields: FieldPatch, selfId: string, type: ResourceType): string | null => {
    const typeBad = typeFieldReason(fields, type);
    if (typeBad) return typeBad;
    if (typeof fields.calendarId === 'string' && !calendarIds.has(fields.calendarId)) {
      return `calendar '${fields.calendarId}' is not a calendar of this company (library.list shows them)`;
    }
    if (typeof fields.parentId === 'string') {
      const parent = sim.get(fields.parentId);
      if (!parent || parent.type !== 'CREW') return `\`parentId\` '${fields.parentId}' must be a CREW resource of this company`;
      if (fields.parentId === selfId || wouldCycle(selfId, fields.parentId)) return 'that crew membership would make a cycle';
    }
    return null;
  };
  actions.forEach((item, index) => {
    const at = labelOf(item, index);
    const allowed = RESOURCE_KEYS[String(item.action)];
    if (!allowed) { rejections.push({ id: at, reason: 'unknown `action` (create | update | delete)' }); return; }
    const badKey = keyReason(item, allowed);
    if (badKey) { rejections.push({ id: at, reason: badKey }); return; }
    if (item.action === 'create') {
      const bad = tempIdReason(item, temps) ?? (typeof item.name !== 'string' || item.name.trim() === '' ? '`create` requires a non-empty `name`' : null);
      if (bad) { rejections.push({ id: at, reason: bad }); return; }
      const fields = parseResourceFields(item);
      if (typeof fields === 'string') { rejections.push({ id: at, reason: fields }); return; }
      const selfId = (item.tempId as string | undefined) ?? `\u0000new-${index}`;
      const type = (fields.type as ResourceType | undefined) ?? 'LABOR';
      const refBad = referenceReason(fields, selfId, type);
      if (refBad) { rejections.push({ id: at, reason: refBad }); return; }
      if (typeof item.tempId === 'string') temps.add(item.tempId);
      sim.set(selfId, { type, parentId: fields.parentId as string | undefined, created: true });
      plans.push({ mode: 'create', tempId: item.tempId as string | undefined, fields });
      return;
    }
    const current = typeof item.id === 'string' ? sim.get(item.id) : undefined;
    if (!current) { rejections.push({ id: at, reason: `resource '${String(item.id)}' is not in this company (library.list shows them)` }); return; }
    const id = item.id as string;
    if (item.action === 'delete') {
      if (current.created) { rejections.push({ id: at, reason: 'a resource created in this call cannot be deleted in it' }); return; }
      sim.delete(id);
      for (const r of sim.values()) if (r.parentId === id) r.parentId = undefined;
      plans.push({ mode: 'delete', id });
      return;
    }
    if (!RESOURCE_FIELD_KEYS.some((k) => item[k] !== undefined)) {
      rejections.push({ id: at, reason: `no changes given; pass at least one of ${RESOURCE_FIELD_KEYS.join(', ')}` });
      return;
    }
    const fields = parseResourceFields(current.shown ? withoutRepeated(item, current.shown) : item);
    if (typeof fields === 'string') { rejections.push({ id: at, reason: fields }); return; }
    const type = (fields.type as ResourceType | undefined) ?? current.type;
    const refBad = referenceReason(fields, id, type);
    if (refBad) { rejections.push({ id: at, reason: refBad }); return; }
    current.type = type;
    if ('parentId' in fields) current.parentId = fields.parentId as string | undefined;
    if (current.shown) current.shown = { ...current.shown, ...Object.fromEntries(RESOURCE_FIELD_KEYS.filter((k) => item[k] !== undefined).map((k) => [k, item[k]])) };
    plans.push({ mode: 'update', id, fields });
  });
  return { plans, rejections };
}

function withRealIds(fields: FieldPatch, created: Readonly<Record<string, string>>): FieldPatch {
  return typeof fields.parentId === 'string' && created[fields.parentId] ? { ...fields, parentId: created[fields.parentId] } : fields;
}

const editResources: Command = {
  id: 'library.editResources',
  keywords: ['company resource', 'resource library', 'pool', 'company total', 'shared resource'],
  description:
    'Create (`name`), update (`id` + fields; unchanged ones as read are fine) or delete (`id`) resources of a company ' +
    'in the resource library, with the fields of resource.edit. `calendarId` is a calendar of that company ' +
    '(null = none), `parentId` a CREW of that company. A change reaches every open project linked to that ' +
    'company; a project resource that came from a deleted one stays, unlinked from it.',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      companyId: { type: 'string', minLength: 1 },
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['create', 'update', 'delete'] },
            id: { type: 'string' },
            tempId: { type: 'string', description: '`create` only; must start with `tmp-` or `tmp_`.' },
            ...RESOURCE_FIELD_SCHEMA,
            calendarId: { type: ['string', 'null'], description: 'A calendar of this company; null = none.' },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['companyId', 'actions'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { companyId, actions } = params as { companyId: string; actions: Item[] };
    const pool = poolOf(ctx, companyId);
    if ('ok' in pool) return pool;
    const { plans, rejections } = planPoolResources(pool, actions);
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    const created: Record<string, string> = {};
    const createdIds: string[] = [];
    const updates = new Map<string, Partial<Resource>>();
    const applyUpdates = () => {
      if (updates.size > 0) ctx.app.store.getState().updatePoolResources(companyId, new Map(updates));
      updates.clear();
    };
    for (const plan of plans) {
      const fields = plan.mode === 'delete' ? {} : withRealIds(plan.fields, created);
      if (plan.mode === 'update') {
        const id = created[plan.id] ?? plan.id;
        if (updates.has(id)) applyUpdates();
        updates.set(id, fields as Partial<Resource>);
        continue;
      }
      applyUpdates();
      const s = ctx.app.store.getState();
      if (plan.mode === 'delete') { s.removePoolResource(companyId, plan.id); continue; }
      const id = s.addPoolResource(companyId, buildNewResource(fields));
      if (!id) return commandError(ctx, 'INTERNAL', `library.editResources: '${String(fields.name)}' could not be added`);
      if (fields.calendarId !== undefined || fields.parentId !== undefined) {
        ctx.app.store.getState().updatePoolResource(companyId, id, { calendarId: fields.calendarId as string | undefined, parentId: fields.parentId as string | undefined });
      }
      if (plan.tempId) created[plan.tempId] = id;
      createdIds.push(id);
    }
    applyUpdates();
    return done(ctx, { created, createdIds });
  },
};

const CALENDAR_KEYS: Record<string, readonly string[]> = {
  create: ['action', 'tempId', ...WHOLE_CALENDAR_KEYS.filter((k) => k !== 'id' && k !== 'libraryOrigin'), ...LISTED_ONLY],
  update: ['action', ...WHOLE_CALENDAR_KEYS.filter((k) => k !== 'libraryOrigin'), ...LISTED_ONLY],
  delete: ['action', 'id'],
};

type PoolCalendarPlan =
  | { mode: 'create'; tempId?: string; calendar: Omit<WorkCalendar, 'id'> }
  | { mode: 'update'; id: string; calendar: Partial<WorkCalendar> }
  | { mode: 'delete'; id: string };

function wholeFields(given: Item, stored: WorkCalendar | undefined): Partial<WorkCalendar> {
  const cal = given as unknown as WorkCalendar;
  const fields: Partial<WorkCalendar> = { ...keptAsRead(stored) };
  for (const key of WHOLE_CALENDAR_KEYS) {
    if (key === 'id') continue;
    const value = cal[key];
    if (value !== undefined) Object.assign(fields, { [key]: structuredClone(value) });
    else if (!(key in fields)) Object.assign(fields, { [key]: undefined });
  }
  return { ...fields, description: typeof cal.description === 'string' ? cal.description : '' };
}

function planPoolCalendars(pool: CompanyPool, documentCalendars: readonly WorkCalendar[], actions: Item[]): { plans: PoolCalendarPlan[]; rejections: ItemRejection[] } {
  const plans: PoolCalendarPlan[] = [];
  const rejections: ItemRejection[] = [];
  const names = new Map(pool.calendars.map((c) => [c.id, c.name]));
  const temps = new Set<string>();
  actions.forEach((item, index) => {
    const at = labelOf(item, index);
    const allowed = CALENDAR_KEYS[String(item.action)];
    if (!allowed) { rejections.push({ id: at, reason: 'unknown `action` (create | update | delete)' }); return; }
    const badKey = keyReason(item, allowed);
    if (badKey) { rejections.push({ id: at, reason: badKey }); return; }
    const stored = typeof item.id === 'string' ? pool.calendars.find((c) => c.id === item.id) : undefined;
    if (item.action !== 'create' && (!stored || !names.has(stored.id))) {
      rejections.push({ id: at, reason: `calendar '${String(item.id)}' is not in this company (library.list shows them)` });
      return;
    }
    if (item.action === 'delete') { names.delete(item.id as string); plans.push({ mode: 'delete', id: item.id as string }); return; }
    const { action: _action, tempId: _tempId, id: _id, ...given } = item;
    const canonical = asStoredCalendar(given) as Item;
    const self = stored?.id ?? `\u0000new-${index}`;
    const sameName = typeof given.name === 'string'
      ? [...names].find(([id, name]) => id !== self && normalizeName(name) === normalizeName(given.name as string))
      : undefined;
    const reason = (item.action === 'create' ? tempIdReason(item, temps) : null)
      ?? wholeCalendarReason(canonical, stored ? [stored] : [...pool.calendars, ...documentCalendars])
      ?? (!normalizeName(String(given.name)) ? '`name` must not be empty' : null)
      ?? (sameName ? `this company already has a calendar named '${sameName[1]}' (${sameName[0]})` : null);
    if (reason) { rejections.push({ id: at, reason }); return; }
    const fields = wholeFields(canonical, stored);
    if (!calendarClockLayoutAllowsSync({ ...fields, id: self } as WorkCalendar)) {
      rejections.push({ id: at, reason: 'this clock layout cannot be shared through the library; keep the working times within one day per band' });
      return;
    }
    names.set(self, given.name as string);
    if (item.action === 'create') {
      if (typeof item.tempId === 'string') temps.add(item.tempId);
      plans.push({ mode: 'create', tempId: item.tempId as string | undefined, calendar: fields as Omit<WorkCalendar, 'id'> });
    } else {
      plans.push({ mode: 'update', id: self, calendar: fields });
    }
  });
  return { plans, rejections };
}

const editCalendars: Command = {
  id: 'library.editCalendars',
  keywords: ['company calendar', 'resource library', 'pool calendar', 'shared calendar'],
  description:
    'Create, update or delete calendars of a company in the resource library. `create` and `update` take the ' +
    'whole calendar as library.list (or calendar.list, to copy one into the library) gives it, without `libraryOrigin`; fields are taken as sent and nothing is derived; a field left out ' +
    'is cleared, except the read-only ones, which stay. Names are unique within the company. A change reaches ' +
    'every open project that uses that calendar.',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      companyId: { type: 'string', minLength: 1 },
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['create', 'update', 'delete'] },
            id: { type: 'string' },
            tempId: { type: 'string', description: '`create` only; must start with `tmp-` or `tmp_`.' },
            ...WHOLE_CALENDAR_PROPERTIES,
          },
          additionalProperties: false,
        },
      },
    },
    required: ['companyId', 'actions'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { companyId, actions } = params as { companyId: string; actions: Item[] };
    const pool = poolOf(ctx, companyId);
    if ('ok' in pool) return pool;
    const s = ctx.app.store.getState();
    const { plans, rejections } = planPoolCalendars(pool, [s.calendar, ...s.calendars], actions);
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    const created: Record<string, string> = {};
    const createdIds: string[] = [];
    for (const plan of plans) {
      const s = ctx.app.store.getState();
      if (plan.mode === 'delete') s.removePoolCalendar(companyId, plan.id);
      else if (plan.mode === 'update') s.updatePoolCalendar(companyId, plan.id, plan.calendar);
      else {
        const id = s.addPoolCalendar(companyId, plan.calendar);
        if (!id) return commandError(ctx, 'INTERNAL', `library.editCalendars: '${plan.calendar.name}' could not be added`);
        if (plan.tempId) created[plan.tempId] = id;
        createdIds.push(id);
      }
    }
    return done(ctx, { created, createdIds });
  },
};

function linkedPool(ctx: CommandContext): CompanyPool | CommandResult {
  const s = ctx.app.store.getState();
  const companyId = s.project.companyId;
  const pool = companyId && s.companies.some((c) => c.id === companyId) ? s.pools[companyId] : undefined;
  return pool ?? commandError(ctx, 'VALIDATION', 'This project is not linked to a company of the resource library; link it first with library.link.');
}

function matches(s: AppState) {
  return s.computeRecognition().map((m) => ({
    kind: m.kind, projectId: m.projectId, name: m.projectName,
    ...(m.suggestedPoolId ? { suggestedLibraryId: m.suggestedPoolId, suggestedName: m.suggestedPoolName } : {}),
  }));
}

const linkProject: Command = {
  id: 'library.link',
  keywords: ['link company', 'unlink company', 'bind project', 'resource library', 'company of this project'],
  description:
    'Link this project to a company of the resource library (`companyId`), or unlink it (`null`). Linking to another ' +
    'company first drops the links to the old one; unlinking keeps the resources and calendars as the project\'s own. ' +
    'Returns `unlinked`: the project resources and calendars not yet tied to the library, with a suggested match ' +
    'by name; tie them with library.connect.',
  policy: 'edit',
  needsApp: true,
  params: {
    type: 'object',
    properties: { companyId: { type: ['string', 'null'], minLength: 1 } },
    required: ['companyId'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { companyId } = params as { companyId: string | null };
    const s = ctx.app.store.getState();
    if (companyId === null) s.unbindProject();
    else if (!s.companies.some((c) => c.id === companyId)) {
      return commandError(ctx, 'NOT_FOUND', `Unknown company '${companyId}'; library.list shows the companies.`);
    } else if (s.project.companyId !== companyId) s.bindProjectToCompany(companyId);
    const after = ctx.app.store.getState();
    return done(ctx, { companyId: after.project.companyId ?? null, unlinked: companyId === null ? [] : matches(after) });
  },
};

type Kind = 'resource' | 'calendar';
interface ConnectLink { kind: Kind; projectId: string; libraryId: string }

function tiedToLibrary(s: AppState, kind: Kind, id: string): boolean {
  return isResourceFieldLocked(kind === 'resource' ? s.onOpenStatusForResource(id) : s.onOpenStatusForCalendar(id));
}

function connectReason(s: AppState, pool: CompanyPool, link: ConnectLink): string | null {
  if (link.kind === 'resource') {
    const resource = s.resources.find((r) => r.id === link.projectId);
    if (!resource) return `resource '${link.projectId}' is not in this project`;
    if (tiedToLibrary(s, 'resource', resource.id)) return `resource '${link.projectId}' is already tied to the library`;
    const source = pool.resources.find((r) => r.id === link.libraryId);
    if (!source) return `resource '${link.libraryId}' is not in the library of ${pool.companyName}`;
    return resourceUpdateBlocked({ ...resource, libraryOrigin: makeOrigin(pool, source.id) }, pool, s.assignments)
      ? `'${resource.name}' is assigned to tasks and cannot become a ${source.type} resource like '${source.name}'; connect it to one of type ${resource.type}`
      : null;
  }
  const calendar = s.calendars.find((c) => c.id === link.projectId);
  if (!calendar) return `calendar '${link.projectId}' is not in this project`;
  if (tiedToLibrary(s, 'calendar', calendar.id)) return `calendar '${link.projectId}' is already tied to the library`;
  const source = pool.calendars.find((c) => c.id === link.libraryId);
  if (!source) return `calendar '${link.libraryId}' is not in the library of ${pool.companyName}`;
  return copyCalendarSyncFields(calendar, source) ? null : `the working times of '${source.name}' cannot be laid over '${calendar.name}'; add the library calendar with library.useInProject instead`;
}

const connectItems: Command = {
  id: 'library.connect',
  keywords: ['link resource', 'link calendar', 'recognise', 'match library', 'tie to library'],
  description:
    'Tie project resources or calendars to items of the linked company\'s library (`libraryId` from library.list). ' +
    'The project item takes over the library\'s values (what it is: name, type, rate; a calendar its working ' +
    'times) and follows later library changes. Only items not yet tied can be connected.',
  policy: 'edit',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      links: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['kind', 'projectId', 'libraryId'],
          properties: {
            kind: { type: 'string', enum: ['resource', 'calendar'] },
            projectId: { type: 'string' },
            libraryId: { type: 'string' },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['links'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const pool = linkedPool(ctx);
    if ('ok' in pool) return pool;
    const s = ctx.app.store.getState();
    const links = (params as { links: ConnectLink[] }).links;
    const rejections: ItemRejection[] = [];
    const seen = new Set<string>();
    for (const link of links) {
      const reason = seen.has(`${link.kind}:${link.projectId}`) ? 'connected twice in this call' : connectReason(s, pool, link);
      seen.add(`${link.kind}:${link.projectId}`);
      if (reason) rejections.push({ id: link.projectId, reason });
    }
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    s.linkRecognizedItems(links.map((link) => ({ kind: link.kind, projectId: link.projectId, poolId: link.libraryId })));
    return done(ctx, { connected: links.length });
  },
};

const unlinkItems: Command = {
  id: 'library.unlink',
  keywords: ['unlink resource', 'detach from library', 'make project-owned'],
  description:
    'Untie project resources from the resource library; they stay in the project as its own and become fully ' +
    'editable with resource.edit. A calendar that only these resources followed is untied too.',
  policy: 'edit',
  needsApp: true,
  params: {
    type: 'object',
    properties: { resourceIds: { type: 'array', minItems: 1, items: { type: 'string' } } },
    required: ['resourceIds'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const s = ctx.app.store.getState();
    const ids = (params as { resourceIds: string[] }).resourceIds;
    const rejections = ids.flatMap((id) => {
      const resource = s.resources.find((r) => r.id === id);
      return !resource ? [{ id, reason: 'not a resource of this project' }]
        : !resource.libraryOrigin ? [{ id, reason: 'not tied to the library' }] : [];
    });
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    for (const id of ids) ctx.app.store.getState().unlinkResourceFromLibrary(id);
    return done(ctx, { unlinked: ids });
  },
};

const useInProject: Command = {
  id: 'library.useInProject',
  keywords: ['add from library', 'company resource to project', 'assign from company', 'take from library'],
  description:
    'Add resources and calendars of the linked company\'s library to this project (ids from library.list); they stay ' +
    'tied to the library. A resource brings its calendar along. One that is already in the project is reused. ' +
    'Returns `added`: library id → project id.',
  policy: 'edit',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      resourceIds: { type: 'array', items: { type: 'string' } },
      calendarIds: { type: 'array', items: { type: 'string' } },
    },
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const pool = linkedPool(ctx);
    if ('ok' in pool) return pool;
    const { resourceIds = [], calendarIds = [] } = params as { resourceIds?: string[]; calendarIds?: string[] };
    if (resourceIds.length + calendarIds.length === 0) return commandError(ctx, 'VALIDATION', 'Pass `resourceIds` and/or `calendarIds`.');
    const rejections = [
      ...resourceIds.filter((id) => !pool.resources.some((r) => r.id === id)).map((id) => ({ id, reason: `not a resource in the library of ${pool.companyName}` })),
      ...calendarIds.filter((id) => !pool.calendars.some((c) => c.id === id)).map((id) => ({ id, reason: `not a calendar in the library of ${pool.companyName}` })),
    ];
    if (rejections.length === 0) {
      const s = ctx.app.store.getState();
      const draftId = (prefix: string) => `${prefix}-draft`;
      const cannotCopy = 'its working times cannot be copied into this project; open it in the library and keep each band within one day';
      rejections.push(
        ...calendarIds.filter((id) => !copyCalendarToProject(pool, id, s.calendars, draftId)).map((id) => ({ id, reason: cannotCopy })),
        ...resourceIds.filter((id) => !copyResourceToProject(pool, id, s.resources, s.calendars, draftId)).map((id) => ({ id, reason: `its calendar: ${cannotCopy}` })),
      );
    }
    if (rejections.length > 0) return okDirect(ctx, {}, rejections);
    const added: Record<string, string> = {};
    for (const id of calendarIds) {
      const { calendarId } = ctx.app.store.getState().addLibraryCalendarToProject(pool.companyId, id);
      if (!calendarId) return commandError(ctx, 'INTERNAL', `calendar '${id}' could not be added`);
      added[id] = calendarId;
    }
    for (const id of resourceIds) {
      const { resourceId } = ctx.app.store.getState().addLibraryResourceToProject(pool.companyId, id);
      if (!resourceId) return commandError(ctx, 'INTERNAL', `resource '${id}' could not be added`);
      added[id] = resourceId;
    }
    return done(ctx, { added });
  },
};

const shareItem: Command = {
  id: 'library.share',
  keywords: ['add to library', 'promote', 'share with company', 'to company library'],
  description:
    'Put a project resource or calendar into the linked company\'s library and tie the project item to it. A ' +
    'resource whose name the library already has is tied to that one instead, taking over its values as library.connect does. `maxUnits` sets the company total ' +
    'of a resource (default: as in the project); `name` names a shared calendar (default: its own name).',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['resource', 'calendar'] },
      id: { type: 'string', minLength: 1 },
      maxUnits: { type: 'number', exclusiveMinimum: 0, description: '`resource` only.' },
      name: { type: 'string', description: '`calendar` only.' },
    },
    required: ['kind', 'id'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const pool = linkedPool(ctx);
    if ('ok' in pool) return pool;
    const { kind, id, maxUnits, name } = params as { kind: Kind; id: string; maxUnits?: number; name?: string };
    const s = ctx.app.store.getState();
    if (kind === 'resource') {
      const resource = s.resources.find((r) => r.id === id);
      if (!resource) return commandError(ctx, 'NOT_FOUND', `resource '${id}' is not in this project`);
      if (name !== undefined) return commandError(ctx, 'VALIDATION', '`name` is for a calendar; a resource keeps its own name');
      if (tiedToLibrary(s, 'resource', id)) return commandError(ctx, 'VALIDATION', `resource '${id}' is already tied to the library`);
      const sameName = matchByName(resource.name, pool.resources);
      if (sameName) {
        const refused = connectReason(s, pool, { kind: 'resource', projectId: id, libraryId: sameName.id });
        if (refused) return commandError(ctx, 'VALIDATION', refused);
        s.linkRecognizedItems([{ kind: 'resource', projectId: id, poolId: sameName.id }]);
        return done(ctx, { libraryId: sameName.id });
      }
      const libraryId = s.promoteResourceToPool(pool.companyId, maxUnits === undefined ? resource : { ...resource, maxUnits });
      return libraryId ? done(ctx, { libraryId }) : commandError(ctx, 'INTERNAL', `resource '${id}' could not be put into the library`);
    }
    const calendar = s.calendars.find((c) => c.id === id);
    if (!calendar) return commandError(ctx, 'NOT_FOUND', `calendar '${id}' is not in this project's calendar list (calendar.list)`);
    if (maxUnits !== undefined) return commandError(ctx, 'VALIDATION', '`maxUnits` is for a resource');
    if (tiedToLibrary(s, 'calendar', id)) return commandError(ctx, 'VALIDATION', `calendar '${id}' is already tied to the library`);
    const named = name?.trim() || calendar.name;
    const taken = pool.calendars.find((c) => normalizeName(c.name) === normalizeName(named));
    if (taken) return commandError(ctx, 'VALIDATION', `the library already has a calendar named '${taken.name}' (${taken.id}); tie to it with library.connect or pass another \`name\``);
    if (!calendarClockLayoutAllowsSync(calendar)) return commandError(ctx, 'VALIDATION', 'this clock layout cannot be shared through the library');
    const libraryId = s.promoteCalendarToPool(pool.companyId, calendar, named);
    return libraryId ? done(ctx, { libraryId }) : commandError(ctx, 'INTERNAL', `calendar '${id}' could not be put into the library`);
  },
};

const resolveDifference: Command = {
  id: 'library.resolve',
  keywords: ['deviation', 'differs from library', 'company values', 'keep project values'],
  description:
    'Settle a project resource or calendar whose values differ from its library item (resource.list or ' +
    'calendar.list show `library.status` deviated): `keep: "library"` takes the library values into the project, ' +
    '`keep: "project"` writes the project values into the library, which then reaches every project using it.',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['resource', 'calendar'] },
      id: { type: 'string', minLength: 1 },
      keep: { type: 'string', enum: ['library', 'project'] },
    },
    required: ['kind', 'id', 'keep'],
    additionalProperties: false,
  },
  run: (params, ctx) => {
    const pool = linkedPool(ctx);
    if ('ok' in pool) return pool;
    const { kind, id, keep } = params as { kind: Kind; id: string; keep: 'library' | 'project' };
    const s = ctx.app.store.getState();
    const status = kind === 'resource' ? s.onOpenStatusForResource(id) : s.onOpenStatusForCalendar(id);
    if (status !== 'deviated') {
      return commandError(ctx, 'VALIDATION', `${kind} '${id}' ${status === null ? 'is not tied to the library of this project' : `does not differ from the library (status ${status})`}`);
    }
    s.resolveDeviation({ kind, projectId: id }, keep === 'library' ? 'company' : 'file');
    const after = kind === 'resource' ? ctx.app.store.getState().onOpenStatusForResource(id) : ctx.app.store.getState().onOpenStatusForCalendar(id);
    return after === 'deviated'
      ? commandError(ctx, 'VALIDATION', `${kind} '${id}' could not be settled; it still differs from the library`)
      : done(ctx, { status: after });
  },
};

async function scopedPath(ctx: CommandContext, input: string, kind: 'read' | 'write') {
  const fs = await fileToolDeps.getFs();
  const scope = await scopeFor(ctx, fs, input, kind);
  if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
  const escaped = await fs.confine?.(scope.path);
  return escaped ? commandError(ctx, 'SCOPE', escaped) : { fs, path: scope.path };
}

const exportLibrary: Command = {
  id: 'library.export',
  keywords: ['export library', 'save library', 'share library file', 'company file', 'ifcx'],
  description:
    'Write a company of the resource library (its resources, calendars and house style) to an IFCX file that ' +
    'library.import reads. Without `path` the app asks the user where; an assistant passes `path`: a file that ' +
    'does not exist yet, inside the folders it may save to (app.folders).',
  policy: 'write',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      companyId: { type: 'string', minLength: 1 },
      path: { type: 'string', pattern: '\\S', description: 'Absolute, or starting with ~; ending in .ifcx; not an existing file.' },
    },
    required: ['companyId'],
    additionalProperties: false,
  },
  run: async (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { companyId, path } = params as { companyId: string; path?: string };
    const s = ctx.app.store.getState();
    const company = s.companies.find((c) => c.id === companyId);
    if (!company) return commandError(ctx, 'NOT_FOUND', `Unknown company '${companyId}'; library.list shows the companies.`);
    if (path === undefined) {
      if (ctx.by === 'assistant') return commandError(ctx, 'VALIDATION', 'library.export: `path` is required.');
      return done(ctx, { cancelled: !(await s.exportLibrary(companyId)) });
    }
    if (extensionOf(path) !== 'ifcx') return commandError(ctx, 'VALIDATION', 'library.export writes IFCX: choose a path ending in .ifcx.');
    const content = s.exportPoolIFCX(companyId);
    if (!content) return commandError(ctx, 'INTERNAL', `The library of '${company.name}' could not be written.`);
    const exists = (at: string) => commandError(ctx, 'VALIDATION', `A file already exists at '${at}'. library.export only writes a new file: choose a name that does not exist yet.`);
    try {
      const target = await scopedPath(ctx, path, 'write');
      if ('ok' in target) return target;
      if (!target.fs.writeNewUserBytes) return commandError(ctx, 'VALIDATION', 'This file host cannot create a new file safely. Nothing was written.');
      if (await target.fs.exists(target.path)) return exists(target.path);
      const failed = await runProjectFileWrite(async () => {
        const late = postAwaitGuards(ctx);
        if (late) return late;
        try {
          await target.fs.writeNewUserBytes!(target.path, new TextEncoder().encode(content));
          return null;
        } catch (e) {
          if (e instanceof ByteWriteError && e.reason === 'create-new' && await target.fs.exists(target.path)) return exists(target.path);
          throw e;
        }
      }, () => commandError(ctx, 'VALIDATION', 'The app is closing or installing an update. Nothing was written.'));
      if (failed) return failed;
      return done(ctx, { path: target.path, resources: s.pools[companyId]?.resources.length ?? 0, calendars: s.pools[companyId]?.calendars.length ?? 0 });
    } catch (e) {
      const cause = e instanceof ByteWriteError && e.cause !== undefined ? e.cause : e;
      return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Writing '${path}' failed: ${errorText(cause)}`);
    }
  },
};

const importLibrary: Command = {
  id: 'library.import',
  keywords: ['import library', 'load library', 'company file', 'replace library', 'ifcx'],
  description:
    'Read a resource library file (as library.export writes it, or an IFC/IFCX export with the library) from a ' +
    'folder you may open from (app.folders `read`), or its text as `content`. With `companyId` it replaces that ' +
    'company\'s resources and calendars; without, it becomes a new company. `takeStyle` also takes the file\'s ' +
    'house style (default: only for a new company). Returns `leftOut`: items the file has that could not be read.',
  policy: 'library',
  needsApp: true,
  params: {
    type: 'object',
    properties: {
      path: { type: 'string', pattern: '\\S', description: 'Absolute, or starting with ~.' },
      content: { type: 'string', minLength: 1, description: 'The file\'s text, instead of `path`.' },
      companyId: { type: 'string', minLength: 1, description: 'The company whose library this replaces; left out = a new company.' },
      takeStyle: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  run: async (params, ctx) => {
    const unavailable = libraryUnavailable(ctx);
    if (unavailable) return unavailable;
    const { path, content, companyId, takeStyle } = params as { path?: string; content?: string; companyId?: string; takeStyle?: boolean };
    if ((path === undefined) === (content === undefined)) return commandError(ctx, 'VALIDATION', 'Pass either `path` or `content`.');
    if (companyId !== undefined && !ctx.app.store.getState().companies.some((c) => c.id === companyId)) {
      return commandError(ctx, 'NOT_FOUND', `Unknown company '${companyId}'; library.list shows the companies.`);
    }
    let text = content ?? '';
    if (path !== undefined) {
      try {
        const source = await scopedPath(ctx, path, 'read');
        if ('ok' in source) return source;
        text = await source.fs.readTextFile(source.path);
      } catch (e) {
        return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'NOT_FOUND', `Could not read '${path}': ${errorText(e)}`);
      }
    }
    let style: HouseStyle | undefined;
    const unreadable: string[] = [];
    let pool: CompanyPool;
    try {
      pool = await readPoolIFC(text, (read) => { style = read; }, unreadable);
    } catch (e) {
      return commandError(ctx, 'VALIDATION', `This is not a resource library file: ${errorText(e)}`);
    }
    const late = postAwaitGuards(ctx);
    if (late) return late;
    const s = ctx.app.store.getState();
    if (companyId !== undefined && !s.companies.some((c) => c.id === companyId)) {
      return commandError(ctx, 'NOT_FOUND', `The company '${companyId}' was removed while the file was read. Nothing was imported.`);
    }
    const localWasNewer = companyId !== undefined && s.isLocalPoolNewer(companyId, pool);
    const id = companyId ?? s.importPoolAsNewCompany(pool);
    if (companyId !== undefined) ctx.app.store.getState().replacePool(companyId, pool);
    if (style && (takeStyle ?? companyId === undefined)) ctx.app.store.getState().updateCompanyStyle(id, style);
    const after = ctx.app.store.getState();
    return done(ctx, {
      companyId: id,
      name: after.companies.find((c) => c.id === id)?.name,
      resources: after.pools[id]?.resources.length ?? 0,
      calendars: after.pools[id]?.calendars.length ?? 0,
      leftOut: [...new Set(unreadable)],
      ...(localWasNewer ? { notice: 'The library in the app was newer than this file; it has been replaced.' } : {}),
    });
  },
};

export const libraryCommands: Command[] = [listLibrary, editCompanies, editResources, editCalendars, linkProject, connectItems, unlinkItems, useInProject, shareItem, resolveDifference, exportLibrary, importLibrary];
