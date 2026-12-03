import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import { builtInProfile, effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { workDayTogglePatch } from '@/services/subdayIo';
import { computeIfcOutputHere } from '@/state/prepareIfcOutput';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { loadRecovery, clearRecovery } from '@/services/recovery/recoveryStore';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import type { ExternalLink, Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import { openInStore, loadStore } from './ifcAppRoute';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { installNodeFileIpc } from './nodeFileIpc';
import { checkVoltooid } from './checkKit';

function checkFiniteScheduleBounds(): void {
  const defaultCalendar = { ...createDefaultCalendar(), holidays: [] };
  const shift = (date: string, end = 720) => ({
    name: 'Werkzaterdag', startDate: date, endDate: date, recurrence: 'DAILY' as const, bands: [{ start: 480, end }],
  });
  const finite = {
    ...defaultCalendar, id: 'kalender-met-een-werkzaterdag', workDays: [], boundedWorkingTimes: [shift('2026-06-13')],
  };
  const twoShifts = { ...finite, boundedWorkingTimes: [...finite.boundedWorkingTimes, shift('2026-06-20')] };
  const project = { ...createDefaultProject(), calendarId: defaultCalendar.id, startDate: '2026-06-12' };
  const predecessor: Task = {
    id: 'voorloper', name: 'Voorloper', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [], calendarId: finite.id,
    time: createDefaultTaskTime('2026-06-13T09:00', 2, 'hours', finite),
  };
  const successor: Task = {
    ...predecessor, id: 'opvolger-op-maandag', name: 'Opvolger op maandag', calendarId: defaultCalendar.id,
    time: createDefaultTaskTime('2026-06-15T08:00', 2, 'hours', defaultCalendar),
    constraint: { type: 'SNET', date: '2026-06-15T08:00' },
  };
  const failures: string[] = [];
  function verify(label: string, attempt: () => void): void {
    try { attempt(); }
    catch (error) { failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  for (const type of ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH'] as const) {
    verify(`Haalbare voorloop bij ${type}`, () => {
      const result = solveProject(solveInputFor(project, cloneTasksForSolve([predecessor, successor]), [{
        id: 'voorloop-naar-maandag', predecessorId: predecessor.id, successorId: successor.id,
        type, lagDays: 0, lagMinutes: -60,
      }], defaultCalendar, [finite]));
      assert.equal(result.error, undefined);
      assert.equal(result.tasks.get(predecessor.id)?.earlyStart, '2026-06-13T09:00');
      assert.equal(result.tasks.get(predecessor.id)?.earlyFinish, '2026-06-13T11:00');
      assert.equal(result.tasks.get(predecessor.id)?.lateStart, '2026-06-13T10:00');
      assert.equal(result.tasks.get(predecessor.id)?.lateFinish, '2026-06-13T12:00');
      assert.equal(result.tasks.get(successor.id)?.earlyStart, '2026-06-15T08:00');
      assert.equal(result.tasks.get(successor.id)?.earlyFinish, '2026-06-15T10:00');
    });
  }

  const independent: Task = {
    ...successor, id: 'onafhankelijke-taak', constraint: { type: 'SNET', date: '2026-06-22T08:00' },
    time: createDefaultTaskTime('2026-06-22T08:00', 2, 'hours', defaultCalendar),
  };
  const constrained = (
    constraint: NonNullable<Task['constraint']>, calendar = finite, duration = 2, unit: 'hours' | 'days' = 'hours',
    constraint2?: Task['constraint'], alapFromSuccessors = false,
  ) => solveProject(solveInputFor(
    unit === 'days' ? {
      ...project, schedulingOptions: { totalFloatMode: 'start' },
      schedulingProfile: { ...builtInProfile('ops'), overrides: { p6AlapPositionedFromSuccessors: alapFromSuccessors } },
    } : project,
    cloneTasksForSolve([{
      ...predecessor, constraint, constraint2, time: createDefaultTaskTime('2026-06-13T08:00', duration, unit, calendar),
    }, independent]), [], defaultCalendar, [calendar],
  ));
  verify('Startgrens tussen twee diensten', () => {
    const result = constrained({ type: 'SNLT', date: '2026-06-15T12:00' }, twoShifts);
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.lateStart, '2026-06-13T11:59');
    assert.equal(result.tasks.get(predecessor.id)?.lateFinish, '2026-06-20T09:59');
    assert.equal(result.tasks.get(predecessor.id)?.totalFloatMinutes, 239);
  });
  verify('Startgrens vóór de eerste dienst', () => {
    const result = constrained({ type: 'SNLT', date: '2026-06-12T17:00' }, twoShifts);
    assert.equal(result.errorInfo?.code, 'taskWithoutWorkHours');
    assert.equal(result.tasks.size, 0);
  });
  verify('Een taak langer dan de dienst vóór haar startgrens kan doorlopen in de volgende dienst', () => {
    const result = constrained({ type: 'SNLT', date: '2026-06-15T12:00' }, twoShifts, 6);
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.lateStart, '2026-06-13T10:00');
    assert.equal(result.tasks.get(predecessor.id)?.lateFinish, '2026-06-20T12:00');
  });
  verify('Eindvloer na de laatste dienst', () => {
    for (const date of ['2026-06-15T08:00', '2026-06-15']) {
      const result = constrained({ type: 'FNET', date });
      assert.equal(result.errorInfo?.code, 'taskWithoutWorkHours');
      assert.equal(result.tasks.size, 0);
    }
  });
  verify('Eindvloer op het einde van de laatste dienst', () => {
    const result = constrained({ type: 'FNET', date: '2026-06-13T12:00' });
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.earlyStart, '2026-06-13T10:00');
    assert.equal(result.tasks.get(predecessor.id)?.earlyFinish, '2026-06-13T12:00');
  });
  verify('Eindvloer tussen twee diensten', () => {
    const result = constrained({ type: 'FNET', date: '2026-06-15T08:00' }, twoShifts);
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.earlyStart, '2026-06-13T10:01');
    assert.equal(result.tasks.get(predecessor.id)?.earlyFinish, '2026-06-20T08:01');
  });
  const shortThenLong = {
    ...finite, boundedWorkingTimes: [shift('2026-06-13'), shift('2026-06-20', 960)],
  };
  const longThenShort = {
    ...finite, boundedWorkingTimes: [shift('2026-06-13', 960), shift('2026-06-20')],
    workTime: { byWeekday: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } },
  };
  verify('Eindvloer rondt niet terug van de lange naar de korte dienst', () => {
    const result = constrained({ type: 'FNET', date: '2026-06-15T12:00' }, shortThenLong, 1, 'days');
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.earlyStart, '2026-06-13T08:01');
    assert.equal(result.tasks.get(predecessor.id)?.earlyFinish, '2026-06-20T08:02');
  });
  verify('Startgrens houdt de gekozen start vóór de werkonderbreking', () => {
    const result = constrained({ type: 'SNLT', date: '2026-06-15T12:00' }, longThenShort, 1, 'days');
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.lateStart, '2026-06-13T15:59');
    assert.equal(result.tasks.get(predecessor.id)?.lateFinish, '2026-06-20T12:00');
    assert.equal(result.tasks.get(predecessor.id)?.totalFloatMinutes, 479);
  });
  verify('Bij de startgrens blijft een strengere eindgrens gelden', () => {
    const result = constrained({ type: 'SNLT', date: '2026-06-15T12:00' }, longThenShort, 1, 'days',
      { type: 'FNLT', date: '2026-06-20T11:00' });
    assert.equal(result.error, undefined);
    assert.equal(result.tasks.get(predecessor.id)?.lateStart, '2026-06-13T14:00');
    assert.equal(result.tasks.get(predecessor.id)?.lateFinish, '2026-06-20T11:00');
    assert.equal(result.tasks.get(predecessor.id)?.totalFloatMinutes, 360);
  });
  for (const alapFromSuccessors of [false, true]) {
    verify(`ALAP behoudt de gekozen start aan de startgrens (C14=${alapFromSuccessors})`, () => {
      const result = constrained({ type: 'ALAP' }, longThenShort, 1, 'days',
        { type: 'SNLT', date: '2026-06-15T12:00' }, alapFromSuccessors);
      const placement = result.tasks.get(predecessor.id);
      assert.equal(result.error, undefined);
      assert.equal(placement?.earlyStart, '2026-06-13T15:59');
      assert.equal(placement?.lateStart, placement?.earlyStart);
      assert.equal(placement?.earlyFinish, '2026-06-20T12:00');
      assert.equal(placement?.lateFinish, placement?.earlyFinish);
    });
  }
  assert.deepEqual(failures, [], 'kalendergrenzen van de CPM-planning');
}

