import { IFC_SCHEMAS, type Project } from '@/types/project';
import {
  arrayOf, BOOLEAN, CALENDAR_DATE, enumOf, objectOf, IDENTITY_PATH, integer, ISO_DATE_OR_MOMENT_OR_EMPTY, ISO_MOMENT, NON_EMPTY_TEXT, REFERENCE, TEXT, VERSION_TEXT,
  type IfcxField, type IfcxValue, type SharedField,
} from '../fieldTable';
import { logoFromStored } from '@/utils/houseStyle';
import { encoded, fieldOf, renamed } from './placement';
import { existingDatePart } from '../dateProjection';
import { CONTRACT_WEEK_FIELDS, PROJECT_SETTINGS_FIELDS, PROJECT_SETTINGS_KEYS_CARRIED } from './projectSettingsFields';
import { SCHEDULING_FIELDS, SCHEDULING_KEYS_CARRIED } from './schedulingFields';
import { STRUCTURE_DOCUMENT_FIELDS } from './structureFields';
import type { DocumentReadTarget, DocumentWriteSource } from './documentTargets';
export type { DocumentReadTarget, DocumentWriteSource } from './documentTargets';
import { BASELINE_SET_FIELDS } from './baselineFields';
import { HOUSE_STYLE_FIELDS } from './houseStyleFields';

type DocumentField = IfcxField<DocumentWriteSource, DocumentReadTarget>;

function setOptional<K extends keyof Project>(project: Project, key: K, value: Project[K] | undefined): void {
  if (value !== undefined) project[key] = value;
}

export const WORKPLAN_SHARED_FIELDS: readonly SharedField<DocumentWriteSource>[] = [
  { key: 'name', value: TEXT, write: s => s.project.name },
  { key: 'description', value: TEXT, optional: true, write: s => s.project.description || undefined },
  { key: 'start', value: CALENDAR_DATE, optional: true, write: s => existingDatePart(s.project.startDate) },
  { key: 'finish', value: CALENDAR_DATE, optional: true, write: s => existingDatePart(s.project.endDate) },
  { key: 'calendar', value: REFERENCE, write: s => s.projectCalendarPath },
];

export const SCHEDULE_SHARED_FIELDS: readonly SharedField<DocumentWriteSource>[] = [
  { key: 'workplan', value: REFERENCE, write: s => s.workplanPath },
];

