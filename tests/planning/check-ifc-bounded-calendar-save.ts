import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { computeIfcOutputHere } from '@/state/prepareIfcOutput';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { loadRecovery, clearRecovery } from '@/services/recovery/recoveryStore';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import type { Task } from '@/types/task';
import { openInStore, loadStore } from './ifcAppRoute';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { installNodeFileIpc } from './nodeFileIpc';
import { checkVoltooid } from './checkKit';

await loadStore();
installFakeRecoveryIndexedDb();
const dir = mkdtempSync(join(tmpdir(), 'ops-bounded-working-times-'));
try {
  const calendar = { ...createDefaultCalendar(), name: 'Kalender met werkzaterdag', workStartHour: 8, workEndHour: 17, holidays: [] };
  const other = { ...createDefaultCalendar(), id: 'andere-kalender', name: 'Andere kalender' };
  const project = { ...createDefaultProject(), calendarId: calendar.id, startDate: '2026-06-12' };
  const task: Task = {
    id: 'werktijd-taak', name: 'Zes uren', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
    time: createDefaultTaskTime('2026-06-12T15:00', 6, 'hours', calendar),
    constraint: { type: 'SNET', date: '2026-06-12T15:00' },
  };
  const source = writeIFC({ project, calendar, resourceCalendars: [other], tasks: [task], sequences: [], resources: [], assignments: [] })
    .replace(/(IFCWORKCALENDAR\([^\n]*'Kalender met werkzaterdag'[^\n]*?\()((?:#\d+,?)+)(\))/, '$1$2,#99003$3')
    .replace('ENDSEC;\nEND-ISO-10303-21;', [
      "#99001=IFCTIMEPERIOD('08:00:00','12:00:00');",
      '#99002=IFCRECURRENCEPATTERN(.WEEKLY.,$,(6),$,$,$,$,(#99001));',
      "#99003=IFCWORKTIME('Werkzaterdag',.PREDICTED.,$,#99002,'2026-06-13','2026-06-13');",
      'ENDSEC;', 'END-ISO-10303-21;',
    ].join('\n'));
  assert(source.includes(',#99003)'), 'de IFC-kalender verwijst naar de toegevoegde werktijd');
  assert(source.includes('#99003=IFCWORKTIME'), 'het bronbestand bevat de toegevoegde werktijd');
  assert.equal(readIFC(source).calendar.boundedWorkingTimes?.length, 1, 'de STEP-lezer levert de werkzaterdag');
  for (const flag of [false, true]) {
    await clearRecovery();
    const flags = { ifcForeignContent: flag };
    const { store, snapshot } = await openInStore(new TextEncoder().encode(source), 'werkzaterdag.ifc', flags);
    const state = store.getState();
    const originalRules = state.calendar.boundedWorkingTimes;
    assert.equal(originalRules?.length, 1, `de geopende projectkalender bevat de werkzaterdag bij vlagstand ${flag}`);
    state.runCPM();
    assert.equal(store.getState().cpmResult?.error, undefined);
    assert.equal(store.getState().tasks[0].time.earlyFinish, '2026-06-13T12:00');
    const originalOther = state.calendars.find(c => c.name === other.name);
    assert(originalOther);
    state.updateCalendar(state.calendar.id, { name: 'Kalender bewerkt' });

    const changed = store.getState();
    const tracker = new RecoveryDeltaTracker();
    await runRecoveryTick(tracker, changed.activeDocumentId,
      changed.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
    const loaded = await loadRecovery();
    assert.equal(loaded.docs.length, 1);
    const restored = await readRecoveryDocument(loaded.docs[0], loaded.archives, flag);
    assert.equal(restored.calendar.name, 'Kalender bewerkt');
    assert.deepEqual(restored.calendar.boundedWorkingTimes, originalRules);

    await assert.rejects(computeIfcOutputHere({ kind: 'writer', format: 'ifcx', input: snapshot(store) }),
      (error: unknown) => error instanceof IfcxWriteRefusedError
        && error.code === 'unsupported' && error.fields.includes('calendar.boundedWorkingTimes'));
    const ipc = installNodeFileIpc({ appDataDir: dir });
    try {
      const target = join(dir, `werkzaterdag-${flag}.ifc`);
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const invoke = internals.invoke;
      internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : invoke(...args);
      await store.getState().saveFileAs();
      const output = readFileSync(target);
      const { store: reopened } = await openInStore(output, 'heropend.ifc', flags);
      const current = reopened.getState();
      assert.equal(current.calendar.name, 'Kalender bewerkt');
      assert.deepEqual(current.calendar.boundedWorkingTimes, originalRules);
      assert.deepEqual(current.calendars.find(c => c.name === other.name), originalOther);
      const engine = new CalendarEngine(current.calendar);
      assert.equal(engine.workDaysBetween(new Date('2026-06-12'), new Date('2026-06-15')), 3);
      assert.equal(engine.workDaysBetween(new Date('2026-06-19'), new Date('2026-06-22')), 2);
      current.updateCalendar(current.calendar.id, { workDays: [], workTime: undefined });
      const before = reopened.getState().tasks[0].time.earlyFinish;
      reopened.getState().runCPM();
      assert.equal(reopened.getState().cpmResult?.errorInfo?.code, 'taskWithoutWorkHours');
      assert.equal(reopened.getState().tasks[0].time.earlyFinish, before, 'een mislukte berekening schrijft geen einddatum');

      const currentTask = reopened.getState().tasks[0];
      reopened.getState().updateTask(currentTask.id, { time: { ...currentTask.time, durationMinutes: 120 } });
      reopened.getState().runCPM();
      const fittingTask = reopened.getState().tasks[0];
      assert.equal(reopened.getState().cpmResult?.error, undefined, 'de kortere taak past vooruit');
      assert.equal(fittingTask.time.earlyFinish, '2026-06-13T10:00');
      reopened.getState().updateTask(currentTask.id, { constraint: { type: 'SNLT', date: '2026-06-15' } });
      reopened.getState().runCPM();
      assert.equal(reopened.getState().cpmResult?.error, undefined, 'de startgrens op maandag laat de haalbare zaterdag ongemoeid');
      assert.equal(reopened.getState().tasks[0].time.lateStart, '2026-06-13T08:00');
      assert.equal(reopened.getState().tasks[0].time.lateFinish, '2026-06-13T10:00');

      reopened.getState().updateTask(currentTask.id, { constraint: { type: 'FNLT', date: '2026-06-12T17:00' } });
      const beforeBackward = reopened.getState().tasks[0].time;
      reopened.getState().runCPM();
      assert.equal(reopened.getState().cpmResult?.errorInfo?.code, 'taskWithoutWorkHours', 'terugrekenen voor de eerste werktijd weigert');
      assert.deepEqual(reopened.getState().tasks[0].time, beforeBackward, 'late datums en speling uit de mislukte terugrekening blijven buiten de planning');

      const { project: reopenedProject, calendar: finiteCalendar, calendars } = reopened.getState();
      const successor = { ...fittingTask, id: 'opvolger', name: 'Opvolger', constraint: undefined };
      const linked = solveProject(solveInputFor(reopenedProject, cloneTasksForSolve([fittingTask, successor]), [{
        id: 'te-lange-voorloop', predecessorId: fittingTask.id, successorId: successor.id,
        type: 'FINISH_START', lagDays: 0, lagMinutes: -180,
      }], finiteCalendar, calendars));
      assert.equal(linked.errorInfo?.code, 'taskWithoutWorkHours', 'een voorloop buiten de werkgrenzen wordt niet afgekapt tot een geldige relatie');
      assert.equal(linked.tasks.size, 0, 'geen taakdatums of speling uit een onhaalbare relatie');

      const regularCalendar = calendars.find(candidate => candidate.id === originalOther.id);
      assert(regularCalendar);
      const mondayTask: Task = {
        ...successor, calendarId: regularCalendar.id,
        time: createDefaultTaskTime('2026-06-15T08:00', 2, 'hours', regularCalendar),
      };
      const lead = (lagMinutes: number, predecessor = fittingTask) => solveProject(solveInputFor(
        reopenedProject, cloneTasksForSolve([predecessor, mondayTask]), [{
          id: 'zaterdag-naar-maandag', predecessorId: predecessor.id, successorId: mondayTask.id,
          type: 'FINISH_START', lagDays: 0, lagMinutes,
        }], finiteCalendar, calendars,
      ));
      const feasible = lead(-60);
      assert.equal(feasible.error, undefined, 'de opvolger op maandag begrenst de voorloop op zaterdag niet');
      assert.equal(feasible.tasks.get(fittingTask.id)?.earlyFinish, '2026-06-13T10:00');
      assert.equal(feasible.tasks.get(fittingTask.id)?.lateFinish, '2026-06-13T12:00');
      assert.equal(feasible.tasks.get(fittingTask.id)?.lateStart, '2026-06-13T10:00');
      assert.match(feasible.tasks.get(mondayTask.id)?.earlyStart ?? '', /^2026-06-15T/);
      const bindingStart = lead(-60, { ...fittingTask, constraint: { type: 'SNLT', date: '2026-06-13T09:00' } });
      assert.equal(bindingStart.error, undefined, 'een geldige vroegere startgrens blijft bindend');
      assert.equal(bindingStart.tasks.get(fittingTask.id)?.lateStart, '2026-06-13T09:00');
      assert.equal(bindingStart.tasks.get(fittingTask.id)?.lateFinish, '2026-06-13T11:00');
      for (const lagMinutes of [-180, 180]) {
        const impossible = lead(lagMinutes);
        assert.equal(impossible.errorInfo?.code, 'taskWithoutWorkHours', 'een onhaalbare voorwaartse verschuiving blijft een fout');
        assert.equal(impossible.tasks.size, 0, 'een onhaalbare verschuiving levert geen planning op');
      }
    } finally { ipc.dispose(); await clearRecovery(); }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('OK #1962: F5, kalenderbewerking, crashherstel en opslaan en heropenen op schijf met beide vlagstanden');
checkVoltooid();
