import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { historyDepthsForActiveScope } from '@/state/sessionHistory';
import { calendarResourceTools } from '@/services/mcp/tools/calendarResourceTools';
import { readTools } from '@/services/mcp/tools/readTools';
import { batchTools } from '@/services/mcp/tools/batchTool';
import { registerToolModules } from '@/services/mcp/toolRegistry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import type { McpContext, McpToolResult, McpToolOk } from '@/services/mcp/contracts';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { calendarForEngine, effectiveWorkTimeBands } from '@/utils/effectiveWorkTime';
import { parseDate } from '@/utils/dateUtils';
import { shiftPresetPatch } from '@/utils/shiftPresets';
import type { WorkCalendar } from '@/types/calendar';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { serializeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';

const store = useAppStore;
const S = () => store.getState();

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

registerToolModules([readTools, calendarResourceTools, batchTools]);

function ctx(): McpContext {
  return makeMcpContext(appStoreContext, {});
}

async function call(name: string, args: unknown): Promise<McpToolResult> {
  const def = [...calendarResourceTools, ...readTools, ...batchTools].find((t) => t.name === name);
  if (!def) throw new Error(`tool ontbreekt: ${name}`);
  return await def.handler(args, ctx());
}

async function dispatch(name: string, args: unknown): Promise<McpToolResult> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  }), ctx());
  const msg = JSON.parse(raw);
  assert(msg.result?.structuredContent, `verwacht MCP-resultaat voor ${name}: ${raw.slice(0, 400)}`);
  return msg.result.structuredContent;
}

function okData(res: McpToolResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : res.error}`);
  return (res as McpToolOk).data as any;
}

function rejections(res: McpToolResult): { id: string; reason: string }[] {
  return (res as McpToolOk).itemRejections ?? [];
}

async function readCalendar(id: string): Promise<any> {
  const cal = okData(await call('planner_get_calendars', {})).calendars.find((c: any) => c.id === id);
  assert(!!cal, `get_calendars kent '${id}' niet`);
  return cal;
}

const calById = (id: string): WorkCalendar => {
  const cal = S().calendars.find((c) => c.id === id);
  assert(!!cal, `kalender '${id}' ontbreekt`);
  return cal!;
};

const engineHoursPerDay = (cal: WorkCalendar): number => new CalendarEngine(calendarForEngine(cal)).hoursPerDay;

const FIELD_ROLE: Record<keyof WorkCalendar, 'id' | 'content' | 'ignored'> = {
  id: 'id',
  name: 'content',
  description: 'content',
  workDays: 'content',
  workStartHour: 'content',
  workEndHour: 'content',
  hoursPerDay: 'content',
  simpleBreakStartMinute: 'content',
  simpleBreakDurationMinutes: 'content',
  holidays: 'content',
  generation: 'content',
  workTime: 'content',
  boundedWorkingTimes: 'content',
  shift: 'content',
  libraryOrigin: 'ignored',
  workingExceptions: 'content',
  ifcTimePeriods: 'ignored',
  p6Source: 'ignored',
  p6NonWorkPenaltyDates: 'ignored',
  p6NonWorkPenaltyDatesState: 'ignored',
};
const CONTENT_FIELDS = (Object.keys(FIELD_ROLE) as (keyof WorkCalendar)[]).filter((k) => FIELD_ROLE[k] === 'content');

async function assertLiteralRoundTrip(srcId: string, label: string): Promise<void> {
  const src = await readCalendar(srcId);
  store.getState().newDocument();
  const res = await call('planner_update_calendar', { calendars: [{ ...src, create: true }] });
  assertEq(rejections(res), [], `${label}: geen enkele weigering op de letterlijke lezing`);
  const row = okData(res).calendars[0];
  assertEq(row.created, true, `${label}: aangemaakt in het tweede document`);
  const copy = await readCalendar(row.id);
  for (const field of CONTENT_FIELDS) {
    assertEq(copy[field], src[field], `${label}: veld \`${field}\` is letterlijk overgekomen`);
  }
  if (src.libraryOrigin !== undefined) {
    assert(row.ignoredFields?.includes('libraryOrigin'), `${label}: libraryOrigin wordt gemeld als ignoredFields`);
    assertEq(copy.libraryOrigin, undefined, `${label}: de bibliotheekstempel reist niet mee naar een ander document`);
  }
}

function reset(): void {
  S().newProject();
}

