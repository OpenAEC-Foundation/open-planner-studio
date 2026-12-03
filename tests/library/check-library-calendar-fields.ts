import { createAppStore } from '@/state/appStore';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { IfcCalendarTimePrecisionError } from '@/services/ifc/ifcErrors';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { computeCalendarHash, diffCalendarVsPool, diffKey } from '@/services/library/libraryOps';
import { writePoolIFC } from '@/services/library/libraryIfc';
import { workDayTogglePatch } from '@/services/subdayIo';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { calendarForEngine, makeBands } from '@/utils/effectiveWorkTime';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { WorkCalendar } from '@/types/calendar';

let checks = 0; let fails = 0;
function assert(cond: boolean, msg: string): void {
  checks++;
  if (!cond) { fails++; console.log(`   XX ${msg}`); }
}

const V1 = ['name', 'description', 'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay',
  'holidays', 'generation', 'workTime', 'shift'] as const;
const legacyHash = (c: WorkCalendar): string => JSON.stringify(V1.map((f) => diffKey(c[f])));

const engineHpd = (c: WorkCalendar): number => new CalendarEngine(calendarForEngine(c)).hoursPerDay;
const brk = (c: WorkCalendar | undefined) => c
  ? { start: c.simpleBreakStartMinute, dur: c.simpleBreakDurationMinutes, hpd: c.hoursPerDay }
  : null;

function poolCalendar(extra: Partial<WorkCalendar> = {}): Omit<WorkCalendar, 'id'> {
  return {
    name: 'Bouw 07-16', description: 'Bouwploeg', workDays: [1, 2, 3, 4, 5], workStartHour: 7, workEndHour: 16,
    hoursPerDay: 8, holidays: [], simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60, ...extra,
  };
}

{
  const store = createAppStore();
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  const cid = S().addCompany('Bouwbedrijf');
  const poolCalId = S().addPoolCalendar(cid, poolCalendar())!;

  S().bindProjectToCompany(cid);
  const calA = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;
  const task = S().addTask({ name: 'Urentaak 8,5h', calendarId: calA, time: createDefaultTaskTime('2026-06-01', 8.5, 'hours') });
  const docA = S().activeDocumentId;
  S().newDocument();
  S().setProject({ startDate: '2026-06-01' });
  S().bindProjectToCompany(cid);
  const calB = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;

  const draft = structuredClone(S().pools[cid].calendars.find((c) => c.id === poolCalId)!);
  draft.simpleBreakDurationMinutes = 30;
  draft.hoursPerDay = 8.5;
  S().updatePoolCalendar(cid, poolCalId, draft);

  const copyB = S().calendars.find((c) => c.id === calB)!;
  assert(JSON.stringify(brk(copyB)) === JSON.stringify({ start: 720, dur: 30, hpd: 8.5 }),
    `(1) actief document: pauzeduur uit de bibliotheek overgenomen (kreeg ${JSON.stringify(brk(copyB))})`);
  assert(engineHpd(copyB) === 8.5, `(1) actief document: de engine rekent de netto uren van de bibliotheek (kreeg ${engineHpd(copyB)})`);
  const sleepingA = S().documents.find((d) => d.id === docA)!.payload!.calendars.find((c) => c.id === calA)!;
  assert(JSON.stringify(brk(sleepingA)) === JSON.stringify({ start: 720, dur: 30, hpd: 8.5 }),
    `(1) slapend document: pauzeduur uit de bibliotheek overgenomen (kreeg ${JSON.stringify(brk(sleepingA))})`);

  S().switchDocument(docA);
  assert(S().diffProjectCalendar(calA)?.status === 'up-to-date', '(1) na de verversing: diff up-to-date');
  assert(S().onOpenStatusForCalendar(calA) === 'in-sync', '(1) na de verversing: in-sync');
  S().runCPM();
  const ef = S().tasks.find((t) => t.id === task)!.time.earlyFinish;
  assert(ef === '2026-06-01T16:00', `(1) een urentaak van 8,5 u vult precies één werkdag van de bibliotheekkalender (EF ${ef})`);

  S().updatePoolCalendar(cid, poolCalId, { simpleBreakStartMinute: 750 });
  assert(S().calendars.find((c) => c.id === calA)?.simpleBreakStartMinute === 750, '(1) verschoven pauze (zelfde duur) volgt de bibliotheek');

  const WE = [{ name: 'Inhaalzaterdag', startDate: '2026-06-06', endDate: '2026-06-06' }];
  S().updatePoolCalendar(cid, poolCalId, { workingExceptions: WE });
  assert(JSON.stringify(S().calendars.find((c) => c.id === calA)?.workingExceptions) === JSON.stringify(WE),
    '(1) werkende uitzonderingen volgen de bibliotheek');
}

