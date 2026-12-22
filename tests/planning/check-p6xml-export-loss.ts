import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { installDOMParser } from './xmldom-shim';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { detectXerExportLoss } from '@/services/xerExportLoss';
import { exportP6XmlLossNotice, type P6XmlLossInput } from '@/state/p6XmlExportNotice';
import { withSchedulingProfileNotice } from '@/state/schedulingProfileNotice';
import { writeP6XML, writeP6XMLWithReport } from '@/services/p6/p6xmlWriter';
import { parseOpenedFile } from '@/services/formatRegistry';
import { createDefaultProject } from '@/state/defaults';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import { activeImportResult, type ImportResult, type OpenedImport } from '@/services/importTypes';
import { DEFAULT_WORK_RULE } from '@/types/workRule';
import { readP6XML } from '@/services/p6/p6xmlReader';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { Sequence } from '@/types/sequence';
import type { Resource } from '@/types/resource';
import { checkVoltooid } from './checkKit';

declare const process: { exit(code: number): never };

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
}
installDOMParser();

const X = 'notifications.exportXerLossItem.';
const P = 'notifications.exportP6XmlLossItem.';
const p6 = builtInProfile('p6');
const calendar: WorkCalendar = {
  id: 'cal', name: 'Werkweek', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 8, workEndHour: 16, hoursPerDay: 8, holidays: [],
};
const task = (name: string, extra: Partial<Task> = {}, time: Partial<Task['time']> = {}): Task => ({
  id: name, name, description: '', wbsCode: name, taskType: 'CONSTRUCTION', status: 'NOT_STARTED', isMilestone: false,
  priority: 500, parentId: null, childIds: [], resourceIds: [],
  time: { ...createDefaultTaskTime('2026-06-01', 3), ...time }, ...extra,
});
const p6Project = { schedulingProfile: p6, schedulingOptions: { totalFloatMode: 'finish' as const }, progressMode: 'RETAINED_LOGIC' as const };
const input = (extra: Partial<P6XmlLossInput> = {}): P6XmlLossInput => ({
  project: p6Project, calendars: [calendar], tasks: [task('Gewoon')], sequences: [], resources: [], assignments: [],
  baselineCount: 0, ...extra,
});
const lines = (value: P6XmlLossInput, categories: Parameters<typeof exportP6XmlLossNotice>[1] = []) =>
  exportP6XmlLossNotice(value, categories)?.detailLines?.map(l => `${l.messageKey}${l.params ? `:${l.params.count}` : ''}`) ?? [];
const one = (label: string, value: Partial<P6XmlLossInput>, want: string[]) => eq(label, lines(input(value)), want);

eq('niets verloren: geen melding', exportP6XmlLossNotice(input()), null);
const head = exportP6XmlLossNotice(input({ baselineCount: 1 }));
eq('kop, duur en soort', [head?.messageKey, head?.severity, head?.durationMs], ['notifications.exportP6XmlLoss', 'info', 15000]);
one('baseline', { baselineCount: 2 }, [`${P}baselines:2`]);
eq('OPS-profiel: het advies, geen tweede regel', lines(input({ project: {} }), ['schedule-options-and-provenance']), [`${X}schedulingRules`]);
eq('P6-profiel: de rekenopties gaan mee', lines(input(), ['schedule-options-and-provenance']), []);
eq('P6-profiel met nivellering: die kent P6 niet', lines(input({ project: { ...p6Project, schedulingOptions: { ...p6Project.schedulingOptions, leveling: { levelAllResources: true } } } })), [`${P}schedulingOptions`]);
eq('P6-profiel met speling "automatisch": die kent P6 niet', lines(input({ project: { schedulingProfile: p6 } })), [`${P}schedulingOptions`]);

