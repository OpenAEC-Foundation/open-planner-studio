import type { ProjectLogo } from '@/types/project';
import type { ReportLogoSize } from './houseStyle';

export const REPORT_FIELDS = [
  'empty', 'logo', 'projectName', 'projectInfo', 'projectPrint', 'period', 'company', 'author',
  'contact', 'reportType', 'statusDate', 'printed', 'pageNumber',
] as const;
export type ReportField = typeof REPORT_FIELDS[number];
export const ZONE_POSITIONS = ['left', 'center', 'right'] as const;
export type ZonePosition = typeof ZONE_POSITIONS[number];
export const REPORT_BANDS = ['header', 'footer'] as const;
export type ReportBand = typeof REPORT_BANDS[number];
export type ZoneAddress = { band: ReportBand; position: ZonePosition };

export const MAX_ZONE_TEXT_LENGTH = 58;
export type ZoneContent = ReportField
  | { kind: 'text'; text: string }
  | { kind: 'image'; image: ProjectLogo; size: ReportLogoSize };

export interface BandLayout extends Record<ZonePosition, ZoneContent> {
  align?: Partial<Record<ZonePosition, ZonePosition>>;
  visible: boolean;
  cuts: [number, number];
}

export type ReportZones = Record<ReportBand, BandLayout>;

export const DEFAULT_REPORT_ZONES: ReportZones = {
  header: { visible: true, left: 'projectInfo', center: 'empty', right: 'logo', cuts: [58, 75] },
  footer: { visible: true, left: 'projectPrint', center: 'empty', right: 'contact', cuts: [35, 50] },
};

export const LEGEND_GROUPS = [
  'bars', 'critical', 'milestone', 'summary', 'completion', 'float', 'baseline', 'relations', 'weekend', 'holiday', 'status',
] as const;
export type LegendGroup = typeof LEGEND_GROUPS[number];

export function parseLegendGroups(raw: unknown): LegendGroup[] {
  return LEGEND_GROUPS.filter(group => !Array.isArray(raw) || raw.includes(group));
}

export const MIN_ZONE_PERCENT = 12;

export function resizeZone(cuts: BandLayout['cuts'], index: 0 | 1, value: number): BandLayout['cuts'] {
  const [a, b] = cuts;
  const min = (index === 0 ? 0 : a) + MIN_ZONE_PERCENT;
  const max = (index === 0 ? b : 100) - MIN_ZONE_PERCENT;
  const next = Math.min(max, Math.max(min, Math.round(value)));
  return index === 0 ? [next, b] : [a, next];
}

function parseBand(raw: unknown, fallback: BandLayout): BandLayout {
  if (!raw || typeof raw !== 'object') return fallback;
  const input = raw as Partial<BandLayout>;
  const field = (key: ZonePosition) => REPORT_FIELDS.find(item => item === input[key]) ?? fallback[key];
  const align: BandLayout['align'] = {};
  for (const slot of ZONE_POSITIONS) {
    const value = input.align?.[slot];
    if (value && value !== slot && ZONE_POSITIONS.includes(value)) align[slot] = value;
  }
  const [a, b] = Array.isArray(input.cuts) ? input.cuts : [0, 0];
  return {
    ...(Object.keys(align).length ? { align } : {}),
    visible: typeof input.visible === 'boolean' ? input.visible : fallback.visible,
    left: field('left'), center: field('center'), right: field('right'),
    cuts: Number.isInteger(a) && Number.isInteger(b) && a >= MIN_ZONE_PERCENT && b - a >= MIN_ZONE_PERCENT && b <= 100 - MIN_ZONE_PERCENT
      ? [a, b] : fallback.cuts,
  };
}

export function parseReportZones(raw: unknown, logoPosition?: unknown): ReportZones {
  const zones = raw && typeof raw === 'object' ? raw as Partial<ReportZones> : {};
  const legacyLeft = !zones.header && logoPosition === 'left';
  return {
    header: legacyLeft ? { visible: true, left: 'logo', center: 'projectInfo', right: 'empty', cuts: [24, 85] }
      : parseBand(zones.header, DEFAULT_REPORT_ZONES.header),
    footer: parseBand(zones.footer, DEFAULT_REPORT_ZONES.footer),
  };
}

export function zoneEdges(band: BandLayout, position: ZonePosition): [number, number] {
  const [a, b] = band.cuts;
  return position === 'left' ? [0, a] : position === 'center' ? [a, b] : [b, 100];
}

export function swapZones(zones: ReportZones, from: ZoneAddress, to: ZoneAddress): ReportZones {
  const next = { header: { ...zones.header }, footer: { ...zones.footer } };
  next[to.band][to.position] = zones[from.band][from.position];
  next[from.band][from.position] = zones[to.band][to.position];
  return next;
}

export function hasCustomZones(zones: ReportZones) {
  return REPORT_BANDS.some(band => ZONE_POSITIONS.some(position => typeof zones[band][position] !== 'string'));
}

export function assignZone(zones: ReportZones, to: ZoneAddress, field: ZoneContent): ReportZones {
  if (typeof field === 'string' && field !== 'empty') {
    for (const band of REPORT_BANDS) {
      if (band !== to.band && field !== 'logo' && field !== 'pageNumber') continue;
      const position = ZONE_POSITIONS.find(key => zones[band][key] === field);
      if (position) return swapZones(zones, { band, position }, to);
    }
  }
  return { ...zones, [to.band]: { ...zones[to.band], [to.position]: field } };
}