test('dagkalender met pauze, werkende uitzondering en bibliotheekstempel: letterlijk overzetbaar', async () => {
  reset();
  const cid = S().addCompany('Bouwbedrijf');
  S().bindProjectToCompany(cid);
  const srcId = S().addCalendar({
    name: 'Kantoor', description: 'met halfuur lunch', workDays: [1, 2, 3, 4, 5],
    workStartHour: 8, workEndHour: 17, hoursPerDay: 8.5,
    simpleBreakStartMinute: 750, simpleBreakDurationMinutes: 30,
    holidays: [{ name: 'Bouwvak', startDate: '2026-07-20', endDate: '2026-08-07' }],
    generation: { ruleSetId: 'NL', breakChoice: 'noord', generatedFromYear: 2025, generatedToYear: 2028 },
    workingExceptions: [{ name: 'Inhaalzaterdag', startDate: '2026-06-06', endDate: '2026-06-06' }],
  });
  S().promoteCalendarToPool(cid, calById(srcId));
  const src = await readCalendar(srcId);
  assert(src.libraryOrigin !== undefined && src.simpleBreakStartMinute === 750 && Array.isArray(src.workingExceptions),
    'testvoorwaarde: de lezing draagt pauze, werkende uitzondering en stempel');
  await assertLiteralRoundTrip(srcId, 'dagkalender');
});

test('uurkalender met werkende uitzondering mét eigen banden: letterlijk overzetbaar', async () => {
  reset();
  const preset = shiftPresetPatch('two-shift');
  const srcId = S().addCalendar({
    name: 'Ploegen', description: '', workDays: preset.workDays,
    workStartHour: preset.workStartHour, workEndHour: preset.workEndHour, hoursPerDay: preset.hoursPerDay,
    holidays: [], workTime: preset.workTime, shift: preset.shift,
    workingExceptions: [{ name: 'Zaterdagdienst', startDate: '2026-06-13', endDate: '2026-06-13', bands: [{ start: 420, end: 720 }] }],
  });
  await assertLiteralRoundTrip(srcId, 'uurkalender');
});

test('datumgebonden IFC-werkzaterdag letterlijk overzetten via de MCP-dispatcher', async () => {
  reset();
  const saturday = {
    name: 'Enige werkzaterdag', startDate: '2026-06-13', endDate: '2026-06-13',
    recurrence: 'WEEKLY' as const, weekdays: [6], bands: [{ start: 480, end: 720 }],
  };
  const id = S().addCalendar({
    name: 'Kalender uit IFC', description: '', workDays: [],
    workStartHour: 8, workEndHour: 12, hoursPerDay: 4, holidays: [], boundedWorkingTimes: [saturday],
  });
  S().addTask({ name: 'Taak met eigen kalender', calendarId: id });
  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const parsed = readIFC(ifc);
  S().applyLoadedProject(parsed, { filePath: null, recompute: false });
  const imported = S().calendars.find(calendar => calendar.name === 'Kalender uit IFC');
  assertEq(imported?.boundedWorkingTimes, [saturday], 'testvoorwaarde: de werkzaterdag komt uit een IFC-bestand');

  const sources = okData(await dispatch('planner_get_calendars', {})).calendars as WorkCalendar[];
  const source = sources.find(calendar => calendar.id === imported?.id);
  assert(source, 'de gelezen kalender zit in het MCP-antwoord');
  S().newDocument();
  const res = await dispatch('planner_update_calendar', { calendars: [{ ...source, create: true }] });
  assertEq(rejections(res), [], 'de ongewijzigde lezing mag naar het nieuwe document');
  const row = okData(res).calendars[0];
  assertEq(row.created, true, 'de kalender is in het nieuwe document aangemaakt');
  const copy = await readCalendar(row.id);
  for (const field of CONTENT_FIELDS) assertEq(copy[field], source![field], `veld ${field} kwam letterlijk over`);

  const engine = new CalendarEngine(calById(row.id));
  const minutesOn = (day: string) => engine.workMinutesBetween(new Date(`${day}T08:00:00Z`), new Date(`${day}T12:00:00Z`));
  assertEq(minutesOn('2026-06-06'), 0, 'de eerdere zaterdag blijft vrij');
  assertEq(minutesOn('2026-06-13'), 240, 'alleen op de geïmporteerde zaterdag staan vier werkuren');
  assertEq(minutesOn('2026-06-20'), 0, 'de volgende zaterdag blijft vrij');
  const cleared = await dispatch('planner_update_calendar', { calendars: [{ id: row.id, boundedWorkingTimes: [] }] });
  assertEq(rejections(cleared), [], 'een lege lijst wist de regels');
  assertEq(calById(row.id).boundedWorkingTimes, undefined, 'de kalender heeft geen datumgebonden regels meer');
});