const summary = task('Fase', { isSummary: true, childIds: ['Kind'], description: 'Tekst', constraint: { type: 'SNET', date: '2026-06-02' }, constraint2: { type: 'FNLT', date: '2026-06-09' } } as Partial<Task>);
const kind = task('Kind', { parentId: 'Fase', description: 'Gaat mee' });
const seq = (id: string, extra: Partial<Sequence>): Sequence => ({ id, predecessorId: 'Gewoon', successorId: 'Kind', type: 'FINISH_START', lagDays: 0, ...extra });
one('samenvattingstaak', { tasks: [summary, kind, task('Gewoon')], sequences: [seq('s', { predecessorId: 'Fase' })],
  assignments: [{ id: 'a', taskId: 'Fase', resourceId: 'r' }] as unknown as P6XmlLossInput['assignments'] },
[`${P}summaryRelations:1`, `${X}summaryAssignments:1`, `${X}summaryConstraints:2`, `${X}taskDescriptions:1`]);
one('eigen kalender op een samenvattingstaak', { tasks: [
  task('Fase', { isSummary: true, childIds: ['Kind'], calendarId: 'fase' }), task('Projectkalender', { isSummary: true, calendarId: 'cal' }), kind,
] }, [`${X}summaryCalendars:1`]);
one('aangepaste codes', { changedIds: 2 }, [`${X}changedIds:2`]);
one('lags', { sequences: [seq('p', { lagPercent: 50 }), seq('e', { lagUnit: 'ELAPSEDTIME' })] }, [`${X}percentLags:1`, `${X}elapsedLags:1`]);
one('taken', { tasks: [
  task('Klok', {}, { durationType: 'ELAPSEDTIME' }),
  task('Hand', { manuallyScheduled: true }),
  task('Hangmat', { isHammock: true }),
  task('Vlag', { isMilestone: true }),
  task('Plicht', { isMilestone: true, mandatory: true }, { scheduleDuration: 0 }),
  task('Niveau', { levelingDelay: 2 }),
  task('Stop', {}, { stop: '2026-06-02' }),
  task('Tijd', { deadline: '2026-06-09' } as Partial<Task>),
  task('Extern', { externalLinks: [{}] } as unknown as Partial<Task>),
  task('Code', { activityCodes: { d: 'x' } }),
  task('Veld', { customFields: { w: 'x' } }),
  task('Ontwerp', { taskType: 'DESIGN' as Task['taskType'] }),
  task('Hoog', { priority: 700 }),
  task('Notitie', { notes: [{ id: 'n', text: 'x', done: false }] } as unknown as Partial<Task>),
] }, [`${X}elapsedDurations:1`, `${X}manualTasks:1`, `${X}durationMilestones:1`, `${X}mandatoryMilestones:1`,
  `${X}levelingDelays:1`, `${P}suspendResume:1`, `${X}deadlines:1`, `${X}externalLinks:1`, `${X}activityCodes:1`, `${X}customFields:1`,
  `${X}taskCategories:1`, `${P}priorities:1`, `${P}notes:1`]);
one('taakkleur', { tasks: [task('Kleur', { color: '#123456' })] }, [`${P}visualDetails`]);
one('resourcekleur en -beschrijving samen één regel', { resources: [{ id: 'r', type: 'LABOR', color: '#abcdef', description: 'Graafmachine' }] as Resource[] }, [`${P}visualDetails`]);
one('lege waarden geven geen verliesmelding', { tasks: [task('Leeg', { color: ' ' })], resources: [{ id: 'r', type: 'LABOR', color: '', description: ' ' }] as Resource[] }, []);
one('resources en kalender', {
  resources: [{ id: 'c', type: 'CREW' }, { id: 'o', type: 'SUBCONTRACTOR' }, { id: 'l', type: 'LABOR', libraryOrigin: {} }] as unknown as Resource[],
  calendars: [{ ...calendar, holidays: [{ name: 'Kerst', startDate: '2026-12-25' }] } as unknown as WorkCalendar],
  project: { ...p6Project, author: 'A' },
}, [`${P}resourceTypes:2`, `${X}libraryLinks:1`, `${X}holidayNames:1`, `${P}projectDetails`]);
one('alleen een projectbeschrijving gaat mee', { project: { ...p6Project, description: 'Tekst' } as P6XmlLossInput['project'] }, []);
one('eigen taaktype gaat mee', { tasks: [task('Inkoop', { taskType: 'USERDEFINED' as Task['taskType'], customTaskTypeId: 'x' })] }, []);
one('eigen taaktype op een samenvattingstaak gaat niet mee', {
  tasks: [task('Fase', { isSummary: true, childIds: ['Kind'], taskType: 'USERDEFINED' as Task['taskType'], customTaskTypeId: 'x' }), task('Kind', { parentId: 'Fase' })],
}, [`${X}taskCategories:1`]);
one('projectstandaard gelijk aan de P6-standaard', { project: { ...p6Project, defaultWorkRule: DEFAULT_WORK_RULE } }, []);

