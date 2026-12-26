import './domStub';
import { createAppStoreContext, type AppStoreContext } from '@/state/appStore';
import {
  planTaskDialogProgress, saveTaskDialog, type TaskDialogDraft, type TaskDialogStartEdit,
} from '@/state/taskDialogSave';
import { historyDepthsForActiveScope } from '@/state/sessionHistory';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { addPersonalTaskType } from '@/services/taskTypes/personalTaskTypes';
import { taskMilestoneTransition } from '@/engine/taskMilestoneTransition';
import type { Task } from '@/types/task';
import { editableStart } from '@/utils/taskDates';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
}

interface DialogInput {
  opened: Task;
  draft: TaskDialogDraft;
  startDate?: string | TaskDialogStartEdit;
  today?: string;
}

interface Fixture {
  ctx: AppStoreContext;
  S: () => ReturnType<AppStoreContext['store']['getState']>;
  task: (id: string) => Task;
  save: (input: DialogInput) => Promise<void>;
  open: (id: string) => DialogInput;
  undoDepth: () => number;
}

function fixture(names: string[]): Fixture & { ids: string[] } {
  const ctx = createAppStoreContext();
  const S = () => ctx.store.getState();
  S().setProject({ startDate: '2026-03-02', statusDate: '2026-03-06' });
  const ids = names.map(name => {
    const id = S().addTask({ name });
    const current = S().tasks.find(t => t.id === id)!;
    S().updateTask(id, { time: { ...current.time, scheduleStart: '2026-03-02', scheduleDuration: 10 } });
    return id;
  });
  S().runCPM();
  const task = (id: string) => S().tasks.find(t => t.id === id)!;
  return {
    ctx, S, ids, task,
    save: async ({ opened, draft, startDate, today }) => {
      const startEdit = typeof startDate === 'string' ? { date: startDate, completion: opened.time.completion } : startDate;
      const ran = await saveTaskDialog({ opened, draft, startEdit, today: today ?? '2026-03-06', session: null }, ctx);
      if (!ran.ok) diffs.push(`Opslaan geweigerd: ${ran.error}`);
    },
    open: (id) => {
      const t = task(id);
      return { opened: { ...t, time: { ...t.time } }, draft: { ...t, time: { ...t.time } } };
    },
    undoDepth: () => historyDepthsForActiveScope(S()).undoDepth,
  };
}

function progressOf(t: Task) {
  return {
    completion: t.time.completion,
    status: t.status,
    remainingTime: t.time.remainingTime ?? null,
    actualStart: t.time.actualStart ?? null,
    actualFinish: t.time.actualFinish ?? null,
    earlyFinish: t.time.earlyFinish ?? null,
  };
}

function draftWithPercentage(f: Fixture, draft: Task, value: number, startDate?: string): Task {
  const startEdit = startDate ? { date: startDate, completion: draft.time.completion } : undefined;
  const plan = planTaskDialogProgress(f.S(), draft, startEdit, { field: 'completion', value }, { today: '2026-03-06' });
  if (!plan.ok) throw new Error(`Dialoog weigerde ${value * 100}%: ${plan.reason}`);
  return plan.change?.task ?? draft;
}

for (const [rule, days] of [['FIXED_RATE', 10], ['FIXED_RATE', 12], [undefined, 10]] as const) {
  const f = fixture(['Dialoog', 'Paneel']);
  const [viaDialog, viaPanel] = f.ids;
  const calendarId = f.S().addCalendar({ ...f.S().calendar, name: 'Halve dagen', hoursPerDay: 4 });
  const resourceId = f.S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 2 });
  for (const id of f.ids) f.S().assignResource(id, resourceId, 1);
  f.ctx.store.setState(s => {
    for (const task of s.tasks) {
      task.workRule = rule;
      task.timephasedDurationWalks = [{ anchor: '2026-03-02T08:00', resourceCalendarId: s.calendar.id, workMinutes: 6000 }];
      task.status = 'STARTED';
      Object.assign(task.time, { completion: 0.25, actualStart: '2026-03-02', remainingTime: 7.5 });
    }
  });
  const input = f.open(viaDialog);
  const undoBefore = f.undoDepth();
  await f.save({
    ...input,
    draft: { ...input.draft, calendarId, time: { ...input.draft.time, scheduleDuration: days } },
  });
  eq(`#1280 kalender in de dialoog (${rule ?? 'standaard'}, ${days} dagen): een undo-stap`, f.undoDepth() - undoBefore, 1);
  f.S().setTaskCalendar(viaPanel, calendarId);
  if (days !== 10) f.S().updateTask(viaPanel, { time: { ...f.task(viaPanel).time, scheduleDuration: days } });
  const outcome = (id: string) => [
    f.task(id).time.scheduleDuration, progressOf(f.task(id)), f.task(id).timephasedDurationWalks,
    f.S().assignments.filter(a => a.taskId === id).map(a => [a.remainingWorkMinutes, a.unitsPerDay]),
  ];
  eq(`#1280 kalender in de dialoog (${rule ?? 'standaard'}, ${days} dagen): zelfde duur, voortgang en restwerk als het paneel`,
    outcome(viaDialog), outcome(viaPanel));
}