test('MCP-datumbewerking bewaart IFC-bronklokken in opslag en crashherstel', async () => {
  reset();
  const saturday = {
    name: 'Werkzaterdag', startDate: '2026-06-13', endDate: '2026-06-13',
    recurrence: 'WEEKLY' as const, weekdays: [6], bands: [{ start: 480, end: 720 }],
  };
  const later = { ...saturday, startDate: '2026-07-11', endDate: '2026-07-11' };
  const name = 'Bronkalender met tijdzones';
  S().addCalendar({
    name, description: '', workDays: [], workStartHour: 8, workEndHour: 12, hoursPerDay: 4,
    holidays: [], boundedWorkingTimes: [saturday, later],
  });
  S().addTask({ name: 'Taak op de projectkalender' });
  let period = 0;
  const source = writeIFC(buildWriteIFCInput(S(), 'planOnly')).replace(
    /IFCTIMEPERIOD\('08:00:00','12:00:00'\)/g,
    () => {
      const offset = ++period === 1 ? '+02:00' : '+03:00';
      return `IFCTIMEPERIOD('08:00:00${offset}','12:00:00${offset}')`;
    },
  );
  assertEq(period, 2, 'testvoorwaarde: beide bronklokken zijn aanwezig');
  S().applyLoadedProject(readIFC(source), { filePath: null, recompute: false });
  const calendar = S().calendars.find(candidate => candidate.name === name);
  assert(calendar, 'de bronkalender is werkelijk ingelezen');
  const targetId = calendar!.id;
  const update = (boundedWorkingTimes: WorkCalendar['boundedWorkingTimes']) =>
    dispatch('planner_update_calendar', { calendars: [{ id: targetId, boundedWorkingTimes }] });
  const offsets = (loaded: WorkCalendar | undefined) => loaded?.ifcTimePeriods?.filter(clock => clock.binding.startsWith('bounded:'))
    .map(clock => [clock.binding, clock.startText, clock.endText]);
  const first = ['bounded:0:0', '08:00:00+02:00', '12:00:00+02:00'];
  const second = ['bounded:1:0', '08:00:00+03:00', '12:00:00+03:00'];
  assertEq(offsets(calendar), [first, second], 'beide oorspronkelijke klokbindingen zijn ingelezen');

  const extended = { ...saturday, endDate: '2026-06-20' };
  assertEq(rejections(await update([later, extended])), [], 'een herkenbare verschoven regel kan worden opgeslagen');
  const snapshots = () => [
    ['IFC-opslag', writeIFC(buildWriteIFCInput(S(), 'planOnly'))],
    ['crashherstel', serializeRecoverySnapshot(S())],
  ] as const;
  const checkSnapshots = (rules: WorkCalendar['boundedWorkingTimes']) => {
    for (const [label, ifc] of snapshots()) {
      const reopened = readIFC(ifc).resourceCalendars?.find(candidate => candidate.name === name);
      assertEq(reopened?.boundedWorkingTimes, rules, label + ' bewaart de regels in de gekozen volgorde');
      assertEq(offsets(reopened), [
        ['bounded:0:0', second[1], second[2]], ['bounded:1:0', first[1], first[2]],
      ], label + ' bewaart het oorspronkelijke klokschrift bij elke regel');
    }
  };
  checkSnapshots([later, extended]);

  const before = calById(targetId);
  const refused = await update([{ ...saturday, startDate: '2026-06-27', endDate: '2026-06-27' }]);
  assertEq(rejections(refused).length, 1, 'overlappende bronaanwijzingen weigeren een onzekere datumbewerking');
  assertEq(calById(targetId), before, 'een weigering laat de kalender en klokbindingen intact');

  const renamed = { ...extended, name: 'Verlengde werkzaterdag' };
  assertEq(rejections(await update([later, renamed])), [], 'alleen de naam van een herkenbare regel kan wijzigen');
  checkSnapshots([later, renamed]);
  const duplicate = { ...renamed, name: 'Andere regel met hetzelfde rooster' };
  assertEq(rejections(await update([later, renamed, duplicate])), [], 'een tweede regel kan hetzelfde rooster hebben');
  const beforeRename = calById(targetId);
  assertEq(rejections(await update([later, { ...renamed, name: 'Nieuwe naam' }, { ...duplicate, name: 'Tweede nieuwe naam' }])).length,
    1, 'twee gelijktijdige hernoemingen met hetzelfde rooster weigeren');
  assertEq(calById(targetId), beforeRename, 'de originele klokbinding blijft bij een onzekere hernoeming behouden');

  assertEq(rejections(await update([renamed])), [], 'een regel kan expliciet weg');
  const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).resourceCalendars?.find(candidate => candidate.name === name);
  assertEq(reopened?.boundedWorkingTimes, [renamed], 'de bedoelde regel blijft staan');
  assertEq(offsets(reopened), [first], 'de geschrapte regel laat geen klokbinding achter');
});

