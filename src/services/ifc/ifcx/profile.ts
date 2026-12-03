export const IFCX_VERSION = 'ifcx_alpha';
export const IFCX_DATA_VERSION = '1.0.0';
export const OPS_PROFILE_VERSION = '1.0.0';
export const CANADIAN_CALENDAR_PROFILE_VERSION = '1.1.0';
export const MODEL_PROFILE_VERSION = '1.2.0';
export const CONTOUR_ORIGIN_PROFILE_VERSION = '1.3.0';
export const NEWEST_PROFILE_VERSION = CONTOUR_ORIGIN_PROFILE_VERSION;

export function profileAtLeast(version: string | undefined, floor: string): boolean {
  if (version === undefined) return false;
  const [major, minor] = version.split('.').map(Number);
  const [floorMajor, floorMinor] = floor.split('.').map(Number);
  return major > floorMajor || (major === floorMajor && minor >= floorMinor);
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
  links: 'openaec::links',
  opsCalendar: 'openaec::ops::calendar',
  opsTask: 'openaec::ops::task',
  opsSequence: 'openaec::ops::sequence',
  opsResource: 'openaec::ops::resource',
  opsAssignment: 'openaec::ops::assignment',
  opsBaseline: 'openaec::ops::baseline',
} as const;

export type IfcxAttributeName = typeof ATTRIBUTE[keyof typeof ATTRIBUTE];
