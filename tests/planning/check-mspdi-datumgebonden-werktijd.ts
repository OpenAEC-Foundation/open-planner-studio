import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { WorkCalendar } from '@/types/calendar';
import type { Task } from '@/types/task';
import { openInStore } from './ifcAppRoute';
import { installDOMParser } from './xmldom-shim';
import { installNodeFileIpc } from './nodeFileIpc';
import { checkVoltooid } from './checkKit';

installDOMParser();

const calendar: WorkCalendar = {
  ...createDefaultCalendar(), name: 'Week met werkzaterdag', workStartHour: 8, workEndHour: 17, holidays: [],
  boundedWorkingTimes: [
    { name: 'Werkzaterdag', startDate: '2026-06-13', endDate: '2026-06-13', recurrence: 'DAILY', bands: [{ start: 480, end: 720 }] },
    { name: 'Avondploeg', startDate: '2026-06-01', endDate: '2026-06-30', recurrence: 'WEEKLY', weekdays: [3], bands: [{ start: 1080, end: 1320 }] },
  ],
};
const onlySaturday: WorkCalendar = {
  ...createDefaultCalendar(), id: 'alleen-zaterdag', name: 'Alleen een zaterdag', workDays: [], holidays: [],
  boundedWorkingTimes: [{ name: 'Laatste werkzaterdag', startDate: '2026-06-20', endDate: '2026-06-20', recurrence: 'DAILY', bands: [{ start: 480, end: 720 }] }],
};
const longShift: WorkCalendar = {
  ...createDefaultCalendar(), id: 'lange-avondploeg', name: 'Avondploeg van ruim een jaar', workDays: [1, 2, 3, 4, 5, 6, 7], workStartHour: 8, workEndHour: 17, holidays: [],
  boundedWorkingTimes: [{ name: 'Avondploeg', startDate: '2026-06-01', endDate: '2027-07-31', recurrence: 'DAILY', bands: [{ start: 1200, end: 1320 }] }],
};
const nightShift: WorkCalendar = {
  ...createDefaultCalendar(), id: 'nachtploeg', name: 'Hele vrijdag met nachtploeg', workStartHour: 8, workEndHour: 17, holidays: [],
  boundedWorkingTimes: [
    { name: 'Hele vrijdag', startDate: '2026-06-05', endDate: '2026-06-05', recurrence: 'DAILY', bands: [{ start: 0, end: 1440 }] },
    { name: 'Nachtploeg', startDate: '2026-06-05', endDate: '2026-06-05', recurrence: 'DAILY', bands: [{ start: 1320, end: 1800 }] },
  ],
};
const fullDayShift: WorkCalendar = {
  ...createDefaultCalendar(), id: 'etmaaldienst', name: 'Etmaaldienst', workStartHour: 8, workEndHour: 17, holidays: [],
  boundedWorkingTimes: [{ name: 'Etmaal', startDate: '2026-06-05', endDate: '2026-06-05', recurrence: 'DAILY', bands: [{ start: 480, end: 1920 }] }],
};
const project = { ...createDefaultProject(), calendarId: calendar.id, startDate: '2026-06-12' };
const task: Task = {
  id: 'over-de-zaterdag', name: 'Zes uren', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
  isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
  time: createDefaultTaskTime('2026-06-12T15:00', 6, 'hours', calendar),
  constraint: { type: 'SNET', date: '2026-06-12T15:00' },
};
const saturdayJob: Task = {
  ...task, id: 'zaterdagklus', name: 'Zaterdagklus', wbsCode: '2', calendarId: onlySaturday.id,
  time: createDefaultTaskTime('2026-06-12T08:00', 2, 'hours', onlySaturday),
  constraint: { type: 'SNET', date: '2026-06-12T08:00' },
};
const finishOf = (tasks: readonly Task[], name: string) => tasks.find(t => t.name === name)?.time.earlyFinish;
const ifc = writeIFC({ project, calendar, resourceCalendars: [onlySaturday, longShift, nightShift, fullDayShift], tasks: [task, saturdayJob], sequences: [], resources: [], assignments: [] });

function bandsPerDay(cal: WorkCalendar, dates = Array.from({ length: 30 }, (_, i) => Date.UTC(2026, 5, i + 1))): string[] {
  const engine = new CalendarEngine(cal);
  return dates.map(ms => {
    const date = new Date(ms);
    return `${date.toISOString().slice(0, 10)} ${JSON.stringify(engine.effectiveBandsOn(date))}`;
  });
}