function saveAndReopen(store: ReturnType<typeof createAppStore>): ReturnType<typeof readIFC> {
  const S = () => store.getState();
  const parsed = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  S().newDocument();
  S().applyLoadedProject(parsed, { filePath: 'kopie.ifc', linkedOpen: true });
  return parsed;
}

for (const variant of ['zonder pauze', 'met pauze'] as const) {
  const store = createAppStore();
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  const cid = S().addCompany('Bouwbedrijf');
  const poolCalId = S().addPoolCalendar(cid, variant === 'met pauze'
    ? poolCalendar()
    : poolCalendar({ simpleBreakStartMinute: undefined, simpleBreakDurationMinutes: undefined }))!;
  S().bindProjectToCompany(cid);
  const calId = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;

  const fresh = S().calendars.find((c) => c.id === calId)!;
  const freshStamp = fresh.libraryOrigin!.syncedHash!;
  assert(freshStamp === computeCalendarHash(fresh), `(3) ${variant}: materialisatie stempelt de hash van de kopie`);
  if (variant === 'zonder pauze') {
    assert(freshStamp === legacyHash(fresh), '(3) zonder pauze: de stempel is byte-identiek aan de vorm van vóór R2');
  }
  {
    const parsed = saveAndReopen(store);
    const read = parsed.resourceCalendars?.find((c) => c.libraryOrigin?.libraryItemId === poolCalId);
    assert(read?.libraryOrigin?.syncedHash === freshStamp, `(3) ${variant}: syncedHash round-tript via IFC`);
    assert(JSON.stringify(brk(read)) === JSON.stringify(brk(fresh)), `(3) ${variant}: pauzevelden round-trippen via IFC`);
    const reopened = S().calendars.find((c) => c.libraryOrigin?.libraryItemId === poolCalId)!;
    assert(S().onOpenStatusForCalendar(reopened.id) === 'in-sync', `(3) ${variant}: na openen in-sync`);
    assert(!S().ui.showLibraryLinkDialog, `(3) ${variant}: geen afwijkingenscherm na openen`);
  }

  S().switchDocument(S().documents[0].id);
  store.setState((st) => {
    const c = st.calendars.find((x) => x.id === calId)!;
    c.libraryOrigin!.syncedHash = legacyHash(c as WorkCalendar);
  });
  const oldText = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const oldRead = readIFC(oldText).resourceCalendars?.find((c) => c.libraryOrigin?.libraryItemId === poolCalId);
  assert(oldRead?.libraryOrigin?.syncedHash === legacyHash(fresh), `(2) ${variant}: de oude stempel round-tript ongewijzigd via IFC`);

  S().updatePoolCalendar(cid, poolCalId, { holidays: [{ name: 'Bouwvak', startDate: '2026-07-20', endDate: '2026-08-07' }] });
  S().newDocument();
  S().applyLoadedProject(readIFC(oldText), { filePath: 'oud.ifc', linkedOpen: true });
  let opened = S().calendars.find((c) => c.libraryOrigin?.libraryItemId === poolCalId)!;
  assert(opened.holidays.length === 1, `(2) ${variant}: oude stempel + poolwijziging ⇒ bij openen stil ververst (behind), niet 'deviated'`);
  assert(!S().ui.showLibraryLinkDialog, `(2) ${variant}: geen afwijkingenscherm voor een ongewijzigde kopie met oude stempel`);
  assert(S().onOpenStatusForCalendar(opened.id) === 'in-sync', `(2) ${variant}: na de verversing in-sync`);
  assert(opened.libraryOrigin!.syncedHash === computeCalendarHash(opened), `(2) ${variant}: na de verversing een stempel in de nieuwe vorm`);

  S().updatePoolCalendar(cid, poolCalId, { simpleBreakStartMinute: 780, simpleBreakDurationMinutes: 30, hoursPerDay: 8.5 });
  opened = S().calendars.find((c) => c.libraryOrigin?.libraryItemId === poolCalId)!;
  assert(opened.simpleBreakStartMinute === 780 && opened.simpleBreakDurationMinutes === 30,
    `(2) ${variant}: daarna volgt ook een pauzewijziging uit de bibliotheek`);
  assert(S().onOpenStatusForCalendar(opened.id) === 'in-sync', `(2) ${variant}: en blijft de kopie in-sync`);
}