for (const durationFirst of [true, false]) {
  const f = fixture(['Genivelleerd']);
  const [id] = f.ids;
  f.S().setProject({ startDate: '2026-10-28', statusDate: '2026-11-18' });
  f.S().updateTask(id, { time: { ...f.task(id).time, scheduleStart: '2026-10-28', scheduleDuration: 5 } });
  f.ctx.store.setState(s => {
    s.tasks[0].splitGaps = [{ afterMinutes: 480, gapMinutes: 480, source: 'leveling' }];
  });
  f.S().runCPM();
  const input = f.open(id);
  const initialDuration = { unit: 'days', scheduleDuration: 5 } as const;
  const shorten = (task: Task) => ({ ...task, time: { ...task.time, scheduleDuration: 3 } });
  const draft = durationFirst ? shorten(input.draft) : input.draft;
  const plan = planTaskDialogProgress(f.S(), draft, undefined, { field: 'completion', value: 1 },
    { today: '2026-11-18', initialDuration });
  if (plan.ok && plan.change) await f.save({
    ...input, draft: durationFirst ? plan.change.task : shorten(plan.change.task),
  });
  eq(`#998 inkorten en afmelden (duur eerst: ${durationFirst}): het gewiste nivelleergat telt niet mee`,
    [f.task(id).time.actualFinish, f.task(id).splitGaps], ['2026-10-30T16:00', undefined]);
  const reopened = readIFC(writeIFC(buildWriteIFCInput(f.S(), 'planOnly')));
  eq(`#998 inkorten en afmelden (duur eerst: ${durationFirst}): IFC bewaart de einddag van de dagtaak`,
    reopened.tasks[0]?.time.actualFinish, '2026-10-30');
}

for (const durationFirst of [true, false]) {
  const f = fixture(['Lopende montage']);
  const [id] = f.ids;
  const today = '2026-11-18';
  f.S().setProject({ startDate: '2026-10-28', statusDate: today });
  f.S().setUI({ autoCalcCPM: false });
  f.S().updateTask(id, { time: { ...f.task(id).time, scheduleStart: '2026-10-28', scheduleDuration: 4 } });
  f.S().runCPM();
  f.S().enterTaskProgress(id, { field: 'completion', value: 0.5 }, { today });
  const input = f.open(id);
  const initialDuration = { unit: 'days', scheduleDuration: 4 } as const;
  const shorten = (task: Task) => ({ ...task, time: { ...task.time, scheduleDuration: 3 } });
  const draft = durationFirst ? shorten(input.draft) : input.draft;
  const plan = planTaskDialogProgress(f.S(), draft, undefined, { field: 'completion', value: 1 }, { today, initialDuration });
  if (plan.ok && plan.change) await f.save({ ...input, today,
    draft: durationFirst ? plan.change.task : shorten(plan.change.task) });
  const facts = () => {
    const { actualStart, actualFinish, completion, scheduleDuration } = f.S().tasks[0].time;
    return [actualStart?.slice(0, 10), actualFinish?.slice(0, 10), completion, scheduleDuration];
  };
  const expected = ['2026-10-28', '2026-10-30', 1, 3];
  eq(`#998 lopende taak inkorten en afmelden (duur eerst: ${durationFirst}): einde volgt de nieuwe duur`, facts(), expected);
  const reopened = readIFC(writeIFC(buildWriteIFCInput(f.S(), 'planOnly')));
  f.S().applyLoadedProject(reopened, { linkedOpen: true, recompute: true, filePath: null });
  eq(`#998 lopende taak inkorten en afmelden (duur eerst: ${durationFirst}): dezelfde feiten na IFC-heropening`, facts(), expected);
}

