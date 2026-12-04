import { useAppStore } from '@/state/appStore';
import {
  formatMeasuredDurationText, formatRemainingDurationText, formatTaskDurationText, shownSplitAmount,
  type DurationTextFormat,
} from '@/utils/taskDuration';
import {
  externalLagHoursPerDay, formatLagShort, lagCalendarHoursPerDay, parseLagInput, sameLagInput,
} from '@/utils/lagFormat';
import { formatExternalLagShort, sameExternalLagInput } from '@/engine/taskGrid/relationFormat';
import { enteredAfterWorkMinutes, snapEnteredMinutes } from '@/engine/scheduler/splitEdit';
import { buildTaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import { buildRelationCellItems } from '@/engine/taskGrid/relationCell';
import { planRelationSet, type ParsedRelationToken } from '@/engine/taskGrid/relationPlan';
import { computeScheduleHealth, type ReportContext } from '@/engine/reports';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import type { TaskColumnContext } from '@/types/taskGrid';
import type { WorkCalendar } from '@/types/calendar';
import { checkVoltooid } from './checkKit';

declare const process: { exit(code: number): never };

const failures: string[] = [];
let checks = 0;
function same(label: string, got: unknown, want: unknown): void {
  checks++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) failures.push(`${label}: verwacht ${b}, kreeg ${a}`);
}

const nl: DurationTextFormat = { suffixes: { day: 'd', hour: 'u', minute: 'm' }, locale: 'nl' };
const days: DurationTextFormat = { ...nl, display: 'days' };
const hours: DurationTextFormat = { ...nl, display: 'hours' };

same('duur: Altijd dagen toont een urentaak alleen in dagen', formatMeasuredDurationText({ unit: 'hours', minutes: 240 }, 8, days), '0,5d');
same('duur: Altijd dagen rondt af op twee decimalen', formatMeasuredDurationText({ unit: 'hours', minutes: 450 }, 8, days), '0,94d');
same('duur: Altijd dagen bij een dagtaak blijft dagen', formatMeasuredDurationText({ unit: 'days', days: 2.5 }, 8, days), '2,5d');
same('duur: Altijd uren toont een dagtaak alleen in uren', formatMeasuredDurationText({ unit: 'days', days: 2.5 }, 8, hours), '20u');
same('duur: Altijd uren toont anderhalf uur als decimale uren, zonder minuten', formatMeasuredDurationText({ unit: 'days', days: 0.1875 }, 8, hours), '1,5u');
same('duur: Altijd uren rondt af op twee decimalen', formatMeasuredDurationText({ unit: 'hours', minutes: 100 }, 8, hours), '1,67u');
same('duur: Automatisch houdt uren en minuten', formatMeasuredDurationText({ unit: 'hours', minutes: 90 }, 8, nl), '1u 30m');
same('duur: Automatisch houdt de eigen eenheid', [
  formatMeasuredDurationText({ unit: 'hours', minutes: 750 }, 8, nl),
  formatMeasuredDurationText({ unit: 'days', days: 3 }, 8, nl),
], ['12u 30m', '3d']);
same('duur: zonder uren per dag geen getal', formatMeasuredDurationText({ unit: 'hours', minutes: 240 }, 0, days), '—');

const S = () => useAppStore.getState();
S().newProject();
S().setProject({ name: 'Duurweergave dagen', startDate: '2026-06-01' });
const voor = S().addTask({ name: 'Voorganger' });
const uur = S().addTask({ name: 'Urentaak' });
const kal = S().addTask({ name: 'Kalendertijd' });
{
  const u = S().tasks.find(t => t.id === uur)!;
  S().updateTask(uur, { time: { ...u.time, durationUnit: 'hours', durationMinutes: 2400 } });
  const k = S().tasks.find(t => t.id === kal)!;
  S().updateTask(kal, { time: { ...k.time, durationUnit: 'hours', durationMinutes: 1440, durationType: 'ELAPSEDTIME' } });
}
S().addSequence({ predecessorId: voor, successorId: uur, type: 'FINISH_START', lagDays: 0, lagMinutes: 240 });
S().runCPM();
S().setStatusDate('2026-06-03');
S().setActualStart(uur, '2026-06-01');
S().setTaskProgress(uur, 0.25);
S().runCPM();
const byId = (id: string) => S().tasks.find(t => t.id === id)!;