function importedBoundedCalendar(endDate: string, offset: string): WorkCalendar {
  const store = createAppStore();
  const name = 'Zomerploeg';
  store.getState().addCalendar(poolCalendar({ name, boundedWorkingTimes: [{
    name: 'Zaterdag', startDate: '2026-06-06', endDate, recurrence: 'WEEKLY', weekdays: [6],
    bands: [{ start: 480, end: 720 }],
  }] }));
  const original = "IFCTIMEPERIOD('08:00:00','12:00:00')";
  const bytes = writeIFC(buildWriteIFCInput(store.getState(), 'planOnly'));
  if (bytes.split(original).length !== 2) throw new Error('IFC-proefbron mist één unieke begrensde klokperiode');
  const imported = readIFC(bytes.replace(original, `IFCTIMEPERIOD('08:00:00${offset}','12:00:00${offset}')`))
    .resourceCalendars?.find(calendar => calendar.name === name);
  if (!imported?.ifcTimePeriods?.some(period => period.binding === 'bounded:0:0'
    && period.startText === `08:00:00${offset}` && period.endText === `12:00:00${offset}`)) {
    throw new Error('IFC-proefbron heeft geen bewaarde begrensde klokbinding');
  }
  return imported;
}

{
  const initial = importedBoundedCalendar('2026-06-13', '+02:00');
  const changedRange = importedBoundedCalendar('2026-06-20', '+02:00');
  const changedOffset = importedBoundedCalendar('2026-06-20', '+03:00');
  const store = createAppStore();
  const S = () => store.getState();
  const cid = S().addCompany('Bouwbedrijf');
  const { id: _sourceId, ...source } = initial;
  const poolCalId = S().addPoolCalendar(cid, { ...source, ifcTimePeriods: undefined })!;
  S().bindProjectToCompany(cid);
  const calId = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;
  const projectCal = () => S().calendars.find(cal => cal.id === calId)!;
  const poolCal = () => S().pools[cid].calendars.find(cal => cal.id === poolCalId)!;
  const projectIfc = () => writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const clocks = (calendar: WorkCalendar) => calendar.ifcTimePeriods?.find(period => period.binding === 'bounded:0:0');

  S().updatePoolCalendar(cid, poolCalId, { ifcTimePeriods: initial.ifcTimePeriods });
  assert(clocks(projectCal())?.startText === '08:00:00+02:00', 'Klokwijziging alleen ververst de projectkopie');
  assert(projectIfc().includes("'08:00:00+02:00','12:00:00+02:00'"), 'De project-IFC bewaart de gekopieerde offset');

  S().updatePoolCalendar(cid, poolCalId, {
    boundedWorkingTimes: changedRange.boundedWorkingTimes, ifcTimePeriods: changedRange.ifcTimePeriods,
  });
  assert(projectCal().boundedWorkingTimes?.[0]?.endDate === '2026-06-20', 'Het nieuwe bereik komt mee bij verversen');
  assert(projectCal().ifcTimePeriods?.[0]?.layout === changedRange.ifcTimePeriods?.[0]?.layout,
    'De bijbehorende IFC-layout vervangt de oude layout');
  assert(projectIfc().includes("'08:00:00+02:00','12:00:00+02:00'"), 'Opslaan met het verversde bereik bewaart de offset');

  store.setState(state => {
    state.calendars.find(cal => cal.id === calId)!.ifcTimePeriods = changedOffset.ifcTimePeriods;
  });
  assert(S().onOpenStatusForCalendar(calId) === 'deviated', 'Een lokaal andere offset is een afwijking');
  S().resolveDeviation({ kind: 'calendar', projectId: calId }, 'file');
  assert(clocks(poolCal())?.startText === '08:00:00+03:00', 'De bibliotheek krijgt de lokaal gewijzigde offset');
  assert(writePoolIFC(S().pools[cid]).includes("'08:00:00+03:00','12:00:00+03:00'"), 'De bibliotheek-IFC bewaart de teruggekopieerde offset');
  assert(S().onOpenStatusForCalendar(calId) === 'in-sync', 'De offsetwijziging is pas na kopiëren gesynchroniseerd');

  S().updatePoolCalendar(cid, poolCalId, workDayTogglePatch(poolCal(), 5));
  assert(JSON.stringify(projectCal().workDays) === '[1,2,3,4]' && clocks(projectCal())?.startText === '08:00:00+03:00',
    'Vrijdag uitschakelen in de bibliotheek ververst de basisweek en houdt de zaterdagklok');
  S().updateCalendar(calId, workDayTogglePatch(projectCal(), 4));
  assert(S().onOpenStatusForCalendar(calId) === 'deviated', 'Een lokaal andere basisweek is een afwijking');
  S().resolveDeviation({ kind: 'calendar', projectId: calId }, 'file');
  assert(JSON.stringify(poolCal().workDays) === '[1,2,3]' && S().onOpenStatusForCalendar(calId) === 'in-sync',
    'De aangepaste basisweek kan ook terug naar de bibliotheek');
  assert(writePoolIFC(S().pools[cid]).includes("'08:00:00+03:00','12:00:00+03:00'"),
    'De bronklokken worden ook na beide basisweekwijzigingen letterlijk geschreven');

  const poolVersion = S().pools[cid].poolVersion;
  const stamp = projectCal().libraryOrigin?.syncedHash;
  store.setState(state => {
    state.calendars.find(cal => cal.id === calId)!.boundedWorkingTimes![0].endDate = '2026-06-27';
  });
  S().resolveDeviation({ kind: 'calendar', projectId: calId }, 'file');
  assert(S().pools[cid].poolVersion === poolVersion && poolCal().boundedWorkingTimes?.[0]?.endDate === '2026-06-20',
    'Een verouderde kloklayout wordt niet naar de bibliotheek geschreven');
  assert(projectCal().libraryOrigin?.syncedHash === stamp && S().onOpenStatusForCalendar(calId) === 'deviated',
    'Een geweigerde kloklayout krijgt geen nieuwe synchronisatiestempel');
  let writeRefused = false;
  try { projectIfc(); } catch (error) { writeRefused = error instanceof IfcCalendarTimePrecisionError; }
  assert(writeRefused, 'Ook IFC-opslag weigert de bij het gewijzigde bereik verouderde zaterdagbinding');
}

