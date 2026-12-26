import { CONVENTIONS, isBuiltInProfileId } from '@/engine/scheduler/conventions/registry';
import { literalOverrides, MAX_PROFILE_ID_LENGTH, MAX_PROFILE_NAME_LENGTH, sanitizeProjectOptions } from '@/services/ifc/schedulingOptionsRead';
import { hasValidProfileName, normalizeOptions, normalizeProfile } from '@/state/schedulingProfileDraft';
import { IFC_SCHEMAS, type BuiltInProfileId, type Project, type SchedulingProfile } from '@/types/project';
import { logoFromStored, normalizeContact, PROJECT_LOGO_MAX_BYTES, PROJECT_LOGO_MAX_SIDE_PX } from '@/utils/houseStyle';

const nullable = (schema: Record<string, unknown>, description: string) => ({ ...schema, type: [schema.type as string, 'null'], description });

export const CONTACT_SCHEMA = {
  type: 'object',
  properties: {
    addressLines: { type: 'array', items: { type: 'string' } },
    postalCode: { type: 'string' }, town: { type: 'string' }, country: { type: 'string' },
    phone: { type: 'string' }, email: { type: 'string' }, website: { type: 'string' },
  },
  additionalProperties: false,
};

export const LOGO_SCHEMA = {
  type: 'object',
  properties: {
    mime: { type: 'string', enum: ['image/png', 'image/jpeg'] },
    data: { type: 'string', minLength: 1, description: `The image as base64, at most ${PROJECT_LOGO_MAX_BYTES} bytes and ${PROJECT_LOGO_MAX_SIDE_PX} px per side.` },
    width: { type: 'integer', description: 'Read-only (project.get); taken from the image.' },
    height: { type: 'integer', description: 'Read-only (project.get); taken from the image.' },
  },
  required: ['mime'],
  additionalProperties: false,
};

const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    baseId: { type: 'string', enum: ['p6', 'msproject', 'ops'] },
    id: { type: 'string', minLength: 1, description: 'Left out: the built-in profile `baseId`. Another id makes an own profile, which needs `name`.' },
    name: { type: 'string' },
    overrides: {
      type: 'object',
      properties: Object.fromEntries(CONVENTIONS.map((d) => [d.id, { type: 'boolean' }])),
      additionalProperties: false,
      description: 'Conventions that differ from `baseId`, as project.get shows them.',
    },
    conventions: { description: 'Read-only (project.get); ignored.' },
  },
  required: ['baseId'],
  additionalProperties: false,
};