const dir = mkdtempSync(join(tmpdir(), 'ops-mspdi-datumgebonden-'));
const ipc = installNodeFileIpc({ appDataDir: dir });
try {
  const { store } = await openInStore(new TextEncoder().encode(ifc), 'werkzaterdag.ifc', {});
  store.getState().runCPM();
  const opened = store.getState();
  assert.equal(finishOf(opened.tasks, task.name), '2026-06-13T12:00', 'vóór de export eindigt de taak op de werkzaterdag');
  assert.equal(finishOf(opened.tasks, saturdayJob.name), '2026-06-20T10:00', 'vóór de export werkt de zaterdagklus op de enige werkzaterdag');

  const target = join(dir, 'export.xml');
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : invoke(...args);
  const result = await store.getState().exportAs('mspdi');
  assert.equal(result.ok, true);

  const { store: reopened } = await openInStore(readFileSync(target), 'export.xml', {});
  const back = reopened.getState();
  assert.deepEqual(bandsPerDay(back.calendar), bandsPerDay(opened.calendar), 'de projectkalender werkt na de MSPDI-export op dezelfde uren');
  const backSaturday = back.calendars.find(c => c.name === onlySaturday.name);
  assert(backSaturday, 'de kalender met alleen een werkzaterdag gaat mee');
  assert.deepEqual(
    backSaturday.workingExceptions?.map(({ startDate, endDate, bands }) => ({ startDate: startDate.slice(0, 10), endDate: endDate.slice(0, 10), bands })),
    [{ startDate: '2026-06-20', endDate: '2026-06-20', bands: [{ start: 480, end: 720 }] }],
    'de enige werkzaterdag staat als werkende uitzondering in het bestand',
  );
  const openedSaturday = opened.calendars.find(c => c.name === onlySaturday.name)!;
  assert.deepEqual(bandsPerDay(backSaturday), bandsPerDay(openedSaturday), 'de kalender met alleen een werkzaterdag werkt na heropenen alleen op die zaterdag');
  const lateDays = [Date.UTC(2027, 4, 31), Date.UTC(2027, 5, 1), Date.UTC(2027, 5, 2), Date.UTC(2027, 6, 30)];
  const longBack = back.calendars.find(c => c.name === longShift.name);
  const longOpened = opened.calendars.find(c => c.name === longShift.name);
  assert(longBack && longOpened, 'de kalender met de lange avondploeg gaat mee');
  assert.deepEqual(bandsPerDay(longBack, lateDays), bandsPerDay(longOpened, lateDays), 'een avondploeg van ruim een jaar werkt ook na de eerste 366 dagen');
  const fullBack = back.calendars.find(c => c.name === fullDayShift.name);
  const fullOpened = opened.calendars.find(c => c.name === fullDayShift.name);
  assert(fullBack && fullOpened, 'de kalender met de etmaaldienst gaat mee');
  assert.deepEqual(bandsPerDay(fullBack), bandsPerDay(fullOpened), 'een dienst van precies 24 uur, 08:00 tot 08:00, komt heel terug');
  const lost = store.getState().ui.notifications.find(n => n.messageKey === 'notifications.exportDatedWorkTimesLost');
  assert.equal(lost?.params?.count, 1, 'de nachtploeg die over een hele vrijdag heen loopt, past niet in één dag en wordt gemeld');
  back.runCPM();
  assert.equal(reopened.getState().cpmResult?.error, undefined);
  assert.equal(finishOf(reopened.getState().tasks, task.name), '2026-06-13T12:00', 'na heropenen eindigt de taak nog op de werkzaterdag');
  assert.equal(finishOf(reopened.getState().tasks, saturdayJob.name), '2026-06-20T10:00', 'na heropenen werkt de zaterdagklus nog alleen op de werkzaterdag');
} finally {
  ipc.dispose();
  rmSync(dir, { recursive: true, force: true });
}
const twoSaturdays: WorkCalendar = {
  ...createDefaultCalendar(), id: 'twee-zaterdagen', name: 'Twee werkzaterdagen', workDays: [], holidays: [],
  boundedWorkingTimes: [
    { name: 'Eerste werkzaterdag', startDate: '2026-06-20', endDate: '2026-06-20', recurrence: 'DAILY', bands: [{ start: 480, end: 720 }] },
    { name: 'Tweede werkzaterdag', startDate: '2027-06-26', endDate: '2027-06-26', recurrence: 'DAILY', bands: [{ start: 480, end: 720 }] },
  ],
};
const saturdayProject = { ...createDefaultProject(), calendarId: twoSaturdays.id, startDate: '2026-06-12' };
const oneDay: Task = {
  ...task, id: 'een-dag', name: 'Eén dag', wbsCode: '1', calendarId: undefined,
  time: createDefaultTaskTime('2026-06-12T08:00', 1, 'days', twoSaturdays),
  constraint: { type: 'SNET', date: '2026-06-12T08:00' },
};
const twoShifts: Task = {
  ...oneDay, id: 'twee-diensten', name: 'Twee diensten', wbsCode: '2',
  time: createDefaultTaskTime('2026-06-12T08:00', 6, 'hours', twoSaturdays),
};
const saturdayIfc = (tasks: Task[]) => writeIFC({ project: saturdayProject, calendar: twoSaturdays, resourceCalendars: [], tasks, sequences: [], resources: [], assignments: [] });