test('MCP bewaart IFC-bronklokken bij een herkenbare wijziging van de weekdagen of ploegen', async () => {
  reset();
  const shift = {
    name: 'Oorspronkelijke ploeg', startDate: '2026-06-01', endDate: '2026-06-30',
    recurrence: 'WEEKLY' as const, weekdays: [1, 6], bands: [{ start: 481, end: 719 }, { start: 781, end: 1019 }],
  };
  const name = 'Kalender met twee bronzones';
  S().addCalendar({
    name, description: '', workDays: [], workStartHour: 8, workEndHour: 17, hoursPerDay: 8,
    holidays: [], boundedWorkingTimes: [shift],
  });
  S().addTask({ name: 'Taak op de projectkalender' });
  const source = writeIFC(buildWriteIFCInput(S(), 'planOnly'))
    .replace("IFCTIMEPERIOD('08:01:00','11:59:00')", "IFCTIMEPERIOD('08:01:00+02:00','11:59:00+02:00')")
    .replace("IFCTIMEPERIOD('13:01:00','16:59:00')", "IFCTIMEPERIOD('13:01:00+03:00','16:59:00+03:00')");
  const clocks = (calendar: WorkCalendar | undefined) => calendar?.ifcTimePeriods?.filter(clock => clock.binding.startsWith('bounded:'))
    .map(clock => [clock.start, clock.startText, clock.endText]).sort(([a], [b]) => Number(a) - Number(b));
  const expected = [[481, '08:01:00+02:00', '11:59:00+02:00'], [781, '13:01:00+03:00', '16:59:00+03:00']];
  const reversedWeekdays = [...shift.weekdays].reverse();
  const reversedBands = [...shift.bands].reverse();
  const laterClosing = [{ start: 481, end: 749 }, shift.bands[1]];
  const laterClosingClocks = [[481, '08:01:00+02:00', '12:29:00'], expected[1]];
  const renamed = 'Hernoemde ploeg';
  const extended = '2026-07-14';
  for (const [label, change, expectedClocks = expected] of [
    ['hernoemen en weekdagen', { name: renamed, weekdays: reversedWeekdays }],
    ['hernoemen en werkblokken', { name: renamed, bands: reversedBands }],
    ['hernoemen en beide', { name: renamed, weekdays: reversedWeekdays, bands: reversedBands }],
    ['verlengen en weekdagen', { endDate: extended, weekdays: reversedWeekdays }],
    ['verlengen en beide', { endDate: extended, weekdays: reversedWeekdays, bands: reversedBands }],
    ['vrijdag toevoegen', { weekdays: [5, 6, 1] }],
    ['maandag verwijderen', { weekdays: [6] }],
    ['vrijdag toevoegen en werkblokken herordenen', { weekdays: [5, 6, 1], bands: reversedBands }],
    ['weekdagen wijzigen en verlengen', { endDate: extended, weekdays: [5, 6, 1] }],
    ['alleen de sluitingstijd wijzigen', { bands: laterClosing }, laterClosingClocks],
    ['hernoemen en de sluitingstijd wijzigen', { name: renamed, bands: laterClosing }, laterClosingClocks],
    ['vrijdag toevoegen en de sluitingstijd wijzigen', { weekdays: [5, 6, 1], bands: laterClosing }, laterClosingClocks],
    ['alleen de openingstijd wijzigen', { bands: [shift.bands[1], { start: 490, end: 719 }] },
      [[490, '08:10:00', '11:59:00+02:00'], expected[1]]],
  ] as const) {
    S().applyLoadedProject(readIFC(source), { filePath: null, recompute: false });
    const calendar = S().calendars.find(candidate => candidate.name === name);
    assert(calendar, 'de bronkalender is werkelijk ingelezen');
    assertEq(clocks(calendar), expected, label + ': beide bronzones zijn aanwezig');
    const edited = { ...shift, ...change };
    const result = await dispatch('planner_update_calendar', { calendars: [{ id: calendar!.id, boundedWorkingTimes: [edited] }] });
    assertEq(rejections(result), [], label + ': MCP accepteert de bewerkte regel');
    const saved = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).resourceCalendars?.find(candidate => candidate.name === name);
    assertEq(saved?.boundedWorkingTimes, [{ ...edited, weekdays: [...edited.weekdays].sort((a, b) => a - b) }],
      label + ': heropenen bewaart de bewerkte regel');
    assertEq(clocks(saved), expectedClocks, label + ': ongewijzigde klokgrenzen houden hun bronzone');
  }

  S().applyLoadedProject(readIFC(source), { filePath: null, recompute: false });
  const original = S().calendars.find(candidate => candidate.name === name)!;
  const ambiguous = await dispatch('planner_update_calendar', { calendars: [{
    id: original.id,
    boundedWorkingTimes: [{ ...shift, weekdays: [1, 4, 6] }, { ...shift, weekdays: [1, 5, 6] }],
  }] });
  const rejected = rejections(ambiguous);
  assertEq(rejected.length, 1, 'twee kandidaten voor dezelfde bewerkte ploeg worden geweigerd');
  assert(rejected[0]?.reason.includes('preserved IFC clocks'), 'de weigering noemt de onzekere bronklokken');
  assertEq(calById(original.id), original, 'de weigering bewaart de kalender en haar oorspronkelijke bronklokken');
  for (const rules of [
    [{ ...shift, endDate: extended, weekdays: [1, 4, 6] }, { ...shift, endDate: extended, weekdays: [1, 5, 6] }],
    [{ ...shift, weekdays: [1, 4, 6], bands: laterClosing }, { ...shift, weekdays: [1, 5, 6], bands: laterClosing }],
    [{ ...shift, bands: [{ start: 481, end: 740 }, { start: 500, end: 719 }, shift.bands[1]] }],
    [{ ...shift, name: renamed, bands: laterClosing },
      { ...shift, name: 'Andere hernoemde ploeg', bands: [{ start: 481, end: 759 }, shift.bands[1]] }],
  ]) {
    const result = await dispatch('planner_update_calendar', { calendars: [{ id: original.id, boundedWorkingTimes: rules }] });
    const rejectionsForEdit = rejections(result);
    assertEq(rejectionsForEdit.length, 1, 'onzekere vervanging van ploeg of werkblok wordt geweigerd');
    assert(rejectionsForEdit[0]?.reason.includes('preserved IFC clocks'), 'geen keuze tussen twee passende bronklokken');
    assertEq(calById(original.id), original, 'de klokbindingen blijven op de originele kalender staan');
  }
});