for (const completionFirst of [true, false]) {
  const f = fixture(['Montage']);
  const [id] = f.ids;
  f.S().setProject({ startDate: '2026-10-28', statusDate: '2026-11-18' });
  f.S().updateTask(id, { time: { ...f.task(id).time, scheduleStart: '2026-10-28', scheduleDuration: 3 } });
  f.S().runCPM();
  const input = f.open(id);
  const today = '2026-11-18';
  const completion = { field: 'completion', value: 1 } as const;
  const start = { field: 'actualStart', value: '2026-11-04' } as const;
  let draft = input.draft;
  for (const edit of completionFirst ? [completion, start] : [start, completion]) {
    const plan = planTaskDialogProgress(f.S(), draft, undefined, edit, { today });
    eq(`#998 ${edit.field} aanvaard (100% eerst: ${completionFirst})`, plan.ok, true);
    if (plan.ok && plan.change) draft = plan.change.task;
  }
  await f.save({ ...input, draft, today });
  eq(`#998 de opgegeven start begrenst het afgeleide einde (100% eerst: ${completionFirst})`,
    [f.task(id).time.actualStart, f.task(id).time.actualFinish], ['2026-11-04T07:00', '2026-11-04T07:00']);
  const reopened = readIFC(writeIFC(buildWriteIFCInput(f.S(), 'planOnly'))).tasks[0];
  eq(`#998 IFC bewaart start en afgeleid einde (100% eerst: ${completionFirst})`,
    [reopened.time.actualStart, reopened.time.actualFinish], ['2026-11-04T07:00', '2026-11-04T07:00']);
}

for (const explicit of [true, false]) {
  const f = fixture(['A', 'B']);
  const [a, b] = f.ids;
  f.S().updateTask(a, { time: { ...f.task(a).time, scheduleDuration: 1 } });
  f.S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  if (!explicit) f.S().updateTask(b, { constraint: { type: 'SNLT', date: '2026-03-31' } });
  f.S().runCPM();
  const input = f.open(b);
  const startDate = '2026-03-23';
  const draft = explicit ? { ...input.draft, constraint: { type: 'SNET' as const, date: '2026-03-05' } } : input.draft;
  await f.save({ ...input, startDate, draft: draftWithPercentage(f, draft, 0.01, startDate) });
  const task = f.task(b);
  eq(`#998 start en voortgang met ${explicit ? 'expliciete' : 'bestaande'} beperking`,
    [task.time.actualStart, task.time.scheduleStart, task.constraint?.type, task.constraint?.date?.slice(0, 10)],
    explicit
      ? ['2026-03-05T07:00', '2026-03-23T07:00', 'SNET', '2026-03-05']
      : ['2026-03-03T07:00', input.draft.time.scheduleStart, 'SNLT', '2026-03-31']);
}

{
  const f = fixture(['A', 'B']);
  const [a, b] = f.ids;
  f.S().updateTask(a, { time: { ...f.task(a).time, scheduleDuration: 1 } });
  f.S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  f.S().setActualStart(b, '2026-03-03');
  f.S().runCPM();
  const input = f.open(b);
  const clear = planTaskDialogProgress(f.S(), input.draft, undefined,
    { field: 'actualStart', value: undefined }, { today: '2026-03-06' });
  if (!clear.ok || !clear.change) throw new Error('de werkelijke start kon niet worden gewist');
  const cleared = clear.change.task;
  const startDate = { date: '2026-03-23', completion: cleared.time.completion };
  const edit = { field: 'completion', value: 0.01 } as const;
  const plan = planTaskDialogProgress(f.S(), cleared, startDate, edit, { today: '2026-03-06' });
  eq('#998 na het wissen van de werkelijke start telt een getypte toekomstige datum mee',
    plan.ok ? 'ok' : plan.reason, 'needsActualStart');
  const answered = planTaskDialogProgress(f.S(), cleared, startDate, edit, { today: '2026-03-06', actualStart: '2026-03-04' });
  if (!answered.ok || !answered.change) throw new Error('de expliciete werkelijke start is niet toegepast');
  await f.save({ ...input, startDate, draft: answered.change.task });
  const task = f.task(b);
  eq('#998 ook op een heropende taak houdt Opslaan beide ingevoerde datums',
    [task.time.actualStart, task.time.scheduleStart, task.constraint?.date],
    ['2026-03-04T07:00', '2026-03-23T07:00', '2026-03-23T07:00']);
}