same('rest: Automatisch in de eigen maat', formatRemainingDurationText(byId(uur), 8, nl), '30u');
same('rest: Altijd dagen in dagen', formatRemainingDurationText(byId(uur), 8, days), '3,75d');
same('rest: kalendertijd rekent met 24 uur per dag', formatRemainingDurationText(byId(kal), 8, days), '1d');
same('duur: kalendertijd rekent met 24 uur per dag', formatTaskDurationText(byId(kal), 8, days), '1d');

same('lag: Automatisch toont minuten als uren', formatLagShort({ lagDays: 0, lagMinutes: 240 }, 'u'), '+4u');
same('lag: Altijd dagen rekent om met de uren per dag', formatLagShort({ lagDays: 0, lagMinutes: 240 }, 'u', { display: 'days', hoursPerDay: 8 }), '+0.5d');
same('lag: een negatieve lag houdt zijn teken', formatLagShort({ lagDays: 0, lagMinutes: -120 }, 'u', { display: 'days', hoursPerDay: 8 }), '-0.25d');
same('lag: een korte voorloop die op nul afrondt houdt zijn minteken', formatLagShort({ lagDays: 0, lagMinutes: -1 }, 'u', { display: 'days', hoursPerDay: 8 }), '-0d');
same('lag: kalendertijd rekent met 24 uur per dag', formatLagShort({ lagDays: 0, lagMinutes: 720, lagUnit: 'ELAPSEDTIME' }, 'u', { display: 'days', hoursPerDay: 8 }), '+0.5ed');
same('lag: een daglag blijft bij Altijd dagen', formatLagShort({ lagDays: 2 }, 'u', { display: 'days', hoursPerDay: 8 }), '+2d');
same('lag: een daglag rondt bij Altijd dagen af op twee decimalen', formatLagShort({ lagDays: 0.333333 }, 'u', { display: 'days', hoursPerDay: 8 }), '+0.33d');
same('lag: zonder weergavekeuze houdt een daglag zijn volle precisie', formatLagShort({ lagDays: 0.333333 }, 'u'), '+0.333333d');
same('lag: Altijd uren rekent een daglag om', formatLagShort({ lagDays: 2 }, 'h', { display: 'hours', hoursPerDay: 8 }), '+16h');
same('lag: een percentage blijft een percentage', formatLagShort({ lagDays: 0, lagPercent: 50 }, 'u', { display: 'days', hoursPerDay: 8 }), '+50%');
same('lag: geen lag blijft leeg', formatLagShort({ lagDays: 0 }, 'u', { display: 'days', hoursPerDay: 8 }), '');
same('lag: zonder uren per dag geen omrekening', formatLagShort({ lagDays: 0, lagMinutes: 240 }, 'u', { display: 'days', hoursPerDay: Number.NaN }), '+4u');
same('lag: de getoonde dagen lezen terug als dezelfde dagen', parseLagInput('+0.5d'), { lagDays: 0.5, lagUnit: undefined, lagPercent: undefined, lagMinutes: undefined });
same('externe lag: Altijd dagen', formatExternalLagShort({ lagMinutes: 240 }, 'u', { display: 'days', hoursPerDay: 8 }), '+0.5d');
same('externe lag: Automatisch', formatExternalLagShort({ lagMinutes: 240 }, 'u'), '+4u');

{
  const project = S().calendar;
  const tien: WorkCalendar = { ...project, id: 'tien', hoursPerDay: 10 };
  const zes: WorkCalendar = { ...project, id: 'zes', hoursPerDay: 6 };
  const calendarOf = (id: string) => (id === 'p' ? tien : id === 's' ? zes : undefined);
  const seq = { predecessorId: 'p', successorId: 's' };
  same('lagkalender: voorganger, opvolger, project, 24 uur', [
    lagCalendarHoursPerDay(seq, 'predecessor', project, calendarOf),
    lagCalendarHoursPerDay(seq, undefined, project, calendarOf),
    lagCalendarHoursPerDay(seq, 'successor', project, calendarOf),
    lagCalendarHoursPerDay(seq, 'projectDefault', project, calendarOf),
    lagCalendarHoursPerDay(seq, '24hour', project, calendarOf),
    lagCalendarHoursPerDay({ predecessorId: 'x', successorId: 'y' }, 'predecessor', project, calendarOf),
  ], [10, 10, 6, project.hoursPerDay, 24, project.hoursPerDay]);
  same('externe lagkalender: eigen taak, project, 24 uur', [
    externalLagHoursPerDay('predecessor', project, tien),
    externalLagHoursPerDay('successor', project, tien),
    externalLagHoursPerDay('projectDefault', project, tien),
    externalLagHoursPerDay('24hour', project, tien),
  ], [10, 10, project.hoursPerDay, 24]);
}