test('MCP houdt bronklokken bij de seizoenen als twee gelijknamige ploegen hun weekdagen wisselen', async () => {
  reset();
  const june = {
    name: 'Ploeg', startDate: '2026-06-01', endDate: '2026-06-30',
    recurrence: 'WEEKLY' as const, weekdays: [1], bands: [{ start: 480, end: 720 }],
  };
  const july = { ...june, startDate: '2026-07-01', endDate: '2026-07-31', weekdays: [2] };
  const name = 'Seizoenskalender met twee bronzones';
  S().addCalendar({
    name, description: '', workDays: [], workStartHour: 8, workEndHour: 12, hoursPerDay: 4,
    holidays: [], boundedWorkingTimes: [june, july],
  });
  S().addTask({ name: 'Taak op de projectkalender' });
  let period = 0;
  const source = writeIFC(buildWriteIFCInput(S(), 'planOnly')).replace(
    /IFCTIMEPERIOD\('08:00:00','12:00:00'\)/g,
    () => {
      const offset = ++period === 1 ? '+02:00' : '+03:00';
      return `IFCTIMEPERIOD('08:00:00${offset}','12:00:00${offset}')`;
    },
  );
  assertEq(period, 2, 'de originele ploegen beginnen in verschillende bronzones');
  const getClocks = (calendar: WorkCalendar | undefined) => calendar?.ifcTimePeriods?.filter(clock => clock.binding.startsWith('bounded:'))
    .map(clock => [clock.binding, clock.startText, clock.endText]);
  const edited = [
    { ...july, weekdays: [1], bands: [{ start: 480, end: 810 }] },
    { ...june, weekdays: [2], bands: [{ start: 480, end: 780 }] },
  ];
  S().applyLoadedProject(readIFC(source), { filePath: null, recompute: false });
  const calendar = S().calendars.find(candidate => candidate.name === name)!;
  assertEq(getClocks(calendar), [
    ['bounded:0:0', '08:00:00+02:00', '12:00:00+02:00'], ['bounded:1:0', '08:00:00+03:00', '12:00:00+03:00'],
  ], 'beide seizoenen zijn met hun eigen origineel ingelezen');
  const result = await dispatch('planner_update_calendar', { calendars: [{ id: calendar.id, boundedWorkingTimes: edited }] });
  assertEq(rejections(result), [], 'de ongewijzigde datumgrenzen koppelen de ploegen opnieuw');
  const saved = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).resourceCalendars?.find(candidate => candidate.name === name);
  assertEq(saved?.boundedWorkingTimes, edited, 'de weekdagen, volgorde en sluitingstijden zijn opgeslagen');
  assertEq(getClocks(saved), [
    ['bounded:0:0', '08:00:00+03:00', '13:30:00'], ['bounded:1:0', '08:00:00+02:00', '13:00:00'],
  ], 'juli behoudt +03:00 en juni +02:00 na de IFC-rondgang');
});