export const DOCUMENT_FIELDS: readonly DocumentField[] = [
  {
    key: 'formatVersion', value: VERSION_TEXT,
    write: s => s.formatVersion,
    read: () => {},
  },
  {
    key: 'name', value: TEXT,
    write: s => s.project.name,
    read: (v, t) => { t.project.name = v as string; },
  },
  {
    key: 'description', value: TEXT, optional: true,
    write: s => s.project.description || undefined,
    read: (v, t) => { t.project.description = (v as string | undefined) ?? ''; },
  },
  {
    key: 'calendar', value: REFERENCE,
    write: s => s.projectCalendarPath,
    read: (v, t) => { t.calendarPath = v as string; },
  },
  {
    key: 'projectId', value: NON_EMPTY_TEXT, optional: true,
    write: s => (s.project.id !== s.projectPath ? s.project.id : undefined),
    read: (v, t) => { t.project.id = (v as string | undefined) ?? t.projectPath; },
  },
  {
    key: 'startDate', value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
    write: s => s.project.startDate || undefined,
    read: (v, t) => { t.project.startDate = (v as string | undefined) ?? ''; },
  },
  {
    key: 'endDate', value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
    write: s => s.project.endDate || undefined,
    read: (v, t) => { t.project.endDate = (v as string | undefined) ?? ''; },
  },
  {
    key: 'createdAt', value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
    write: s => s.project.createdAt || undefined,
    read: (v, t) => { t.project.createdAt = (v as string | undefined) ?? ''; },
  },
  {
    key: 'modifiedAt', value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
    write: s => s.project.modifiedAt || undefined,
    read: (v, t) => { t.project.modifiedAt = (v as string | undefined) ?? ''; },
  },
  {
    key: 'author', value: TEXT, optional: true,
    write: s => s.project.author || undefined,
    read: (v, t) => { t.project.author = (v as string | undefined) ?? ''; },
  },
  {
    key: 'company', value: TEXT, optional: true,
    write: s => s.project.company || undefined,
    read: (v, t) => { t.project.company = (v as string | undefined) ?? ''; },
  },
  ...HOUSE_STYLE_FIELDS,
  {
    key: 'ifcSchema', value: enumOf(IFC_SCHEMAS), optional: true,
    write: s => s.project.ifcSchema,
    read: (v, t) => setOptional(t.project, 'ifcSchema', v as Project['ifcSchema']),
  },
  {
    key: 'wbsAutoNumber', value: BOOLEAN, optional: true,
    write: s => s.project.wbsAutoNumber,
    read: (v, t) => setOptional(t.project, 'wbsAutoNumber', v as boolean | undefined),
  },
  {
    key: 'defaultTaskDurationUnit', value: enumOf(['days', 'hours']), optional: true,
    write: s => s.project.defaultTaskDurationUnit,
    read: (v, t) => setOptional(t.project, 'defaultTaskDurationUnit', v as Project['defaultTaskDurationUnit']),
  },
  {
    key: 'statusDate', value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
    write: s => s.project.statusDate,
    read: (v, t) => setOptional(t.project, 'statusDate', v as string | undefined),
  },
  {
    key: 'timeModel', value: NON_EMPTY_TEXT, optional: true,
    write: s => s.timeModel,
    read: (v, t) => { t.timeModel = v as string | undefined; },
  },
  {
    key: 'minuteModelPending', value: BOOLEAN, optional: true,
    write: s => (s.minuteModelPending ? true : undefined),
    read: (v, t) => { t.minuteModelPending = v === true; },
  },
  {
    key: 'importPristine', value: BOOLEAN, optional: true,
    write: s => (s.importPristine ? true : undefined),
    read: (v, t) => { t.importPristine = v === true; },
  },
  {
    key: 'literalCalendars', value: arrayOf(REFERENCE), optional: true,
    write: s => (s.literalCalendarPaths.length > 0 ? [...s.literalCalendarPaths] : undefined),
    read: (v, t) => { t.literalCalendarPaths = [...((v as string[] | undefined) ?? [])]; },
  },
  ...PROJECT_SETTINGS_FIELDS, ...SCHEDULING_FIELDS, ...STRUCTURE_DOCUMENT_FIELDS,
  ...BASELINE_SET_FIELDS,
];

export const DOCUMENT_FIELDS_WITHOUT_CONTRACT_WEEKS = DOCUMENT_FIELDS.filter(field => !CONTRACT_WEEK_FIELDS.includes(field));

export const PROJECT_KEYS_CARRIED: readonly (keyof Project)[] = [
  'id', 'name', 'description', 'startDate', 'endDate', 'calendarId', 'createdAt', 'modifiedAt', 'author', 'company', 'contact', 'logo',
  'ifcSchema', 'wbsAutoNumber', 'defaultTaskDurationUnit', 'statusDate',
  ...PROJECT_SETTINGS_KEYS_CARRIED, ...SCHEDULING_KEYS_CARRIED,
];

export function emptyProject(): Project {
  return {
    id: '', name: '', description: '', startDate: '', endDate: '', calendarId: '', createdAt: '', modifiedAt: '',
    author: '', company: '',
  };
}

const own = (key: string) => fieldOf(DOCUMENT_FIELDS, key);

function datedProject(key: 'startDate' | 'endDate', sharedKey: 'start' | 'finish'): readonly [DocumentField, DocumentField] {
  return [
    {
      key: sharedKey, value: CALENDAR_DATE, optional: true,
      write: s => existingDatePart(s.project[key]),
      read: (v, t) => { t.project[key] = (v as string | undefined) ?? ''; },
    },
    {
      key, value: ISO_DATE_OR_MOMENT_OR_EMPTY, optional: true,
      write: s => (s.project[key] !== (existingDatePart(s.project[key]) ?? '') ? s.project[key] : undefined),
      read: (v, t) => { if (v !== undefined) t.project[key] = v as string; },
    },
  ];
}

const [START, PRECISE_START] = datedProject('startDate', 'start');
const [FINISH, PRECISE_FINISH] = datedProject('endDate', 'finish');
const STATUS_DATE = encoded(own('statusDate'), { key: 'statusDate', value: ISO_MOMENT, absent: '' });

