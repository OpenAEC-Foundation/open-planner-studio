import './domStub';
import { createAppStore } from '@/state/appStore';
import type { CellEditIntent } from '@/types/taskGrid';

import { createCheckKit } from './checkKit';
const { eq, finish } = createCheckKit();
const cell = (taskId: string, value: string): CellEditIntent =>
  ({ kind: 'cell-edit', taskId, columnId: 'task.name' as CellEditIntent['columnId'], route: 'task-field', value });

const store = createAppStore();
const S = () => store.getState();
S().newProject();
const a = S().addTask({ name: 'A' });
const b = S().addTask({ name: 'B' });
const names = () => [S().tasks.find(t => t.id === a)?.name, S().tasks.find(t => t.id === b)?.name];

S().updateTask(a, { name: 'A1' }, { coalesceKey: 'typen:A' });
eq('voorwaarde: rastercommit slaagt', S().runGridMutation([cell(b, 'B-raster')]).ok, true);
S().updateTask(a, { name: 'A2' }, { coalesceKey: 'typen:A' });
eq('na de drie stappen', names(), ['A2', 'B-raster']);

S().undo();
eq('undo 1 draait ALLEEN de tweede gekeyde stap terug', names(), ['A1', 'B-raster']);
S().undo();
eq('undo 2 draait de rastercommit terug', names(), ['A1', 'B']);
S().undo();
eq('undo 3 draait de eerste gekeyde stap terug', names(), ['A', 'B']);
S().redo();
S().redo();
S().redo();
eq('drie keer redo herstelt alles, niets verloren', names(), ['A2', 'B-raster']);

const before = S().historyEvents.length;
S().updateTask(a, { name: 'A3' }, { coalesceKey: 'typen:A2' });
S().updateTask(a, { name: 'A4' }, { coalesceKey: 'typen:A2' });
eq('aaneengesloten gekeyde stappen: één event', S().historyEvents.length - before, 1);
S().undo();
eq('…en één undo', names(), ['A2', 'B-raster']);
finish('undo-coalesce-grid');
