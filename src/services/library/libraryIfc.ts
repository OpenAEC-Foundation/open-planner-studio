import { parseHouseStyle, type HouseStyle } from '@/utils/houseStyle';
import { writeIFC, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { readIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { readIFCWithXerReconstruction } from '@/services/formatRegistry';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { normalizePoolShape } from './libraryOps';
import type { CompanyPool } from '@/types/library';
import type { Resource } from '@/types/resource';

export const POOL_COST_RESOURCE_MARKER = 'costResource';

type PoolFileResource = Resource & { [POOL_COST_RESOURCE_MARKER]?: true };

export function poolResourceToFile(resource: Resource): PoolFileResource {
  return resource.type === 'COST' ? { ...resource, type: 'MATERIAL', [POOL_COST_RESOURCE_MARKER]: true } : resource;
}

export function poolResourceFromFile(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const r = raw as Record<string, unknown>;
  if (!(POOL_COST_RESOURCE_MARKER in r)) return raw;
  const { [POOL_COST_RESOURCE_MARKER]: marker, ...rest } = r;
  return marker === true && rest.type === 'MATERIAL' ? { ...rest, type: 'COST' } : rest;
}

function poolDocument(pool: CompanyPool, style: HouseStyle | undefined, libraryPool: CompanyPool): WriteIFCInput {
  const project = {
    ...createDefaultProject(),
    name: `Bibliotheek — ${pool.companyName}`,
    ...(style && { contact:style.contact, logo:style.logo }),
    company: pool.companyName,
    companyId: pool.companyId,
    companyName: pool.companyName,
  };
  return {
    project,
    calendar: createDefaultCalendar(),
    tasks: [],
    sequences: [],
    resources: pool.resources,
    assignments: [],
    resourceCalendars: pool.calendars,
    libraryPool,
  };
}

export function writePoolIFC(pool: CompanyPool, style?: HouseStyle): string {
  return writeIFC(poolDocument(pool, style, { ...pool, resources: pool.resources.map(poolResourceToFile) }));
}

export function writePoolIFCX(pool: CompanyPool, style?: HouseStyle): string {
  return writeIfcx(poolDocument(pool, style, pool));
}

function withLibraryItemIds<T extends { libraryPool?: CompanyPool; libraryItemIds?: Readonly<Record<string, string>> }>(read: T): T {
  const { libraryPool: pool, libraryItemIds: ids = {} } = read;
  if (!pool) return read;
  const item = (id: string) => ids[id] ?? id;
  const optional = (id: string | undefined) => (id === undefined ? undefined : item(id));
  return {
    ...read,
    libraryPool: {
      ...pool,
      calendars: pool.calendars.map(calendar => ({ ...calendar, id: item(calendar.id) })),
      resources: pool.resources.map(resource => ({ ...resource, id: item(resource.id),
        ...(resource.calendarId !== undefined ? { calendarId: optional(resource.calendarId) } : {}),
        ...(resource.parentId !== undefined ? { parentId: optional(resource.parentId) } : {}) })),
    },
  };
}

export async function readPoolIFC(
  content: string, receiveStyle?: (style?: HouseStyle) => void, unreadable: string[] = [],
): Promise<CompanyPool> {
  const result = content.trimStart().startsWith('{')
    ? withLibraryItemIds(readIfcx(new TextEncoder().encode(content))) : await readIFCWithXerReconstruction(content);
  if (!result.libraryPool) {
    throw new Error('Dit IFC-bestand bevat geen bedrijfsbibliotheek (OPS_Library).');
  }
  const raw = result.libraryPool as Partial<CompanyPool>;
  if (raw && Array.isArray(raw.resources)) raw.resources = raw.resources.map(poolResourceFromFile) as Resource[];
  const cid = typeof raw?.companyId === 'string' && raw.companyId ? raw.companyId : '';
  const pool = normalizePoolShape(cid, raw, [], unreadable);
  if (receiveStyle) {
    const style = parseHouseStyle(result.project);
    receiveStyle(style?.contact || style?.logo ? style : undefined);
  }
  return pool;
}
