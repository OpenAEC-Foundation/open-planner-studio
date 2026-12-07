import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { writeIFC, writeIFCForComparison } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { parseOpenedFile } from '@/services/formatRegistry';
import { classifyCalendarOnOpen } from '@/services/library';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { shiftPresetPatch } from '@/utils/shiftPresets';
import { seedScalarWorkTime } from '@/utils/effectiveWorkTime';
import { deriveHoursPerDay } from '@/services/subdayIo';
import { createDefaultProject } from '@/state/defaults';
import type { WorkCalendar } from '@/types/calendar';
import type { Task } from '@/types/task';
import type { CompanyPool } from '@/types/library';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const failures: string[] = [];
let checks = 0;
function same(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}

function calendarShape(c: WorkCalendar) {
  return {
    workDays: c.workDays, workStartHour: c.workStartHour, workEndHour: c.workEndHour,
    hoursPerDay: c.hoursPerDay, workTime: c.workTime ?? null, shift: c.shift ?? null,
    simpleBreakStartMinute: c.simpleBreakStartMinute ?? null,
    simpleBreakDurationMinutes: c.simpleBreakDurationMinutes ?? null,
  };
}
function taskShape(t: Task) {
  const x = t.time;
  return {
    unit: x.durationUnit ?? 'days', min: x.durationMinutes ?? null, dur: x.scheduleDuration,
    ss: x.scheduleStart, sf: x.scheduleFinish, es: x.earlyStart, ef: x.earlyFinish,
    ls: x.lateStart, lf: x.lateFinish,
  };
}
const byName = (tasks: Task[], name: string) => tasks.find((t) => t.name === name)!;

async function scalarScenario(label: string, patch: Partial<WorkCalendar>): Promise<void> {
  const store = createAppStoreContext().store;
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  S().setCalendar({ ...S().calendar, ...patch });
  S().ensureProjectCalendarInLibrary();
  S().addTask({ name: 'Dagtaak', time: createDefaultTaskTime('2026-06-01', 2) });
  S().addTask({ name: 'Urentaak', time: createDefaultTaskTime('2026-06-01', 10, 'hours', S().calendar) });
  S().runCPM();
  const cid = S().addCompany('Bouwbedrijf');
  S().bindProjectToCompany(cid);
  const poolId = S().promoteCalendarToPool(cid, S().calendars.find((c) => c.id === S().project.calendarId)!)!;

  const before = calendarShape(S().calendar);
  const tasksBefore = { dag: taskShape(byName(S().tasks, 'Dagtaak')), uren: taskShape(byName(S().tasks, 'Urentaak')) };
  same(`${label}: uitgangspunt is een scalaire kalender`, before.workTime, null);

  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const parsed = readIFC(ifc);
  same(`${label}: readIFC geeft dezelfde scalaire kalender terug`, calendarShape(parsed.calendar), before);
  same(`${label}: bibliotheekkopie is na heropenen in sync (pool ongewijzigd)`,
    classifyCalendarOnOpen(parsed.calendar, S().pools[cid]), 'in-sync');
  same(`${label}: dagtaak houdt zijn datums`, taskShape(byName(parsed.tasks, 'Dagtaak')), tasksBefore.dag);
  same(`${label}: urentaak houdt minuten en tijden`, taskShape(byName(parsed.tasks, 'Urentaak')), tasksBefore.uren);

  const again = readIFC(writeIFC({ ...buildWriteIFCInput(S(), 'planOnly'), calendar: parsed.calendar, tasks: parsed.tasks }));
  same(`${label}: tweede round-trip is identiek`, calendarShape(again.calendar), before);

  S().updatePoolCalendar(cid, poolId, { description: 'bijgewerkt in de bibliotheek' });
  same(`${label}: bibliotheekkopie loopt achter wanneer de pool bewoog`,
    classifyCalendarOnOpen(readIFC(ifc).calendar, S().pools[cid]), 'behind');

  const opened = createAppStoreContext().store;
  opened.getState().applyOpenedImport(await parseOpenedFile({ name: 'h7.ifc', text: ifc }), {
    filePath: null, recompute: true, linkedOpen: true,
  });
  same(`${label}: na openen is de projectkalender ongewijzigd`, calendarShape(opened.getState().calendar), before);
  same(`${label}: na openen plant de urentaak identiek`,
    taskShape(byName(opened.getState().tasks, 'Urentaak')), tasksBefore.uren);
}

