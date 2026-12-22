export const IFCX_VERSION = 'ifcx_alpha';
export const IFCX_DATA_VERSION = '1.0.0';
export const OPS_PROFILE_VERSION = '1.0.0';
export const CANADIAN_CALENDAR_PROFILE_VERSION = '1.1.0';
export const MODEL_PROFILE_VERSION = '1.2.0';
export const BASELINE_COST_PROFILE_VERSION = '1.3.0';
export const HOUSE_STYLE_PROFILE_VERSION = '1.4.0';
export const CONTRACT_WEEK_PROFILE_VERSION = '1.5.0';
export const MEXICAN_CALENDAR_PROFILE_VERSION = '1.6.0';
export const ASAP_PROFILE_VERSION = '1.7.0';
export const IFC_TIME_PERIOD_PROFILE_VERSION = '1.8.0';
export const EXPLICIT_HOUR_TIME_PROFILE_VERSION = '1.9.0';
export const SOURCE_IDENTITY_PROFILE_VERSION = '1.10.0';
export const SCHEMA_IMPORT_PROFILE_VERSION = '1.11.0';
export const LATEST_PROFILE_VERSION = SCHEMA_IMPORT_PROFILE_VERSION;
export const OPENAEC_SCHEMA_VERSION = '2026.52.1';

export function profileAtLeast(version: string | undefined, minimum: string): boolean {
  if (version === undefined) return false;
  const [major, minor] = version.split('.').map(Number);
  const [minMajor, minMinor] = minimum.split('.').map(Number);
  return major > minMajor || (major === minMajor && minor >= minMinor);
}
export const OWN_HEADER_ID_PREFIX = 'urn:openaec:planner:';
export const DEFAULT_HEADER_AUTHOR = 'Open Planner Studio';

export const PLANNING_NAMESPACE = 'openaec::planning::';
export const OPS_NAMESPACE = 'openaec::ops::';

export const ATTRIBUTE = {
  workplan: 'openaec::planning::workplan',
  schedule: 'openaec::planning::schedule',
  calendar: 'openaec::planning::calendar',
  activity: 'openaec::planning::activity',
  sequence: 'openaec::planning::sequence',
  resource: 'openaec::planning::resource',
  assignment: 'openaec::planning::assignment',
  baseline: 'openaec::planning::baseline',
  document: 'openaec::ops::document',
  modelSource: 'openaec::ops::modelSource',
  sourceIdentity: 'openaec::ops::sourceIdentity',
  links: 'openaec::links',
  work: 'openaec::work',
  workReference: 'openaec::work::reference',
  opsCalendar: 'openaec::ops::calendar',
  opsTask: 'openaec::ops::task',
  opsSequence: 'openaec::ops::sequence',
  opsResource: 'openaec::ops::resource',
  opsAssignment: 'openaec::ops::assignment',
  opsBaseline: 'openaec::ops::baseline',
} as const;

export type IfcxAttributeName = typeof ATTRIBUTE[keyof typeof ATTRIBUTE];