test('pauzeduur alleen: de legacy-pauze wordt expliciet (12:00) en de netto uren volgen, zoals de dialoog', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, simpleBreakDurationMinutes: 30 }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  const cal = calById(projId);
  assertEq({ start: cal.simpleBreakStartMinute, duration: cal.simpleBreakDurationMinutes, hpd: cal.hoursPerDay },
    { start: 720, duration: 30, hpd: 8.5 }, 'pauze expliciet, netto uren afgeleid');
  assertEq(engineHoursPerDay(cal), 8.5, 'de engine rekent hetzelfde als het veld');
  assertEq(okData(res).calendars[0].hoursPerDayEffective, 8.5, 'de respons zegt hetzelfde');
});

test('pauzebegin alleen: de bestaande netto uren blijven (legacy-duur wordt expliciet)', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, simpleBreakStartMinute: 750 }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  const cal = calById(projId);
  assertEq({ start: cal.simpleBreakStartMinute, duration: cal.simpleBreakDurationMinutes, hpd: cal.hoursPerDay },
    { start: 750, duration: 60, hpd: 8 }, 'pauze 12:30–13:30, nog steeds 8 u netto');
  assertEq(effectiveWorkTimeBands(cal)!.byWeekday[1], [{ start: 420, end: 750 }, { start: 810, end: 960 }],
    'de werkblokken volgen de pauze');
});

test('werkdag verlengen op een kalender MET pauze: netto uren volgen (review r3c-e)', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  S().updateCalendar(projId, { simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60, hoursPerDay: 8 });
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, workEndHour: 17 }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  const cal = calById(projId);
  assertEq(cal.hoursPerDay, 9, 'hoursPerDay afgeleid uit 07–17 met 60 min pauze');
  assertEq(engineHoursPerDay(cal), 9, 'engine en veld zeggen hetzelfde');
  assertEq(okData(res).calendars[0].hoursPerDayEffective, 9, 'de respons zegt hetzelfde');
});

test('werkende uitzonderingen: schrijfbaar, maken de dag werkend, [] wist ze', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const saturday = { name: 'Inhaalzaterdag', startDate: '2026-06-06', endDate: '2026-06-06' };
  let res = await call('planner_update_calendar', { calendars: [{ id: projId, workingExceptions: [saturday] }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  assertEq(calById(projId).workingExceptions, [saturday], 'opgeslagen');
  assertEq(new CalendarEngine(calendarForEngine(calById(projId))).isWorkDay(parseDate('2026-06-06')), true,
    'de zaterdag is voor de engine een werkdag');
  res = await call('planner_update_calendar', { calendars: [{ id: projId, workingExceptions: [] }] });
  assertEq(rejections(res), [], 'wissen geaccepteerd');
  assertEq('workingExceptions' in calById(projId), false, 'leeg = afwezig, zoals de lezers het opslaan');
});

test('libraryOrigin op het update-pad: gemeld, niet geschreven', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const fake = { companyId: 'x', libraryItemId: 'y', syncedVersion: 1, syncedHash: 'z' };
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, name: 'Hernoemd', libraryOrigin: fake }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  assertEq(okData(res).calendars[0].ignoredFields, ['libraryOrigin'], 'gemeld');
  assertEq(calById(projId).libraryOrigin, undefined, 'geen vervalste bibliotheekstempel');
  assertEq(calById(projId).name, 'Hernoemd', 'de rest is wel toegepast');
});

test('ongeldige pauze of werkende uitzondering ⇒ zachte weigering met reden, kalender onaangeroerd', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const before = JSON.stringify(calById(projId));
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ simpleBreakStartMinute: 900, simpleBreakDurationMinutes: 90 }, /within the working day/],
    [{ simpleBreakStartMinute: 420, simpleBreakDurationMinutes: 540 }, /whole working day/],
    [{ simpleBreakDurationMinutes: 12.5 }, /whole number of minutes/],
    [{ workStartHour: 13, simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60 }, /within the working day/],
    [{ workingExceptions: [{ name: 'Omgekeerd', startDate: '2026-06-13', endDate: '2026-06-06' }] }, /lies before startDate/],
    [{ workingExceptions: [{ name: 'Band', startDate: '2026-06-13', endDate: '2026-06-13', bands: [{ start: 720, end: 420 }] }] }, /does not lie after/],
    [{ workingExceptions: [{ name: 'X', startDate: '2026-06-13', endDate: '2026-06-13', color: 'rood' }] }, /unknown field/],
    [{ boundedWorkingTimes: [{ name: 'Geen grens', recurrence: 'DAILY' }] }, /at least one date bound/],
    [{ boundedWorkingTimes: [{ name: 'Ongeldige dag', startDate: '2026-02-30', recurrence: 'DAILY' }] }, /valid ISO date/],
    [{ boundedWorkingTimes: [{ name: 'Omgekeerd', startDate: '2026-06-13', endDate: '2026-06-06' }] }, /lies before startDate/],
    [{ boundedWorkingTimes: [{ name: 'Week', startDate: '2026-06-13', recurrence: 'WEEKLY', weekdays: [] }] }, /ISO weekday/],
    [{ boundedWorkingTimes: [{ name: 'Geen herhaling', startDate: '2026-06-13', bands: [] }] }, /without recurrence/],
    [{ boundedWorkingTimes: [{ name: 'Te lang', startDate: '2026-06-13', recurrence: 'DAILY',
      bands: [{ start: 480, end: 2400 }] }] }, /more than 24 hours/],
  ];
  for (const [fields, reason] of cases) {
    const res = await call('planner_update_calendar', { calendars: [{ id: projId, ...fields }] });
    const rej = rejections(res);
    assertEq(rej.length, 1, `precies één weigering voor ${JSON.stringify(fields)}`);
    assert(reason.test(rej[0].reason), `reden voor ${JSON.stringify(fields)} noemt het probleem: ${rej[0].reason}`);
    assertEq(JSON.stringify(calById(projId)), before, `kalender onaangeroerd na ${JSON.stringify(fields)}`);
  }
});