{
  const store = createAppStore();
  const S = () => store.getState();
  const cid = S().addCompany('Bouwbedrijf');
  const { id: _sourceId, ...source } = importedBoundedCalendar('2026-06-20', '+02:00');
  const { name, startDate, endDate, recurrence, weekdays, bands } = source.boundedWorkingTimes![0];
  const reordered = {
    startDate, endDate, name, recurrence, weekdays,
    bands: bands?.map(({ start, end }) => ({ end, start })),
  };
  const poolCalId = S().addPoolCalendar(cid, { ...source, boundedWorkingTimes: [reordered] })!;
  S().bindProjectToCompany(cid);
  const calId = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;
  const original = S().calendars.find(cal => cal.id === calId)!;
  const saved = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const parsed = readIFC(saved);
  const reopened = parsed.resourceCalendars?.find(cal => cal.libraryOrigin?.libraryItemId === poolCalId);
  if (!reopened?.boundedWorkingTimes?.length) throw new Error('IFC-proefbron mist de gekopieerde zomerploeg');
  assert(JSON.stringify(original.boundedWorkingTimes) !== JSON.stringify(reopened.boundedWorkingTimes),
    'De IFC-rondgang geeft de sleutels van dezelfde datumregel en tijdvakken een andere volgorde');
  assert(reopened.libraryOrigin?.syncedHash === computeCalendarHash(reopened),
    'Na een IFC-rondgang blijft de stempel geldig bij een andere sleutelvolgorde');
  assert(diffCalendarVsPool(reopened, S().pools[cid]).status === 'up-to-date',
    'De bibliotheekvergelijking ziet dezelfde datumregel en tijdvakken als ongewijzigd');

  const renamedCalendar = 'Zomerploeg hernoemd in bibliotheek';
  S().updatePoolCalendar(cid, poolCalId, { name: renamedCalendar });
  S().newDocument();
  S().applyLoadedProject(parsed, { filePath: 'zomerploeg.ifc', linkedOpen: true });
  const refreshed = S().calendars.find(cal => cal.libraryOrigin?.libraryItemId === poolCalId)!;
  assert(refreshed.name === renamedCalendar && S().onOpenStatusForCalendar(refreshed.id) === 'in-sync',
    'Openen ververst de datumkalender automatisch wanneer de bibliotheek haar naam heeft gewijzigd');
  assert(refreshed.ifcTimePeriods?.some(clock => clock.binding === 'bounded:0:0' && clock.startText.endsWith('+02:00')) === true,
    'De automatisch ververste zomerploeg behoudt de oorspronkelijke IFC-bronklok');
}