await scalarScenario('§1 07-16/8 (impliciete middagpauze)', {});
await scalarScenario('§2 07-16 + expliciete pauze 12:00/60m', { simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60 });
await scalarScenario('§3 08-16/8 (één band, geen pauze)', { workStartHour: 8, workEndHour: 16, hoursPerDay: 8 });
await scalarScenario('§4 07:30-16:00 + pauze 12:00/30m', {
  workStartHour: 7.5, workEndHour: 16, hoursPerDay: 8, simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 30,
});

{
  const store = createAppStoreContext().store;
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  S().addTask({ name: 'Urentaak', time: createDefaultTaskTime('2026-06-01', 10, 'hours', S().calendar) });
  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  same('§5 export materialiseert nog steeds de effectieve lunchbanden',
    ifc.includes("IFCTIMEPERIOD('07:00:00','12:00:00')") && ifc.includes("IFCTIMEPERIOD('13:00:00','16:00:00')"), true);
}

{
  const store = createAppStoreContext().store;
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  const calId = S().addCalendar({
    name: 'Vroege ploeg', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 6, workEndHour: 15, hoursPerDay: 8, holidays: [],
  });
  const lib = S().calendars.find((c) => c.id === calId)!;
  const id = S().addTask({ name: 'Urentaak', time: createDefaultTaskTime('2026-06-01', 10, 'hours', lib) });
  S().updateTask(id, { calendarId: calId });
  S().runCPM();
  const before = calendarShape(S().calendars.find((c) => c.id === calId)!);
  const parsed = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  same('§6 scalaire bibliotheekkalender met urentaak blijft scalair en 06-15',
    calendarShape((parsed.resourceCalendars ?? []).find((c) => c.name === 'Vroege ploeg')!), before);
}

for (const [label, patch] of [
  ['§7a tweeploegenpreset 06-14 + 14-22 (scalar 06-22)', shiftPresetPatch('two-shift')],
  ['§7b bandeditor geseed uit 07-16/8', (() => {
    const workTime = seedScalarWorkTime([1, 2, 3, 4, 5], 7, 16, 8);
    return { workTime, hoursPerDay: deriveHoursPerDay(workTime, 8) };
  })()],
] as const) {
  const store = createAppStoreContext().store;
  const S = () => store.getState();
  S().setProject({ startDate: '2026-06-01' });
  S().setCalendar({ ...S().calendar, ...patch });
  S().ensureProjectCalendarInLibrary();
  S().addTask({ name: 'Dagtaak' });
  S().runCPM();
  const cid = S().addCompany('Bouwbedrijf');
  S().bindProjectToCompany(cid);
  S().promoteCalendarToPool(cid, S().calendars.find((c) => c.id === S().project.calendarId)!);
  const before = calendarShape(S().calendar);
  const parsed = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  same(`${label}: kalender ongewijzigd na round-trip`, calendarShape(parsed.calendar), before);
  same(`${label}: bibliotheekkopie in sync`, classifyCalendarOnOpen(parsed.calendar, S().pools[cid]), 'in-sync');
}

{
  const project = { ...createDefaultProject(), calendarId: 'c', startDate: '2026-06-01' };
  const dayCal: WorkCalendar = {
    id: 'c', name: 'Dag', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 8, holidays: [],
  };
  const dayIfc = writeIFC({ project, calendar: dayCal, tasks: [], sequences: [], resources: [], assignments: [] });
  same('§8a dagkalender zonder urentaak schrijft geen extra kalendereigenschappen',
    ['WorkStartHour', 'WorkEndHour', 'IsHourCalendar'].filter((p) => dayIfc.includes(`'${p}'`)), []);
  const h8: WorkCalendar = {
    ...dayCal, workStartHour: 8, workEndHour: 16,
    workTime: { byWeekday: { 1: [{ start: 480, end: 960 }], 2: [{ start: 480, end: 960 }], 3: [{ start: 480, end: 960 }],
      4: [{ start: 480, end: 960 }], 5: [{ start: 480, end: 960 }], 6: [], 7: [] } },
  };
  const h8Ifc = writeIFC({ project, calendar: h8, tasks: [], sequences: [], resources: [], assignments: [] });
  same('§8b uurkalender waarvan de eerste band de scalar is, schrijft geen WorkStartHour/WorkEndHour',
    ['WorkStartHour', 'WorkEndHour'].filter((p) => h8Ifc.includes(`'${p}'`)), []);
}