{
  const s = S();
  const context: TaskColumnContext = {
    projectId: s.project.id,
    tasksById: new Map(s.tasks.map(t => [t.id, t] as const)),
    relationIndex: buildTaskRelationIndex(s.tasks, s.sequences),
    assignmentsByTaskId: new Map(),
    resourcesById: new Map(),
    baselinesById: new Map(),
    scheduleStale: false,
    durationDisplay: 'days',
    lagHoursPerDay: () => 8,
  };
  const items = buildRelationCellItems({
    ownerTaskId: uur,
    direction: 'predecessor',
    entries: context.relationIndex.predecessorsByTaskId.get(uur) ?? [],
    context,
  });
  const wbs = byId(voor).wbsCode;
  same('relatiecel: de tekst toont de lag in dagen', items.map(i => i.label), [`${wbs} FS+0.5d`]);
  same('relatiecel: het klembord houdt de opgeslagen lag', items.map(i => i.clipboardText), [`${wbs} FS+4u`]);
  const token = items[0].parsedToken as Extract<ParsedRelationToken, { kind: 'internal' }>;
  same('relatiecel: het token kent de getoonde lagtekst', [token.lagText, token.shownLagText], ['+0.5d', '+0.5d']);

  const plan = (tokens: readonly ParsedRelationToken[]) => planRelationSet({
    tasks: s.tasks, sequences: s.sequences, ownerTaskId: uur, direction: 'predecessor', tokens,
  });
  const ongewijzigd = plan([token]);
  same('relatieplan: een ongewijzigde getoonde lag verandert niets', ongewijzigd.ok && ongewijzigd.value.changed, false);
  const gewijzigd = plan([{ ...token, lagText: '+1d' }]);
  const update = gewijzigd.ok ? gewijzigd.value.sequenceUpdates[0]?.sequence : undefined;
  same('relatieplan: een getypte lag wordt de nieuwe lag', update && [update.lagDays, update.lagMinutes], [1, undefined]);
  const zonderTekst = plan([{ ...token, shownLagText: undefined, lagText: '+0.5d' }]);
  const omgezet = zonderTekst.ok ? zonderTekst.value.sequenceUpdates[0]?.sequence : undefined;
  same('relatieplan: zonder getoonde tekst geldt de getypte tekst', omgezet && [omgezet.lagDays, omgezet.lagMinutes], [0.5, undefined]);
  for (const herhaald of ['+0.50d', '+0,5d', '0.500d']) {
    const opnieuw = plan([{ ...token, lagText: herhaald }]);
    same(`relatieplan: dezelfde getoonde lag opnieuw getypt (${herhaald}) verandert niets`, opnieuw.ok && opnieuw.value.changed, false);
  }
}

{
  const s = S();
  const ctx: ReportContext = {
    tasks: s.tasks, sequences: s.sequences, resources: s.resources, assignments: s.assignments,
    calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult, baseline: null,
    statusDate: s.project.statusDate, today: '2026-06-03', solveOptions: solveOptionsFor(s.project),
  };
  const health = computeScheduleHealth(ctx, { highFloatDays: 44, longDurationDays: 44, lagDays: 0.1, nearCriticalDays: 5 });
  const lang = health.checks.find(c => c.id === 'longLag')?.items[0]?.detail.lag;
  same('gezondheid: de lag reist als velden met de uren per dag van de lagkalender', lang && [lang.fields.lagMinutes, lang.hoursPerDay], [240, s.calendar.hoursPerDay]);
  same('gezondheid: Altijd dagen toont de lag in dagen', lang && formatLagShort(lang.fields, 'u', { display: 'days', hoursPerDay: lang.hoursPerDay }), '+0.5d');
}