for (const variant of ['weekdagvolgorde', 'scalaire datumkalender', 'datumkalender in uren'] as const) {
  const store = createAppStore();
  const S = () => store.getState();
  const cid = S().addCompany('Bouwbedrijf');
  const weekdays = variant === 'weekdagvolgorde' ? [6, 1, 6] : [1, 6];
  const cal = poolCalendar({
    name: variant,
    workDays: variant === 'weekdagvolgorde' ? [1, 2, 3, 4, 5] : [],
    workStartHour: 8, workEndHour: 12, hoursPerDay: 4,
    workTime: variant === 'datumkalender in uren' ? makeBands([], []) : undefined,
    simpleBreakStartMinute: undefined, simpleBreakDurationMinutes: undefined,
    boundedWorkingTimes: [{
      name: 'Juniploeg', startDate: '2026-06-01', endDate: '2026-06-30',
      recurrence: 'WEEKLY', weekdays, bands: [{ start: 480, end: 720 }],
    }],
  });
  const poolCalId = S().addPoolCalendar(cid, cal)!;
  S().bindProjectToCompany(cid);
  const calId = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;
  const original = S().calendars.find(candidate => candidate.id === calId)!;
  const text = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const parsed = readIFC(text);
  const reopened = parsed.resourceCalendars?.find(candidate => candidate.libraryOrigin?.libraryItemId === poolCalId);
  if (!reopened) throw new Error('IFC-proefbron mist de gekopieerde juniploeg');
  assert(JSON.stringify(original.boundedWorkingTimes?.[0]?.weekdays) === JSON.stringify(weekdays),
    variant + ': opslaan laat de oorspronkelijke weekdaglijst in de projectkopie staan');
  assert(JSON.stringify(reopened.boundedWorkingTimes?.[0]?.weekdays) === '[1,6]',
    variant + ': IFC levert de unieke weekdagen in volgorde');
  assert(JSON.stringify(reopened.workDays) === JSON.stringify(cal.workDays) && !!reopened.workTime === !!cal.workTime,
    variant + ': de basisweek houdt bij heropenen haar scalaire of urenweergave');
  assert(reopened.libraryOrigin?.syncedHash === computeCalendarHash(reopened)
    && diffCalendarVsPool(reopened, S().pools[cid]).status === 'up-to-date',
  variant + ': de stempel en de vergelijking blijven geldig na de IFC-rondgang');

  const renamed = variant + ' hernoemd';
  S().updatePoolCalendar(cid, poolCalId, { name: renamed });
  S().newDocument();
  S().applyLoadedProject(parsed, { filePath: variant + '.ifc', linkedOpen: true });
  const refreshed = S().calendars.find(candidate => candidate.libraryOrigin?.libraryItemId === poolCalId)!;
  assert(refreshed.name === renamed && S().onOpenStatusForCalendar(refreshed.id) === 'in-sync',
    variant + ': openen volgt de gewijzigde bibliotheeknaam automatisch');
}

