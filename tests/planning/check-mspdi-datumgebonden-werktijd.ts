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
const project = { ...createDefaultProject(), calendarId: calendar.id, startDate: '2026-06-12' };
const task: Task = {
  id: 'over-de-zaterdag', name: 'Zes uren', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
  isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
  time: createDefaultTaskTime('2026-06-12T15:00', 6, 'hours', calendar),
  constraint: { type: 'SNET', date: '2026-06-12T15:00' },
};
const ifc = writeIFC({ project, calendar, resourceCalendars: [onlySaturday], tasks: [task], sequences: [], resources: [], assignments: [] });

function bandsPerDay(cal: WorkCalendar): string[] {
  const engine = new CalendarEngine(cal);
  const days: string[] = [];
  for (let day = 1; day <= 30; day++) {
    const date = new Date(Date.UTC(2026, 5, day));
    days.push(`${date.toISOString().slice(0, 10)} ${JSON.stringify(engine.effectiveBandsOn(date))}`);
  }
  return days;
}

const dir = mkdtempSync(join(tmpdir(), 'ops-mspdi-datumgebonden-'));
const ipc = installNodeFileIpc({ appDataDir: dir });
try {
  const { store } = await openInStore(new TextEncoder().encode(ifc), 'werkzaterdag.ifc', {});
  store.getState().runCPM();
  const opened = store.getState();
  assert.equal(opened.tasks[0].time.earlyFinish, '2026-06-13T12:00', 'vóór de export eindigt de taak op de werkzaterdag');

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
  back.runCPM();
  assert.equal(reopened.getState().cpmResult?.error, undefined);
  assert.equal(reopened.getState().tasks[0].time.earlyFinish, '2026-06-13T12:00', 'na heropenen eindigt de taak nog op de werkzaterdag');
} finally {
  ipc.dispose();
  rmSync(dir, { recursive: true, force: true });
}
console.log('OK #1590: datumgebonden werktijden overleven de export naar MS Project XML');
checkVoltooid();
