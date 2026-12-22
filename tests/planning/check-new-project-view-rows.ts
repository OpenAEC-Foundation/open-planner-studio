import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { finishAdvice, provisionalStart } from '@/state/finishAdvice';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { localTodayIso } from '@/utils/dateUtils';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';
import { FIXTURE_CONTACT, fixtureLogo } from './houseStyleFixture';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const diffs: string[] = [];
let checks = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};
const ctx = createAppStoreContext();
const S = () => ctx.store.getState();
const phases = ['Voorbereiding', 'Ruwbouw', 'Afbouw'];
const create = () => S().createNewProject({
  name: 'Sjabloon', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: phases,
});
const rowTaskIds = () => S().viewRows.flatMap(row => row.kind === 'task' ? [row.task.id] : []);

S().newProject();
const docsBefore = S().documents.length;
create();
eq('01 pristine: geen nieuw tabblad', S().documents.length, docsBefore);
eq('02 pristine: drie fasetaken', S().tasks.length, 3);
eq('03 pristine: elke fasetaak heeft een zichtbare rij', rowTaskIds(), S().tasks.map(task => task.id));

S().addTask({ name: 'Bestaand' });
const before = S().documents.length;
create();
eq('04 nieuw tabblad', S().documents.length, before + 1);
eq('05 nieuw tabblad: elke fasetaak heeft een zichtbare rij', rowTaskIds(), S().tasks.map(task => task.id));

S().createNewProject({ name: 'Leeg', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [] });
eq('06 leeg project: geen rijen', S().viewRows.length, 0);

S().createNewProject({
  name: '', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [],
  showContractWeeks: true, contractStartDate: '2027-02-01',
});
const contractDoc = S().activeDocumentId;
eq('Een contractdatum zonder taken moet nog worden opgeslagen', S().isDirty, true);
create();
eq('Nieuw laat het project met een contractdatum open', S().documents.some(d => d.id === contractDoc) && S().activeDocumentId !== contractDoc, true);