async function roundTrip(ifcText: string, name: string) {
  const roundDir = mkdtempSync(join(tmpdir(), 'ops-mspdi-uitzonderingen-'));
  const roundIpc = installNodeFileIpc({ appDataDir: roundDir });
  try {
    const { store: first } = await openInStore(new TextEncoder().encode(ifcText), `${name}.ifc`, {});
    first.getState().runCPM();
    const target = join(roundDir, 'export.xml');
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : invoke(...args);
    assert.equal((await first.getState().exportAs('mspdi')).ok, true);
    internals.invoke = invoke;
    const { store: second } = await openInStore(readFileSync(target), 'export.xml', {});
    second.getState().runCPM();
    return { opened: first.getState(), reopened: second.getState(), stores: [first, second] as const };
  } finally {
    roundIpc.dispose();
    rmSync(roundDir, { recursive: true, force: true });
  }
}

{
  const { opened, reopened } = await roundTrip(saturdayIfc([oneDay]), 'een-dag');
  assert.equal(opened.cpmResult?.error, undefined);
  assert.equal(reopened.cpmResult?.error, undefined, 'een projectkalender met alleen werkende uitzonderingen rekent na heropenen');
  assert.equal(finishOf(reopened.tasks, oneDay.name), finishOf(opened.tasks, oneDay.name), 'een taak van één dag eindigt na heropenen op dezelfde werkzaterdag');
}
{
  const { opened, reopened, stores } = await roundTrip(saturdayIfc([twoShifts]), 'twee-zaterdagen');
  assert.equal(finishOf(opened.tasks, twoShifts.name), '2027-06-26T10:00', 'vóór de export loopt de taak door tot de tweede werkzaterdag');
  assert.equal(finishOf(reopened.tasks, twoShifts.name), '2027-06-26T10:00', 'na heropenen loopt de taak nog door tot de tweede werkzaterdag');
  for (const [store, when] of [[stores[0], 'vóór de export'], [stores[1], 'na heropenen']] as const) {
    const current = store.getState().tasks.find(t => t.name === twoShifts.name)!;
    store.getState().updateTask(current.id, { time: { ...current.time, durationMinutes: 600, scheduleDuration: 10 / 8 } });
    store.getState().runCPM();
    assert.equal(store.getState().cpmResult?.errorInfo?.code, 'taskWithoutWorkHours', `${when} meldt F5 dat tien uren niet op de twee werkzaterdagen passen`);
  }
}
const borrowed: WorkCalendar = {
  ...createDefaultCalendar(), id: 'geleende-uren', name: 'Zaterdag zonder eigen uren', workDays: [], holidays: [],
  workingExceptions: [
    { name: 'Werkzaterdag', startDate: '2026-06-20', endDate: '2026-06-20' },
    { name: 'Avonddienst', startDate: '2026-06-22', endDate: '2026-06-22', bands: [{ start: 960, end: 1080 }] },
  ],
};
{
  const job: Task = { ...twoShifts, id: 'avondklus', name: 'Avondklus', time: createDefaultTaskTime('2026-06-12T08:00', 2, 'hours', borrowed) };
  const { opened, reopened } = await roundTrip(writeIFC({
    project: { ...saturdayProject, calendarId: borrowed.id }, calendar: borrowed, resourceCalendars: [], tasks: [job], sequences: [], resources: [], assignments: [],
  }), 'geleende-uren');
  assert.equal(finishOf(opened.tasks, job.name), '2026-06-22T18:00', 'een werkzaterdag zonder eigen uren leent de uren van de avonddienst niet');
  assert.equal(finishOf(reopened.tasks, job.name), '2026-06-22T18:00', 'ook na heropenen leent de werkzaterdag geen uren van een andere datum');
}

const emptyException: WorkCalendar = {
  ...createDefaultCalendar(), id: 'lege-uitzondering', name: 'Zaterdagdienst met lege uitzondering', workDays: [], holidays: [],
  workingExceptions: [{ name: 'Werkzaterdag', startDate: '2026-06-20', endDate: '2026-06-20' }],
  boundedWorkingTimes: [{ name: 'Zaterdagdienst', startDate: '2026-06-20', endDate: '2026-06-20', recurrence: 'DAILY', bands: [{ start: 960, end: 1200 }] }],
};
{
  const job: Task = { ...twoShifts, id: 'zaterdagdienst', name: 'Zaterdagdienst', time: createDefaultTaskTime('2026-06-12T08:00', 2, 'hours', emptyException) };
  const { opened, reopened } = await roundTrip(writeIFC({
    project: { ...saturdayProject, calendarId: emptyException.id }, calendar: emptyException, resourceCalendars: [], tasks: [job], sequences: [], resources: [], assignments: [],
  }), 'lege-uitzondering');
  assert.equal(finishOf(opened.tasks, job.name), '2026-06-20T18:00');
  assert.notEqual(reopened.cpmResult?.error, undefined, 'een werkzaterdag zonder uren laat F5 geen werk stil laten vallen');
}

console.log('OK #1590: datumgebonden werktijden overleven de export naar MS Project XML');
checkVoltooid();