checkFiniteScheduleBounds();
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
  const lastSaturday = {
    ...other, workDays: [], boundedWorkingTimes: [{
      name: 'Laatste werkzaterdag', startDate: '2026-06-13', endDate: '2026-06-13',
      recurrence: 'DAILY' as const, bands: [{ start: 480, end: 720 }],
    }],
  };
  const saturdayStart = '2026-06-13T08:00';
  const saturdayFinish = '2026-06-13T12:00';
  const saturdayTask: Task = {
    ...task, name: 'Taak op de laatste werkzaterdag', calendarId: lastSaturday.id,
    time: createDefaultTaskTime(saturdayStart, 2, 'hours', lastSaturday),
    constraint: undefined,
  };
  const mondayStart = '2026-06-15T08:00';
  const mondayTask: Task = {
    ...task, id: 'onbegrensde-voorganger', name: 'Vier uur op maandag',
    time: createDefaultTaskTime(mondayStart, 4, 'hours', calendar),
    constraint: { type: 'SNET', date: mondayStart },
  };
  const saturdayPredecessor: Task = {
    ...saturdayTask, id: 'begrensde-voorganger', name: 'Vier uur op zaterdag',
    time: createDefaultTaskTime(saturdayStart, 4, 'hours', lastSaturday),
    constraint: { type: 'SNET', date: saturdayStart },
  };
  const link = (predecessor: Task, type: Sequence['type']): Sequence => ({
    id: 'eindrelatie', predecessorId: predecessor.id, successorId: saturdayTask.id, type, lagDays: 0, lagMinutes: 0,
  });
  const lateStart = '2026-06-13T10:00';
  const fridayStart = '2026-06-12T08:00';
  const fridayTask: Task = {
    ...mondayTask, id: 'vrijdag-voorganger', name: 'Vier uur op vrijdag',
    time: createDefaultTaskTime(fridayStart, 4, 'hours', calendar),
    constraint: { type: 'SNET', date: fridayStart },
  };
  const twoSaturdays = {
    ...lastSaturday,
    boundedWorkingTimes: [...lastSaturday.boundedWorkingTimes, {
      ...lastSaturday.boundedWorkingTimes[0], name: 'Volgende werkzaterdag', startDate: '2026-06-20', endDate: '2026-06-20',
    }],
  };
  const fridayStartFinishTask: Task = {
    ...fridayTask, time: createDefaultTaskTime(fridayStart, 2, 'hours', calendar),
  };
  const fridayMilestone: Task = {
    ...fridayTask, name: 'Startmijlpaal op vrijdag', isMilestone: true, milestoneKind: 'START',
    time: createDefaultTaskTime(fridayStart, 0, 'hours', calendar),
  };
  const elapsedFridayTask = (hours: number): Task => ({
    ...fridayTask,
    time: { ...createDefaultTaskTime(fridayStart, hours, 'hours', calendar), durationType: 'ELAPSEDTIME' },
  });
  const fridayElapsed = elapsedFridayTask(2);
  const fridayToSaturday = elapsedFridayTask(28);
  const lastSaturdayWithSeconds = {
    ...lastSaturday,
    boundedWorkingTimes: [{ ...lastSaturday.boundedWorkingTimes[0], bands: [{ start: 480.25, end: 720.25 }] }],
  };
  const withExternalBound = (relType: ExternalLink['relType'], anchorDate: string, direction: ExternalLink['direction'] = 'predecessor'): Task => ({
    ...saturdayTask,
    externalLinks: [{
      id: 'gebonden-externe-grens', direction, relType, lagMinutes: 0, anchorDate,
      sourceRef: { projectId: 'externe-planning', taskId: 'externe-taak', filePath: '/externe-planning.ifc' },
      sourceMissing: false,
    }],
  });
  const placements: {
    name: string; tasks: Task[]; sequences?: Sequence[]; p6?: boolean; dates?: readonly [string, string];
    taskCalendar?: typeof lastSaturday; lateDates?: readonly [string, string]; predecessorFinish?: string; predecessorStart?: string;
    predecessorFloat?: number; recheckAtPredecessorLateStart?: boolean;
  }[] = [
    { name: 'startgrens op het einde van de laatste dienst', tasks: [{ ...saturdayTask, constraint: { type: 'SNET', date: saturdayFinish } }] },
    { name: 'startgrens met net genoeg resttijd', tasks: [{ ...saturdayTask, constraint: { type: 'SNET', date: lateStart } }],
      dates: [lateStart, saturdayFinish] },
    { name: 'Eindgrens na de laatste dienst door eind-eind', tasks: [mondayTask, saturdayTask], sequences: [link(mondayTask, 'FINISH_FINISH')] },
    { name: 'Eindgrens na de laatste dienst door start-eind', tasks: [mondayTask, saturdayTask], sequences: [link(mondayTask, 'START_FINISH')] },
    { name: 'eind-eind met haalbare eindvloer', tasks: [saturdayPredecessor, saturdayTask],
      sequences: [link(saturdayPredecessor, 'FINISH_FINISH')], dates: [lateStart, saturdayFinish] },
    { name: 'ALAP met een latere projecteinddatum', tasks: [{ ...saturdayTask, constraint: { type: 'ALAP' } }, mondayTask],
      p6: true, dates: [lateStart, saturdayFinish] },
    { name: 'terugrekening stopt voor opvolger en voorganger bij hun laatste haalbare einde',
      tasks: [fridayTask, saturdayTask, mondayTask], sequences: [link(fridayTask, 'FINISH_FINISH')],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorFinish: '2026-06-12T17:00' },
    { name: 'start-eind met verstreken vertraging kan op het einde van een dienst landen',
      tasks: [fridayTask, saturdayTask],
      sequences: [{ ...link(fridayTask, 'START_FINISH'), lagUnit: 'ELAPSEDTIME', lagMinutes: 28 * 60 }],
      taskCalendar: twoSaturdays, dates: [lateStart, saturdayFinish] },
    { name: 'start-eind terugrekenen met nul werklag',
      tasks: [fridayStartFinishTask, saturdayTask, mondayTask], sequences: [link(fridayStartFinishTask, 'START_FINISH')],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorStart: '2026-06-12T16:59' },
    { name: 'start-eind terugrekenen met kalendertijd tot het einde van een voorgangerdienst',
      tasks: [fridayStartFinishTask, saturdayTask, mondayTask],
      sequences: [{ ...link(fridayStartFinishTask, 'START_FINISH'), lagUnit: 'ELAPSEDTIME', lagMinutes: 19 * 60 }],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorStart: '2026-06-12T16:59' },
    { name: 'start-eind met werklag over het weekend',
      tasks: [fridayStartFinishTask, saturdayTask, mondayTask],
      sequences: [{ ...link(fridayStartFinishTask, 'START_FINISH'), lagMinutes: -60 }],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorStart: '2026-06-15T08:59' },
    { name: 'start-eind met een voorganger in kalendertijd en nul werklag',
      tasks: [fridayElapsed, saturdayTask, mondayTask], sequences: [link(fridayElapsed, 'START_FINISH')],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorStart: '2026-06-12T16:59' },
    { name: 'start-start moet bij nul werklag voor de laatste zaterdagdienst passen',
      tasks: [fridayStartFinishTask, saturdayTask, mondayTask], sequences: [link(fridayStartFinishTask, 'START_START')],
      dates: [saturdayStart, lateStart], lateDates: [lateStart, saturdayFinish], predecessorStart: '2026-06-12T16:59' },
    ...[fridayStartFinishTask, fridayElapsed].map(predecessor => ({
      name: `eind-start met nul werklag en een voorganger in ${predecessor.time.durationType}`,
      tasks: [predecessor, saturdayTask, mondayTask], sequences: [link(predecessor, 'FINISH_START')],
      dates: [saturdayStart, lateStart] as const, lateDates: [lateStart, saturdayFinish] as const,
      predecessorStart: '2026-06-12T14:59', predecessorFinish: '2026-06-12T16:59', recheckAtPredecessorLateStart: true,
    })),
    ...(['FINISH_START', 'START_START', 'START_FINISH'] as const).map(type => ({
      name: `${type} met nul werklag vanaf een startmijlpaal`,
      tasks: [fridayMilestone, saturdayTask, mondayTask], sequences: [link(fridayMilestone, type)],
      dates: [saturdayStart, lateStart] as const, lateDates: [lateStart, saturdayFinish] as const,
      predecessorStart: '2026-06-12T16:59', predecessorFinish: '2026-06-12T16:59', recheckAtPredecessorLateStart: true,
    })),
    ...[mondayStart, '2026-06-15'].map(date => ({
      name: `verplicht einde buiten de laatste dienst: ${date}`,
      tasks: [{ ...saturdayTask, constraint: { type: 'MFO' as const, date, hard: true } }],
    })),
    ...[saturdayFinish, '2026-06-13'].map(date => ({
      name: `verplicht einde op de laatste tijdvakgrens: ${date}`,
      tasks: [{ ...saturdayTask, constraint: { type: 'MFO' as const, date, hard: true } }],
      dates: [lateStart, saturdayFinish] as const, lateDates: [lateStart, saturdayFinish] as const,
    })),
    ...(['FF', 'SF'] as const).flatMap(type => [
      { name: `externe ${type}-eindvloer na de laatste dienst`, tasks: [withExternalBound(type, mondayStart)] },
      { name: `externe ${type}-eindvloer op de laatste tijdvakgrens`, tasks: [withExternalBound(type, saturdayFinish)],
        dates: [lateStart, saturdayFinish] as const },
    ]),
    ...(['SS', 'SF'] as const).flatMap(type => [
      { name: `externe ${type}-startgrens vóór de eerste dienst`, tasks: [withExternalBound(type, fridayStart, 'successor')] },
      { name: `externe ${type}-startgrens op de eerste tijdvakgrens`, tasks: [withExternalBound(type, saturdayStart, 'successor')],
        dates: [saturdayStart, lateStart] as const, lateDates: [saturdayStart, lateStart] as const },
    ]),
    { name: 'eind-eind op zaterdag houdt de finish en nul speling van de voorganger in kalendertijd',
      tasks: [fridayToSaturday, saturdayTask, mondayTask], sequences: [link(fridayToSaturday, 'FINISH_FINISH')],
      dates: [lateStart, saturdayFinish], predecessorStart: fridayStart, predecessorFinish: saturdayFinish, predecessorFloat: 0 },
    { name: 'eindvloer op een tijdvakgrens met seconden',
      tasks: [{ ...saturdayTask, constraint: { type: 'FNET', date: '2026-06-13' } }],
      taskCalendar: lastSaturdayWithSeconds, dates: [lateStart, saturdayFinish] },
  ];
  const placementFailures: string[] = [];
  for (const [index, scenario] of placements.entries()) {
    const { name, tasks, sequences = [], p6, dates, taskCalendar = lastSaturday, lateDates,
      predecessorFinish, predecessorStart, predecessorFloat, recheckAtPredecessorLateStart } = scenario;
    const file = writeIFC({
      project: p6 ? { ...project, schedulingProfile: builtInProfile('p6') } : project,
      calendar, resourceCalendars: [taskCalendar], tasks, sequences, resources: [], assignments: [],
    });
    for (const flag of [false, true]) {
      try {
        const { store } = await openInStore(new TextEncoder().encode(file), `werkgrens-${index}.ifc`, { ifcForeignContent: flag });
        const before = store.getState();
        const target = before.tasks.find(current => current.name === saturdayTask.name);
        assert(target && before.calendars.some(c => c.id === target.calendarId
          && c.boundedWorkingTimes?.length === taskCalendar.boundedWorkingTimes.length));
        if (taskCalendar === lastSaturdayWithSeconds) {
          const loaded = before.calendars.find(c => c.id === target.calendarId);
          assert.deepEqual(loaded?.boundedWorkingTimes?.[0]?.bands, lastSaturdayWithSeconds.boundedWorkingTimes[0].bands);
        }
        if (p6) assert.equal(effectiveSchedulingOptions(before.project).p6AlapPositionedFromSuccessors, true);
        assert.deepEqual(target.externalLinks?.map(link => [link.direction, link.relType, link.anchorDate]),
          tasks.find(current => current.name === target.name)?.externalLinks?.map(link => [link.direction, link.relType, link.anchorDate]));
        assert.deepEqual(before.sequences.map(sequence => sequence.type), sequences.map(sequence => sequence.type));
        if (sequences.some(sequence => sequence.lagUnit === 'ELAPSEDTIME')) {
          assert.deepEqual(before.sequences.map(sequence => [sequence.lagUnit, sequence.lagMinutes]),
            sequences.map(sequence => [sequence.lagUnit, sequence.lagMinutes]));
        }
        before.runCPM();
        const after = store.getState();
        if (dates) {
          assert.equal(after.cpmResult?.error, undefined);
          const time = after.tasks.find(current => current.id === target.id)?.time;
          assert.deepEqual([time?.earlyStart, time?.earlyFinish], dates);
          if (lateDates) assert.deepEqual([time?.lateStart, time?.lateFinish], lateDates);
          const predecessor = after.tasks.find(current => current.id === after.sequences[0]?.predecessorId);
          if (recheckAtPredecessorLateStart) {
            assert(predecessor?.time.lateStart && lateDates);
            const { lateStart, lateFinish } = predecessor.time;
            const type = predecessor.isMilestone ? 'MSO' : 'SNET';
            after.updateTask(predecessor.id, { constraint: { type, date: lateStart } });
            store.getState().runCPM();
            const rerun = store.getState();
            assert.equal(rerun.cpmResult?.error, undefined, `${lateStart}–${lateFinish} moet voorwaarts haalbaar zijn`);
            const placed = rerun.tasks.find(current => current.id === predecessor.id)?.time;
            assert.deepEqual([placed?.earlyStart, placed?.earlyFinish], [lateStart, lateFinish]);
            const successor = rerun.tasks.find(current => current.id === target.id)?.time;
            assert(successor?.earlyStart && successor.earlyStart <= lateDates[0]);
          }
          if (predecessorFinish) assert.equal(predecessor?.time.lateFinish, predecessorFinish);
          if (predecessorStart) assert.equal(predecessor?.time.lateStart, predecessorStart);
          if (predecessorFloat !== undefined) {
            assert(predecessor);
            assert.equal(before.tasks.find(current => current.name === predecessor.name)?.time.durationType, 'ELAPSEDTIME');
            assert.equal(after.cpmResult?.tasks.get(predecessor.id)?.totalFloatMinutes, predecessorFloat);
          }
        } else {
          assert.equal(after.cpmResult?.errorInfo?.code, 'taskWithoutWorkHours');
          assert.equal(after.cpmResult?.tasks.size, 0);
          assert.deepEqual(after.tasks.map(current => current.time), before.tasks.map(current => current.time));
        }
      } catch (error) { placementFailures.push(`${name}, vlag ${flag}: ${String(error)}`); }
    }
  }
  assert.deepEqual(placementFailures, [], 'IFC-openen en F5 respecteren de grenzen van de laatste dienst');

  const start = '2026-06-15T08:00';
  const timedTask: Task = {
    ...task, time: createDefaultTaskTime(start, 3, 'hours', calendar), constraint: { type: 'SNET', date: start },
    timephasedDurationWalks: [{ anchor: start, resourceCalendarId: lastSaturday.id, workMinutes: 180 }],
  };
  const timedIfc = writeIFC({ project, calendar, resourceCalendars: [lastSaturday], tasks: [timedTask], sequences: [], resources: [], assignments: [] });
  const walkFailures: string[] = [];
  for (const flag of [false, true]) {
    const { store } = await openInStore(new TextEncoder().encode(timedIfc), 'uitgeputte-resourcekalender.ifc', { ifcForeignContent: flag });
    const before = store.getState().tasks[0];
    assert.equal(before.timephasedDurationWalks?.[0]?.anchor, start, 'IFC levert de tijdgefaseerde duurwandeling');
    assert(store.getState().calendars.find(cal => cal.id === before.timephasedDurationWalks?.[0]?.resourceCalendarId)?.boundedWorkingTimes?.length);
    store.getState().runCPM();
    const after = store.getState();
    try {
      assert.equal(after.cpmResult?.errorInfo?.code, 'taskWithoutWorkHours', 'F5 meldt dat de resourcekalender geen werktijd meer heeft');
      assert.equal(after.cpmResult?.tasks.size, 0, 'geen datums of speling uit de uitgeputte duurwandeling');
      assert.deepEqual(after.tasks[0].time, before.time, 'de taak houdt haar eerdere datums en speling');
    } catch (error) { walkFailures.push(`${flag}: ${String(error)}`); }
  }
  assert.deepEqual(walkFailures, []);

  const offsetSource = source.replace(
    "#99001=IFCTIMEPERIOD('08:00:00','12:00:00');",
    "#99001=IFCTIMEPERIOD('08:00:00+02:00','12:00:00+02:00');",
  );
  const offsetClocks = (savedCalendar: ReturnType<typeof createDefaultCalendar>) => {
    const binding = savedCalendar.ifcTimePeriods?.find(period => period.binding === 'bounded:0:0');
    return [binding?.startText, binding?.endText];
  };
  const expectedClocks = ['08:00:00+02:00', '12:00:00+02:00'];
  assert.deepEqual(offsetClocks(readIFC(offsetSource).calendar), expectedClocks, 'de aparte zaterdag heeft IFC-bronklokken');
  for (const flag of [false, true]) {
    await clearRecovery();
    const flags = { ifcForeignContent: flag };
    const { store } = await openInStore(new TextEncoder().encode(offsetSource), 'werkzaterdag-offset.ifc', flags);
    const tracker = new RecoveryDeltaTracker();
    const tick = async () => {
      const state = store.getState();
      await runRecoveryTick(tracker, state.activeDocumentId,
        state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
      const saved = await loadRecovery();
      assert.equal(saved.docs.length, 1);
      return readRecoveryDocument(saved.docs[0], saved.archives, flag);
    };
    const original = store.getState().calendar;
    store.getState().updateCalendar(original.id, { name: 'Kalender voor weekwijziging' });
    assert.deepEqual((await tick()).calendar.workDays, [1, 2, 3, 4, 5], 'eerste herstelronde heeft de oude basisweek');
    store.getState().updateCalendar(original.id, workDayTogglePatch(original, 5));
    const taskId = store.getState().tasks[0].id;
    store.getState().updateTask(taskId, { name: 'Bewerking na het uitschakelen van vrijdag' });
    const latest = await tick();
    assert.deepEqual(latest.calendar.workDays, [1, 2, 3, 4], 'nieuwe herstelronde bewaart de gewijzigde basisweek');
    assert.deepEqual(offsetClocks(latest.calendar), expectedClocks, 'nieuwe herstelronde bewaart de zaterdagklokken');
    assert.equal(latest.tasks[0].name, 'Bewerking na het uitschakelen van vrijdag', 'herstel bevat het latere werk');

    const ipc = installNodeFileIpc({ appDataDir: dir });
    try {
      const target = join(dir, `werkzaterdag-offset-${flag}.ifc`);
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const invoke = internals.invoke;
      internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : invoke(...args);
      await store.getState().saveFileAs();
      const output = readFileSync(target);
      const { store: reopened } = await openInStore(output, 'herstelde-basisweek.ifc', flags);
      assert.deepEqual(reopened.getState().calendar.workDays, [1, 2, 3, 4], 'Opslaan als bewaart de gewijzigde basisweek');
      assert.deepEqual(offsetClocks(reopened.getState().calendar), expectedClocks, 'Opslaan als bewaart de zaterdagklokken');
      assert.equal(reopened.getState().tasks[0].name, 'Bewerking na het uitschakelen van vrijdag', 'Opslaan als bewaart het latere werk');
    } finally { ipc.dispose(); await clearRecovery(); }
  }

  const { createAppStoreContext } = await loadStore();
  const { createMcpContext } = await import('@/services/mcp/context');
  const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
  const { registerToolModules } = await import('@/services/mcp/toolRegistry');
  const { handleMcpMessage } = await import('@/services/mcp/dispatcher');
  const { calendarResourceTools } = await import('@/services/mcp/tools/calendarResourceTools');
  registerToolModules([calendarResourceTools]);

  const datedOnly = writeIFC({
    project, calendar, resourceCalendars: [lastSaturday],
    tasks: [{ ...task, time: createDefaultTaskTime('2026-06-15T08:00', 2, 'hours', calendar), constraint: undefined }],
    sequences: [], resources: [], assignments: [],
  });
  for (const flag of [false, true]) {
    const flags = { ifcForeignContent: flag };
    const { store } = await openInStore(new TextEncoder().encode(datedOnly), 'enige-werkzaterdag.ifc', flags);
    const imported = store.getState().calendars.find(candidate => candidate.name === lastSaturday.name);
    assert(imported);
    assert.deepEqual(imported.workDays, []);
    assert.equal(imported.boundedWorkingTimes?.length, 1);
    store.getState().runCPM();
    assert.equal(store.getState().cpmResult?.errorInfo, undefined);

    const app = { ...createAppStoreContext(), store };
    const context = createMcpContext(app, createMcpTransactions(app), { ensureBackup: async () => null, markDuplicateBorn: () => {} });
    const response = await handleMcpMessage(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'planner_update_calendar', arguments: { calendars: [{ id: imported.id, boundedWorkingTimes: [] }] },
      },
    }), context);
    const result = JSON.parse(response).result?.structuredContent;
    assert.equal(result?.ok, true, response);
    assert.deepEqual(result?.itemRejections ?? [], [], response);
    store.getState().setProjectCalendar(imported.id);
    assert.equal(store.getState().calendar.id, imported.id);
    assert.equal(store.getState().calendar.boundedWorkingTimes, undefined);
    assert.deepEqual(store.getState().calendar.workDays, []);
    store.getState().runCPM();
    assert.equal(store.getState().cpmResult?.errorInfo?.code, 'noWorkingDays');

    const ipc = installNodeFileIpc({ appDataDir: dir });
    try {
      const target = join(dir, `lege-werkweek-${flag}.ifc`);
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const invoke = internals.invoke;
      internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : invoke(...args);
      await store.getState().saveFileAs();
      const { store: reopened } = await openInStore(readFileSync(target), 'lege-werkweek.ifc', flags);
      assert.deepEqual(reopened.getState().calendar.workDays, [], 'IFC heropent de via MCP geleegde werkweek');
      assert.equal(reopened.getState().calendar.boundedWorkingTimes, undefined);
      reopened.getState().runCPM();
      assert.equal(reopened.getState().cpmResult?.errorInfo?.code, 'noWorkingDays', 'F5 meldt na heropenen nog steeds ontbrekende werktijd');
    } finally { ipc.dispose(); await clearRecovery(); }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('OK #1962: F5, kalenderbewerking, crashherstel en opslaan en heropenen op schijf met beide vlagstanden');
checkVoltooid();