{
  const huisstijl = createAppStoreContext();
  const H = () => huisstijl.store.getState();
  H().newProject();
  const leegDocs = H().documents.length;
  H().createNewProject({
    name: 'Ziekenhuis', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [],
    contact: { town: 'Gouda' }, logo: fixtureLogo('image/png'),
  });
  const eerste = H().activeDocumentId;
  eq('07 huisstijl zonder fasen: in het lege tabblad, en het document is gewijzigd', [H().documents.length, H().isDirty], [leegDocs, true]);
  H().requestCloseDocument(eerste);
  eq('08 sluiten vraagt eerst om op te slaan', [H().ui.pendingCloseDocId, H().documents.length], [eerste, leegDocs]);
  H().setUI({ pendingCloseDocId: null });
  const voorbeeld = readFileSync(join(ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'utf8');
  eq('09 openen komt in een eigen tabblad', [await H().openExampleFromString(voorbeeld, 'zuidas'), H().documents.length], [true, leegDocs + 1]);
  H().switchDocument(eerste);
  eq('10 het eerste project houdt zijn naam, plaats en logo',
    [H().project.name, H().project.contact?.town, H().project.logo?.mime], ['Ziekenhuis', 'Gouda', 'image/png']);
  const naamloos = (contact?: typeof FIXTURE_CONTACT) => H().createNewProject({
    name: '', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [], ...(contact ? { contact } : {}),
  });
  H().newDocument();
  const blanco = H().documents.length;
  naamloos();
  eq('11 een project zonder ingevoerde gegevens blijft ongewijzigd en vervangbaar', [H().documents.length, H().isDirty], [blanco, false]);
  H().setUI({ houseStyle: { contact: FIXTURE_CONTACT } });
  naamloos();
  eq('12 oude apphuisstijl maakt een leeg project niet gewijzigd', [H().documents.length, H().isDirty], [blanco, false]);
  naamloos(FIXTURE_CONTACT);
  eq('13 zelf ingevoerde contactgegevens gelijk aan de oude apphuisstijl zijn een wijziging in hetzelfde tabblad', [H().documents.length, H().isDirty], [blanco, true]);
  naamloos();
  eq('14 het volgende project krijgt een eigen tabblad', H().documents.length, blanco + 1);
}

{
  const model = createAppStoreContext();
  const M = () => model.store.getState();
  M().newProject();
  const gevel = new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/ifcx/extern/gevel.ifcx')));
  await M().openOpenedFile({ name: 'gevel.ifcx', content: '', bytes: gevel, ref: null });
  const modelTab = M().activeDocumentId;
  const docs = M().documents.length;
  eq('15 het IFCX-model opent met een modelverwijzing en zonder taken', [!!M().ifcxReferences, M().tasks.length], [true, 0]);
  M().createNewProject({ name: 'Nieuw', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [] });
  eq('16 een nieuw project krijgt een eigen tabblad naast het model', [M().documents.length, M().activeDocumentId !== modelTab], [docs + 1, true]);
  M().switchDocument(modelTab);
  eq('17 het modeltabblad houdt zijn verwijzing', !!M().ifcxReferences, true);
}

{
  const plan = createAppStoreContext();
  const P = () => plan.store.getState();
  const calendar = { ...createDefaultCalendar(2027), holidays: [] };
  P().createNewProject({ name: '', startDate: '', endDate: '2027-03-05', calendar, phaseNames: [] });
  eq('Alleen oplevering blijft bewaard, zonder verzonnen start', [P().project.startDate, P().project.endDate, P().isDirty], ['', '2027-03-05', true]);
  const advice = () => finishAdvice(P(), provisionalStart(P()));
  eq('Geen startadvies voor een leeg plan', advice().kind, 'empty');
  const reopened = createAppStoreContext();
  const R = () => reopened.store.getState();
  const reopen = () => R().applyLoadedProject(readIFC(writeIFC(buildWriteIFCInput(P(), 'planOnly'))), { recompute: true });
  reopen();
  eq('Ook zonder taken blijven beide velden na heropenen intact', [R().project.startDate, R().project.endDate], ['', '2027-03-05']);
  R().addTask({ name: 'Nieuwe taak na heropenen' });
  eq('Na heropenen blijft de projectstart leeg en geldt de gewone taakinvoer', [R().project.startDate, R().tasks[0].time.scheduleStart.slice(0, 10)], ['', localTodayIso()]);
  const deck = P().addTask({ name: 'Dek monteren', time: createDefaultTaskTime('2027-03-05', 3) });
  const test = P().addTask({ name: 'Testen', time: createDefaultTaskTime('2027-03-05', 2) });
  P().addSequence({ predecessorId: deck, successorId: test, type: 'FINISH_START', lagDays: 0 });
  const show = () => {
    const a = advice();
    return a.kind === 'calculated' ? [a.latest, a.finish.slice(0, 10), a.daysLate, a.path, a.reason] : a.kind;
  };
  const chain = ['Dek monteren', 'Testen'];
  reopen();
  const check = finishAdvice(R(), provisionalStart(R()));
  eq('Opnieuw geopend met taken, alleen de toets en geen ingevulde projectstart',
    [R().project.startDate, R().project.endDate, check.kind === 'calculated' && !check.latest && check.late], ['', '2027-03-05', true]);
  const untouched = JSON.stringify([P().project, P().tasks, P().sequences]);
  eq('Drie dagen montage en twee dagen testen', show(), ['2027-03-01', '2027-03-05', 0, chain, 'ownStart']);
  eq('Bekijken laat de invoer en rekenopties ongemoeid', JSON.stringify([P().project, P().tasks, P().sequences]), untouched);
  P().updateTask(deck, { constraint: { type: 'SNET', date: '2027-03-02' } });
  eq('Ook in het nieuwe plan verhindert de kraan een onhaalbaar startvoorstel', show(), [undefined, '2027-03-08', 1, chain, 'constraint']);
  P().undo();
  P().applyProjectInfo({ startDate: '2027-03-01' }, undefined);
  eq('Overnemen en toepassen berekent dezelfde oplevering', [P().project.startDate, P().cpmResult?.projectEnd.slice(0, 10)], ['2027-03-01', '2027-03-05']);
  eq('De voorlopige taak eindigt na drie werkdagen op woensdag', P().tasks[0].time.scheduleFinish.slice(0, 10), '2027-03-03');
  P().undo();
  eq('Startdatum en voorlopige taakdatums samen ongedaan', [P().project.startDate, P().tasks[0].time.scheduleStart.slice(0, 10)], ['', '2027-03-05']);
  P().redo();
  eq('Met start alleen de haalbaarheid', show(), [undefined, '2027-03-05', 0, chain, 'ownStart']);
  P().updateTask(deck, { constraint: { type: 'SNET', date: '2027-03-02' } });
  eq('Kraan pas dinsdag beschikbaar', show(), [undefined, '2027-03-08', 1, chain, 'constraint']);
  const saved = JSON.stringify([P().project, P().tasks, P().cpmResult]);
  advice();
  eq('Controleren schrijft ook na een bewerking niets terug', JSON.stringify([P().project, P().tasks, P().cpmResult]), saved);
  P().updateTask(test, { manuallyScheduled: true, time: createDefaultTaskTime('2027-03-09', 2) });
  const manual = advice();
  eq('De handmatige test bepaalt het einde', manual.kind === 'calculated' && [manual.finish.slice(0, 10), manual.reason], ['2027-03-10', 'manual']);
  P().undo();
  P().setStatusDate('2027-03-09');
  P().setTaskProgress(deck, 1);
  const completed = JSON.stringify(P().tasks);
  const afterWork = advice();
  eq('Werkelijke datums blijven staan en verhinderen een groen advies', afterWork.kind === 'calculated' && afterWork.progress && afterWork.late, true);
  eq('De toets overschrijft geen werkelijke datums', JSON.stringify(P().tasks), completed);
  P().createNewProject({ name: 'Testkalender', startDate: '', endDate: '2027-03-05', calendar, phaseNames: [] });
  const milestone = P().addTask({ name: 'Oplevering', isMilestone: true });
  eq('Een losse mijlpaal levert geen schijnstart op', advice().kind, 'empty');
  P().deleteTask(milestone);
  const special = P().addCalendar({ ...calendar, name: 'Testploeg', workDays: [1, 2, 3, 5] });
  const one = P().addTask({ name: chain[0], time: createDefaultTaskTime('2027-03-05', 3) });
  const two = P().addTask({ name: chain[1], time: createDefaultTaskTime('2027-03-05', 2), calendarId: special });
  P().addSequence({ predecessorId: one, successorId: two, type: 'FINISH_START', lagDays: 0 });
  eq('Testploeg op donderdag vrij', show()[0], '2027-02-26');
  P().createNewProject({ name: 'Vroege ploeg', startDate: '', endDate: '2027-03-05', calendar, phaseNames: [] });
  const crew = P().addCalendar({ ...calendar, name: 'Vroeg', workStartHour: 6, workEndHour: 15 });
  const task = P().addTask({ name: chain[0], time: createDefaultTaskTime('2027-03-05', 3) });
  P().updateTask(task, { calendarId: crew });
  const early = advice();
  eq('Andere werktijden na het invoeren van de taak', early.kind === 'calculated' && [early.latest, early.finish], ['2027-03-03', '2027-03-05T15:00']);
  const newPlan = (endDate = '2027-03-05', startDate = '') =>
    P().createNewProject({ name: 'Oplevering', startDate, endDate, calendar, phaseNames: [] });
  newPlan();
  const original = P().addTask({ name: 'Montage', time: createDefaultTaskTime('2027-03-05', 3) });
  P().copyTasks([original]);
  P().pasteTasks();
  eq('Een kopie van een voorlopige taak past ook op vrijdag', show().slice(0, 2), ['2027-03-03', '2027-03-05']);
  P().applyProjectInfo({ startDate: '2027-03-03' }, undefined);
  eq('Overnemen verschuift beide taken', P().tasks.map(t => t.time.scheduleStart.slice(0, 10)), ['2027-03-03', '2027-03-03']);
  P().applyProjectInfo({ startDate: '' }, undefined);
  P().undo();
  P().undo();
  eq('Twee keer ongedaan herstelt het terugrekenen', show().slice(0, 2), ['2027-03-03', '2027-03-05']);
  P().redo();
  P().redo();
  const afterRedo = P().addTask({ name: 'Nieuwe taak na opnieuw wissen' });
  eq('Opnieuw wissen herstelt de gewone taakinvoer', P().tasks.find(t => t.id === afterRedo)?.time.scheduleStart.slice(0, 10), localTodayIso());
  newPlan();
  const fixed = P().addTask({ name: 'Vaste afspraak' });
  P().updateTask(fixed, { time: createDefaultTaskTime('2027-03-02', 1) });
  P().copyTasks([fixed]);
  P().pasteTasks();
  P().applyProjectInfo({ startDate: '2027-03-01' }, undefined);
  eq('Een kopie behoudt de zelf gekozen start', P().tasks.map(t => t.time.scheduleStart.slice(0, 10)), ['2027-03-02', '2027-03-02']);
  newPlan();
  P().addTask({ name: 'Montage', time: createDefaultTaskTime('2027-03-05', 3) });
  const explicit = P().addTask({ name: 'Voorbereiden' });
  P().updateTask(explicit, { time: createDefaultTaskTime('2027-02-25', 1) });
  P().setCalendar({ ...P().calendar, workStartHour: 6, workEndHour: 15 });
  eq('Na aanpassing van de projectwerktijden is woensdag haalbaar', show()[0], '2027-03-03');
  P().applyProjectInfo({ startDate: '2027-03-03' }, undefined);
  eq('Nieuwe klok geldt alleen voor de voorlopige start', P().tasks.map(t => t.time.scheduleStart), ['2027-03-03T06:00', '2027-02-25T07:00']);
  newPlan();
  const crane = P().addResource({ name: 'Kraan', type: 'EQUIPMENT', description: '', maxUnits: 1 });
  for (const name of chain) {
    const id = P().addTask({ name, time: createDefaultTaskTime('2027-03-05', 1) });
    P().assignResource(id, crane, 1, 'UNIFORM');
  }
  P().runCPM();
  P().applyLeveling(P().levelResources({ constrainToFloat: false }));
  eq('Eén kraan vergt ook zonder relaties een dag eerder beginnen', show().slice(0, 2), ['2027-03-04', '2027-03-05']);
  P().applyProjectInfo({ startDate: '2027-03-04' }, undefined);
  eq('Ook na overnemen past de genivelleerde planning', P().cpmResult?.projectEnd, '2027-03-05T16:00');
  P().applyProjectInfo({ startDate: '' }, undefined);
  const extra = P().addTask({ name: 'Extra kraanwerk' });
  eq('Start wissen na overnemen heractiveert de voorlopige datums niet', P().tasks.find(t => t.id === extra)?.time.scheduleStart.slice(0, 10), localTodayIso());
  newPlan('2027-03-06');
  const saturday = P().addCalendar({ ...calendar, name: 'Zaterdagploeg', workDays: [1, 2, 3, 4, 5, 6] });
  P().addTask({ name: 'Montage', time: createDefaultTaskTime('2027-03-06', 1), calendarId: saturday });
  eq('De taak mag ook op de vrije zaterdag van het project werken', show().slice(0, 2), ['2027-03-06', '2027-03-06']);
  newPlan('2027-03-06');
  const firstCrew = P().addCalendar({ ...calendar, name: 'Vroeg', workStartHour: 6, workEndHour: 15 });
  const lastCrew = P().addCalendar({ ...calendar, name: 'Di-za', workDays: [2, 3, 4, 5, 6] });
  const firstJob = P().addTask({ name: 'Montage', calendarId: firstCrew, time: createDefaultTaskTime('2027-03-06', 1) });
  const lastJob = P().addTask({ name: 'Test', calendarId: lastCrew, time: createDefaultTaskTime('2027-03-06', 1) });
  P().addSequence({ predecessorId: firstJob, successorId: lastJob, type: 'FINISH_START', lagDays: 0 });
  eq('De wissel van ploeg vereist een eerdere start', show().slice(0, 2), ['2027-03-04', '2027-03-05']);
  P().applyProjectInfo({ startDate: '2027-03-04' }, undefined);
  eq('Na toepassen is de tweede ploeg op vrijdag klaar', P().cpmResult?.projectEnd, '2027-03-05T16:00');
  newPlan();
  const inspectionCrew = P().addCalendar({ ...calendar, name: 'Inspectie', workStartHour: 6, workEndHour: 15 });
  const assembly = P().addTask({ name: 'Montage', time: createDefaultTaskTime('2027-03-05', 1) });
  const inspection = P().addTask({
    name: 'Inspectie', calendarId: inspectionCrew, manuallyScheduled: true,
    time: { ...createDefaultTaskTime('2027-03-05', 1), scheduleStart: '2027-03-05T06:00', scheduleFinish: '2027-03-05T15:00' },
  });
  P().addSequence({ predecessorId: assembly, successorId: inspection, type: 'FINISH_START', lagDays: 0 });
  eq('Voor een handmatige inspectie op vrijdag volstaat montage op donderdag', show().slice(0, 2), ['2027-03-04', '2027-03-05']);
  P().applyProjectInfo({ startDate: '2027-03-04' }, undefined);
  eq('Na toepassen blijft de handmatige inspectie op de afgesproken uren', P().tasks.map(t => [t.time.earlyStart, t.time.earlyFinish]),
    [['2027-03-04T07:00', '2027-03-04T16:00'], ['2027-03-05T06:00', '2027-03-05T15:00']]);
  newPlan('2027-03-05', '2027-03-01');
  P().addTask({ name: 'Overdracht', isMilestone: true, time: createDefaultTaskTime('2027-03-08', 0) });
  const handover = advice();
  eq('Een bestaande mijlpaal na de streefdatum is te laat', handover.kind === 'calculated' && handover.late && handover.finish.slice(0, 10), '2027-03-08');
  P().applyProjectInfo({ startDate: '', endDate: '2027-07-30' }, undefined);
  const added = P().addTask({ name: 'Nieuw' });
  eq('Start wissen maakt een bestaand plan geen terugplanning', P().tasks.find(t => t.id === added)?.time.scheduleStart.slice(0, 10), localTodayIso());
  for (const [type, lagDays, holiday, expected] of [
    ['FINISH_START', 1, false, '2027-02-26'],
    ['FINISH_START', -1, false, '2027-03-02'],
    ['START_FINISH', 4, false, '2027-03-02'],
    ['START_START', 2, false, '2027-03-02'],
    ['FINISH_FINISH', 0, false, '2027-03-03'],
    ['FINISH_START', 0, true, '2027-02-26'],
  ] as const) {
    P().createNewProject({
      name: type, startDate: '', endDate: '2027-03-05', phaseNames: [],
      calendar: holiday ? { ...calendar, holidays: [{ name: 'Vrij', startDate: '2027-03-03', endDate: '2027-03-03' }] } : calendar,
    });
    const first = P().addTask({ name: chain[0] });
    const second = P().addTask({ name: chain[1] });
    eq('Nieuwe taken beginnen voorlopig bij de oplevering', P().tasks[0].time.scheduleStart.slice(0, 10), '2027-03-05');
    P().updateTask(first, { time: { ...P().tasks[0].time, scheduleDuration: 3 } });
    P().updateTask(second, { time: { ...P().tasks[1].time, scheduleDuration: 2 } });
    P().addSequence({ predecessorId: first, successorId: second, type, lagDays });
    const a = advice();
    eq(type + ' wachttijd ' + lagDays + ' vrije dag ' + holiday, a.kind === 'calculated' && a.latest, expected);
  }
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-new-project-view-rows: ${diffs.length}/${checks} afwijkingen`);
  process.exit(1);
}
console.log(`check-new-project-view-rows: ${checks} checks groen`);
checkVoltooid();