{
  const f = fixture(['Paneel', 'Dialoog']);
  const [panel, dialog] = f.ids;
  for (const id of f.ids) f.S().setTaskProgress(id, 0.2);
  f.S().runCPM();
  f.S().setProject({ statusDate: '2026-03-13' });
  f.S().runCPM();
  eq('1.0 uitgangspositie: resterend 8 na 20% via het paneel', f.task(dialog).time.remainingTime, 8);

  for (const target of [0.6, 1]) {
    f.S().setTaskProgress(panel, target);
    const input = f.open(dialog);
    await f.save({ ...input, draft: draftWithPercentage(f, input.draft, target) });
    f.S().runCPM();
    eq(`1.${target * 100} dialoog = paneel (voortgang, status, resterend, einde)`, progressOf(f.task(dialog)), progressOf(f.task(panel)));
  }
  eq('1.x paneel op 100%: voltooid, einde = statusdatum', {
    status: f.task(panel).status, actualFinish: f.task(panel).time.actualFinish, remainingTime: f.task(panel).time.remainingTime,
  }, { status: 'COMPLETED', actualFinish: "2026-03-13T16:00", remainingTime: 0 });
}

{
  const f = fixture(['Paneel', 'Dialoog']);
  const [panel, dialog] = f.ids;
  eq('2.0 voorwaarde: de taak staat na herberekenen op de statusdag', f.task(dialog).time.earlyStart, '2026-03-06T07:00');
  for (const target of [0.4, 1]) {
    const entered = f.S().enterTaskProgress(panel, { field: 'completion', value: target }, { today: '2026-03-06' });
    eq(`2.${target * 100} paneel: percentage aanvaard`, entered.ok, true);
    const input = f.open(dialog);
    await f.save({ ...input, draft: draftWithPercentage(f, input.draft, target) });
    f.S().runCPM();
    eq(`2.${target * 100} dialoog = paneel`, progressOf(f.task(dialog)), progressOf(f.task(panel)));
    eq(`2.${target * 100} dialoog: start = oorspronkelijk gepland begin`, f.task(dialog).time.actualStart, '2026-03-02T07:00');
  }
  eq('2.x dialoog op 100%: voltooid', f.task(dialog).status, 'COMPLETED');
}

{
  const f = fixture(['Paneel', 'Dialoog']);
  const [panel, dialog] = f.ids;
  const today = '2026-03-06';
  const viaDialog = async (field: 'actualStart' | 'actualFinish', value?: string) => {
    const input = f.open(dialog);
    const plan = planTaskDialogProgress(f.S(), input.draft, undefined, { field, value }, { today });
    if (!plan.ok || !plan.change) throw new Error('dialoog paste een geldige datum niet toe');
    await f.save({ ...input, draft: plan.change.task, today });
    f.S().runCPM();
  };

  f.S().setActualStart(panel, '2026-03-04');
  await viaDialog('actualStart', '2026-03-04');
  f.S().runCPM();
  eq('3a werkelijke start: dialoog = paneel', progressOf(f.task(dialog)), progressOf(f.task(panel)));
  eq('3a werkelijke start ⇒ gestart', f.task(dialog).status, 'STARTED');

  f.S().setActualFinish(panel, '2026-03-05');
  await viaDialog('actualFinish', '2026-03-05');
  f.S().runCPM();
  eq('3b werkelijk einde: dialoog = paneel', progressOf(f.task(dialog)), progressOf(f.task(panel)));
  eq('3b werkelijk einde ⇒ voltooid', { completion: f.task(dialog).time.completion, status: f.task(dialog).status }, { completion: 1, status: 'COMPLETED' });

  f.S().setActualFinish(panel, undefined);
  await viaDialog('actualFinish');
  f.S().runCPM();
  eq('3c einde wissen: dialoog = paneel', progressOf(f.task(dialog)), progressOf(f.task(panel)));
  eq('3c einde wissen ⇒ gestart', f.task(dialog).status, 'STARTED');

  const input = f.open(dialog);
  for (const field of ['actualStart', 'actualFinish'] as const) {
    eq(`3d ${field} ná statusdatum mag`, planTaskDialogProgress(f.S(), input.draft, undefined,
      { field, value: '2026-03-09' }, { today }).ok, true);
  }
}