{
  const store = createAppStore();
  const S = () => store.getState();
  const name = 'Basisweek met bronklokken';
  const days = [1, 2, 3, 4, 5];
  const sourceId = S().addCalendar(poolCalendar({
    name, workDays: days, workTime: makeBands(days, [{ start: 430, end: 970 }]),
    workStartHour: 430 / 60, workEndHour: 970 / 60,
    hoursPerDay: 9, simpleBreakStartMinute: undefined, simpleBreakDurationMinutes: undefined,
  }));
  const regular = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const weekday = "IFCTIMEPERIOD('07:10:00','16:10:00')";
  if (regular.split(weekday).length !== 2) throw new Error('Basisweekproef mist één unieke klokperiode');
  const withOffset = regular.replace(weekday, "IFCTIMEPERIOD('07:10:00+02:00','16:10:00+02:00')");
  const imported = readIFC(withOffset).resourceCalendars?.find(cal => cal.name === name);
  if (!imported?.ifcTimePeriods?.some(clock => clock.startText.endsWith('+02:00'))) {
    throw new Error('Basisweekproef mist de geïmporteerde klokoffset');
  }
  S().removeCalendar(sourceId);
  const cid = S().addCompany('Bronklokkenbibliotheek');
  const { id: _sourceId, ...source } = imported;
  const poolCalId = S().addPoolCalendar(cid, { ...source, ifcTimePeriods: undefined })!;
  S().bindProjectToCompany(cid);
  const calId = S().addLibraryCalendarToProject(cid, poolCalId).calendarId!;
  store.setState(state => { state.calendars.find(cal => cal.id === calId)!.ifcTimePeriods = imported.ifcTimePeriods; });
  const projectCal = () => S().calendars.find(cal => cal.id === calId)!;
  const dated = importedBoundedCalendar('2026-06-20', '+03:00');
  const boundedClocks = dated.ifcTimePeriods?.filter(clock => clock.binding.startsWith('bounded:'));
  S().updatePoolCalendar(cid, poolCalId, {
    boundedWorkingTimes: dated.boundedWorkingTimes,
    ifcTimePeriods: boundedClocks?.map(clock => ({ ...clock, layout: dated.ifcTimePeriods?.[0]?.layout })),
  });
  assert(projectCal().boundedWorkingTimes?.length === 1, 'Automatisch verversen neemt de zaterdag over');
  assert(S().onOpenStatusForCalendar(calId) === 'in-sync', 'De bewaarde basisweekklokken blijven verenigbaar met de bibliotheek');
  const written = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const reopened = readIFC(written).resourceCalendars?.find(cal => cal.name === name);
  assert(reopened?.ifcTimePeriods?.some(clock => clock.startText === '07:10:00+02:00') === true
    && reopened.ifcTimePeriods.some(clock => clock.endText === '16:10:00+02:00'),
  'Opslaan en heropenen bewaart de twee oorspronkelijke basisweekoffsets');
  assert(reopened?.ifcTimePeriods?.some(clock => clock.binding === 'bounded:0:0' && clock.startText.endsWith('+03:00')) === true,
    'Opslaan en heropenen bewaart ook de afzonderlijke zaterdagoffset');

  const libraryCal = S().pools[cid].calendars.find(cal => cal.id === poolCalId)!;
  S().updatePoolCalendar(cid, poolCalId, workDayTogglePatch(libraryCal, 5));
  assert(projectCal().workDays.includes(5) && S().onOpenStatusForCalendar(calId) === 'deviated',
    'Een onverenigbare basisweek toont een conflict zonder de oorspronkelijke werktijd te wijzigen');
  S().updateProjectCalendarFromLibrary(calId);
  assert(projectCal().workDays.includes(5) && projectCal().ifcTimePeriods?.some(clock => clock.startText.endsWith('+02:00')) === true,
    'Een handmatige verversing wist de conflicterende basisweekklokken evenmin');
}

console.log(`library-calendar-fields: ${checks - fails}/${checks} groen`);
process.exit(fails > 0 ? 1 : 0);