test('letterlijke lezing met pauze en werkende uitzondering via planner_batch', async () => {
  reset();
  const srcId = S().addCalendar({
    name: 'Kantoor', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 8, workEndHour: 17,
    hoursPerDay: 8.5, simpleBreakStartMinute: 750, simpleBreakDurationMinutes: 30, holidays: [],
    workingExceptions: [{ name: 'Inhaalzaterdag', startDate: '2026-06-06', endDate: '2026-06-06' }],
  });
  const src = await readCalendar(srcId);
  store.getState().newDocument();
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'planner_batch', arguments: { steps: [
      { tool: 'planner_update_calendar', args: { calendars: [{ ...src, create: true }] } },
    ] } },
  }), ctx());
  const msg = JSON.parse(raw);
  assert(msg.result !== undefined, `batch gaf een fout: ${raw.slice(0, 400)}`);
  const payload = JSON.parse(msg.result.content[0].text);
  assert(payload.ok !== false, `batch niet ok: ${JSON.stringify(payload).slice(0, 400)}`);
  assertEq(payload.itemRejections ?? [], [], 'geen weigeringen in de batch');
  const copy = calById(payload.data.steps[0].data.calendars[0].id);
  assertEq({ start: copy.simpleBreakStartMinute, duration: copy.simpleBreakDurationMinutes, hpd: copy.hoursPerDay, we: copy.workingExceptions },
    { start: 750, duration: 30, hpd: 8.5, we: src.workingExceptions }, 'pauze en werkende uitzondering overgekomen');
});

function projectCalendarWithBreak(breakStart: number, breakMinutes: number): string {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  S().updateCalendar(projId, {
    simpleBreakStartMinute: breakStart, simpleBreakDurationMinutes: breakMinutes,
    hoursPerDay: (9 * 60 - breakMinutes) / 60,
  });
  S().runCPM();
  return projId;
}

const undoDepth = (): number => historyDepthsForActiveScope(S()).undoDepth;

test('los hoursPerDay dat niet klopt met werkdag − pauze ⇒ zachte weigering die de te wijzigen velden noemt', async () => {
  const projId = projectCalendarWithBreak(750, 60);
  const before = JSON.stringify(calById(projId));
  const depth = undoDepth();
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, hoursPerDay: 6 }] });
  const rej = rejections(res);
  assertEq(rej.length, 1, 'precies één weigering (review r3c-c: de opgave won stil, respons 6 tegen engine 8)');
  for (const field of ['hoursPerDay', 'workStartHour', 'workEndHour', 'simpleBreakDurationMinutes']) {
    assert(rej[0].reason.includes(`\`${field}\``), `de reden noemt \`${field}\`: ${rej[0].reason}`);
  }
  assert(/= 8h net\./.test(rej[0].reason), `de reden noemt de afgeleide 8h net: ${rej[0].reason}`);
  assertEq(JSON.stringify(calById(projId)), before, 'kalender onaangeroerd');
  assertEq(undoDepth(), depth, 'geen undo-stap');
  assertEq({ veld: calById(projId).hoursPerDay, engine: engineHoursPerDay(calById(projId)) }, { veld: 8, engine: 8 },
    'veld en engine blijven gelijk');
});