{
  const voorXer = S().addTask({ name: 'XER-voorganger' });
  const naXer = S().addTask({ name: 'XER-opvolger' });
  const naElapsed = S().addTask({ name: 'XER-opvolger kalendertijd' });
  const xer = S().addSequence({ predecessorId: voorXer, successorId: naXer, type: 'FINISH_START', lagDays: 6, lagMinutes: 2880 });
  const elapsed = S().addSequence({
    predecessorId: voorXer, successorId: naElapsed, type: 'FINISH_START', lagDays: 6, lagMinutes: 2880, lagUnit: 'ELAPSEDTIME',
  });
  S().runCPM();
  const s = S();
  const solveOptions = solveOptionsFor(s.project);
  const ctxMet = (lagCalendar: 'predecessor' | '24hour'): ReportContext => ({
    tasks: s.tasks, sequences: s.sequences, resources: s.resources, assignments: s.assignments,
    calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult, baseline: null,
    statusDate: s.project.statusDate, today: '2026-06-03',
    solveOptions: { ...solveOptions, schedulingOptions: { ...solveOptions.schedulingOptions, lagCalendar } },
  });
  const langeLags = (lagCalendar: 'predecessor' | '24hour', lagDays: number) => {
    const health = computeScheduleHealth(ctxMet(lagCalendar), { highFloatDays: 44, longDurationDays: 44, lagDays, nearCriticalDays: 5 });
    return (health.checks.find(c => c.id === 'longLag')?.items ?? [])
      .filter(item => item.sequenceId === xer || item.sequenceId === elapsed)
      .map(item => [item.sequenceId === xer ? 'werk' : 'kalendertijd', item.detail.lag
        ? formatLagShort(item.detail.lag.fields, 'u', { display: 'days', hoursPerDay: item.detail.lag.hoursPerDay })
        : null]);
  };
  same('gezondheid: 48 uur lag op een 24-uurs lagkalender is 2 dagen, niet de 6 dagen van het terugvalveld', langeLags('24hour', 5), []);
  same('gezondheid: dezelfde lag boven een drempel van 1,9 dagen toont 2 dagen', langeLags('24hour', 1.9), [['werk', '+2d'], ['kalendertijd', '+2ed']]);
  same('gezondheid: kalendertijd telt 24 uur per dag, ook op de voorgangerkalender', langeLags('predecessor', 5), [['werk', '+6d']]);
  same('gezondheid: een drempel gelijk aan de lag meldt niets', langeLags('predecessor', 6), []);
}

for (const [same_, label] of [[sameLagInput, 'lag'], [sameExternalLagInput, 'externe lag']] as const) {
  same(`${label}: wissen of 0 zonder teken bij een getoonde -0d is een echte wijziging`, ['', '0', '0d', ' 0,0 d'].map(input => same_(input, '-0d')), [false, false, false, false]);
  same(`${label}: wissen of 0 zonder teken bij een getoonde +0d is een echte wijziging`, ['', '0', '0d'].map(input => same_(input, '+0d')), [false, false, false]);
  same(`${label}: dezelfde getekende nul blijft gelijk`, [same_('-0d', '-0d'), same_('-0', '-0d'), same_('-0,00d', '-0d'), same_('+0d', '+0d')], [true, true, true, true]);
  same(`${label}: een andere getekende nul is een wijziging`, same_('+0d', '-0d'), false);
  same(`${label}: geen lag en 0 zijn gelijk`, [same_('0', ''), same_('', '')], [true, true]);
  same(`${label}: een gelijkwaardige spelling van een gewone lag blijft gelijk`, [same_('0.5', '+0.5d'), same_('+0,50d', '+0.5d')], [true, true]);
}