const notes = [{ id: 'n', text: 'x', done: false }];
const detected = (extra: Record<string, unknown>) => detectXerExportLoss('p6', {
  sourceArchive: null, importMetadata: null, project: { schedulingProfile: p6 }, tasks: [], sequences: [], assignments: [],
  calendar: createDefaultCalendar(), resourceCalendars: [], activityCodeTypes: [], customFieldDefs: [], baselines: [], activeBaselineId: null, ...extra,
} as Parameters<typeof detectXerExportLoss>[1]).flatMap(w => w.categories);
eq('definities zonder taakwaarden', lines(input(), detected({
  activityCodeTypes: [{ id: 'd' }], customFieldDefs: [{ id: 'w' }],
})).filter(l => l.includes('Definitions')), [`${X}activityCodeDefinitions`, `${X}customFieldDefinitions`]);
eq('gemengd: de definities blijven genoemd', lines(input({ tasks: [task('Code', { activityCodes: { d: 'x' } })] }), ['activity-codes']),
  [`${X}activityCodes:1`, `${X}activityCodeDefinitions`]);
eq('notitie: detector en melding zijn het eens', [
  detected({ tasks: [task('N', { notes } as unknown as Partial<Task>)] }).includes('notes'),
  lines(input({ tasks: [task('N', { notes } as unknown as Partial<Task>)] })),
], [true, [`${P}notes:1`]]);
eq('broninformatie: één regel', lines(input(), ['exact-source-bytes', 'typed-diagnostics']), [`${X}sourceDetails`]);

const project = { ...createDefaultProject(), startDate: '2026-06-01', statusDate: '2026-06-01' };
const xml = writeP6XML(project, calendar, [
  task('Met duur', { isMilestone: true }, { durationMinutes: 2400, scheduleDuration: 5, remainingTime: 2 }),
  task('Nul', { isMilestone: true, milestoneKind: 'FINISH' }, { durationMinutes: 0, scheduleDuration: 0 }),
], [], [], []);
const activity = (name: string) => xml.split('<Activity>').find(part => part.includes(`<Name>${name}</Name>`)) ?? '';
const tag = (name: string, field: string) => new RegExp(`<${field}>([^<]*)</${field}>`).exec(activity(name))?.[1];
eq('mijlpaal met duur: gewone activiteit met duur en rest',
  [tag('Met duur', 'Type'), Number(tag('Met duur', 'PlannedDuration')), Number(tag('Met duur', 'RemainingDuration'))], ['Task Dependent', 40, 16]);
eq('nulduur-mijlpaal blijft mijlpaal', tag('Nul', 'Type'), 'Finish Milestone');
const hammockXml = writeP6XML(project, calendar, [task('Hangmat', { isHammock: true })], [], [], []);
eq('hammock: Level of Effort, en terug een hammock', [
  /<Type>Level of Effort<\/Type>/.test(hammockXml), readP6XML(hammockXml).tasks.find(t => t.name === 'Hangmat')?.isHammock,
], [true, true]);
eq('de rekenopties staan in <ScheduleOptions>', /<ScheduleOptions>[\s\S]*<RelationshipLagCalendar>/.test(xml), true);

