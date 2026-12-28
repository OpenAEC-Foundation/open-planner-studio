import type { Command, CommandResult } from './command';
import { bindExpectedDoc, buildEnvelope, commandError } from './runtime';
import { screenText } from './screen';
import { CONTACT_SCHEMA, isIsoDate, LOGO_SCHEMA, parseProjectSettings, PROJECT_SETTINGS_SCHEMA } from './projectSettings';
import { CALENDAR_GENERATE_SCHEMA } from './calendarsAndProject';
import { computeGenerateSpan, type HolidayGenParams } from '@/engine/calendar/generateCalendarHolidays';
import { buildGeneratedCalendar } from '@/utils/projectTemplates';
import { shiftPresetPatch, type ShiftPresetKey } from '@/utils/shiftPresets';
import { withDefaultOptions } from '@/state/schedulingProfileDraft';
import type { ProjectContact } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';

const SHIFTS: readonly ShiftPresetKey[] = ['day', 'two-shift', 'three-shift', 'night', 'continuous'];

export function newProjectCalendar(holidays: HolidayGenParams, shift: ShiftPresetKey, startDate: string, endDate: string, name: string | undefined): WorkCalendar {
  const calendar = buildGeneratedCalendar(holidays, computeGenerateSpan(startDate || endDate, endDate || undefined), name);
  if (shift === 'day') return calendar;
  const patch = shiftPresetPatch(shift);
  return {
    ...calendar,
    workTime: patch.workTime, shift: patch.shift, workDays: patch.workDays,
    workStartHour: patch.workStartHour, workEndHour: patch.workEndHour, hoursPerDay: patch.hoursPerDay,
  };
}

interface NewProjectParams {
  name?: string; description?: string; author?: string; company?: string;
  contact?: ProjectContact; logo?: unknown;
  startDate?: string; endDate?: string; showContractWeeks?: boolean; contractStartDate?: string;
  defaultTaskDurationUnit?: 'days' | 'hours';
  holidays?: { country: HolidayGenParams['country']; region?: string; bouwvak?: HolidayGenParams['bouwvak'] };
  shift?: ShiftPresetKey; phases?: string[];
  schedulingProfile?: unknown; schedulingOptions?: unknown; companyId?: string;
}

export const newProjectCommand: Command = {
  id: 'project.new',
  keywords: ['new project', 'wizard', 'start project', 'template', 'phases', 'create project'],
  description:
    'Start a new project in a new active tab, as New project does in the app: project details, a calendar with ' +
    'generated holidays and working hours, top-level `phases` as tasks, and the calculation profile. Needs ' +
    '`startDate` or `endDate` (only `endDate`: the plan is laid out to finish then). `companyId` links it to a ' +
    'company of the resource library, whose house style then fills company, contact and logo. Later calls go to ' +
    'the new tab. For an empty document use file.new.',
  policy: 'tab',
  params: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      description: { type: 'string' },
      author: { type: 'string' },
      company: { type: 'string' },
      contact: CONTACT_SCHEMA,
      logo: LOGO_SCHEMA,
      startDate: { type: 'string', description: 'YYYY-MM-DD.' },
      endDate: { type: 'string', description: 'YYYY-MM-DD.' },
      showContractWeeks: { type: 'boolean' },
      contractStartDate: PROJECT_SETTINGS_SCHEMA.contractStartDate,
      defaultTaskDurationUnit: PROJECT_SETTINGS_SCHEMA.defaultTaskDurationUnit,
      holidays: { ...CALENDAR_GENERATE_SCHEMA, description: 'Holidays of the project calendar; left out = none (`country: "none"`).' },
      shift: { type: 'string', enum: [...SHIFTS], description: 'Working hours: day (default, Mon-Fri 07:00-16:00) or a shift pattern.' },
      phases: { type: 'array', items: { type: 'string', pattern: '\\S' }, description: 'Names of the top-level tasks to start with.' },
      schedulingProfile: PROJECT_SETTINGS_SCHEMA.schedulingProfile,
      schedulingOptions: PROJECT_SETTINGS_SCHEMA.schedulingOptions,
      companyId: { type: 'string', minLength: 1 },
    },
    additionalProperties: false,
  },
  run: (params, ctx): CommandResult => {
    const p = params as NewProjectParams;
    const startDate = p.startDate ?? '';
    const endDate = p.endDate ?? '';
    if (!startDate && !endDate) return commandError(ctx, 'VALIDATION', 'project.new needs `startDate` or `endDate`.');
    for (const [key, value] of [['startDate', startDate], ['endDate', endDate]] as const) {
      if (value && !isIsoDate(value)) return commandError(ctx, 'VALIDATION', `\`${key}\` must be an existing ISO date (YYYY-MM-DD).`);
    }
    if (startDate && endDate && endDate < startDate) return commandError(ctx, 'VALIDATION', '`endDate` lies before `startDate`.');
    const settings = parseProjectSettings({
      ...(p.logo !== undefined ? { logo: p.logo } : {}),
      ...(p.contractStartDate !== undefined ? { contractStartDate: p.contractStartDate } : {}),
      ...(p.schedulingProfile !== undefined ? { schedulingProfile: p.schedulingProfile } : {}),
      ...(p.schedulingOptions !== undefined ? { schedulingOptions: p.schedulingOptions } : {}),
    });
    if (typeof settings === 'string') return commandError(ctx, 'VALIDATION', settings);
    const s = ctx.app.store.getState();
    const company = p.companyId === undefined ? undefined : s.companies.find((c) => c.id === p.companyId);
    if (p.companyId !== undefined && !company) return commandError(ctx, 'NOT_FOUND', `Unknown company '${p.companyId}'; library.list shows the companies.`);
    const holidays: HolidayGenParams = p.holidays
      ? { country: p.holidays.country, region: p.holidays.region, bouwvak: p.holidays.bouwvak ?? 'geen' }
      : { country: 'none', bouwvak: 'geen' };
    const calendarName = screenText(s.ui.constructionMode ? 'calendar.defaultConstructionName' : 'calendar.defaultStandardName', 'common');
    const style = company?.style;
    s.createNewProject({
      name: p.name ?? '',
      description: p.description,
      author: p.author,
      company: style ? company.name : p.company,
      contact: style ? style.contact : p.contact,
      logo: style ? style.logo : settings.logo,
      startDate, endDate,
      showContractWeeks: p.showContractWeeks,
      contractStartDate: settings.contractStartDate,
      calendar: newProjectCalendar(holidays, p.shift ?? 'day', startDate, endDate, calendarName),
      phaseNames: (p.phases ?? []).map((name) => name.trim()),
      defaultTaskDurationUnit: p.defaultTaskDurationUnit,
      schedulingProfile: settings.schedulingProfile,
      schedulingOptions: p.schedulingOptions !== undefined ? settings.schedulingOptions : withDefaultOptions(settings.schedulingProfile),
    });
    if (company) ctx.app.store.getState().bindProjectToCompany(company.id);
    bindExpectedDoc(ctx);
    const after = ctx.app.store.getState();
    return {
      ok: true,
      envelope: buildEnvelope(ctx),
      data: { documentId: after.activeDocumentId, name: after.project.name, tasks: after.tasks.length, companyId: after.project.companyId ?? null },
    };
  },
};