{
  const voorKort = S().addTask({ name: 'Voorganger korte lag' });
  const naKort = S().addTask({ name: 'Opvolger korte lag' });
  const naVoorloop = S().addTask({ name: 'Opvolger korte voorloop' });
  S().addSequence({ predecessorId: voorKort, successorId: naKort, type: 'FINISH_START', lagDays: 0, lagMinutes: 1 });
  S().addSequence({ predecessorId: voorKort, successorId: naVoorloop, type: 'FINISH_START', lagDays: 0, lagMinutes: -1 });
  const s = S();
  const context: TaskColumnContext = {
    projectId: s.project.id,
    tasksById: new Map(s.tasks.map(t => [t.id, t] as const)),
    relationIndex: buildTaskRelationIndex(s.tasks, s.sequences),
    assignmentsByTaskId: new Map(),
    resourcesById: new Map(),
    baselinesById: new Map(),
    scheduleStale: false,
    durationDisplay: 'days',
    lagHoursPerDay: () => 8,
  };
  for (const [owner, shown] of [[naKort, '+0d'], [naVoorloop, '-0d']] as const) {
    const items = buildRelationCellItems({
      ownerTaskId: owner, direction: 'predecessor', entries: context.relationIndex.predecessorsByTaskId.get(owner) ?? [], context,
    });
    const token = items[0].parsedToken as Extract<ParsedRelationToken, { kind: 'internal' }>;
    same(`relatiecel: een lag van een minuut toont ${shown}`, token.shownLagText, shown);
    const plan = (lagText: string) => planRelationSet({
      tasks: s.tasks, sequences: s.sequences, ownerTaskId: owner, direction: 'predecessor', tokens: [{ ...token, lagText }],
    });
    for (const gewist of ['', '0', '0d']) {
      const result = plan(gewist);
      const update = result.ok ? result.value.sequenceUpdates[0]?.sequence : undefined;
      same(`relatieplan: "${gewist}" bij een getoonde ${shown} wist de lag`, update && [update.lagDays, update.lagMinutes ?? 0], [0, 0]);
    }
    const gelijk = plan(shown);
    same(`relatieplan: ${shown} opnieuw getypt houdt de lag van een minuut`, gelijk.ok && gelijk.value.changed, false);
  }
}

same('splitinvoer: een positieve invoer rondt nooit af naar geen pauze', snapEnteredMinutes(28.8, 60), 60);
same('splitinvoer: de getoonde 0,11 dag van een uur op 9 uur per dag wordt een uur', snapEnteredMinutes(0.11 * 540, 60), 60);
same('splitinvoer: nul blijft nul', snapEnteredMinutes(0, 60), 0);
same('splitinvoer: een gewone invoer rondt af op de dichtstbijzijnde stap', [snapEnteredMinutes(100, 60), snapEnteredMinutes(0.25 * 480, 60)], [120, 120]);
same('splitinvoer: dagstappen', snapEnteredMinutes(100, 480), 480);
same('splitinvoer: een heel kleine positieve pauze wordt een stap, geen verwijdering', snapEnteredMinutes(1e-9 * 480, 60), 60);
same('splitinvoer Na: onder het getoonde minimum wordt geweigerd (0,25 bij dagstappen)', enteredAfterWorkMinutes(0.25, 480, 0, 480), null);
same('splitinvoer Na: het getoonde minimum zelf mag (1 dag)', enteredAfterWorkMinutes(1, 480, 0, 480), 480);
same('splitinvoer Na: de getoonde 0,11 dag van een uur op 9 uur per dag wordt een uur', enteredAfterWorkMinutes(0.11, 540, 0, 60), 60);
same('splitinvoer Na: telt vanaf het eerdere werk', enteredAfterWorkMinutes(3, 480, 480, 480), 960);
same('splitinvoer Na: onder het minimum na eerder werk wordt geweigerd', enteredAfterWorkMinutes(1.5, 480, 480, 480), null);

same('splitlabel: Altijd dagen rekent werkminuten om naar dagen', shownSplitAmount({ workMinutes: 180, hoursPerDay: 8 }, 'days'), { hours: false, count: 0.38 });
same('splitlabel: een pauze van 30 minuten is 0,06 dag, geen twee kwartierstappen', shownSplitAmount({ workMinutes: 30, hoursPerDay: 8 }, 'days'), { hours: false, count: 0.06 });
same('splitlabel: Automatisch toont werkminuten als uren', shownSplitAmount({ workMinutes: 30, hoursPerDay: 8 }, 'auto'), { hours: true, count: 0.5 });
same('splitlabel: een stuk van 555 minuten is 1,16 dag', shownSplitAmount({ workMinutes: 555, hoursPerDay: 8 }, 'days'), { hours: false, count: 1.16 });
same('splitlabel: zonder uren per dag blijven het uren', shownSplitAmount({ workMinutes: 90, hoursPerDay: 0 }, 'days'), { hours: true, count: 1.5 });
same('splitlabel: een dagtelling blijft dagen', shownSplitAmount({ workdays: 2 }, 'days'), { hours: false, count: 2 });

if (failures.length > 0) {
  for (const f of failures) console.log(`   XX ${f}`);
  console.error(`\nTOTAAL: ${failures.length}/${checks} afwijking(en)`);
  process.exit(1);
}
console.log(`   OK ${checks} controles op de duurweergave in dagen (#1288)`);
console.log('\nTOTAAL: alles groen');
checkVoltooid();
process.exit(0);