interface LegacyExpect {
  projectCalendar: ReturnType<typeof calendarShape>;
  libraryCalendars: Record<string, ReturnType<typeof calendarShape>>;
  tasks: Record<string, { unit: string; min: number | null; dur: number; ss: string; sf: string; es: string; ef: string }>;
  pool: CompanyPool;
}
const legacyIfc = readFileSync(join(HERE, 'fixtures', 'h7-kalender-oude-writer.ifc'), 'utf8');
const legacy = JSON.parse(readFileSync(join(HERE, 'fixtures', 'h7-kalender-oude-writer.json'), 'utf8')) as LegacyExpect;
const libCal = (p: ReturnType<typeof readIFC>, name: string) => (p.resourceCalendars ?? []).find((c) => c.name === name)!;
const legacyTask = (t: Task) => {
  const x = t.time;
  return { unit: x.durationUnit ?? 'days', min: x.durationMinutes ?? null, dur: x.scheduleDuration,
    ss: x.scheduleStart, sf: x.scheduleFinish, es: x.earlyStart, ef: x.earlyFinish };
};

same('§9 fixture: oude writer schreef geen H7-markering', ['WorkStartHour', 'WorkEndHour', 'IFCBOOLEAN(.F.)']
  .filter((needle) => legacyIfc.includes(needle)), []);
{
  const parsed = readIFC(legacyIfc);
  same('§9a oud bestand: projectkalender wordt weer scalair 07-16/8', calendarShape(parsed.calendar), legacy.projectCalendar);
  same('§9a oud bestand, puur OPS 0.1: de letterlijke JSON in LibraryOrigin leest', parsed.ifcUnreadableJson, undefined);
  same('§9a oud bestand: bibliotheekkopie in sync', classifyCalendarOnOpen(parsed.calendar, legacy.pool), 'in-sync');
  const movedPool: CompanyPool = {
    ...legacy.pool,
    calendars: legacy.pool.calendars.map((c) => ({ ...c, description: 'bijgewerkt in de bibliotheek' })),
  };
  same('§9a oud bestand: bibliotheekkopie loopt achter wanneer de pool bewoog',
    classifyCalendarOnOpen(parsed.calendar, movedPool), 'behind');
  const mixedIfc = legacyIfc.replace(/\nENDSEC;\s*END-ISO-10303-21;/, "\n#99001=IFCAPPLICATION(#4,'1.0','Externe planner','EXTERN');\nENDSEC;\nEND-ISO-10303-21;");
  if (mixedIfc === legacyIfc) throw new Error('§9a: de gemengde variant voegt geen applicatie toe');
  const mixed = readIFC(mixedIfc);
  const libraryOriginRecord = /^#51=(IFCPROPERTYSINGLEVALUE\('LibraryOrigin',(.*)\));$/m.exec(legacyIfc)!;
  same('§9a gemengd: de 0.1-JSON in LibraryOrigin leest als gewone STEP niet, en het lezen noemt de kalender',
    mixed.ifcUnreadableJson, [{ label: 'Bouwkalender NL (LibraryOrigin)', ids: [mixed.calendar.id], values: [{
      owners: [`cal:${mixed.calendar.id}`], pset: 'OPS_Calendar', name: 'LibraryOrigin',
      args: ["'LibraryOrigin'", ...libraryOriginRecord[2].split(/,(?=IFCTEXT\(|\$$)/)], followedBy: ['HoursPerDay'],
    }] }]);
  same('§9a gemengd: zonder leesbare LibraryOrigin is de bibliotheekkopie niet gekoppeld',
    classifyCalendarOnOpen(mixed.calendar, legacy.pool), 'unbound');
  for (const foreign of [false, true]) {
    for (const [label, text, count] of [['puur 0.1', legacyIfc, 0], ['gemengd', mixedIfc, 1]] as const) {
      const { store } = await openInStore(new TextEncoder().encode(text), 'oud.ifc', { ifcForeignContent: foreign });
      const notices = store.getState().ui.notifications;
      same(`§9a ${label}, flag ${foreign ? 'aan' : 'uit'}: openen meldt onleesbare JSON ${count ? 'blijvend' : 'niet'}`,
        notices.filter(n => n.messageKey === 'notifications.ifcUnreadableJson').map(n => [n.severity, n.sticky ?? false, n.params]),
        count ? [['info', true, { count: 1, items: 'Bouwkalender NL (LibraryOrigin)' }]] : []);
      same(`§9a ${label}, flag ${foreign ? 'aan' : 'uit'}: openen meldt de twee lezingen ${count ? 'blijvend' : 'niet'}`,
        notices.filter(n => n.messageKey === 'notifications.ifcTextReadings').map(n => [n.severity, n.sticky ?? false, n.params?.count === mixed.ifcTextReadings?.length]),
        count ? [['info', true, true]] : []);
      if (!count) continue;
      const opened = buildWriteIFCInput(store.getState(), 'planOnly');
      const saved = writeIFC(opened);
      const records = saved.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('LibraryOrigin'"));
      same(`§9a gemengd, flag ${foreign ? 'aan' : 'uit'}: opslaan neemt de onleesbare LibraryOrigin byte-gelijk mee`,
        records.map(line => line.slice(line.indexOf('=') + 1)), [`${libraryOriginRecord[1]};`]);
      const reread = readIFC(saved);
      same(`§9a gemengd, flag ${foreign ? 'aan' : 'uit'}: heropenen leest dezelfde onleesbare waarde`,
        reread.ifcUnreadableJson?.map(entry => entry.values.map(value => value.args)), mixed.ifcUnreadableJson?.map(entry => entry.values.map(value => value.args)));
      same(`§9a gemengd, flag ${foreign ? 'aan' : 'uit'}: heropenen geeft dezelfde planning`,
        writeIFCForComparison(reread), writeIFCForComparison({ ...opened, ifcGlobalIds: reread.ifcGlobalIds }));
      const twice = writeIFC({ ...reread, ifcUnreadableJson: reread.ifcUnreadableJson });
      same(`§9a gemengd, flag ${foreign ? 'aan' : 'uit'}: een tweede opslag houdt de waarde byte-gelijk`,
        twice.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('LibraryOrigin'")).map(line => line.slice(line.indexOf('=') + 1)),
        [`${libraryOriginRecord[1]};`]);
      const origin = { companyId: 'company-nieuw', libraryItemId: 'cal-nieuw', poolVersion: 2, syncedHash: 'nieuw' };
      store.setState(s => { s.calendar.libraryOrigin = origin; });
      const edited = writeIFC(buildWriteIFCInput(store.getState(), 'planOnly'));
      same(`§9a gemengd, flag ${foreign ? 'aan' : 'uit'}: na een eigen koppeling schrijft de writer de nieuwe LibraryOrigin`,
        [edited.includes(libraryOriginRecord[1]), readIFC(edited).calendar.libraryOrigin, readIFC(edited).ifcUnreadableJson], [false, origin, undefined]);
    }
  }
  const wrappedRel = "#54=IFCRELDEFINESBYPROPERTIES('bXh12hy$qvOdOP_VbbYntl',#6,$,$,(#47),#53);";
  if (!mixedIfc.includes(wrappedRel)) throw new Error('§9a: de relatie van OPS_Calendar staat niet in de fixture');
  const wrappedIfc = mixedIfc.replace(wrappedRel, "#54=IFCRELDEFINESBYPROPERTIES('bXh12hy$qvOdOP_VbbYntl',#6,$,$,(#47),IFCPROPERTYSETDEFINITIONSET((#53)));");
  for (const foreign of [false, true]) {
    const { store } = await openInStore(new TextEncoder().encode(wrappedIfc), 'oud.ifc', { ifcForeignContent: foreign });
    const calendarId = store.getState().calendar.id;
    same(`§9a gemengd, OPS_Calendar via IFCPROPERTYSETDEFINITIONSET, flag ${foreign ? 'aan' : 'uit'}: de onleesbare waarde hoort bij de kalender`,
      store.getState().ifcUnreadableJson?.map(entry => [entry.ids, entry.values.map(value => value.owners)]), [[[calendarId], [[`cal:${calendarId}`]]]]);
    const saved = writeIFC(buildWriteIFCInput(store.getState(), 'planOnly'));
    same(`§9a gemengd, OPS_Calendar via IFCPROPERTYSETDEFINITIONSET, flag ${foreign ? 'aan' : 'uit'}: opslaan neemt de waarde byte-gelijk mee`,
      saved.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('LibraryOrigin'")).map(line => line.slice(line.indexOf('=') + 1)),
      [`${libraryOriginRecord[1]};`]);
    same(`§9a gemengd, OPS_Calendar via IFCPROPERTYSETDEFINITIONSET, flag ${foreign ? 'aan' : 'uit'}: heropenen meldt dezelfde waarde`,
      readIFC(saved).ifcUnreadableJson?.map(entry => entry.values.map(value => value.args)), mixed.ifcUnreadableJson?.map(entry => entry.values.map(value => value.args)));
  }
  const current = readIFC(writeIFC(buildWriteIFCInput(createAppStoreContext().store.getState(), 'planOnly')));
  same('§9a een eigen bestand van nu meldt geen onleesbare JSON', current.ifcUnreadableJson, undefined);
  for (const name of ['Vroege ploeg', 'Pauzekalender']) {
    same(`§9a oud bestand: scalaire bibliotheekkalender "${name}" hersteld`, calendarShape(libCal(parsed, name)),
      legacy.libraryCalendars[name]);
  }
  for (const name of ['Dagtaak', 'Urentaak', 'Urentaak vroeg', 'Urentaak pauze']) {
    same(`§9a oud bestand: taak "${name}" houdt duur en tijden`, legacyTask(byName(parsed.tasks, name)), legacy.tasks[name]);
  }

  for (const [name, scalarDay] of [['Tweeploegen', [6, 22]], ['Bandeditor', [7, 16]]] as const) {
    const got = calendarShape(libCal(parsed, name));
    const want = legacy.libraryCalendars[name];
    same(`§9b oud bestand: uurkalender "${name}" blijft uurkalender`, {
      workTime: got.workTime, hoursPerDay: got.hoursPerDay, shift: got.shift, workDays: got.workDays,
    }, { workTime: want.workTime, hoursPerDay: want.hoursPerDay, shift: want.shift, workDays: want.workDays });
    same(`§9b oud bestand: uurkalender "${name}" houdt de oude scalarafleiding`,
      [got.workStartHour, got.workEndHour], scalarDay);
  }
  same('§9b oud bestand: urentaak op de uurkalender ongewijzigd',
    legacyTask(byName(parsed.tasks, 'Urentaak bandeditor')), legacy.tasks['Urentaak bandeditor']);
}

{
  const opened = createAppStoreContext().store;
  opened.getState().applyOpenedImport(await parseOpenedFile({ name: 'oud.ifc', text: legacyIfc }), {
    filePath: null, recompute: true, linkedOpen: true,
  });
  same('§9c oud bestand geopend: projectkalender 07-16/8 scalair', calendarShape(opened.getState().calendar), legacy.projectCalendar);
  same('§9c oud bestand geopend: urentaak plant zoals vóór opslaan',
    legacyTask(byName(opened.getState().tasks, 'Urentaak')), legacy.tasks.Urentaak);
}

{
  const unmarked = readIFC(legacyIfc.split("'IsHourCalendar'").join("'GeenMarkering'"));
  same('§9d uurkalender zonder markering blijft uurkalender (Tweeploegen)', calendarShape(libCal(unmarked, 'Tweeploegen')).workTime,
    legacy.libraryCalendars.Tweeploegen.workTime);
  same('§9d uurkalender zonder markering blijft uurkalender (Bandeditor)', calendarShape(libCal(unmarked, 'Bandeditor')).workTime,
    legacy.libraryCalendars.Bandeditor.workTime);
  const noMarks = readIFC(legacyIfc.split("'HoursPerDay'").join("'GeenKenmerk'"));
  same('§9d twee banden zonder OPS-kenmerk volgen het oude pad', [
    noMarks.calendar.workTime !== undefined, noMarks.calendar.workEndHour,
  ], [true, 16]);
  const mismatch = readIFC(legacyIfc.replace(/(#81=IFCTIMEPERIOD\(')13:00:00'/, "$113:30:00'"));
  same('§9d banden die niet uit de scalar volgen worden niet als scalair gelezen',
    calendarShape(libCal(mismatch, 'Pauzekalender')).workTime !== null, true);
}

{
  const seeded = seedScalarWorkTime([1, 2, 3, 4, 5], 7, 16, 8);
  const hourCalendars: [string, Partial<WorkCalendar>][] = [
    ['tweeploegen', shiftPresetPatch('two-shift')],
    ['drieploegen', shiftPresetPatch('three-shift')],
    ['nacht', shiftPresetPatch('night')],
    ['continu', shiftPresetPatch('continuous')],
    ['bandeditor 07-16', { workTime: seeded, hoursPerDay: deriveHoursPerDay(seeded, 8) }],
    ['uurkalender met oude pauzevelden en hpd 6', {
      workTime: seeded, hoursPerDay: 6, simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60,
    }],
  ];
  const project = { ...createDefaultProject(), calendarId: 'k', startDate: '2026-06-01' };
  const baseCal: WorkCalendar = {
    id: 'k', name: 'K', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 8, holidays: [],
  };
  const hourTask = (cal: WorkCalendar): Task => ({
    id: 't', name: 'Urentaak', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
    time: createDefaultTaskTime('2026-06-01', 10, 'hours', cal),
  } as Task);
  const leaks: string[] = [];
  for (const [label, patch] of hourCalendars) {
    const cal = { ...baseCal, ...patch };
    const deviatingHpd = cal.hoursPerDay !== deriveHoursPerDay(cal.workTime!, NaN);
    for (const tasks of [[], [hourTask(cal)]]) {
      const ifc = writeIFC({ project, calendar: cal, tasks, sequences: [], resources: [], assignments: [] });
      const props = ['SimpleBreakStart', 'SimpleBreakDuration'].filter((p) => ifc.includes(`'${p}'`));
      const hpdLine = ifc.includes(`'HoursPerDay',$,IFCREAL(${cal.hoursPerDay}.)`);
      if (ifc.includes("'HoursPerDay'") !== deviatingHpd || (deviatingHpd && !hpdLine)) {
        props.push(deviatingHpd ? 'mist HoursPerDay' : 'HoursPerDay zonder afwijking');
      }
      if (props.length > 0 || !ifc.includes("'IsHourCalendar',$,IFCBOOLEAN(.T.)")) {
        leaks.push(`${label}${tasks.length ? ' + urentaak' : ''}: ${props.join(',') || 'mist IsHourCalendar .T.'}`);
      }
      const rt = readIFC(ifc).calendar;
      const where = `${label}${tasks.length ? ' + urentaak' : ''}`;
      if (!rt.workTime) leaks.push(`${where}: terug als scalaire kalender`);
      else if (JSON.stringify(rt.workTime) !== JSON.stringify(cal.workTime)) leaks.push(`${where}: andere blokken`);
      if (rt.hoursPerDay !== cal.hoursPerDay) leaks.push(`${where}: hpd ${rt.hoursPerDay} in plaats van ${cal.hoursPerDay}`);
    }
  }
  same('§10 geen uurkalender draagt SimpleBreak, HoursPerDay alleen bij een afwijking, elke draagt IsHourCalendar .T.',
    leaks, []);
  same('§10 opzet: precies één uurkalender met afwijkende hpd',
    hourCalendars.filter(([, p]) => { const c = { ...baseCal, ...p }; return c.hoursPerDay !== deriveHoursPerDay(c.workTime!, NaN); })
      .map(([label]) => label), ['uurkalender met oude pauzevelden en hpd 6']);
  const psetOfCalendar = (text: string, name: string): string[] => {
    const lines = new Map([...text.matchAll(/^#(\d+)=(.*);$/gm)].map((m) => [m[1], m[2]]));
    const calId = [...lines].find(([, l]) => l.startsWith('IFCWORKCALENDAR(') && l.includes(`'${name}'`))?.[0];
    const rel = [...lines.values()].find((l) => l.startsWith('IFCRELDEFINESBYPROPERTIES(') && l.includes(`(#${calId}),`));
    const pset = lines.get(rel?.match(/,#(\d+)\)$/)?.[1] ?? '') ?? '';
    return [...pset.matchAll(/#(\d+)/g)].map((m) => lines.get(m[1]) ?? '')
      .filter((l) => l.startsWith('IFCPROPERTYSINGLEVALUE(')).map((l) => l.match(/^IFCPROPERTYSINGLEVALUE\('([^']+)'/)?.[1] ?? '');
  };
  same('§10 oude writer: uurkalenders in de fixture zonder scalarkenmerk',
    { twee: psetOfCalendar(legacyIfc, 'Tweeploegen'), band: psetOfCalendar(legacyIfc, 'Bandeditor') },
    { twee: ['IsHourCalendar'], band: ['IsHourCalendar'] });
  same('§10 oude writer: scalaire kalenders in de fixture dragen HoursPerDay/SimpleBreak',
    { vroeg: psetOfCalendar(legacyIfc, 'Vroege ploeg'), pauze: psetOfCalendar(legacyIfc, 'Pauzekalender') },
    { vroeg: ['HoursPerDay'], pauze: ['HoursPerDay', 'SimpleBreakStart', 'SimpleBreakDuration'] });
}

{
  const project = { ...createDefaultProject(), calendarId: 'k', startDate: '2026-06-01' };
  const week = (bands: { start: number; end: number }[]) => ({ byWeekday: {
    1: bands, 2: bands, 3: bands, 4: bands, 5: bands, 6: [], 7: [] } });
  const kal = (patch: Partial<WorkCalendar>): WorkCalendar => ({
    id: 'k', name: 'K', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 8, holidays: [], ...patch,
  });
  const urentaak = (cal: WorkCalendar): Task => ({
    id: 't', name: 'Urentaak', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
    time: createDefaultTaskTime('2026-06-01', 10, 'hours', cal),
  } as Task);
  const cases: [string, WorkCalendar, boolean, string | null][] = [
    ['07:30-16:00 dag', kal({ workStartHour: 7.5, hoursPerDay: 8 }), false, "IFCTIMEPERIOD('07:30:00','16:00:00')"],
    ['07:30-16:00 dag, hpd 8,5', kal({ workStartHour: 7.5, hoursPerDay: 8.5 }), false, "IFCTIMEPERIOD('07:30:00','16:00:00')"],
    ['07:15-15:45 dag', kal({ workStartHour: 7.25, workEndHour: 15.75 }), false, "IFCTIMEPERIOD('07:15:00','15:45:00')"],
    ['07:15-15:45 + urentaak', kal({ workStartHour: 7.25, workEndHour: 15.75 }), true, "IFCTIMEPERIOD('07:15:00','12:00:00')"],
    ['16:00-24:00 dag', kal({ workStartHour: 16, workEndHour: 24 }), false, "IFCTIMEPERIOD('16:00:00','24:00:00')"],
    ['16:00-24:00 dag + urentaak', kal({ workStartHour: 16, workEndHour: 24 }), true, "IFCTIMEPERIOD('16:00:00','24:00:00')"],
    ['uurkalender 16:00-24:00', kal({ workStartHour: 16, workEndHour: 24, workTime: week([{ start: 960, end: 1440 }]) }), false,
      "IFCTIMEPERIOD('16:00:00','24:00:00')"],
    ['uurkalender 07:45-12:15 + 12:45-16:15', kal({
      workStartHour: 7.75, workEndHour: 16.25, hoursPerDay: 8,
      workTime: week([{ start: 465, end: 735 }, { start: 765, end: 975 }]),
    }), false, "IFCTIMEPERIOD('07:45:00','12:15:00')"],
    ['werkende uitzondering tot 24:00', kal({
      workingExceptions: [{ name: 'Avondwerk', startDate: '2026-06-06', endDate: '2026-06-06', bands: [{ start: 960, end: 1440 }] }],
    }), false, "IFCTIMEPERIOD('16:00:00','24:00:00')"],
  ];
  const invalid: string[] = [];
  for (const [label, cal, withHourTask, needle] of cases) {
    const ifc = writeIFC({ project, calendar: cal, tasks: withHourTask ? [urentaak(cal)] : [], sequences: [], resources: [], assignments: [] });
    for (const [, s, e] of ifc.matchAll(/IFCTIMEPERIOD\('([^']*)','([^']*)'\)/g)) {
      const valid = /^([01]\d|2[0-4]):[0-5]\d:[0-5]\d$/;
      if (!valid.test(s) || !valid.test(e) || s >= e) invalid.push(`${label}: '${s}'-'${e}'`);
    }
    if (needle) same(`§11 ${label}: schrijft ${needle}`, ifc.includes(needle), true);
    const back = readIFC(ifc).calendar;
    same(`§11 ${label}: round-trip exact`, {
      ...calendarShape(back), workingExceptions: back.workingExceptions ?? null,
    }, { ...calendarShape(cal), workingExceptions: cal.workingExceptions ?? null });
  }
  same('§11 elke IFCTIMEPERIOD is een geldige IfcTime met begin vóór eind', invalid, []);
}

{
  const oldIfc = readFileSync(join(HERE, 'fixtures', 'h7-tijden-oude-writer.ifc'), 'utf8');
  const oldExpect = JSON.parse(readFileSync(join(HERE, 'fixtures', 'h7-tijden-oude-writer.json'), 'utf8')) as {
    projectCalendar: Pick<WorkCalendar, 'workStartHour' | 'workEndHour' | 'hoursPerDay'>;
    libraryCalendars: Record<string, Pick<WorkCalendar, 'workStartHour' | 'workEndHour' | 'hoursPerDay' | 'workTime'>>;
  };
  same('§11c fixture draagt het oude formaat', ["'7.5:00:00'", "'15.75:00:00'", "'16:00:00','00:00:00'"]
    .filter((needle) => !oldIfc.includes(needle)), []);
  const parsed = readIFC(oldIfc);
  const scalar = (c: WorkCalendar) => ({ s: c.workStartHour, e: c.workEndHour, hpd: c.hoursPerDay, wt: c.workTime ?? null });
  const want = (c: { workStartHour: number; workEndHour: number; hoursPerDay: number; workTime?: unknown }) => ({
    s: c.workStartHour, e: c.workEndHour, hpd: c.hoursPerDay, wt: c.workTime ?? null,
  });
  same('§11c oud 07:30-16:00/8 (project) exact terug', scalar(parsed.calendar), want(oldExpect.projectCalendar));
  for (const name of ['Halfuur netto', 'Kwartier', 'Avond dag']) {
    same(`§11c oud "${name}" exact terug`, scalar(libCal(parsed, name)), want(oldExpect.libraryCalendars[name]));
  }
  const avond = libCal(parsed, 'Avond uur');
  same('§11c oud bandeinde 00:00 blijft einde van de dag', [avond.workTime?.byWeekday[1], avond.workStartHour],
    [oldExpect.libraryCalendars['Avond uur'].workTime?.byWeekday[1], 16]);
}

if (failures.length > 0) {
  for (const failure of failures) console.log(`XX ${failure}`);
  console.log(`\n${failures.length}/${checks} kalenderidentiteitschecks mislukt.`);
  process.exitCode = 1;
} else {
  console.log(`OK ifc-kalenderidentiteit (H7): ${checks} controles groen`);
}
checkVoltooid();