{
  const f = fixture(['Geïmporteerd']);
  const [id] = f.ids;
  const current = f.task(id);
  f.S().updateTask(id, { status: 'STARTED', time: { ...current.time, completion: 0.5, actualStart: '2026-03-02', remainingTime: 3 } });
  const input = f.open(id);
  await f.save({ ...input, draft: { ...input.draft, name: 'Geïmporteerd (hernoemd)' } });
  eq('4 alleen naam: resterende duur en status ongemoeid', {
    name: f.task(id).name, remainingTime: f.task(id).time.remainingTime, completion: f.task(id).time.completion, status: f.task(id).status,
  }, { name: 'Geïmporteerd (hernoemd)', remainingTime: 3, completion: 0.5, status: 'STARTED' });
}

{
  const f = fixture(['Fase', 'Taak']);
  const [phase, id] = f.ids;
  const before = { name: f.task(id).name, parentId: f.task(id).parentId, ...progressOf(f.task(id)) };
  const depth0 = f.undoDepth();
  const input = f.open(id);
  const draft = draftWithPercentage(f, { ...input.draft, name: 'Taak (hernoemd)', parentId: phase }, 0.5);
  await f.save({ ...input, draft });
  eq('5a opgeslagen: naam, ouder, voortgang', {
    name: f.task(id).name, parentId: f.task(id).parentId, completion: f.task(id).time.completion, status: f.task(id).status,
  }, { name: 'Taak (hernoemd)', parentId: phase, completion: 0.5, status: 'STARTED' });
  eq('5a één Opslaan = één undo-stap', f.undoDepth() - depth0, 1);
  f.S().undo();
  eq('5a één undo draait alles terug', { name: f.task(id).name, parentId: f.task(id).parentId, ...progressOf(f.task(id)) }, before);
  eq('5a undo-diepte terug op de uitgangswaarde', f.undoDepth(), depth0);
}
{
  const f = fixture(['Taak']);
  const [id] = f.ids;
  const added = addPersonalTaskType('Keuring');
  if (added.status !== 'added') throw new Error('persoonlijk taaktype niet aangemaakt');
  const type = added.type;
  const depth0 = f.undoDepth();
  const input = f.open(id);
  await f.save({ ...input, draft: { ...input.draft, name: 'Keuren', taskType: 'USERDEFINED', customTaskTypeId: type.id } });
  eq('5b opgeslagen: type in het project en op de taak', {
    types: f.S().customTaskTypes.map(t => t.name), typeId: f.task(id).customTaskTypeId, name: f.task(id).name,
  }, { types: ['Keuring'], typeId: type.id, name: 'Keuren' });
  eq('5b één Opslaan = één undo-stap', f.undoDepth() - depth0, 1);
  f.S().undo();
  eq('5b één undo draait type én taak terug', {
    types: f.S().customTaskTypes.length, typeId: f.task(id).customTaskTypeId ?? null, name: f.task(id).name,
  }, { types: 0, typeId: null, name: 'Taak' });
}