{
  const phase = (id: string, wbsCode: string, child: string) => task(id, { wbsCode, isSummary: true, childIds: [child], calendarId: 'fase' });
  const written = writeP6XMLWithReport(project, calendar, [
    phase('Fase 1', 'F', 'a'), task('a', { wbsCode: 'DUP', parentId: 'Fase 1' }),
    phase('Fase 2', 'F', 'b'), task('b', { wbsCode: 'DUP ', parentId: 'Fase 2' }),
    task('c', { wbsCode: 'DUP-2' }), task('d', { wbsCode: '' }),
  ], [], [], [], [{ ...calendar, id: 'fase', name: 'Faseweek' }]);
  const back = readP6XML(written.xml);
  eq('codes zijn uniek, een eigen code blijft staan', [back.tasks.map(t => t.wbsCode), written.changedIds],
    [['F', 'DUP', 'F-2', 'DUP-3', 'DUP-2', 'A60'], 3]);
  eq('een kalender die alleen een samenvattingstaak gebruikt, blijft in het project', back.resourceCalendars?.map(c => c.name), ['Faseweek']);
}

const opened = await parseOpenedFile({ name: 'p.xml', text: xml }) as OpenedImport;
const results: ImportResult[] = [activeImportResult(opened)];
eq('P6 XML openen: profiel Primavera P6', [results[0].suggestedProfileId, results[0].project.schedulingProfile?.id], ['p6', 'p6']);
const own = withSchedulingProfileNotice(results, undefined, 'doc');
eq('P6 XML openen: de profielmelding zoals bij XER', [own?.messageKey, own?.params, own?.severity],
  ['notifications.schedulingProfileApplied', { profile: 'Primavera P6' }, 'info']);

{
  let captured: string | null = null;
  const g = globalThis as any;
  g.window = g.window ?? {};
  g.Blob = class { constructor(parts: unknown[]) { captured = parts.join(''); } };
  g.URL = g.URL ?? {};
  g.URL.createObjectURL = () => 'blob:test';
  g.URL.revokeObjectURL = () => { };
  g.document = { createElement: () => ({ href: '', download: '', click() { } }) };
  const { useAppStore } = await import('@/state/appStore');
  useAppStore.getState().addTask({ name: 'Erft' });
  useAppStore.setState(state => {
    state.project.schedulingProfile = p6;
    state.project.defaultWorkRule = 'FIXED_WORK';
    state.resources = [{ ...state.resources[0], id: 'kraan', name: 'Kraan', type: 'EQUIPMENT', maxUnits: 1,
      availabilitySteps: [{ from: '2026-06-08', maxUnits: 2 }] } as Resource];
    state.ui.notifications = [];
  });
  const result = await useAppStore.getState().exportAs('p6');
  const notice = useAppStore.getState().ui.notifications.find(n => n.messageKey === 'notifications.exportP6XmlLoss');
  const noticed = notice?.detailLines?.map(l => l.messageKey) ?? [];
  eq('route: export geslaagd', [result.ok, captured !== null], [true, true]);
  eq('route: de melding noemt capaciteit, niet de projectstandaard', [
    noticed.includes(`${P}capacitySteps`), noticed.some(key => key.endsWith('.defaultWorkRule')),
  ], [true, false]);
  const back = readP6XML(captured!);
  eq('route: na heropenen is de capaciteitsstap weg', back.resources.find(r => r.name === 'Kraan')?.availabilitySteps, undefined);
  eq('route: na heropenen is de projectstandaard terug en de taak erft', [back.project.defaultWorkRule, back.tasks.find(t => t.name === 'Erft')?.workRule], ['FIXED_WORK', undefined]);
}

if (diffs.length === 0) {
  console.log(`OK  p6xml-export-loss: ${checks} checks groen`);
  checkVoltooid();
  process.exit(0);
}
console.log(`XX  p6xml-export-loss: ${diffs.length} afwijking(en) van ${checks}`);
for (const d of diffs) console.log(`   - ${d}`);
process.exit(1);