const OPTIONS_SCHEMA = {
  type: 'object',
  properties: {
    lagCalendar: { type: 'string', enum: ['predecessor', 'successor', '24hour', 'projectDefault'] },
    criticalDefinition: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['totalFloat', 'longestPath'] },
        threshold: { type: 'number' },
        thresholdHours: { type: 'number' },
      },
      required: ['mode'],
      additionalProperties: false,
    },
    totalFloatMode: { type: 'string', enum: ['start', 'finish', 'smallest'] },
    makeOpenEndedCritical: { type: 'boolean' },
    useExpectedFinishDates: { type: 'boolean' },
    keepPlannedStartForAsap: { type: 'boolean' },
    useProjectEndDateForFloat: { type: 'boolean' },
    nearCriticalThreshold: { type: 'number' },
    floatPaths: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        method: { type: 'string', enum: ['FREE_FLOAT', 'TOTAL_FLOAT'] },
        maxPaths: { type: 'number', minimum: 1 },
      },
      required: ['enabled', 'method', 'maxPaths'],
      additionalProperties: false,
    },
    p6CompletedLateFromRemainingWindow: { type: 'boolean' },
    startToStartLagFrom: { type: 'string', enum: ['earlyStart', 'actualStart'] },
    leveling: {
      type: 'object',
      properties: {
        preserveScheduledDates: { type: 'boolean' },
        levelAllResources: { type: 'boolean' },
        priority: {
          type: 'array',
          items: {
            type: 'object',
            properties: { field: { type: 'string', pattern: '^[A-Za-z0-9_]{1,64}$' }, direction: { type: 'string', enum: ['ASC', 'DESC'] } },
            required: ['field', 'direction'],
            additionalProperties: false,
          },
        },
        resources: {
          type: 'array',
          items: {
            type: 'object',
            properties: { resourceId: { type: 'string', minLength: 1 }, maxUnitsPerHour: { type: 'number', minimum: 0 } },
            required: ['resourceId'],
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
      description: 'Kept with the file; not applied by the calculation yet.',
    },
  },
  additionalProperties: false,
};

export const PROJECT_SETTINGS_SCHEMA = {
  contact: nullable(CONTACT_SCHEMA, 'Address and contact details for reports; null clears.'),
  logo: nullable(LOGO_SCHEMA, 'Logo for reports; null clears.'),
  showContractWeeks: { type: 'boolean' },
  contractStartDate: { type: 'string', description: 'YYYY-MM-DD: the first contract week; "" counts from the project start.' },
  defaultTaskDurationUnit: { type: 'string', enum: ['days', 'hours'], description: 'Unit of NEW tasks.' },
  ifcSchema: { type: 'string', enum: [...IFC_SCHEMAS], description: 'The IFC schema the file is saved in.' },
  anchorsFromOpenDocuments: { type: 'boolean', description: 'Read links to other projects from their open tabs first.' },
  schedulingProfile: nullable(PROFILE_SCHEMA, 'The calculation profile (P6 / MS Project / OPS / own); null = OPS. Switching can move dates of the whole document.'),
  schedulingOptions: nullable(OPTIONS_SCHEMA, 'The calculation options of the project, the whole set; null = none.'),
} as const;

export const PROJECT_SETTINGS_KEYS = Object.keys(PROJECT_SETTINGS_SCHEMA) as (keyof typeof PROJECT_SETTINGS_SCHEMA)[];

interface ProfileInput { baseId: BuiltInProfileId; id?: string; name?: string; overrides?: Record<string, boolean> }

export function profileFrom(input: ProfileInput | null): SchedulingProfile | undefined | string {
  if (input === null) return undefined;
  const id = input.id ?? input.baseId;
  if (id.length > MAX_PROFILE_ID_LENGTH) return `\`schedulingProfile.id\` is longer than ${MAX_PROFILE_ID_LENGTH} characters`;
  if ((input.name ?? '').length > MAX_PROFILE_NAME_LENGTH) return `\`schedulingProfile.name\` is longer than ${MAX_PROFILE_NAME_LENGTH} characters`;
  if (isBuiltInProfileId(id) && id !== input.baseId) return `\`schedulingProfile.id\` '${id}' is a built-in profile; give it as \`baseId\`, or choose an own id`;
  const profile: SchedulingProfile = { baseId: input.baseId, id, name: input.name?.trim() ?? '', overrides: literalOverrides(input.overrides) };
  if (!hasValidProfileName(profile)) return '`schedulingProfile.name` is required for an own profile (an `id` other than p6, msproject or ops)';
  return normalizeProfile(profile);
}

export const isIsoDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

interface LogoInput { mime: string; data?: string }

function logoFrom(input: LogoInput | null) {
  if (input === null) return undefined;
  if (input.data === undefined) return '`logo.data` (the image as base64) is needed to set a logo; project.get leaves it out';
  return logoFromStored(input.mime, input.data)
    ?? `\`logo.data\` must be a ${input.mime === 'image/png' ? 'PNG' : 'JPEG'} image (as \`logo.mime\` says) of at most ${PROJECT_LOGO_MAX_BYTES} bytes and ${PROJECT_LOGO_MAX_SIDE_PX} px per side`;
}

export function parseProjectSettings(a: Record<string, unknown>): Partial<Project> | string {
  const out: Partial<Project> = {};
  if ('contact' in a) out.contact = normalizeContact(a.contact);
  if ('logo' in a) {
    const logo = logoFrom(a.logo as LogoInput | null);
    if (typeof logo === 'string') return logo;
    out.logo = logo;
  }
  if (a.showContractWeeks !== undefined) out.showContractWeeks = a.showContractWeeks === true || undefined;
  if (a.contractStartDate !== undefined) {
    const value = a.contractStartDate as string;
    if (value !== '' && !isIsoDate(value)) return '`contractStartDate` must be an existing ISO date (YYYY-MM-DD) or "" to count from the project start';
    out.contractStartDate = value || undefined;
  }
  if (a.defaultTaskDurationUnit !== undefined) out.defaultTaskDurationUnit = a.defaultTaskDurationUnit as Project['defaultTaskDurationUnit'];
  if (a.ifcSchema !== undefined) out.ifcSchema = a.ifcSchema as Project['ifcSchema'];
  if (a.anchorsFromOpenDocuments !== undefined) out.anchorsFromOpenDocuments = a.anchorsFromOpenDocuments === true || undefined;
  if ('schedulingProfile' in a) {
    const profile = profileFrom(a.schedulingProfile as ProfileInput | null);
    if (typeof profile === 'string') return profile;
    out.schedulingProfile = profile;
  }
  if ('schedulingOptions' in a) out.schedulingOptions = normalizeOptions(sanitizeProjectOptions(a.schedulingOptions));
  return out;
}