{
  const f = fixture(['Paneel', 'Dialoog', 'Eerst voortgang', 'Nieuwe start']);
  const [panel, dialog, progressFirst, newStart] = f.ids;
  const milestoneOn = (d: Task): Task => ({ ...d, ...taskMilestoneTransition(d, true) });

  f.S().updateTask(panel, taskMilestoneTransition(f.task(panel), true));
  f.S().setActualFinish(panel, '2026-03-04');
  {
    const input = f.open(dialog);
    const plan = planTaskDialogProgress(f.S(), milestoneOn(input.draft), undefined,
      { field: 'actualFinish', value: '2026-03-04' }, { today: '2026-03-06' });
    if (!plan.ok || !plan.change) throw new Error('dialoog paste een geldige datum niet toe');
    await f.save({ ...input, draft: plan.change.task, today: '2026-03-06' });
  }
  f.S().runCPM();
  eq('6a mijlpaal + werkelijke datum: opgeslagen', {
    isMilestone: f.task(dialog).isMilestone, duration: f.task(dialog).time.scheduleDuration,
    completion: f.task(dialog).time.completion, actualFinish: f.task(dialog).time.actualFinish ?? null, status: f.task(dialog).status,
  }, { isMilestone: true, duration: 0, completion: 1, actualFinish: "2026-03-04T07:00", status: 'COMPLETED' });
  eq('6a mijlpaal + werkelijke datum: dialoog = paneel', progressOf(f.task(dialog)), progressOf(f.task(panel)));

  {
    const input = f.open(progressFirst);
    await f.save({ ...input, draft: milestoneOn(draftWithPercentage(f, input.draft, 1)) });
  }
  eq('6b voortgang, dan mijlpaal: voortgang blijft', {
    isMilestone: f.task(progressFirst).isMilestone, completion: f.task(progressFirst).time.completion, status: f.task(progressFirst).status,
  }, { isMilestone: true, completion: 1, status: 'COMPLETED' });

  {
    const input = f.open(newStart);
    await f.save({ ...input, draft: milestoneOn(input.draft), startDate: '2026-03-09' });
  }
  eq('6c mijlpaal + nieuwe start: anker = nieuwe start', {
    isMilestone: f.task(newStart).isMilestone, scheduleStart: f.task(newStart).time.scheduleStart,
  }, { isMilestone: true, scheduleStart: "2026-03-09T07:00" });
}

{
  const f = fixture(['Fase']);
  const [phase] = f.ids;
  const leaf = f.S().addTask({ name: 'Blad', parentId: phase });
  const current = f.task(leaf);
  f.S().updateTask(leaf, { time: { ...current.time, scheduleStart: '2026-03-02', scheduleDuration: 5 } });
  f.S().runCPM();
  eq('7.0 uitgangspositie: fase op 0%', f.task(phase).time.completion, 0);
  const input = f.open(phase);
  f.S().setTaskProgress(leaf, 1);
  f.S().runCPM();
  eq('7.1 rollup: fase op 100% na het blad', f.task(phase).time.completion, 1);
  await f.save({ ...input, draft: { ...input.draft, name: 'Fase (hernoemd)' } });
  eq('7.2 Opslaan met verouderde draft: naam gewijzigd, fasevoortgang blijft de afgeleide', {
    name: f.task(phase).name, completion: f.task(phase).time.completion,
  }, { name: 'Fase (hernoemd)', completion: 1 });
}

{
  const f = fixture(['Voorganger', 'Gedreven']);
  const [before, driven] = f.ids;
  f.S().addSequence({ predecessorId: before, successorId: driven, type: 'FINISH_START', lagDays: 0 });
  f.S().runCPM();
  const start = () => editableStart(f.task(driven));
  const calculated = start();
  const enter = () => f.save({ ...f.open(driven), startDate: '2026-03-05T07:00' });
  await enter();
  eq('8.1 een ingevoerde start geldt tot de volgende berekening', start(), '2026-03-05T07:00');
  f.S().runCPM();
  f.S().updateTask(driven, { name: 'Gedreven (2)' });
  eq('8.2 na de berekening haalt een latere bewerking hem niet terug', start(), calculated);
  await enter();
  eq('8.3 dezelfde start opnieuw invoeren telt opnieuw', start(), '2026-03-05T07:00');
}

if (diffs.length) {
  console.log(`XX check-task-dialog-save: ${diffs.length}/${checks} afwijkingen`);
  for (const d of diffs) console.log(`   ${d}`);
  process.exit(1);
}
console.log(`OK  check-task-dialog-save: ${checks}/${checks} (voortgangsregels en één undo-stap bij Opslaan)`);
checkVoltooid();