test('hoursPerDay op een kalender met een ONGELDIGE opgeslagen pauze ⇒ weigering: eerst de pauze herstellen', async () => {
  const projId = projectCalendarWithBreak(750, 60);
  S().updateCalendar(projId, { simpleBreakStartMinute: 900, simpleBreakDurationMinutes: 120 });
  const before = JSON.stringify(calById(projId));
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, hoursPerDay: 8 }] });
  const rej = rejections(res);
  assertEq(rej.length, 1, 'geweigerd');
  assert(/within the working day/.test(rej[0].reason) && /fix the break first/.test(rej[0].reason),
    `de reden noemt de ongeldige pauze en wat te doen: ${rej[0].reason}`);
  assertEq(JSON.stringify(calById(projId)), before, 'kalender onaangeroerd');
});

test('gelijke hoursPerDay (ook op twee decimalen, zoals de dialoog hem toont) ⇒ no-op', async () => {
  const projId = projectCalendarWithBreak(750, 40);
  const before = JSON.stringify(calById(projId));
  for (const hoursPerDay of [500 / 60, 8.33]) {
    const res = await call('planner_update_calendar', { calendars: [{ id: projId, hoursPerDay }] });
    assertEq(rejections(res), [], `hoursPerDay ${hoursPerDay} is gelijk aan werkdag − pauze: geen weigering`);
    assertEq(okData(res).calendars[0].hoursPerDayEffective, 500 / 60, `respons voor ${hoursPerDay}: de afgeleide waarde`);
    assertEq(JSON.stringify(calById(projId)), before, `kalender onaangeroerd na ${hoursPerDay}`);
  }
});

test('werkdag en hoursPerDay samen: afwijkend ⇒ weigering, kloppend ⇒ toegepast', async () => {
  const projId = projectCalendarWithBreak(720, 60);
  const before = JSON.stringify(calById(projId));
  let res = await call('planner_update_calendar', { calendars: [{ id: projId, workEndHour: 17, hoursPerDay: 8 }] });
  let rej = rejections(res);
  assertEq(rej.length, 1, 'afwijkende opgave geweigerd (anders zegt het veld 8 en rekent de engine 9)');
  assert(rej[0].reason.includes('9'), `de reden noemt de afgeleide 9 u: ${rej[0].reason}`);
  assertEq(JSON.stringify(calById(projId)), before, 'kalender onaangeroerd: ook workEndHour is niet toegepast');
  res = await call('planner_update_calendar', { calendars: [{ id: projId, workEndHour: 17, hoursPerDay: 9 }] });
  rej = rejections(res);
  assertEq(rej, [], 'kloppende opgave geaccepteerd');
  const cal = calById(projId);
  assertEq({ end: cal.workEndHour, veld: cal.hoursPerDay, engine: engineHoursPerDay(cal), respons: okData(res).calendars[0].hoursPerDayEffective },
    { end: 17, veld: 9, engine: 9, respons: 9 }, 'werkdag toegepast; veld, engine en respons zeggen 9');
});

test('aanmaken met pauze en afwijkende hoursPerDay ⇒ weigering, niets aangemaakt', async () => {
  reset();
  const count = S().calendars.length;
  const item = {
    id: 'kantoor', create: true, name: 'Kantoor', workStartHour: 8, workEndHour: 17,
    simpleBreakStartMinute: 750, simpleBreakDurationMinutes: 30,
  };
  let res = await call('planner_update_calendar', { calendars: [{ ...item, hoursPerDay: 8 }] });
  const rej = rejections(res);
  assertEq(rej.length, 1, '8 u klopt niet met 08:00–17:00 min 30 min pauze (8,5 u)');
  assert(rej[0].reason.includes('8.5') || rej[0].reason.includes('8,5'), `de reden noemt de afgeleide 8,5 u: ${rej[0].reason}`);
  assertEq(S().calendars.length, count, 'niets aangemaakt');
  res = await call('planner_update_calendar', { calendars: [item] });
  assertEq(rejections(res), [], 'zonder hoursPerDay geaccepteerd');
  const created = calById(okData(res).calendars[0].id);
  assertEq({ veld: created.hoursPerDay, engine: engineHoursPerDay(created) }, { veld: 8.5, engine: 8.5 }, 'netto uren afgeleid');
});

test('legacy-kalender zonder pauzevelden: hoursPerDay blijft de opgave (buiten dit besluit)', async () => {
  reset();
  const projId = S().project.calendarId;
  S().ensureProjectCalendarInLibrary();
  const res = await call('planner_update_calendar', { calendars: [{ id: projId, hoursPerDay: 7.5 }] });
  assertEq(rejections(res), [], 'geaccepteerd');
  const cal = calById(projId);
  assertEq({ start: cal.simpleBreakStartMinute, duration: cal.simpleBreakDurationMinutes, veld: cal.hoursPerDay, engine: engineHoursPerDay(cal) },
    { start: undefined, duration: undefined, veld: 7.5, engine: 7.5 }, 'geen pauzevelden erbij; engine volgt de opgave');
});

await run();
