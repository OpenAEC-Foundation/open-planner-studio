import type { BarColorSelection } from '@/types/barColor';
import { DEFAULT_BAR_COLOR_SELECTION } from '@/types/barColor';
import { parseBarColorSelection } from './parseBarColorSelection';
export { parseBarColorSelection } from './parseBarColorSelection';
import { getSetting, setSetting, type SettingWriteOrigin } from '@/utils/settingsStore';

const STORAGE_KEY = 'barColorSelection';

type LegacyBarColorMode = 'critical' | 'task' | 'auto' | 'resource';

function parseLegacyMode(raw: unknown): LegacyBarColorMode | undefined {
  return raw === 'critical' || raw === 'task' || raw === 'auto' || raw === 'resource'
    ? raw
    : undefined;
}

function legacySelection(mode: LegacyBarColorMode | undefined): BarColorSelection | undefined {
  switch (mode) {
    case 'auto': return { mode: 'auto' };
    case 'resource': return { mode: 'category', field: { src: 'resource' } };
    case 'critical':
    case 'task':
      return { mode: 'critical' };
    default:
      return undefined;
  }
}

export function migrateLegacyBarColorSelection(
  screenRaw: unknown,
  reportRaw: unknown,
): BarColorSelection {
  const screenMode = parseLegacyMode(screenRaw);
  const reportMode = reportRaw && typeof reportRaw === 'object' && !Array.isArray(reportRaw)
    ? parseLegacyMode((reportRaw as Record<string, unknown>).barColorMode)
    : undefined;

  if (screenMode && screenMode !== 'critical') return legacySelection(screenMode)!;
  if (reportMode && reportMode !== 'critical') return legacySelection(reportMode)!;
  return legacySelection(screenMode) ?? legacySelection(reportMode) ?? DEFAULT_BAR_COLOR_SELECTION;
}

export async function saveBarColorSelection(selection: BarColorSelection, origin: SettingWriteOrigin = 'user'): Promise<void> {
  await setSetting(STORAGE_KEY, selection, origin);
}

export async function loadBarColorSelection(): Promise<BarColorSelection> {
  const saved = parseBarColorSelection(await getSetting<unknown>(STORAGE_KEY));
  if (saved) return saved;

  const migrated = migrateLegacyBarColorSelection(
    await getSetting<unknown>('screenBarColorMode'),
    await getSetting<unknown>('reportSettings'),
  );
  await saveBarColorSelection(migrated, 'start');
  return migrated;
}