export const LOGO_DATA_URL: IfcxValue = {
  dataType: 'String', form: { name: 'een data-URL data:image/png;base64,… of data:image/jpeg;base64,…', pattern: /^data:image\/(png|jpeg);base64,\S+$/ },
};

const LIBRARY: IfcxValue = objectOf({
  companyId: { value: TEXT },
  companyName: { value: TEXT },
  poolVersion: { value: integer(0) },
  modifiedAt: { value: TEXT },
  seedVersion: { value: integer(0), optional: true },
  items: { value: arrayOf(objectOf({ node: { value: REFERENCE }, id: { value: TEXT } })) },
});

const LIBRARY_HEAD: DocumentField = {
  key: 'library', value: LIBRARY, optional: true,
  write: s => s.library,
  read: (v, t) => { if (v !== undefined) t.library = v as DocumentReadTarget['library']; },
};

const unwritten = (key: string): DocumentField => ({ key, value: TEXT, optional: true, write: () => undefined, read: () => {} });

const BASE64: IfcxValue = {
  dataType: 'String', form: { name: 'base64', pattern: /^[A-Za-z0-9+/]*={0,2}$/, accepts: value => value.length % 4 === 0 },
};
const SHA256: IfcxValue = { dataType: 'String', form: { name: '64 kleine hextekens', pattern: /^[0-9a-f]{64}$/ } };

export const METADATA_LEFT_TO_OTHERS = ['name', 'description', 'number', 'client'] as const;
export const EMBEDDED_FILE_LEFT_TO_OTHERS = ['fileName', 'mediaType'] as const;

export const WORKPLAN_LAYOUT = {
  workplan: [
    renamed(own('name'), 'name'),
    renamed(own('description'), 'description'),
    START,
    FINISH,
    renamed(own('calendar'), 'calendar'),
    STATUS_DATE,
    ...STRUCTURE_DOCUMENT_FIELDS,
  ],
  metadata: [
    ...METADATA_LEFT_TO_OTHERS.map(unwritten),
    renamed(own('author'), 'author'),
    renamed(own('company'), 'organization'),
    renamed(own('createdAt'), 'createdAt'),
    renamed(own('modifiedAt'), 'modifiedAt'),
    own('contact'),
    {
      key: 'logo', value: LOGO_DATA_URL, optional: true,
      write: s => (s.project.logo ? `data:${s.project.logo.mime};base64,${s.project.logo.data}` : undefined),
      read: (v, t) => {
        const match = typeof v === 'string' ? /^data:([^;]+);base64,(.+)$/.exec(v) : null;
        const logo = match ? logoFromStored(match[1], match[2]) : undefined;
        if (logo) t.project.logo = logo;
      },
    },
  ],
  p6Source: [
    { key: 'project', value: NON_EMPTY_TEXT, write: s => s.p6Source?.project, read: (v, t) => { if (typeof v === 'string') t.p6Source.project = v; } },
  ],
  source: [
    { key: 'encoding', value: enumOf(['base64']), write: s => (s.p6Source ? 'base64' : undefined), read: () => {} },
    { key: 'data', value: BASE64, write: s => s.p6Source?.data, read: (v, t) => { if (typeof v === 'string') t.p6Source.data = v; } },
    ...EMBEDDED_FILE_LEFT_TO_OTHERS.map(unwritten),
    {
      key: 'byteLength', value: integer(0), optionalForOthers: true,
      write: s => s.p6Source?.byteLength, read: (v, t) => { if (typeof v === 'number') t.p6Source.byteLength = v; },
    },
    {
      key: 'sha256', value: SHA256, optionalForOthers: true,
      write: s => s.p6Source?.sha256, read: (v, t) => { if (typeof v === 'string') t.p6Source.sha256 = v; },
    },
  ],
  own: [
    own('formatVersion'),
    own('projectId'),
    { key: 'project', value: IDENTITY_PATH, write: s => s.projectPath, read: () => {} },
    PRECISE_START,
    PRECISE_FINISH,
    own('ifcSchema'),
    own('wbsAutoNumber'),
    own('defaultTaskDurationUnit'),
    own('timeModel'),
    own('minuteModelPending'),
    own('importPristine'),
    own('literalCalendars'),
    ...PROJECT_SETTINGS_FIELDS, ...SCHEDULING_FIELDS, ...BASELINE_SET_FIELDS,
    LIBRARY_HEAD,
  ],
} as const satisfies Record<string, readonly DocumentField[]>;
