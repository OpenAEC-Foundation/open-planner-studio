import './domStub';
import { useAppStore } from '@/state/appStore';
import { runGridMutation } from '@/state/gridTransaction';
import { computedStart } from '@/utils/taskDates';
import type { Task } from '@/types/task';
import type { CellEditIntent } from '@/types/taskGrid';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();
const S = () => useAppStore.getState();
const taskOf = (id: string): Task => S().tasks.find(t => t.id === id)!;
const historyCount = () => S().historyEvents.length;
const noticeKeys = () => S().ui.notifications.map(n => (n as { messageKey?: string }).messageKey);

function reset(): void {
  S().newProject();
  S().setProject({ startDate: '2026-06-01' });
  useAppStore.setState(state => {
    state.historyEvents = [];
    state.nextHistorySequence = 1;
    state.ui.notifications = [];
  });
}

function leaf(name: string, days: number): string {
  const id = S().addTask({ name });
  S().updateTask(id, { time: { ...taskOf(id).time, scheduleDuration: days } });
  return id;
}

function settle(): void {
  S().runCPM();
  useAppStore.setState(state => {
    state.historyEvents = [];
    state.nextHistorySequence = 1;
    state.ui.notifications = [];
  });
}

function manualEdit(taskId: string, value: unknown): CellEditIntent {
  return { kind: 'cell-edit', taskId, columnId: 'task.manuallyScheduled' as CellEditIntent['columnId'], route: 'task-schedule', value };
}

{
  reset();
  const a = leaf('Fundering', 5);
  const b = leaf('Ruwbouw', 3);
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  settle();
  const autoStart = computedStart(taskOf(b));

  const on = S().setTasksManuallyScheduled([b], true);
  eq('aan: taak veranderd', on.changed, [b]);
  eq('aan: niets geweigerd', on.refused, []);
  eq('aan: vlag gezet', taskOf(b).manuallyScheduled, true);
  eq('aan: start vastgelegd op de berekende start', taskOf(b).time.scheduleStart, autoStart);
  eq('aan: planning verouderd', S().scheduleStale, true);
  eq('aan: één ongedaan-stap', historyCount(), 1);

  S().runCPM();
  eq('aan: berekenen houdt de balk op zijn plek', computedStart(taskOf(b)), autoStart);

  S().updateTask(a, { time: { ...taskOf(a).time, scheduleDuration: 10 } });
  S().runCPM();
  eq('aan: langere voorganger verschuift de handmatige taak niet', computedStart(taskOf(b)), autoStart);

  const again = S().setTasksManuallyScheduled([b], true);
  eq('aan op een handmatige taak: niets te doen', again.changed, []);

  settle();
  const off = S().setTasksManuallyScheduled([b], false);
  eq('uit: taak veranderd', off.changed, [b]);
  eq('uit: vlag weg', taskOf(b).manuallyScheduled, undefined);
  eq('uit: planning verouderd', S().scheduleStale, true);
  S().runCPM();
  eq('uit: de taak volgt de relatie weer', computedStart(taskOf(b)) > autoStart, true);

  S().undo();
  eq('ongedaan maken van uit: weer handmatig', taskOf(b).manuallyScheduled, true);
}

{
  reset();
  const c = leaf('Gevel', 4);
  const d = leaf('Dak', 2);
  const phase = leaf('Afbouw', 1);
  const child = leaf('Schilderwerk', 2);
  S().indentTasks([child]);
  const hammock = S().addTask({ name: 'Bouwkeet', isHammock: true });
  settle();
  eq('fixture: fase heeft een kind', taskOf(phase).childIds, [child]);

  const outcome = S().setTasksManuallyScheduled([c, d, phase, hammock], true);
  eq('selectie: bladtaken veranderd', outcome.changed, [c, d]);
  eq('selectie: fase en hamertaak geweigerd', outcome.refused.map(r => [r.id, r.refusal]), [[phase, 'summary'], [hammock, 'hammock']]);
  eq('selectie: één ongedaan-stap voor de hele selectie', historyCount(), 1);
  eq('selectie: geweigerde taken onaangeroerd', [taskOf(phase).manuallyScheduled, taskOf(hammock).manuallyScheduled], [undefined, undefined]);
  eq('selectie: een melding per reden', noticeKeys(), ['notifications.manualSchedulingRefusedSummary', 'notifications.manualSchedulingRefusedHammock']);

  S().undo();
  eq('selectie: ongedaan maken zet alles terug', [taskOf(c).manuallyScheduled, taskOf(d).manuallyScheduled], [undefined, undefined]);

  settle();
  S().updateTask(phase, { manuallyScheduled: true });
  eq('updateTask: fase blijft automatisch', taskOf(phase).manuallyScheduled, undefined);
  eq('updateTask: weigering gemeld', noticeKeys(), ['notifications.manualSchedulingRefusedSummary']);
  eq('updateTask: geweigerd maakt geen stap', historyCount(), 0);

  useAppStore.setState(state => {
    const t = state.tasks.find(x => x.id === phase)!;
    t.manuallyScheduled = true;
  });
  const offPhase = S().setTasksManuallyScheduled([phase], false);
  eq('uit mag altijd, ook op een ingelezen handmatige fase', offPhase.changed, [phase]);
  eq('uit op de fase: vlag weg', taskOf(phase).manuallyScheduled, undefined);
}

{
  reset();
  const e = leaf('Installaties', 6);
  const phase = leaf('Casco', 1);
  const child = leaf('Vloeren', 2);
  S().indentTasks([child]);
  settle();
  const autoStart = computedStart(taskOf(e));

  const result = runGridMutation([manualEdit(e, true)]);
  eq('raster: cel aan slaagt', result.ok, true);
  eq('raster: vlag gezet', taskOf(e).manuallyScheduled, true);
  eq('raster: start vastgelegd', taskOf(e).time.scheduleStart, autoStart);
  eq('raster: planning verouderd', S().scheduleStale, true);

  const refused = runGridMutation([manualEdit(phase, true)]);
  eq('raster: fase geweigerd', refused.ok, false);
  eq('raster: fase met eigen reden', refused.ok ? null : refused.errors[0]?.code, 'manualSchedulingSummary');
  eq('raster: fase blijft automatisch', taskOf(phase).manuallyScheduled, undefined);

  const back = runGridMutation([manualEdit(e, false)]);
  eq('raster: cel uit slaagt', back.ok, true);
  eq('raster: vlag weg', taskOf(e).manuallyScheduled, undefined);
}

finish('check-handmatig-plannen');
